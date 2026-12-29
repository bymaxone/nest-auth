/**
 * @fileoverview The error responses the OpenAPI fragment contributes, against the document a
 * builder scans from the real controllers and against what the mounted routes answer.
 *
 * The document builder keeps a contributed status only where the scanned operation describes that
 * status without a body; a scanned body wins and the contributed codes are dropped. That merge
 * belongs to the builder, which this repository does not import, so the half checked here is this
 * package's own: the controllers it ships describe none of the statuses the fragment contributes,
 * and every contributed status carries its codes and the error envelope's body.
 *
 * The second half calls every mounted operation the way each shared guard refuses — an untrusted
 * origin, an unsupported `Content-Encoding`, no credential — and asserts the answer is one the
 * fragment declares. The wire-error recorder sees these answers too, which is how the run proves
 * the guard codes are exercised on every operation rather than on the few a flow suite reaches.
 *
 * @layer Test
 */
import { readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'

import request from 'supertest'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { AuthOpenApiContributor } from '../../src/server/openapi/auth-openapi.contributor'
import type { AuthErrorCode } from '../../src/server/errors/auth-error-codes'
import { ERROR_CODES_EXTENSION, envelopeSchema } from '../../src/server/openapi/operation-errors'
import { bootstrapTestApp, createMockEmailProvider, createMockUserRepository } from './setup'
import type { BootstrappedTestApp } from './setup'
import { memoryAuditRepository } from './workspace-audit-memory'
import { memoryRepositories } from './workspace-memory-repositories'

/** `METHOD /path` to status to codes, as `conformance/openapi-operation-errors.json` holds them. */
type Declared = Record<string, Record<string, string[]>>

const DECLARED = (
  JSON.parse(
    readFileSync(join(__dirname, '../../conformance/openapi-operation-errors.json'), 'utf8')
  ) as { operations: Declared }
).operations

/** The options every optional controller needs before the module will mount it. */
const EVERY_FEATURE = {
  tokenDelivery: 'both' as const,
  platform: { enabled: true },
  workspaces: { enabled: true, roles: { hierarchy: { owner: [] }, ownerRole: 'owner' } },
  invitations: { enabled: true, tokenTtlSeconds: 3_600 },
  oauth: {
    google: {
      clientId: 'test-client-id',
      clientSecret: 'test-client-secret',
      callbackUrl: 'https://app.example.com/auth/oauth/google/callback'
    },
    centralCallback: { enabled: true, allowedHosts: ['app.example.com'] }
  }
}

const repositories = memoryRepositories()

/** Every registration switch on. */
const EVERY_CONTROLLER = {
  extraModuleProviders: [
    { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
    { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships },
    { provide: BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY, useValue: memoryAuditRepository() },
    {
      provide: BYMAX_AUTH_USER_REPOSITORY,
      useValue: {
        ...createMockUserRepository(),
        delete: async (): Promise<void> => undefined,
        updateProfile: async (): Promise<void> => undefined
      }
    },
    {
      provide: BYMAX_AUTH_EMAIL_PROVIDER,
      useValue: {
        ...createMockEmailProvider(),
        sendEmailChangeVerification: async (): Promise<void> => undefined
      }
    }
  ],
  controllers: {
    auth: true,
    passwordReset: true,
    sessions: true,
    mfa: true,
    platform: true,
    invitations: true,
    emailChange: true,
    accountDeletion: true,
    profile: true,
    oauth: true,
    workspaces: true,
    workspaceInvitations: true
  }
}

/** A path with each `:name` parameter filled in. */
function concrete(path: string): string {
  return path.replace(/:(\w+)/g, (_, name: string) =>
    name === 'provider' ? 'google' : '7f1c2a54-9d3e-4b8a-a1f6-2c5e8d9b0a31'
  )
}

/** Sends `METHOD path` with the given headers and, for a method with a body, a small JSON body. */
function send(
  boot: BootstrappedTestApp,
  operation: string,
  headers: Record<string, string>
): request.Test {
  const [method = '', path = ''] = operation.split(' ')
  const agent = request(boot.app.getHttpServer())
  const call =
    method === 'POST'
      ? agent.post(concrete(path))
      : method === 'PATCH'
        ? agent.patch(concrete(path))
        : method === 'DELETE'
          ? agent.delete(concrete(path))
          : agent.get(concrete(path))
  for (const [name, value] of Object.entries(headers)) call.set(name, value)
  return method === 'POST' || method === 'PATCH' ? call.send({ probe: true }) : call
}

/**
 * Sends a real gzip body over plain HTTP. A client library re-encodes the bytes it is given, and a
 * body labelled gzip that is not fails in the body parser, with a 400, before the guard runs.
 */
function sendGzip(boot: BootstrappedTestApp, operation: string): Promise<WireAnswer> {
  const [method = '', path = ''] = operation.split(' ')
  const payload = gzipSync(JSON.stringify({ probe: true }))
  const { port } = boot.app.getHttpServer().address() as AddressInfo
  return new Promise((resolve, reject) => {
    const headers = {
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
      'Content-Length': payload.length
    }
    const req = http.request({ port, path: concrete(path), method, headers }, (res) => {
      let text = ''
      res.on('data', (chunk: Buffer) => (text += chunk.toString()))
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: text.length > 0 ? JSON.parse(text) : null })
      )
    })
    req.on('error', reject)
    req.end(payload)
  })
}

