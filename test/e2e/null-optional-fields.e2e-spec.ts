/**
 * @fileoverview Proves that a `null` in an optional body field never makes a handler fail with a
 * server error: the route either accepts it as absent or refuses it as a bad request.
 *
 * `@IsOptional()` lets `null` through validation as well as `undefined`, so a handler that
 * guards an optional field with `=== undefined` and then reads `.length` or calls a method on
 * it receives a value the DTO type promised could not be there. Each case here drives a real
 * request through the booted app, because a unit test would have to invent exactly the input
 * whose reachability is in question.
 *
 * The table is checked against the DTO metadata, so a DTO that gains an optional field and is
 * neither in the table nor named in the exemptions fails the census rather than escaping it.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import type { INestApplication } from '@nestjs/common'
import { getMetadataStorage } from 'class-validator'
import request from 'supertest'

import { RegisterDto } from '../../src/server/dto/register.dto'
import { LoginDto } from '../../src/server/dto/login.dto'
import { VerifyEmailDto } from '../../src/server/dto/verify-email.dto'
import { ResendVerificationDto } from '../../src/server/dto/resend-verification.dto'
import { ForgotPasswordDto } from '../../src/server/dto/forgot-password.dto'
import { ResetPasswordDto } from '../../src/server/dto/reset-password.dto'
import { VerifyOtpDto } from '../../src/server/dto/verify-otp.dto'
import { ResendOtpDto } from '../../src/server/dto/resend-otp.dto'
import { MfaChallengeDto } from '../../src/server/dto/mfa-challenge.dto'
import { RefreshTokenBodyDto } from '../../src/server/dto/refresh-token-body.dto'
import { ChangePasswordDto } from '../../src/server/dto/change-password.dto'
import { MfaSetupDto } from '../../src/server/dto/mfa-setup.dto'

import { CreateInvitationDto } from '../../src/server/dto/create-invitation.dto'
import { DeleteAccountDto, WorkspaceResolutionDto } from '../../src/server/dto/delete-account.dto'
import { OAuthIdTokenNonceDto } from '../../src/server/dto/oauth-id-token-nonce.dto'
import { OAuthIdTokenDto } from '../../src/server/dto/oauth-id-token.dto'
import { ScheduleWorkspaceDeletionDto } from '../../src/server/dto/schedule-workspace-deletion.dto'
import { TransferOwnershipDto } from '../../src/server/dto/transfer-ownership.dto'
import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import type { TenantScopedUserRef } from '../../src/server/interfaces/user-repository.interface'
import type { MockUserRepository } from './setup'
import { bootstrapTestApp, createMockUserRepository } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

type Method = 'post' | 'patch'

interface Row {
  /** The DTO class the route binds its body to. */
  dto: new () => object
  method: Method
  /** The route, which may name the workspace the caller owns. */
  path: (workspaceId: string) => string
  /** `bearer` sends the access token of a registered user. */
  auth: 'none' | 'bearer'
  /** A body that is valid for every required field and leaves the optional ones out. */
  body: Record<string, unknown>
  /** When set, the DTO is the element of this body array, and the null goes in its first one. */
  nestedIn?: string
}

const DTO_DIR = join(__dirname, '../../src/server/dto')

const BASE_ROWS: Row[] = [
  {
    dto: RegisterDto,
    method: 'post',
    path: () => '/register',
    auth: 'none',
    body: { email: 'null-register@example.com', password: 'SetupSecret123!', name: 'N' }
  },
  {
    dto: LoginDto,
    method: 'post',
    path: () => '/login',
    auth: 'none',
    body: { email: 'null-login@example.com', password: 'SetupSecret123!' }
  },
  {
    dto: VerifyEmailDto,
    method: 'post',
    path: () => '/verify-email',
    auth: 'none',
    body: { email: 'null-verify@example.com', otp: '123456' }
  },
  {
    dto: ResendVerificationDto,
    method: 'post',
    path: () => '/resend-verification',
    auth: 'none',
    body: { email: 'null-resend@example.com' }
  },
  {
    dto: ForgotPasswordDto,
    method: 'post',
    path: () => '/password/forgot-password',
    auth: 'none',
    body: { email: 'null-forgot@example.com' }
  },
  {
    dto: ResetPasswordDto,
    method: 'post',
    path: () => '/password/reset-password',
    auth: 'none',
    body: { email: 'null-reset@example.com', newPassword: 'NewSecret123!', token: 'a'.repeat(64) }
  },
  {
    dto: VerifyOtpDto,
    method: 'post',
    path: () => '/password/verify-otp',
    auth: 'none',
    body: { email: 'null-otp@example.com', otp: '123456' }
  },
  {
    dto: ResendOtpDto,
    method: 'post',
    path: () => '/password/resend-otp',
    auth: 'none',
    body: { email: 'null-resend-otp@example.com' }
  },
  {
    dto: MfaChallengeDto,
    method: 'post',
    path: () => '/mfa/challenge',
    auth: 'none',
    body: { mfaTempToken: 'a'.repeat(64), code: '123456' }
  },
  {
    dto: MfaChallengeDto,
    method: 'post',
    path: () => '/platform/mfa/challenge',
    auth: 'none',
    body: { mfaTempToken: 'a'.repeat(64), code: '123456' }
  },
  {
    dto: RefreshTokenBodyDto,
    method: 'post',
    path: () => '/refresh',
    auth: 'none',
    body: {}
  },
  {
    dto: RefreshTokenBodyDto,
    method: 'post',
    path: () => '/logout',
    auth: 'bearer',
    body: {}
  },
  {
    dto: ChangePasswordDto,
    method: 'post',
    path: () => '/password/change',
    auth: 'bearer',
    body: { currentPassword: 'SetupSecret123!', newPassword: 'NewSecret123!' }
  },
  {
    dto: MfaSetupDto,
    method: 'post',
    path: () => '/mfa/setup',
    auth: 'bearer',
    body: {}
  }
]

