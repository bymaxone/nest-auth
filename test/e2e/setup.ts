/**
 * Shared E2E test setup helpers for @bymax-one/nest-auth.
 *
 * Provides in-memory implementations of every external dependency required by
 * the BymaxAuthModule (user repository, platform user repository, email provider,
 * Redis client) plus a `bootstrapTestApp` factory that compiles a NestJS
 * application instance ready to be exercised over HTTP via supertest.
 *
 * The helpers intentionally never touch the real network or any external service —
 * email sends are captured into an in-memory array and Redis operations are routed
 * through ioredis-mock.
 */

import { randomUUID } from 'node:crypto'

import type { INestApplication, NestApplicationOptions, Provider, Type } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { TestingModuleBuilder } from '@nestjs/testing'
import type { NextFunction, Request, Response } from 'express'
import IORedis from 'ioredis'
import RedisMock from 'ioredis-mock'
import type { Redis } from 'ioredis'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import type { AuthErrorCode } from '../../src/server/errors/auth-error-codes'
import { AUTH_ERROR_STATUS } from '../../src/server/errors/auth-error-codes'
import type { BymaxAuthModuleOptions } from '../../src/server/interfaces/auth-module-options.interface'
import type {
  IEmailProvider,
  InviteData,
  WorkspaceInviteData,
  SessionAlertInfo
} from '../../src/server/interfaces/email-provider.interface'
import type {
  AuthPlatformUser,
  IPlatformUserRepository,
  UpdatePlatformMfaData
} from '../../src/server/interfaces/platform-user-repository.interface'
import type {
  AuthUser,
  CreateUserData,
  CreateWithOAuthData,
  FindUserByEmailParams,
  FindUserByOAuthIdParams,
  IUserRepository,
  LinkOAuthParams,
  TenantScopedUserRef,
  UpdateEmailParams,
  UpdateEmailVerifiedParams,
  UpdateMfaParams,
  UpdatePasswordParams,
  UpdateStatusParams
} from '../../src/server/interfaces/user-repository.interface'
import { AuthExceptionFilter } from '../../src/server/filters/auth-exception.filter'
import { createAuthValidationPipe } from '../../src/server/pipes/auth-validation.pipe'
import { initAndListen } from '../support/init-and-listen'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * 32-character JWT secret with high entropy.
 *
 * Satisfies the `resolveOptions()` security gate (length >= 32, Shannon entropy
 * >= 3.5 bits/char). Reused across every E2E suite — no per-test rotation is
 * needed because tokens never leave the in-memory test process.
 */
export const JWT_SECRET = 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B'

/**
 * 32-byte AES-256-GCM encryption key encoded in base64.
 *
 * Required when MFA is configured. The decoded length is exactly 32 bytes,
 * which is the only length accepted by `validateMfaEncryptionKey()`.
 */
export const MFA_ENCRYPTION_KEY = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE='

// ---------------------------------------------------------------------------
// In-memory repositories
// ---------------------------------------------------------------------------

/**
 * The compare-and-set of the port: stores the hash only while none is stored, and says whether it did.
 * One synchronous step, so two concurrent callers cannot both see an absent hash.
 */
function compareAndSetPassword(users: Map<string, AuthUser>) {
  return async ({ id, tenantId, passwordHash }: UpdatePasswordParams): Promise<boolean> => {
    const user = users.get(id)
    if (!user || user.tenantId !== tenantId || user.passwordHash) return false
    users.set(id, { ...user, passwordHash })
    return true
  }
}

/**
 * In-memory mock for {@link IUserRepository}.
 *
 * Stores users in a Map keyed by `id` and maintains a secondary Map of
 * `tenantId|email` to `id` for fast lookup by email. Returned object exposes
 * the underlying maps and a deterministic id counter so that tests can assert
 * persisted state directly.
 */
