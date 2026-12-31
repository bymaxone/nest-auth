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
 * Each case names the status and error code it must answer with, and a row whose route refuses a
 * request before it reads the optional field supplies the state that lets it through: a null
 * that an earlier refusal answers for would pass here without ever reaching the service.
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
import { ChangeEmailDto } from '../../src/server/dto/change-email.dto'
import { ChangePasswordDto } from '../../src/server/dto/change-password.dto'
import { SetPasswordDto } from '../../src/server/dto/set-password.dto'
import { MfaSetupDto } from '../../src/server/dto/mfa-setup.dto'

import { CreateInvitationDto } from '../../src/server/dto/create-invitation.dto'
import { CancelAccountDeletionDto } from '../../src/server/dto/cancel-account-deletion.dto'
import { DeleteAccountDto, WorkspaceResolutionDto } from '../../src/server/dto/delete-account.dto'
import { OAuthIdTokenNonceDto } from '../../src/server/dto/oauth-id-token-nonce.dto'
import { OAuthIdTokenDto } from '../../src/server/dto/oauth-id-token.dto'
import { ScheduleWorkspaceDeletionDto } from '../../src/server/dto/schedule-workspace-deletion.dto'
import { TransferOwnershipDto } from '../../src/server/dto/transfer-ownership.dto'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import type { TenantScopedUserRef } from '../../src/server/interfaces/user-repository.interface'
import type { MockUserRepository } from './setup'
import { bootstrapTestApp, createMockEmailProvider, createMockUserRepository } from './setup'
import {
  createSigner,
  jwksResponse,
  signToken,
  validClaims
} from '../../src/server/__tests__/id-token-signer'
import type { MemoryRepositories } from './workspace-memory-repositories'
import { memoryRepositories } from './workspace-memory-repositories'

type Method = 'post' | 'patch'

/** A response status and, for an error, its `error.code`. */
type Outcome = readonly [status: number, code?: string]

/** What a row's `seed` can use. */
interface World {
  app: INestApplication
  workspaceId: string
  /** Signs up another account and returns its id. */
  signUp: () => Promise<{ token: string; id: string }>
  seedMember: MemoryRepositories['seedMember']
}

const VALIDATION: Outcome = [400, 'auth.validation']
const WRONG_PASSWORD: Outcome = [401, 'auth.invalid_credentials']
const DONE: Outcome = [204]
const ALREADY_SET: Outcome = [409, 'auth.password_already_set']
const RESET_TOKEN_INVALID: Outcome = [400, 'auth.password_reset_token_invalid']
const REFRESH_INVALID: Outcome = [401, 'auth.refresh_token_invalid']

/** An empty object and an array in place of a body, both refused by the DTO's own checks. */
const BAD_SHAPE: Record<string, Outcome> = { 'an empty object': VALIDATION, 'an array': VALIDATION }

/** A route that refuses a null `tenantId` unless the deployment resolves the tenant itself. */
const TENANT_REQUIRED: Record<string, Outcome> = { tenantId: VALIDATION, ...BAD_SHAPE }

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
  /**
   * The status and error code the route answers each case with, keyed by the optional field set
   * to null, `an empty object` or `an array`. A case with no entry fails, so a DTO that gains an
   * optional field has to say what the route does with a null in it.
   */
  expected: Record<string, Outcome>
  /**
   * Puts the state the route needs in place so the request reaches its service, and returns the
   * body fields that name it. Without this, a refusal that comes first answers for the null.
   */
  seed?: (world: World) => Promise<Record<string, unknown>>
  /** When set, the DTO is the element of this body array, and the null goes in its first one. */
  nestedIn?: string
}

/** Signs the Google id token a seeded sign-in presents; `fetch` answers the key lookup below. */
const signer = createSigner('census-key')
const GOOGLE_AUDIENCE = 'ios-client.apps.googleusercontent.com'

/** A Google id token that carries `nonce`, for an account the sign-in creates. */
function googleToken(nonce: string): string {
  return signToken(
    signer,
    validClaims('https://accounts.google.com', GOOGLE_AUDIENCE, {
      sub: 'census-sub',
      email: 'census-google@example.com',
      email_verified: true,
      name: 'Census',
      nonce
    })
  )
}

