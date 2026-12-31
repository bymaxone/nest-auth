/**
 * @fileoverview The guard's ownership rules: a tenant-owned key is admitted only on a request the
 * configured tenant resolver places in its tenant, a resolver fault never admits, an
 * installation-level key is never compared, installation scopes are held by installation keys only,
 * and the principal and the audit event carry the owner.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { ApiKeyScopes } from '../decorators/api-key-scopes.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { eventOf } from '../__tests__/log-events'
import type { ApiKeyAccessEvent } from '../interfaces/auth-hooks.interface'
import { ApiKeyVerifierService } from '../services/api-key-verifier.service'
import {
  FakeClock,
  MemoryApiKeyRepository,
  makeOptions,
  makeRow,
  sentinelKey
} from '../services/__tests__/api-key-fixtures'
import { ApiKeyGuard } from './api-key.guard'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

class Routes {
  @ApiKeyScopes('read')
  read(): void {}

  @ApiKeyScopes('admin')
  admin(): void {}

  @ApiKeyScopes('read', 'admin')
  both(): void {}
}

interface Req {
  method: string
  route: { path: string }
  ip: string
  headers: Record<string, string>
  apiKey?: unknown
}

const request = (): Req => ({
  method: 'GET',
  route: { path: '/videos/:id' },
  ip: '10.0.0.7',
  headers: { 'x-api-key': sentinelKey() }
})

const contextFor = (method: keyof Routes, req: Req): ExecutionContext =>
  ({
    getHandler: () => Routes.prototype[method],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => req })
  }) as never

function build(options: {
  row: ReturnType<typeof makeRow>
  resolver?: (req: unknown) => unknown
  installationScopes?: string[]
  auditMode?: 'best-effort' | 'required'
}): { guard: ApiKeyGuard; events: ApiKeyAccessEvent[] } {
  const repo = new MemoryApiKeyRepository([options.row])
  const opts = makeOptions({
    installationScopes: options.installationScopes ?? [],
    ...(options.auditMode === undefined ? {} : { auditMode: options.auditMode })
  })
  if (options.resolver !== undefined) {
    ;(opts as { tenantIdResolver?: unknown }).tenantIdResolver = options.resolver
  }
  const verifier = new ApiKeyVerifierService(repo, new FakeClock(), opts, {
    record: jest.fn()
  } as never)
  const events: ApiKeyAccessEvent[] = []
  const guard = new ApiKeyGuard(
    new Reflector(),
    verifier,
    opts,
    hooksRefOf({
      onApiKeyRequest: (event) => {
        events.push(event)
      }
    })
  )
  return { guard, events }
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (err) {
    return (err as { getResponse(): { error: { code: string } } }).getResponse().error.code
  }
  return undefined
}

const TENANT_KEY = makeRow({ tenantId: 'a', workspaceId: 'w1', scopes: ['read', 'admin'] })
const INSTALLATION_KEY = makeRow({ scopes: ['read', 'admin'] })

afterEach(() => {
  jest.restoreAllMocks()
})

describe('ApiKeyGuard ownership', () => {
  describe('a resolver that refuses the host', () => {
    it('answers an invalid key when the host is unknown', async () => {
      const { guard } = build({
        row: TENANT_KEY,
        resolver: () => Promise.reject(new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND))
      })

      expect(await codeOf(guard.canActivate(contextFor('read', request())))).toBe(
        AUTH_ERROR_CODES.API_KEY_INVALID
      )
    })

    describe.each([
      ['a Redis outage', AUTH_ERROR_CODES.SERVICE_UNAVAILABLE],
      ['a registry outage', AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE]
    ] as const)('%s', (_name, code) => {
      it.each(['best-effort', 'required'] as const)(
        'answers its 503 and still writes the denied audit event in %s mode',
        async (auditMode) => {
          const errors: unknown[] = []
          jest.spyOn(Logger.prototype, 'error').mockImplementation((m) => {
            errors.push(m)
          })
          const { guard, events } = build({
            row: TENANT_KEY,
            auditMode,
            resolver: () => Promise.reject(new AuthException(code))
          })

          expect(await codeOf(guard.canActivate(contextFor('read', request())))).toBe(code)

          expect(events).toHaveLength(1)
          expect(events[0]).toMatchObject({
            outcome: 'denied',
            reason: 'store_error',
            keyId: TENANT_KEY.id,
            tenantId: 'a',
            method: 'GET',
            route: '/videos/:id'
          })
          expect(errors).toEqual([
            eventOf('AUTH_STORE_FAILED', { operation: 'api_key_tenant', detail: '<error>' })
          ])
        }
      )
    })
  })

  describe('tenant check', () => {
    it('admits a tenant-owned key on a request the resolver places in its tenant', async () => {
      const { guard } = build({ row: TENANT_KEY, resolver: () => 'a' })
      await expect(guard.canActivate(contextFor('read', request()))).resolves.toBe(true)
    })

    it('awaits an asynchronous resolver', async () => {
      const { guard } = build({ row: TENANT_KEY, resolver: async () => 'a' })
      await expect(guard.canActivate(contextFor('read', request()))).resolves.toBe(true)
    })

    it('hands the resolver the request', async () => {
      const seen: unknown[] = []
      const req = request()
      const { guard } = build({
        row: TENANT_KEY,
        resolver: (r) => {
          seen.push(r)
          return 'a'
        }
      })
      await guard.canActivate(contextFor('read', req))
      expect(seen).toEqual([req])
    })

    it('refuses a tenant-owned key on another tenant as an invalid key and audits the reason', async () => {
      const { guard, events } = build({ row: TENANT_KEY, resolver: () => 'b' })
      expect(await codeOf(guard.canActivate(contextFor('read', request())))).toBe(
        AUTH_ERROR_CODES.API_KEY_INVALID
      )
      expect(events[0]).toMatchObject({
        outcome: 'denied',
        reason: 'tenant_mismatch',
        keyId: TENANT_KEY.id,
        tenantId: 'a'
      })
    })

    it('refuses before the scope check, so a wrong tenant learns nothing about scopes', async () => {
      const { guard } = build({
        row: makeRow({ tenantId: 'a', scopes: ['read'] }),
        resolver: () => 'b'
      })
      expect(await codeOf(guard.canActivate(contextFor('admin', request())))).toBe(
        AUTH_ERROR_CODES.API_KEY_INVALID
      )
    })

    it('does not attach a principal to a refused request', async () => {
      const req = request()
      const { guard } = build({ row: TENANT_KEY, resolver: () => 'b' })
      await codeOf(guard.canActivate(contextFor('read', req)))
      expect(req).not.toHaveProperty('apiKey')
    })

    it.each([
      [
        'an exception',
        () => {
          throw new Error('db down at host:5432')
        }
      ],
      ['a rejection', async () => await Promise.reject(new Error('db down'))],
      ['undefined', () => undefined],
      ['null', () => null],
      ['a number', () => 7],
      ['an empty string', () => '']
    ])('refuses a tenant-owned key when the resolver gives %s', async (_what, resolver) => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const { guard, events } = build({ row: TENANT_KEY, resolver })
      expect(await codeOf(guard.canActivate(contextFor('read', request())))).toBe(
        AUTH_ERROR_CODES.API_KEY_INVALID
      )
      expect(events[0]).toMatchObject({ outcome: 'denied', reason: 'tenant_mismatch' })
      expect(JSON.stringify(error.mock.calls)).not.toContain('5432')
    })

    it('logs a resolver that threw, without its message', async () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const { guard } = build({
        row: TENANT_KEY,
        resolver: () => {
          throw new Error('secret detail')
        }
      })
      await codeOf(guard.canActivate(contextFor('read', request())))
      expect(error).toHaveBeenCalledWith(
        eventOf('AUTH_API_KEY_REFUSED', { reason: 'tenant_resolver_failed' })
      )
      expect(JSON.stringify(error.mock.calls)).not.toContain('secret detail')
    })

    it('admits a tenant-owned key when no resolver is configured', async () => {
      const { guard } = build({ row: TENANT_KEY })
      await expect(guard.canActivate(contextFor('read', request()))).resolves.toBe(true)
    })

    it('never calls the resolver for an installation-level key, even one that would throw', async () => {
      let calls = 0
      const { guard } = build({
        row: INSTALLATION_KEY,
        resolver: () => {
          calls += 1
          throw new Error('boom')
        }
      })
      await expect(guard.canActivate(contextFor('read', request()))).resolves.toBe(true)
      expect(calls).toBe(0)
    })

    it('treats a row whose tenantId is null as installation-level', async () => {
      const { guard } = build({
        row: makeRow({ tenantId: null, workspaceId: null }),
        resolver: () => 'zzz'
      })
      await expect(guard.canActivate(contextFor('read', request()))).resolves.toBe(true)
    })
  })

  describe('installation scopes', () => {
    const installationScopes = ['admin']

    it('admits an installation-level key holding an installation scope', async () => {
      const { guard } = build({ row: INSTALLATION_KEY, installationScopes })
      await expect(guard.canActivate(contextFor('admin', request()))).resolves.toBe(true)
    })

    it('refuses a tenant row that stores an installation scope, as an insufficient scope', async () => {
      const { guard, events } = build({
        row: TENANT_KEY,
        resolver: () => 'a',
        installationScopes
      })
      expect(await codeOf(guard.canActivate(contextFor('admin', request())))).toBe(
        AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT
      )
      expect(events[0]).toMatchObject({ reason: 'scope_insufficient' })
    })

    it('refuses it without a resolver too, since the rule does not depend on one', async () => {
      const { guard } = build({ row: TENANT_KEY, installationScopes })
      expect(await codeOf(guard.canActivate(contextFor('admin', request())))).toBe(
        AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT
      )
    })

    it('still admits the tenant row on a scope that is not reserved', async () => {
      const { guard } = build({ row: TENANT_KEY, installationScopes })
      await expect(guard.canActivate(contextFor('read', request()))).resolves.toBe(true)
    })

    it('needs every declared scope, the reserved one included', async () => {
      const { guard } = build({ row: TENANT_KEY, installationScopes })
      expect(await codeOf(guard.canActivate(contextFor('both', request())))).toBe(
        AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT
      )
    })

    it('does not reserve anything when the list is empty', async () => {
      const { guard } = build({ row: TENANT_KEY, installationScopes: [] })
      await expect(guard.canActivate(contextFor('admin', request()))).resolves.toBe(true)
    })
  })

  describe('principal and audit event', () => {
    it('attaches a frozen principal carrying the owner and the level', async () => {
      const req = request()
      const { guard } = build({ row: TENANT_KEY, resolver: () => 'a' })
      await guard.canActivate(contextFor('read', req))
      expect(req.apiKey).toEqual({
        id: TENANT_KEY.id,
        label: TENANT_KEY.label,
        scopes: ['read', 'admin'],
        tenantId: 'a',
        workspaceId: 'w1',
        level: 'tenant'
      })
      expect(Object.isFrozen(req.apiKey)).toBe(true)
    })

    it('reports a tenant-owned key without a workspace as null', async () => {
      const req = request()
      const { guard } = build({ row: makeRow({ tenantId: 'a' }) })
      await guard.canActivate(contextFor('read', req))
      expect(req.apiKey).toMatchObject({ tenantId: 'a', workspaceId: null, level: 'tenant' })
    })

    it('names the tenant in the audit event of an admitted request', async () => {
      const { guard, events } = build({ row: TENANT_KEY, resolver: () => 'a' })
      await guard.canActivate(contextFor('read', request()))
      expect(events[0]).toMatchObject({ outcome: 'allowed', reason: null, tenantId: 'a' })
    })

    it('names no tenant when no key was identified', async () => {
      const { guard, events } = build({ row: TENANT_KEY, resolver: () => 'a' })
      const req = request()
      req.headers = {}
      await codeOf(guard.canActivate(contextFor('read', req)))
      expect(events[0]).toMatchObject({ reason: 'missing', keyId: null, tenantId: null })
    })
  })
})