const PASSWORD = 'SetupSecret123!'

/** A user repository that implements `delete`, which the account-deletion route requires. */
function deletingRepository(): MockUserRepository {
  const repo = createMockUserRepository()
  return Object.assign(repo, {
    async delete({ id, tenantId }: TenantScopedUserRef): Promise<void> {
      if (repo.users.get(id)?.tenantId === tenantId) repo.users.delete(id)
    }
  })
}

/** Routes of the app that mounts workspaces, account deletion and invitations. */
const WORKSPACE_ROWS: Row[] = [
  {
    dto: ScheduleWorkspaceDeletionDto,
    method: 'post',
    path: (id) => `/workspaces/${id}/schedule-deletion`,
    auth: 'bearer',
    body: { password: PASSWORD }
  },
  {
    dto: TransferOwnershipDto,
    method: 'post',
    path: (id) => `/workspaces/${id}/transfer-ownership`,
    auth: 'bearer',
    body: { userId: 'someone-else', password: PASSWORD }
  },
  {
    dto: DeleteAccountDto,
    method: 'post',
    path: () => '/account/delete',
    auth: 'bearer',
    body: { password: PASSWORD }
  },
  {
    dto: WorkspaceResolutionDto,
    method: 'post',
    path: () => '/account/delete',
    auth: 'bearer',
    body: { password: PASSWORD, workspaces: [{ workspaceId: 'a-workspace', action: 'delete' }] },
    nestedIn: 'workspaces'
  },
  {
    dto: OAuthIdTokenDto,
    method: 'post',
    path: () => '/oauth/google/token',
    auth: 'none',
    body: { idToken: 'header.payload.signature' }
  },
  {
    dto: OAuthIdTokenNonceDto,
    method: 'post',
    path: () => '/oauth/google/nonce',
    auth: 'none',
    body: {}
  },
  {
    dto: CreateInvitationDto,
    method: 'post',
    path: () => '/invitations',
    auth: 'bearer',
    body: { email: 'null-invitee@example.com', role: 'MEMBER' }
  }
]

/** DTOs whose optional fields cannot carry a `null`, each with the reason. */
const EXEMPT: Record<string, string> = {
  MyWorkspacesQueryDto: 'a query string cannot carry null',
  OAuthCallbackQueryDto: 'a query string cannot carry null',
  OAuthInitiateQueryDto: 'a query string cannot carry null',
  WorkspaceAuditQueryDto: 'a query string cannot carry null',
  WorkspacePageQueryDto: 'a query string cannot carry null'
}

/** Every row a DTO is driven by, across the apps below. */
const ALL_ROWS = [...BASE_ROWS, ...WORKSPACE_ROWS]

/** Names of the properties a DTO declares optional or conditionally validated. */
function optionalFields(dto: new () => object): string[] {
  const metas = getMetadataStorage().getTargetValidationMetadatas(dto, '', false, false)
  return [
    ...new Set(
      metas.filter((meta) => meta.type === 'conditionalValidation').map((meta) => meta.propertyName)
    )
  ]
}

async function dtoClasses(): Promise<Map<string, new () => object>> {
  const found = new Map<string, new () => object>()
  for (const file of readdirSync(DTO_DIR)) {
    if (!file.endsWith('.dto.ts')) continue
    const mod = (await import(join(DTO_DIR, file))) as Record<string, unknown>
    for (const [name, value] of Object.entries(mod)) {
      if (typeof value === 'function' && name.endsWith('Dto')) {
        found.set(name, value as new () => object)
      }
    }
  }
  return found
}