/** The status and parsed body of one answer. */
interface WireAnswer {
  readonly status: number
  readonly body: unknown
}

/** The operations whose entry declares `code` under `status`. */
function declaring(status: number, code: string): string[] {
  return Object.keys(DECLARED).filter((key) => DECLARED[key]?.[String(status)]?.includes(code))
}

describe('OpenAPI error responses (E2E)', () => {
  let boot: BootstrappedTestApp

  beforeAll(async () => {
    boot = await bootstrapTestApp(EVERY_FEATURE, EVERY_CONTROLLER)
  })

  afterAll(async () => {
    await boot.app.close()
  })

  // The builder drops a contributed status wherever the scan already describes it with a body, so
  // a controller of this package that gained `@ApiResponse({ status: 401, type: ... })` would
  // silently remove every `401` code the fragment lists for that operation. Asserting there is no
  // such status keeps the contributed codes reachable in every consumer's document.
  it('the scanned controllers describe no contributed status with a body', () => {
    const document = SwaggerModule.createDocument(boot.app, new DocumentBuilder().build())
    const fragment = boot.app.get(AuthOpenApiContributor).contributeOpenApi()
    const clashes: string[] = []
    let compared = 0

    for (const methods of Object.values(document.paths)) {
      for (const operation of Object.values(methods as Record<string, unknown>)) {
        const { operationId, responses } = operation as {
          operationId?: string
          responses?: Record<string, { content?: unknown; $ref?: unknown }>
        }
        const contributed = fragment.operations[(operationId ?? '').replace('_', '.')]
        if (contributed === undefined) continue
        compared += 1
        for (const status of Object.keys(contributed['responses'] ?? {})) {
          const scanned = responses?.[status]
          if (scanned?.content !== undefined || scanned?.$ref !== undefined)
            clashes.push(`${operationId ?? ''} ${status}`)
        }
      }
    }

    expect(compared).toBe(Object.keys(fragment.operations).length)
    expect(clashes).toEqual([])
  })

  // Every contributed status carries its codes under the extension — the description alone is
  // prose a client cannot switch on — and a JSON body whose `error.code` admits exactly those codes.
  it('every contributed status lists its codes and the envelope body', () => {
    const fragment = boot.app.get(AuthOpenApiContributor).contributeOpenApi()
    const statuses = Object.values(fragment.operations).flatMap((operation) =>
      Object.entries((operation['responses'] ?? {}) as Record<string, Record<string, unknown>>)
        .filter(([status]) => Number(status) >= 400)
        .map(([, response]) => response)
    )

    expect(statuses.length).toBeGreaterThan(0)
    for (const response of statuses) {
      expect(response[ERROR_CODES_EXTENSION]).toEqual(expect.arrayContaining([expect.any(String)]))
      expect(response['content']).toEqual({
        'application/json': {
          schema: envelopeSchema(response[ERROR_CODES_EXTENSION] as AuthErrorCode[])
        }
      })
    }
  })

  // `TrustedOriginGuard` refuses a cross-site browser request on every method that is not safe.
  it.each(declaring(403, 'auth.untrusted_origin'))(
    '%s refuses an untrusted origin',
    async (operation) => {
      const res = await send(boot, operation, {
        Origin: 'https://attacker.example',
        'Sec-Fetch-Site': 'cross-site'
      })

      expect([res.status, (res.body as { error?: { code?: string } }).error?.code]).toEqual([
        403,
        'auth.untrusted_origin'
      ])
    }
  )

  // `RequestEncodingGuard` refuses a compressed body on every route that checks the encoding.
  it.each(declaring(415, 'auth.validation'))('%s refuses a compressed body', async (operation) => {
    const res = await sendGzip(boot, operation)

    expect([res.status, (res.body as { error?: { code?: string } }).error?.code]).toEqual([
      415,
      'auth.validation'
    ])
  })

  // A route behind a token guard, called with no credential, answers a `401` it declares. The
  // operations below declare a `401` too, but take their credential or proof in the body or the
  // query, so a call without a credential fails validation before any credential is checked.
  const CREDENTIAL_IN_PAYLOAD = new Set([
    'GET /oauth/:provider',
    'GET /oauth/:provider/callback',
    'GET /oauth/handoff',
    'POST /account/delete/cancel',
    'POST /login',
    'POST /mfa/challenge',
    'POST /oauth/:provider/nonce',
    'POST /oauth/:provider/token',
    'POST /password/reset-password',
    'POST /password/verify-otp',
    'POST /platform/login',
    'POST /platform/mfa/challenge',
    'POST /verify-email'
  ])

  it.each(
    Object.keys(DECLARED).filter(
      (key) => DECLARED[key]?.['401'] !== undefined && !CREDENTIAL_IN_PAYLOAD.has(key)
    )
  )('%s answers 401 with a declared code without a credential', async (operation) => {
    const res = await send(boot, operation, {})
    const code = (res.body as { error?: { code?: string } }).error?.code ?? ''

    expect(res.status).toBe(401)
    expect(DECLARED[operation]?.['401']).toContain(code)
  })

  // The same operations, called empty, fail validation: the answer is whatever status it carries,
  // and its code is declared for that status. This is also the call that puts their `400` on the
  // wire for the run-wide comparison in `test/jest.wire-errors.teardown.ts`.
  it.each([...CREDENTIAL_IN_PAYLOAD])(
    '%s answers an empty call with a declared code',
    async (operation) => {
      const res = await send(boot, operation, {})
      const code = (res.body as { error?: { code?: string } }).error?.code ?? ''

      expect(DECLARED[operation]?.[String(res.status)]).toContain(code)
    }
  )
})