/** Asks the app for the server-issued nonce a token sign-in must carry. */
async function mintNonce(app: INestApplication): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/oauth/google/nonce')
    .send({ tenantId: TENANT })
  return (res.body as { nonce: string }).nonce
}

/** The tenant every census account belongs to. */
const TENANT = 'tenant-1'

const DTO_DIR = join(__dirname, '../../src/server/dto')

const BASE_ROWS: Row[] = [
  {
    dto: RegisterDto,
    method: 'post',
    path: () => '/register',
    auth: 'none',
    body: {
      tenantId: TENANT,
      email: 'null-register@example.com',
      password: 'SetupSecret123!',
      name: 'Null'
    },
    expected: TENANT_REQUIRED
  },
  {
    dto: LoginDto,
    method: 'post',
    path: () => '/login',
    auth: 'none',
    body: { tenantId: TENANT, email: 'null-login@example.com', password: 'SetupSecret123!' },
    expected: TENANT_REQUIRED
  },
  {
    dto: VerifyEmailDto,
    method: 'post',
    path: () => '/verify-email',
    auth: 'none',
    body: { tenantId: TENANT, email: 'null-verify@example.com', otp: '123456' },
    expected: TENANT_REQUIRED
  },
  {
    dto: ResendVerificationDto,
    method: 'post',
    path: () => '/resend-verification',
    auth: 'none',
    body: { tenantId: TENANT, email: 'null-resend@example.com' },
    expected: TENANT_REQUIRED
  },
  {
    dto: ForgotPasswordDto,
    method: 'post',
    path: () => '/password/forgot-password',
    auth: 'none',
    body: { tenantId: TENANT, email: 'null-forgot@example.com' },
    expected: TENANT_REQUIRED
  },
  {
    dto: ResetPasswordDto,
    method: 'post',
    path: () => '/password/reset-password',
    auth: 'none',
    body: {
      tenantId: TENANT,
      email: 'null-reset@example.com',
      newPassword: 'A-Much-Longer-Secret-1!',
      token: 'a'.repeat(64)
    },
    expected: {
      token: RESET_TOKEN_INVALID,
      otp: RESET_TOKEN_INVALID,
      verifiedToken: RESET_TOKEN_INVALID,
      ...TENANT_REQUIRED
    }
  },
  {
    dto: VerifyOtpDto,
    method: 'post',
    path: () => '/password/verify-otp',
    auth: 'none',
    body: { tenantId: TENANT, email: 'null-otp@example.com', otp: '123456' },
    expected: TENANT_REQUIRED
  },
  {
    dto: ResendOtpDto,
    method: 'post',
    path: () => '/password/resend-otp',
    auth: 'none',
    body: { tenantId: TENANT, email: 'null-resend-otp@example.com' },
    expected: TENANT_REQUIRED
  },
  {
    dto: MfaChallengeDto,
    method: 'post',
    path: () => '/mfa/challenge',
    auth: 'none',
    body: { mfaTempToken: 'a'.repeat(64), code: '123456' },
    expected: { mfaTempToken: [401, 'auth.mfa_temp_token_invalid'], ...BAD_SHAPE }
  },
  {
    dto: MfaChallengeDto,
    method: 'post',
    path: () => '/platform/mfa/challenge',
    auth: 'none',
    body: { mfaTempToken: 'a'.repeat(64), code: '123456' },
    expected: { mfaTempToken: [401, 'auth.mfa_temp_token_invalid'], ...BAD_SHAPE }
  },
  {
    dto: RefreshTokenBodyDto,
    method: 'post',
    path: () => '/refresh',
    auth: 'none',
    body: {},
    expected: {
      refreshToken: REFRESH_INVALID,
      'an empty object': REFRESH_INVALID,
      'an array': REFRESH_INVALID
    }
  },
  {
    dto: RefreshTokenBodyDto,
    method: 'post',
    path: () => '/logout',
    auth: 'bearer',
    body: {},
    expected: { refreshToken: DONE, 'an empty object': DONE, 'an array': DONE }
  },
  {
    dto: ChangePasswordDto,
    method: 'post',
    path: () => '/password/change',
    auth: 'bearer',
    body: { currentPassword: 'SetupSecret123!', newPassword: 'A-Much-Longer-Secret-1!' },
    expected: { refreshToken: DONE, ...BAD_SHAPE }
  },
  {
    // The registered account holds a password, so a body that passes validation is refused as
    // already set, before any re-proof.
    dto: SetPasswordDto,
    method: 'post',
    path: () => '/password/set',
    auth: 'bearer',
    body: { newPassword: 'A-Much-Longer-Secret-1!' },
    expected: { refreshToken: ALREADY_SET, ...BAD_SHAPE }
  },
  {
    // A null `currentPassword` is read as a missing one, which no account with a password passes.
    dto: ChangeEmailDto,
    method: 'post',
    path: () => '/email/change',
    auth: 'bearer',
    body: { newEmail: 'census-new@example.com' },
    expected: { currentPassword: WRONG_PASSWORD, ...BAD_SHAPE }
  },
  {
    dto: MfaSetupDto,
    method: 'post',
    path: () => '/mfa/setup',
    auth: 'bearer',
    body: {},
    expected: {
      password: WRONG_PASSWORD,
      'an empty object': WRONG_PASSWORD,
      'an array': VALIDATION
    }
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
    body: { password: PASSWORD },
    expected: {
      password: WRONG_PASSWORD,
      'an empty object': WRONG_PASSWORD,
      'an array': VALIDATION
    }
  },
  {
    dto: TransferOwnershipDto,
    method: 'post',
    path: (id) => `/workspaces/${id}/transfer-ownership`,
    auth: 'bearer',
    body: { userId: 'someone-else', password: PASSWORD },
    expected: { demoteSelfTo: DONE, password: WRONG_PASSWORD, ...BAD_SHAPE },
    seed: async ({ workspaceId, signUp, seedMember }) => {
      const member = await signUp()
      seedMember(workspaceId, member.id, 'editor')
      return { userId: member.id }
    }
  },
  {
    dto: DeleteAccountDto,
    method: 'post',
    path: () => '/account/delete',
    auth: 'bearer',
    body: { password: PASSWORD },
    expected: {
      password: WRONG_PASSWORD,
      workspaces: DONE,
      'an empty object': WRONG_PASSWORD,
      'an array': VALIDATION
    }
  },
  {
    dto: CancelAccountDeletionDto,
    method: 'post',
    path: () => '/account/delete/cancel',
    auth: 'none',
    body: { tenantId: TENANT, email: 'null-cancel@example.com', password: PASSWORD },
    expected: { ...TENANT_REQUIRED, mfaCode: WRONG_PASSWORD }
  },
  {
    dto: WorkspaceResolutionDto,
    method: 'post',
    path: () => '/account/delete',
    auth: 'bearer',
    body: { password: PASSWORD, workspaces: [{ workspaceId: 'a-workspace', action: 'delete' }] },
    expected: { toUserId: DONE, 'an empty object': WRONG_PASSWORD, 'an array': VALIDATION },
    nestedIn: 'workspaces'
  },
  {
    dto: OAuthIdTokenDto,
    method: 'post',
    path: () => '/oauth/google/token',
    auth: 'none',
    body: { idToken: 'header.payload.signature', tenantId: TENANT },
    expected: { nonce: [401, 'auth.oauth_failed'], name: [200], ...TENANT_REQUIRED },
    seed: async ({ app }) => {
      const nonce = await mintNonce(app)
      return { idToken: googleToken(nonce), nonce }
    }
  },
  {
    dto: OAuthIdTokenNonceDto,
    method: 'post',
    path: () => '/oauth/google/nonce',
    auth: 'none',
    body: { tenantId: TENANT },
    expected: TENANT_REQUIRED
  },
  {
    dto: CreateInvitationDto,
    method: 'post',
    path: () => '/invitations',
    auth: 'bearer',
    body: { email: 'null-invitee@example.com', role: 'MEMBER' },
    expected: { tenantName: DONE, ...BAD_SHAPE }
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

describe('A null in an optional body field is read by the service and answered as the route defines (E2E)', () => {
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
            platform: true,
            emailChange: true
          },
          extraModuleProviders: [
            {
              provide: BYMAX_AUTH_EMAIL_PROVIDER,
              useValue: Object.assign(createMockEmailProvider(), {
                async sendEmailChangeVerification(): Promise<void> {},
                async sendEmailChangedNotification(): Promise<void> {}
              })
            }
          ]
        }
      )
      return boot.app
    })
  })

  describe('over the workspace, account-deletion and invitation routes', () => {
    const repositories = memoryRepositories()

    beforeEach(() => {
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => jwksResponse([signer.jwk]))
    })

    afterEach(() => {
      jest.restoreAllMocks()
    })

    drive(
      WORKSPACE_ROWS,
      async () => {
        const boot = await bootstrapTestApp(
          {
            tokenDelivery: 'bearer',
            invitations: { enabled: true, tokenTtlSeconds: 3_600 },
            oauth: {
              google: {
                clientId: 'web-client',
                clientSecret: 'web-secret',
                callbackUrl: 'https://app.example.com/auth/oauth/google/callback',
                idTokenAudiences: [GOOGLE_AUDIENCE]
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
      },
      repositories.seedMember
    )
  })
})

/** The row's body with `field` set to null, in the row's own DTO wherever that sits. */
function withNull(row: Row, field: string): Record<string, unknown> {
  if (row.nestedIn === undefined) return { ...row.body, [field]: null }
  const elements = row.body[row.nestedIn] as Record<string, unknown>[]
  return { ...row.body, [row.nestedIn]: [{ ...elements[0], [field]: null }] }
}

/** One case of a row: a null in `field`, or, with no field, a body of the wrong shape. */
interface Case {
  row: Row
  field: string
  what: string
}

/** Every case a table of rows drives. */
function casesOf(rows: Row[]): Case[] {
  return rows.flatMap((row) => [
    ...optionalFields(row.dto).map((field) => ({ row, field, what: `${field} null` })),
    { row, field: '', what: 'an empty object' },
    { row, field: '', what: 'an array' }
  ])
}

/** The body a case sends, with the row's seeded fields in place. */
function bodyFor({ row, field, what }: Case, seeded: Record<string, unknown>): unknown {
  if (what === 'an array') return []
  if (what === 'an empty object') return {}
  return withNull({ ...row, body: { ...row.body, ...seeded } }, field)
}

/** Creates the workspace a route's path names, owned by the holder of `token`. */
async function createWorkspace(app: INestApplication, token: string): Promise<string> {
  const created = await request(app.getHttpServer())
    .post('/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'Acme' })
  return (created.body as { id: string }).id
}

/**
 * Drives every row of a table against an app booted by `boot`: each optional field set to
 * `null`, then an empty object and an array in place of the body.
 *
 * Each case signs up its own account and workspace, so a case that deletes or changes either
 * cannot starve the next.
 */
function drive(
  rows: Row[],
  boot: () => Promise<INestApplication>,
  seedMember: MemoryRepositories['seedMember'] = () => undefined
): void {
  let app: INestApplication
  let sequence = 0

  beforeAll(async () => {
    app = await boot()
  })

  afterAll(async () => {
    await app?.close()
  })

  async function signUp(): Promise<{ token: string; id: string }> {
    sequence += 1
    const res = await request(app.getHttpServer())
      .post('/register')
      .send({
        email: `null-${sequence}@example.com`,
        password: PASSWORD,
        name: 'Null',
        tenantId: TENANT
      })
    const body = res.body as { accessToken: string; user: { id: string } }
    return { token: body.accessToken, id: body.user.id }
  }

  // Verifies each case answers with the status and error code its row names. A row's `seed` puts
  // the state in place that lets the request pass every earlier refusal, so a null in an
  // optional field is read by the service rather than turned away before it.
  it.each(casesOf(rows))('$row.method $row.dto.name with $what', async (testCase) => {
    const { row, field, what } = testCase
    const token = row.auth === 'bearer' ? (await signUp()).token : ''
    const takesWorkspace = row.auth === 'bearer' && row.path('x') !== row.path('y')
    const workspaceId = takesWorkspace ? await createWorkspace(app, token) : ''
    const seeded = (await row.seed?.({ app, workspaceId, signUp, seedMember })) ?? {}
    const req = request(app.getHttpServer())[row.method](row.path(workspaceId))
    if (row.auth === 'bearer') void req.set('Authorization', `Bearer ${token}`)

    const res = await req.send(bodyFor(testCase, seeded) as object)

    const [status, code] =
      new Map(Object.entries(row.expected)).get(field === '' ? what : field) ?? []
    expect({ status: res.status, code: res.body?.error?.code }).toEqual({ status, code })
  })
}