export interface MockUserRepository extends IUserRepository {
  /** Direct access to the in-memory user map for assertions. */
  readonly users: Map<string, AuthUser>
  /** Tenant-scoped mutation shared by the mutators; see its implementation for why. */
  scoped(id: string, tenantId: string, mutate: (user: AuthUser) => AuthUser): void
}

/**
 * Builds a fresh {@link MockUserRepository} backed by `Map`-based storage.
 *
 * Each call returns an independent instance — tests must not share repos across
 * suites unless intentional.
 */
export function createMockUserRepository(): MockUserRepository {
  const users = new Map<string, AuthUser>()
  const emailIndex = new Map<string, string>()
  let nextId = 1

  const emailKey = (email: string, tenantId: string): string => `${tenantId}|${email.toLowerCase()}`

  const repo: MockUserRepository = {
    users,

    async findById({ id, tenantId }: TenantScopedUserRef): Promise<AuthUser | null> {
      const user = users.get(id) ?? null
      // Both halves of the key. This is the port's own MUST, implemented rather than assumed:
      // the e2e flows run against this repository, so a route that dropped the tenant would
      // resolve nothing here instead of quietly answering with another tenant's row.
      if (!user || user.tenantId !== tenantId) return null
      return user
    },

    /**
     * Applies a mutation to a row, but only within its own tenant.
     *
     * Every mutator below goes through here so the scoping rule is written once. A store that
     * matched on the id alone would let each of them write across tenants, and no e2e flow would
     * notice — the id it passes is the right one, just possibly for the wrong tenant's row.
     *
     * @param id - The account to mutate.
     * @param tenantId - The tenant it must belong to.
     * @param mutate - Produces the replacement row.
     */
    scoped(id: string, tenantId: string, mutate: (user: AuthUser) => AuthUser): void {
      const user = users.get(id)
      if (!user || user.tenantId !== tenantId) return
      users.set(id, mutate(user))
    },

    async findByEmail({ email, tenantId }: FindUserByEmailParams): Promise<AuthUser | null> {
      const id = emailIndex.get(emailKey(email, tenantId))
      return id ? (users.get(id) ?? null) : null
    },

    async create(data: CreateUserData): Promise<AuthUser> {
      // A database refuses a second row for one address in one tenant; so does this repository.
      if (emailIndex.has(emailKey(data.email, data.tenantId))) throw new Error('unique violation')
      const id = `user-${nextId++}`
      const user: AuthUser = {
        id,
        email: data.email,
        name: data.name,
        passwordHash: data.passwordHash,
        role: data.role ?? 'MEMBER',
        status: data.status ?? 'active',
        tenantId: data.tenantId,
        emailVerified: data.emailVerified ?? false,
        mfaEnabled: false,
        lastLoginAt: null,
        createdAt: new Date()
      }
      users.set(id, user)
      emailIndex.set(emailKey(data.email, data.tenantId), id)
      return user
    },

    async updatePassword({ id, tenantId, passwordHash }: UpdatePasswordParams): Promise<void> {
      repo.scoped(id, tenantId, (user) => ({ ...user, passwordHash }))
    },

    async updateMfa({ id, tenantId, data }: UpdateMfaParams): Promise<void> {
      const user = users.get(id)
      if (!user || user.tenantId !== tenantId) return
      // Strip the existing optional fields first, then re-add only when present —
      // exactOptionalPropertyTypes forbids assigning `undefined` to optional fields.
      const { mfaSecret: _s, mfaRecoveryCodes: _r, ...rest } = user
      const next: AuthUser = {
        ...rest,
        mfaEnabled: data.mfaEnabled,
        ...(data.mfaSecret !== null ? { mfaSecret: data.mfaSecret } : {}),
        ...(data.mfaRecoveryCodes !== null ? { mfaRecoveryCodes: data.mfaRecoveryCodes } : {})
      }
      users.set(id, next)
    },

    async updateLastLogin({ id, tenantId }: TenantScopedUserRef): Promise<void> {
      repo.scoped(id, tenantId, (user) => ({ ...user, lastLoginAt: new Date() }))
    },

    async updateStatus({ id, tenantId, status }: UpdateStatusParams): Promise<void> {
      repo.scoped(id, tenantId, (user) => ({ ...user, status }))
    },

    async updateEmailVerified({
      id,
      tenantId,
      verified
    }: UpdateEmailVerifiedParams): Promise<void> {
      repo.scoped(id, tenantId, (user) => ({ ...user, emailVerified: verified }))
    },

    async updateEmail({ id, tenantId, email }: UpdateEmailParams): Promise<void> {
      const user = users.get(id)
      if (user?.tenantId !== tenantId) return
      // The address is proven before this runs, so the account stays verified across the
      // change — a store that cleared the flag here would sign the user out of a state they
      // had just proved.
      if (!user) return

      users.set(id, { ...user, email })

      // Move the lookup index with the row. A real repository gets this from the unique index
      // on the column; this one keeps a second Map, and leaving it behind is not a harmless
      // shortcut — the account would sign in under its OLD address and be unreachable under the
      // new one, which is the opposite of what the flow just did. Found by driving the
      // address-change flow over HTTP: every unit test of `updateEmail` passed, because none of
      // them looked the account up again afterwards.
      emailIndex.delete(emailKey(user.email, user.tenantId))
      emailIndex.set(emailKey(email, user.tenantId), id)
    },

    async findByOAuthId({
      provider,
      providerId,
      tenantId
    }: FindUserByOAuthIdParams): Promise<AuthUser | null> {
      for (const user of users.values()) {
        if (
          user.tenantId === tenantId &&
          user.oauthProvider === provider &&
          user.oauthProviderId === providerId
        ) {
          return user
        }
      }
      return null
    },

    async linkOAuth({ id, tenantId, provider, providerId }: LinkOAuthParams): Promise<void> {
      const user = users.get(id)
      if (user && user.tenantId === tenantId) {
        users.set(id, {
          ...user,
          oauthProvider: provider,
          oauthProviderId: providerId
        })
      }
    },

    async createWithOAuth(data: CreateWithOAuthData): Promise<AuthUser> {
      const id = `user-${nextId++}`
      const user: AuthUser = {
        id,
        email: data.email,
        name: data.name,
        passwordHash: null,
        role: data.role ?? 'MEMBER',
        status: data.status ?? 'active',
        tenantId: data.tenantId,
        emailVerified: data.emailVerified ?? false,
        mfaEnabled: false,
        oauthProvider: data.oauthProvider,
        oauthProviderId: data.oauthProviderId,
        lastLoginAt: null,
        createdAt: new Date()
      }
      users.set(id, user)
      emailIndex.set(emailKey(data.email, data.tenantId), id)
      return user
    }
  }

  return Object.assign(repo, { setPasswordIfAbsent: compareAndSetPassword(users) })
}