describe('OpenAPI error responses with openapi.errorBodies none (E2E)', () => {
  let boot: BootstrappedTestApp

  beforeAll(async () => {
    boot = await bootstrapTestApp(
      { ...EVERY_FEATURE, openapi: { errorBodies: 'none' } },
      EVERY_CONTROLLER
    )
  })

  afterAll(async () => {
    await boot.app.close()
  })

  // A host whose own exception filter writes another body sets `'none'` and documents that body
  // there. Every contributed status still lists its codes and description, and none declares a
  // `content` key, so the document claims no shape the host's filter does not write.
  it('every contributed status lists its codes and declares no body', () => {
    const fragment = boot.app.get(AuthOpenApiContributor).contributeOpenApi()
    const statuses = Object.values(fragment.operations).flatMap((operation) =>
      Object.entries((operation['responses'] ?? {}) as Record<string, Record<string, unknown>>)
        .filter(([status]) => Number(status) >= 400)
        .map(([, response]) => response)
    )

    expect(statuses.length).toBeGreaterThan(0)
    for (const response of statuses) {
      expect(response[ERROR_CODES_EXTENSION]).toEqual(expect.arrayContaining([expect.any(String)]))
      expect(response['description']).toEqual(expect.any(String))
      expect(response).not.toHaveProperty('content')
    }
  })
})