describe('A null in an optional body field never fails the server (E2E)', () => {
  let classes: Map<string, new () => object>

  beforeAll(async () => {
    classes = await dtoClasses()
  })

  // Verifies the table is complete: every DTO that declares an optional field is either driven
  // below or named with the reason it cannot receive a null.
  it('covers every DTO that declares an optional field', () => {
    const withOptional = [...classes.entries()]
      .filter(([, dto]) => optionalFields(dto).length > 0)
      .map(([name]) => name)
    const covered = new Set([...ALL_ROWS.map((row) => row.dto.name), ...Object.keys(EXEMPT)])

    expect(withOptional.filter((name) => !covered.has(name)).sort()).toEqual([])
  })

  describe('over the dashboard and platform routes', () => {
    drive(BASE_ROWS, async () => {
      const boot = await bootstrapTestApp(
        { tokenDelivery: 'bearer', platform: { enabled: true } },
        {
          controllers: {
            auth: true,
            mfa: true,
            passwordReset: true,
            sessions: true,
            platform: true
          }
        }
      )
      return boot.app
    })
  })

  describe('over the workspace, account-deletion and invitation routes', () => {
    drive(WORKSPACE_ROWS, async () => {
      const repositories = memoryRepositories()
      const boot = await bootstrapTestApp(
        {
          tokenDelivery: 'bearer',
          invitations: { enabled: true, tokenTtlSeconds: 3_600 },
          oauth: {
            google: {
              clientId: 'web-client',
              clientSecret: 'web-secret',
              callbackUrl: 'https://app.example.com/auth/oauth/google/callback',
              idTokenAudiences: ['ios-client.apps.googleusercontent.com']
            }
          },
          workspaces: {
            enabled: true,
            roles: {
              hierarchy: { owner: ['editor', 'viewer'], editor: ['viewer'], viewer: [] },
              ownerRole: 'owner'
            }
          }
        },
        {
          controllers: {
            auth: true,
            accountDeletion: true,
            invitations: true,
            oauth: true,
            workspaces: true
          },
          extraModuleProviders: [
            // Declared after the harness's own repository, so this one is the one injected.
            { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: deletingRepository() },
            { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
            { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
          ]
        }
      )
      return boot.app
    })
  })
})

/** The row's body with `field` set to null, in the row's own DTO wherever that sits. */
function withNull(row: Row, field: string): Record<string, unknown> {
  if (row.nestedIn === undefined) return { ...row.body, [field]: null }
  const elements = row.body[row.nestedIn] as Record<string, unknown>[]
  return { ...row.body, [row.nestedIn]: [{ ...elements[0], [field]: null }] }
}

/**
 * Drives every row of a table against an app booted by `boot`: each optional field set to
 * `null`, then an empty object and an array in place of the body.
 *
 * Each case signs up its own account and workspace, so a case that deletes or changes either
 * cannot starve the next.
 */
function drive(rows: Row[], boot: () => Promise<INestApplication>): void {
  let app: INestApplication
  let sequence = 0

  beforeAll(async () => {
    app = await boot()
  })

  afterAll(async () => {
    await app?.close()
  })

  const cases = rows.flatMap((row) => [
    ...optionalFields(row.dto).map((field) => ({ row, field, what: `${field} null` })),
    { row, field: '', what: 'an empty object' },
    { row, field: '', what: 'an array' }
  ])

  async function signUp(): Promise<string> {
    sequence += 1
    const res = await request(app.getHttpServer())
      .post('/register')
      .send({ email: `null-${sequence}@example.com`, password: PASSWORD, name: 'Null' })
    return res.body.accessToken as string
  }

  // Verifies a null optional field, an empty object and an array in place of the body each answer
  // below 500. Accepting or refusing the null is each route's own contract.
  it.each(cases)('$row.method $row.dto.name with $what', async ({ row, field, what }) => {
    const token = row.auth === 'bearer' ? await signUp() : ''
    let workspaceId = ''
    if (row.auth === 'bearer' && row.path('x') !== row.path('y')) {
      const created = await request(app.getHttpServer())
        .post('/workspaces')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Acme' })
      workspaceId = (created.body as { id: string }).id
    }
    const sent: unknown =
      what === 'an array' ? [] : what === 'an empty object' ? {} : withNull(row, field)
    const req = request(app.getHttpServer())[row.method](row.path(workspaceId))
    if (row.auth === 'bearer') void req.set('Authorization', `Bearer ${token}`)

    const res = await req.send(sent as object)

    expect({ status: res.status < 500, code: res.body?.error?.code }).toMatchObject({
      status: true
    })
  })
}