/**
 * In-memory mock for {@link IPlatformUserRepository}.
 */
export interface MockPlatformUserRepository extends IPlatformUserRepository {
  /** Direct access to the in-memory platform user map for assertions. */
  readonly users: Map<string, AuthPlatformUser>
  /**
   * Seeds a platform user into the in-memory store and updates the internal
   * email→id index so `findByEmail` resolves the row. Used by e2e specs that
   * need a pre-existing platform admin without going through a public create
   * endpoint (the lib does not ship one — platform admins are provisioned by
   * the host application out-of-band).
   */
  seed(user: AuthPlatformUser): void
}

/**
 * Builds a fresh {@link MockPlatformUserRepository} backed by `Map` storage.
 */
export function createMockPlatformUserRepository(): MockPlatformUserRepository {
  const users = new Map<string, AuthPlatformUser>()
  const emailIndex = new Map<string, string>()

  const repo: MockPlatformUserRepository = {
    users,

    seed(user: AuthPlatformUser): void {
      users.set(user.id, user)
      emailIndex.set(user.email.toLowerCase(), user.id)
    },

    async findById(id: string): Promise<AuthPlatformUser | null> {
      return users.get(id) ?? null
    },

    async findByEmail(email: string): Promise<AuthPlatformUser | null> {
      const id = emailIndex.get(email.toLowerCase())
      return id ? (users.get(id) ?? null) : null
    },

    async updateLastLogin(id: string): Promise<void> {
      const user = users.get(id)
      if (user) users.set(id, { ...user, lastLoginAt: new Date(), updatedAt: new Date() })
    },

    async updateMfa(id: string, data: UpdatePlatformMfaData): Promise<void> {
      const user = users.get(id)
      if (!user) return
      // Strip the existing optional fields first, then re-add only when present —
      // exactOptionalPropertyTypes forbids assigning `undefined` to optional fields.
      const { mfaSecret: _s, mfaRecoveryCodes: _r, ...rest } = user
      const next: AuthPlatformUser = {
        ...rest,
        mfaEnabled: data.mfaEnabled,
        ...(data.mfaSecret !== null ? { mfaSecret: data.mfaSecret } : {}),
        ...(data.mfaRecoveryCodes !== null ? { mfaRecoveryCodes: data.mfaRecoveryCodes } : {}),
        updatedAt: new Date()
      }
      users.set(id, next)
    },

    async updatePassword(id: string, passwordHash: string): Promise<void> {
      const user = users.get(id)
      if (user) users.set(id, { ...user, passwordHash, updatedAt: new Date() })
    },

    async updateStatus(id: string, status: string): Promise<void> {
      const user = users.get(id)
      if (user) users.set(id, { ...user, status, updatedAt: new Date() })
    }
  }

  return repo
}

// ---------------------------------------------------------------------------
// Email provider mock
// ---------------------------------------------------------------------------

/**
 * Captured email payload — covers every method on {@link IEmailProvider}.
 */
export interface CapturedEmail {
  to: string
  subject: string
  html: string
}

/**
 * In-memory mock for {@link IEmailProvider}.
 *
 * Every send method captures a `CapturedEmail` entry into `sentEmails` so tests
 * can assert delivery without touching a real mailer. The `send` jest.fn() is a
 * single fan-in spy that fires for every method — useful for verifying that
 * any email was sent at all.
 */
export interface MockEmailProvider extends IEmailProvider {
  readonly send: jest.Mock
  readonly sentEmails: CapturedEmail[]
}

/**
 * The captured message of a workspace invitation. The token is in the body because a workspace
 * test has to redeem or preview it.
 */
function workspaceInvitationMail(email: string, data: WorkspaceInviteData): CapturedEmail {
  return {
    to: email,
    subject: `Invitation to ${data.workspaceName}`,
    html: `<p>${data.accountExists ? 'signin' : 'signup'} ${data.role} ${data.inviteToken}</p>`
  }
}

/**
 * Builds a fresh {@link MockEmailProvider}.
 */
export function createMockEmailProvider(): MockEmailProvider {
  const sentEmails: CapturedEmail[] = []
  const send = jest.fn((email: CapturedEmail): void => {
    sentEmails.push(email)
  })

  const provider: MockEmailProvider = {
    send,
    sentEmails,

    async sendPasswordResetToken(_tenantId: string, email: string, _token: string): Promise<void> {
      send({ to: email, subject: 'Password reset', html: '<p>token</p>' })
    },

    async sendPasswordResetOtp(_tenantId: string, email: string, _otp: string): Promise<void> {
      send({ to: email, subject: 'Password reset OTP', html: '<p>otp</p>' })
    },

    async sendEmailVerificationOtp(_tenantId: string, email: string, _otp: string): Promise<void> {
      send({ to: email, subject: 'Verify your email', html: '<p>otp</p>' })
    },

    async sendMfaEnabledNotification(_tenantId: string, email: string): Promise<void> {
      send({ to: email, subject: 'MFA enabled', html: '<p>enabled</p>' })
    },

    async sendMfaDisabledNotification(_tenantId: string, email: string): Promise<void> {
      send({ to: email, subject: 'MFA disabled', html: '<p>disabled</p>' })
    },

    async sendNewSessionAlert(
      _tenantId: string,
      email: string,
      _sessionInfo: SessionAlertInfo
    ): Promise<void> {
      send({ to: email, subject: 'New session', html: '<p>session</p>' })
    },

    async sendInvitation(_tenantId: string, email: string, _data: InviteData): Promise<void> {
      send({ to: email, subject: 'Invitation', html: '<p>invite</p>' })
    },

    async sendWorkspaceInvitation(_t: string, to: string, d: WorkspaceInviteData): Promise<void> {
      send(workspaceInvitationMail(to, d))
    }
  }

  return provider
}

// ---------------------------------------------------------------------------
// Redis mock
// ---------------------------------------------------------------------------

/**
 * Monotonic port used to isolate each ioredis-mock keyspace.
 *
 * `ioredis-mock` keys its in-memory store by connection, so every bare
 * `new RedisMock()` in a worker shares ONE keyspace. The merged unit+E2E run
 * (`test:cov:all`) spreads E2E files across parallel workers, and which files
 * co-locate in a worker shifts with the file set — so two suites that both mint
 * `user-1` in `tenant-1` (the in-memory repo restarts its id counter per
 * bootstrap) would silently collide on the MFA subject-derived keys: a lockout
 * counter one suite fills rejects the next suite's disable. Handing every
 * instance a distinct port gives each bootstrap its own keyspace — the
 * isolation the repo and email mocks already provide.
 */
let nextMockRedisPort = 6400

/**
 * Builds a fresh ioredis-mock instance, keyspace-isolated from every other, typed
 * as the upstream `Redis` interface.
 *
 * The cast is safe — `ioredis-mock` is a drop-in replacement for `ioredis` and
 * implements every command surface used by the @bymax-one/nest-auth services.
 */
export function createMockRedis(): Redis {
  return new RedisMock({ port: nextMockRedisPort++ }) as unknown as Redis
}

/**
 * The address of a real Redis server, set by the real-Redis jest run (`pnpm test:e2e:redis`)
 * and absent in every other run.
 */
const REAL_REDIS_URL = process.env['BYMAX_E2E_REDIS_URL']

/** Whether this run drives the suites against a real Redis instead of the in-memory mock. */
export const usesRealRedis = REAL_REDIS_URL !== undefined && REAL_REDIS_URL.length > 0

/**
 * A key namespace no other bootstrap in this run shares, or `undefined` against the mock.
 *
 * A real server has one keyspace for every worker and every bootstrap, where each mock instance
 * brings its own. The library prefixes every key it writes, scripts included, with the module's
 * `redisNamespace`, so a distinct namespace per bootstrap isolates the suites without flushing a
 * database another worker is using. The name is random, not a counter: Jest gives every test file
 * a fresh module registry, so a counter restarts at each file and two files that run in one worker
 * would share a namespace on the same server.
 */
export function realRedisNamespace(): string | undefined {
  if (!usesRealRedis) return undefined
  return `e2e-${randomUUID()}`
}

/**
 * The Redis client a bootstrap injects: a connection to the real server under
 * `BYMAX_E2E_REDIS_URL`, or a fresh mock when that variable is unset.
 */
export function createRedis(): Redis {
  return usesRealRedis ? new IORedis(REAL_REDIS_URL as string) : createMockRedis()
}

// ---------------------------------------------------------------------------
// Test app bootstrap
// ---------------------------------------------------------------------------

/**
 * Applies the cookie-parser shim and the library's exception filter.
 */
export function applyTestMiddleware(app: INestApplication, withCookieParser = true): void {
  if (!withCookieParser) {
    // Only the exception filter. The cookie shim below is what a host mounts, not what this
    // library ships, so a deployment without one is the state every cookie reader must survive.
    app.useGlobalFilters(new AuthExceptionFilter())
    return
  }

  // Minimal cookie-parser shim. The library expects `req.cookies` to be
  // populated (TokenDeliveryService.readCookie() reads from it directly), but
  // NestJS does not bundle a cookie parser. Adding this here lets cookie-mode
  // E2E tests forward Set-Cookie headers back to the server without dragging in
  // the `cookie-parser` peer dependency for unit-test infrastructure.
  app.use((req: Request, _res: Response, next: NextFunction): void => {
    const header = req.headers['cookie']
    if (typeof header !== 'string' || header.length === 0) {
      ;(req as Request & { cookies: Record<string, string> }).cookies = {}
      next()
      return
    }
    // Null-prototype: the key comes from a `Set-Cookie` header, so a cookie literally named
    // `__proto__` would otherwise write through to `Object.prototype` and poison every plain
    // object in the process. Nothing here is attacker-reachable — this harness parses headers
    // the suite itself produced, and `test/` is not in the package's `files` — but a cookie
    // parser that can be made to write to a prototype is the wrong thing to keep as the
    // reference implementation in an auth library's own test setup.
    const entries = new Map<string, string>()
    for (const part of header.split(';')) {
      const eq = part.indexOf('=')
      if (eq < 0) continue
      const name = part.slice(0, eq).trim()
      const value = part.slice(eq + 1).trim()
      if (name.length > 0) entries.set(name, decodeURIComponent(value))
    }
    // A `Map` holds every name as data, then `fromEntries` defines each as an own property, so a
    // cookie named `__proto__` is stored and never reaches the prototype.
    const jar: Record<string, string> = Object.setPrototypeOf(Object.fromEntries(entries), null)
    ;(req as Request & { cookies: Record<string, string> }).cookies = jar
    next()
  })

  // The library's exception filter, which a host is told to register (`AuthExceptionFilter`'s own
  // JSDoc shows `app.useGlobalFilters(new AuthExceptionFilter())`).
  //
  // It was absent, and the absence was invisible: three specs carried comments crediting the
  // filter for the envelope they assert, while e2e-only coverage of `src/server/filters` sat at
  // **0%**. Those envelopes came from Nest's default `HttpException` serialization — an
  // `AuthException`'s response body IS the envelope, so it renders identically with or without
  // the filter. The comments described a mechanism that was not running, and the assertions could
  // not tell the difference.
  //
  // What only the filter does is the part nothing exercised: giving a NON-`AuthException` failure
  // the same envelope. Registered here so the suite measures the deployment the library documents.
  app.useGlobalFilters(new AuthExceptionFilter())

  // NO global pipe — each auth controller's own `@UsePipes(createAuthValidationPipe())` runs.
}

/**
 * Compiled bootstrap result returned by {@link bootstrapTestApp}.
 *
 * Tests can inspect the in-memory repositories, captured emails, and Redis
 * client directly — no need to reach into module internals.
 */
export interface BootstrappedTestApp {
  app: INestApplication
  repo: MockUserRepository
  platformRepo: MockPlatformUserRepository
  email: MockEmailProvider
  redis: Redis
  options: BymaxAuthModuleOptions
}

/** Extra options for {@link bootstrapTestApp} beyond the standard option overrides. */
export interface ExtraBootstrapOptions {
  /** Controller registration overrides passed to `BymaxAuthModule.registerAsync()`. */
  controllers?: BymaxAuthModuleOptions['controllers']
  /** Additional providers merged into `registerAsync.extraProviders`. */
  extraModuleProviders?: Provider[]
  /**
   * Controllers the HOST declares, alongside the ones the library registers.
   *
   * These are declared in the test module rather than inside `BymaxAuthModule`, which is what
   * makes them a consumer's controllers rather than more of the library's: a guard they apply
   * with `@UseGuards(...)` is instantiated in THIS module's injector, so it resolves only what
   * `BymaxAuthModule` actually exports. That is the property under test for the guards this
   * library exports but never mounts — a guard whose dependencies are internal cannot be applied
   * by a consumer at all, and nothing inside the library would ever notice.
   */
  hostControllers?: Type<unknown>[]
  /** Modules the host imports beside `BymaxAuthModule`. */
  hostImports?: NonNullable<Parameters<typeof Test.createTestingModule>[0]['imports']>
  /** Options of `createNestApplication`, such as a host that mounts its own body parser. */
  applicationOptions?: NestApplicationOptions
  /** Providers the host declares beside {@link ExtraBootstrapOptions.hostControllers}. */
  hostProviders?: Provider[]
  /** Optional callback to mutate the `TestingModuleBuilder` before compile (e.g. for `.overrideProvider()`). */
  mutateBuilder?: (builder: TestingModuleBuilder) => TestingModuleBuilder
  /**
   * Runs against the application after it is created and BEFORE `init()`.
   *
   * For the choices a host has to make in that window, which is not a detail of this harness but
   * of Nest: `useWebSocketAdapter` is the one here — an adapter installed after `init()` serves
   * requests but leaves the framework's own bookkeeping behind it, and the application then
   * throws on shutdown rather than at the point of the mistake.
   */
  beforeInit?: (app: INestApplication) => void
  /**
   * Skips the cookie-parser shim, modelling a host that never mounted one.
   *
   * A supported deployment rather than a broken one: `cookie-parser` is the consumer's to mount
   * and this library takes no dependency on it, so a bearer-only host reaches every
   * cookie-reading path with `req.cookies` **undefined**. Every such reader here treats that as
   * "no cookie" — and one that assumed the object exists would throw instead, turning an
   * ordinary configuration into a 500 on a route that has nothing to do with cookies.
   */
  withoutCookieParser?: boolean
  /** Leaves the application not listening; see `initAndListen`. Defaults to listening. */
  listen?: boolean
}

/**
 * Compiles a NestJS application bootstrapping the full BymaxAuthModule with
 * sensible E2E defaults: bearer + cookie token delivery, MFA enabled, sessions
 * enabled, every controller registered, and email verification disabled so
 * registration immediately yields tokens.
 *
 * @param overrides - Partial overrides applied to the resolved options. Any
 *   field present here replaces the default — top-level groups are spread, not
 *   deep-merged, so callers must include every sub-field they care about within
 *   a group they override.
 */
export async function bootstrapTestApp(
  overrides: Partial<BymaxAuthModuleOptions> = {},
  extra: ExtraBootstrapOptions = {}
): Promise<BootstrappedTestApp> {
  const repo = createMockUserRepository()
  const platformRepo = createMockPlatformUserRepository()
  const email = createMockEmailProvider()
  const redis = createRedis()
  const namespace = realRedisNamespace()

  const baseOptions: BymaxAuthModuleOptions = {
    jwt: { secret: JWT_SECRET },
    roles: {
      hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] },
      platformHierarchy: { SUPER_ADMIN: [] }
    },
    ...(namespace === undefined ? {} : { redisNamespace: namespace }),
    tokenDelivery: 'bearer',
    emailVerification: { required: false },
    sessions: { enabled: true },
    mfa: { encryptionKey: MFA_ENCRYPTION_KEY, issuer: 'TestApp' },
    // Declared, because the library no longer sniffs NODE_ENV and defaults to production: the
    // scenarios here serve over plain HTTP and configure `http://` OAuth callbacks, both of
    // which production rightly refuses. Saying so is the point — the escape hatch is a
    // statement the host makes, not an inference the library draws.
    environment: 'test',
    secureCookies: false,
    // The per-IP limiter is off for the shared bootstrap: every scenario here drives many
    // requests from one address on purpose, and a 429 would mask what the scenario is
    // actually asserting. `rate-limit.e2e-spec.ts` turns it on and tests it directly.
    rateLimit: { enabled: false }
  }

  const options: BymaxAuthModuleOptions = { ...baseOptions, ...overrides }
  let builder = Test.createTestingModule({
    controllers: extra.hostControllers ?? [],
    providers: extra.hostProviders ?? [],
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => options,
        controllers: extra.controllers ?? {
          auth: true,
          mfa: true,
          passwordReset: true,
          sessions: true
        },
        extraProviders: [
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
          { provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY, useValue: platformRepo },
          { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: email },
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: redis },
          ...(extra.extraModuleProviders ?? [])
        ]
      }),
      ...(extra.hostImports ?? [])
    ]
  })
  if (extra.mutateBuilder) {
    builder = extra.mutateBuilder(builder)
  }
  const moduleRef = await builder
    .setLogger({
      log: () => undefined,
      error: () => undefined,
      warn: () => undefined,
      debug: () => undefined,
      verbose: () => undefined
    })
    .compile()

  const app = moduleRef.createNestApplication(extra.applicationOptions ?? {})
  applyTestMiddleware(app, extra.withoutCookieParser !== true)
  extra.beforeInit?.(app)
  await (extra.listen === false ? app.init() : initAndListen(app))
  if (usesRealRedis) {
    // A mock holds no connection; a real client does, and the suite that closed the app owns it.
    const close = app.close.bind(app)
    app.close = async (): Promise<void> => {
      await close()
      redis.disconnect()
    }
  }

  return { app, repo, platformRepo, email, redis, options }
}

/**
 * Asserts a response carries the library's error envelope for `code`, at the EXACT HTTP status
 * the shared wire contract declares for that code.
 *
 * Replaces the `status >= 400 && status < 500` pattern these suites used to assert. That range
 * is why thirteen wrong statuses survived the e2e suite: 401 where the contract says 404 is
 * still a 4xx, so the check was satisfied by the right answer and the wrong one alike. The same
 * goes for the negated form (`not.toBe(401)`), which accepts everything but one point and reads
 * like a deliberate assertion about a specific status.
 *
 * Pinning the `(code, status)` pair against `AUTH_ERROR_STATUS` — which `conformance.spec.ts`
 * binds to `conformance/wire-contract.json`, which rust-auth asserts against too — is what makes
 * these wire tests rather than smoke tests.
 */
export function expectAuthError(res: { status: number; body: unknown }, code: AuthErrorCode): void {
  const body = res.body as { error?: { code?: string } }
  expect(body.error?.code).toBe(code)
  expect(res.status).toBe(AUTH_ERROR_STATUS[code])
}

/**
 * The instant the frozen clock reads: the last millisecond of a 30-second TOTP window.
 *
 * Chosen for being the worst case for any spec that spends codes from adjacent windows: a real
 * clock reaches this instant once in thirty seconds and crosses into the next window a
 * millisecond later, which is exactly the boundary a time-dependent spec fails on.
 */
export const FROZEN_CLOCK_MS = Date.UTC(2026, 5, 1, 12, 0, 29, 999)

/** Everything a fake-timers install may replace except `Date`. */
const TIMERS_LEFT_REAL = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout'
] as const

/**
 * Freezes `Date` for the in-process server and the spec alike, and nothing else.
 *
 * A spec that derives a TOTP code from one clock reading and has the server verify it against a
 * later one is exposed to the 30-second window boundary between the two: the window it reached
 * for may be the one an earlier step already spent. With `Date` frozen both readings are the same
 * instant, so no window can move under the spec. Timers stay real, so the HTTP stack and the
 * store behave as they do outside the suite. Pair it with {@link restoreClock}.
 *
 * @param at - The instant to freeze at; the last millisecond of a TOTP window by default.
 */
export function freezeClock(at: number = FROZEN_CLOCK_MS): void {
  jest.useFakeTimers({ now: at, doNotFake: [...TIMERS_LEFT_REAL] })
}

/** Gives the suite its real clock back. */
export function restoreClock(): void {
  jest.useRealTimers()
}
