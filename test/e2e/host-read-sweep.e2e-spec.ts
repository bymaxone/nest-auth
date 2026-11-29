/**
 * The Nth-operation sweep over what the library reads from the host.
 *
 * A host object (the options, a record a repository returns) can throw from any read: a getter, a Proxy, a
 * revoked handle. Wrap the object so that the Nth trap throws a sentinel, run the call, and raise N until a run
 * never reaches trap N. Every N must end the way the library's contract says a failed host read ends: in a library
 * error that carries the host's error as its `cause`, with none of the host's text in the message.
 *
 * A host error that escapes unwrapped reaches the HTTP filter or a log as the host wrote it, and a code path that
 * reads a field in an unexpected order is found by the sweep where no hand-written case would look.
 *
 * @layer Test
 */
import { types } from 'node:util'

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import { AUTH_ERROR_CODES } from '../../src/server/errors/auth-error-codes'
import { AuthException } from '../../src/server/errors/auth-exception'
import { resolveOptions } from '../../src/server/config/resolved-options'
import { AuthRedisService } from '../../src/server/redis/auth-redis.service'
import { WorkspaceAccessService } from '../../src/server/services/workspace-access.service'
import { guardRepository } from '../../src/server/utils/host-read'
import {
  MEMBERSHIP_REPOSITORY_CONTRACT,
  WORKSPACE_REPOSITORY_CONTRACT
} from '../../src/server/utils/repository-contracts'
import { PasswordService } from '../../src/server/services/password.service'
import { ApiKeyService } from '../../src/server/services/api-key.service'
import { ApiKeyVerifierService } from '../../src/server/services/api-key-verifier.service'
import { AuthService } from '../../src/server/services/auth.service'
import { MemoryApiKeyRepository } from '../../src/server/services/__tests__/api-key-fixtures'
import { PlatformAuthService } from '../../src/server/services/platform-auth.service'
import {
  bootstrapTestApp,
  createMockRedis,
  createMockUserRepository,
  createRedis,
  realRedisNamespace,
  JWT_SECRET,
  MFA_ENCRYPTION_KEY
} from './setup'

/** The error a host read throws; its text must never reach the library's error. */
class HostFault extends Error {
  constructor() {
    super('host-fault-text-that-must-not-leak')
  }
}

/** Counts the traps a run reaches and throws the fault at the one numbered `at`, while `on`. */
interface Trap {
  n: number
  at: number
  on: boolean
}

/** Wraps an object and everything reachable from it by reads, so that each read is a numbered trap. */
function trapped<T>(target: T, trap: Trap, fault: HostFault): T {
  if (target === null || typeof target !== 'object') return target
  const tick = (): void => {
    if (!trap.on) return
    trap.n += 1
    if (trap.n === trap.at) throw fault
  }
  return new Proxy(target as object, {
    get(object, key, receiver) {
      tick()
      const value: unknown = Reflect.get(object, key, receiver)
      // A method of a date only runs on the date itself, so it is bound to it: a Proxy of a date answers `getTime`.
      if (typeof value === 'function') return types.isDate(object) ? value.bind(object) : value
      return trapped(value, trap, fault)
    },
    has(object, key) {
      tick()
      return Reflect.has(object, key)
    },
    ownKeys(object) {
      tick()
      return Reflect.ownKeys(object)
    },
    getOwnPropertyDescriptor(object, key) {
      tick()
      return Reflect.getOwnPropertyDescriptor(object, key)
    }
  }) as T
}

/** What one run of the sweep ended in, for every N it reached. */
interface Outcome {
  ops: number
  failures: string[]
}

/**
 * Runs `run` once per N and returns how many traps the call reaches and which N ended wrongly.
 *
 * @param build - Prepares one run; the traps are armed only for `run`.
 * @param run - The call under test.
 * @param ends - Whether an error is the library's wrapping of the fault.
 */
async function sweep<C>(
  build: (trap: Trap, fault: HostFault) => Promise<C>,
  run: (context: C) => Promise<unknown>,
  ends: (error: unknown, fault: HostFault) => boolean,
  max = 400
): Promise<Outcome> {
  const failures: string[] = []
  for (let at = 1; at <= max; at += 1) {
    const fault = new HostFault()
    const trap: Trap = { n: 0, at, on: false }
    const context = await build(trap, fault)
    trap.on = true
    let error: unknown
    try {
      await run(context)
    } catch (caught) {
      error = caught
    }
    trap.on = false
    if (trap.n < at) {
      // The run that never reached trap N is the run without a fault: it has to succeed, or the sweep stopped at an
      // error of its own and never read what comes after it.
      if (error !== undefined) failures.push(`${at}: the run without a fault failed`)
      return { ops: trap.n, failures }
    }
    if (error === undefined) {
      failures.push(`${at}: swallowed`)
      continue
    }
    if (!ends(error, fault))
      failures.push(`${at}: ${error instanceof Error ? error.constructor.name : typeof error}`)
  }
  throw new Error('the sweep did not end within its bound')
}

const BASE_OPTIONS = (): Record<string, unknown> => ({
  jwt: { secret: JWT_SECRET },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] }, platformHierarchy: { SUPER_ADMIN: [] } },
  tokenDelivery: 'bearer',
  emailVerification: { required: false },
  sessions: { enabled: true },
  mfa: { encryptionKey: MFA_ENCRYPTION_KEY, issuer: 'T' },
  environment: 'test',
  secureCookies: false,
  rateLimit: { enabled: false },
  passwordReset: { method: 'token' },
  bruteForce: { maxAttempts: 5, windowSeconds: 900 },
  cookies: { sameSite: 'lax', trustedOrigins: ['https://a.example'] },
  password: { minLength: 12, blocklist: ['x'] },
  oauth: {}
})

/** A library error that carries the fault and none of its text. */
const wrapsFault = (error: unknown, fault: HostFault): boolean =>
  error instanceof Error &&
  error !== fault &&
  error.cause === fault &&
  !error.message.includes(fault.message)

const request = { headers: { 'user-agent': 'sweep' }, ip: '127.0.0.1', socket: {}, cookies: {} }

/** A module with the API key repository whose row answers through the traps, and a key issued before they are armed. */
async function apiKeyHarness(
  trap: Trap,
  fault: HostFault
): Promise<{ verifier: ApiKeyVerifierService; key: string; close: () => Promise<void> }> {
  const repository = new MemoryApiKeyRepository()
  const module = await Test.createTestingModule({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => ({
          jwt: { secret: JWT_SECRET },
          roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
          environment: 'test' as const,
          secureCookies: false,
          rateLimit: { enabled: false as const },
          tokenDelivery: 'bearer' as const,
          apiKeys: {
            enabled: true,
            pepper: 'pepper-for-e2e-0123456789abcdefABCDEF!!',
            scopes: ['read'],
            lastUsedFlushSeconds: 3600
          }
        }),
        extraProviders: [
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: createMockUserRepository() },
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: createMockRedis() },
          { provide: BYMAX_AUTH_API_KEY_REPOSITORY, useValue: repository }
        ]
      })
    ]
  }).compile()
  const issued = await module.get(ApiKeyService, { strict: false }).issue({
    label: 'sweep',
    scopes: ['read']
  })
  const find = repository.findById.bind(repository)
  repository.findById = async (...args: Parameters<typeof find>) => {
    const row = await find(...args)
    return row === null ? row : trapped(row, trap, fault)
  }
  return {
    verifier: module.get(ApiKeyVerifierService, { strict: false }),
    key: issued.key,
    close: () => module.close()
  }
}

/**
 * The resolved options of a module with workspaces enabled. Against a real Redis each call has a
 * namespace of its own: a membership cached by an earlier pass would answer without reading a row.
 */
function workspaceOptions(): ReturnType<typeof resolveOptions> {
  const namespace = realRedisNamespace()
  return resolveOptions({
    ...(namespace === undefined ? {} : { redisNamespace: namespace }),
    jwt: { secret: JWT_SECRET },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    workspaces: {
      enabled: true,
      roles: { hierarchy: { owner: ['editor'], editor: [] }, ownerRole: 'owner' }
    }
  })
}

/** The clients `accessService` opened, one a pass; a real connection stays open until closed. */
const accessClients: ReturnType<typeof createRedis>[] = []

/** The access service over the guarded workspace and membership repositories, one of whose rows answers through the traps. */
function accessService(
  which: 'workspace' | 'membership',
  ref: { tenantId: string; workspaceId: string; userId: string },
  trap: Trap,
  fault: HostFault
): WorkspaceAccessService {
  const options = workspaceOptions()
  const row = {
    workspace: {
      id: 'w1',
      tenantId: 't1',
      name: 'W',
      status: 'active',
      createdAt: new Date(0),
      deletionScheduledAt: null
    },
    membership: {
      ...ref,
      role: 'editor',
      status: 'active',
      invitedByUserId: null,
      createdAt: new Date(0),
      updatedAt: new Date(0)
    }
  }
  const answer = <T extends object>(value: T, mine: boolean): T =>
    mine ? trapped(value, trap, fault) : value
  const workspaces = guardRepository(
    {
      findById: async (): Promise<unknown> => answer(row.workspace, which === 'workspace')
    },
    WORKSPACE_REPOSITORY_CONTRACT
  )
  const memberships = guardRepository(
    { find: async (): Promise<unknown> => answer(row.membership, which === 'membership') },
    MEMBERSHIP_REPOSITORY_CONTRACT
  )
  const client = createRedis()
  accessClients.push(client)
  return new WorkspaceAccessService(
    new AuthRedisService(client, options),
    workspaces as never,
    memberships as never,
    options
  )
}

describe('the host-read sweep', () => {
  jest.setTimeout(300_000)

  afterAll(() => {
    for (const client of accessClients) client?.disconnect()
  })

  // Scenario: the options the host returns from the factory. Expected: every read that throws ends in the
  // library's configuration error with the fault as its cause. Why: the options are read by property access in
  // dozens of places at startup, and none of them may let the host's own error out as if it were the library's.
  it('ends every failed read of the options in a configuration error with the cause', async () => {
    const outcome = await sweep(
      async (trap, fault) => ({ trap, fault }),
      async ({ trap, fault }) => {
        const module = BymaxAuthModule.registerAsync({
          useFactory: () => trapped(BASE_OPTIONS(), trap, fault) as never,
          controllers: { auth: true },
          extraProviders: [
            { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
            { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} }
          ]
        })
        const provider = module.providers?.find(
          (item) => (item as { provide?: unknown }).provide === BYMAX_AUTH_OPTIONS
        ) as { useFactory: () => Promise<unknown> }
        return provider.useFactory()
      },
      (error, fault) =>
        wrapsFault(error, fault) && String((error as Error).message).startsWith('[BymaxAuthModule]')
    )

    expect(outcome.ops).toBeGreaterThan(100)
    expect(outcome.failures).toEqual([])
  })

  // Scenario: the user record the repository returns to a login. Expected: every read that throws ends in
  // AuthException INTERNAL with the fault as its cause. Why: the record is read field by field across the login,
  // and a host row whose getter throws must become the library's internal error, not the host's.
  it('ends every failed read of a returned user record in an internal error with the cause', async () => {
    const outcome = await sweep(
      async (trap, fault) => {
        const booted = await bootstrapTestApp({}, { listen: false })
        const auth = booted.app.get(AuthService)
        await auth.register(
          { email: 'u@example.com', password: 'SuperSecret123!', name: 'U', tenantId: 't1' },
          request as never
        )
        const find = booted.repo.findByEmail.bind(booted.repo)
        booted.repo.findByEmail = async (...args: Parameters<typeof find>) => {
          const user = await find(...args)
          return user === null ? user : trapped(user, trap, fault)
        }
        return { auth, close: () => booted.app.close() }
      },
      async ({ auth, close }) => {
        try {
          return await auth.login(
            { email: 'u@example.com', password: 'SuperSecret123!', tenantId: 't1' },
            request as never
          )
        } finally {
          await close()
        }
      },
      (error, fault) =>
        wrapsFault(error, fault) &&
        error instanceof AuthException &&
        (error.getResponse() as { error: { code: string } }).error.code ===
          AUTH_ERROR_CODES.INTERNAL,
      200
    )

    expect(outcome.ops).toBeGreaterThan(25)
    expect(outcome.failures).toEqual([])
  })

  // Scenario: the platform user the repository returns to a platform login. Expected: every read that throws ends in
  // AuthException INTERNAL with the fault as its cause. Why: the platform plane reads its own record by its own
  // contract, and a host row whose getter throws must become the library's internal error.
  it('ends every failed read of a returned platform user in an internal error with the cause', async () => {
    const outcome = await sweep(
      async (trap, fault) => {
        const booted = await bootstrapTestApp(
          { platform: { enabled: true } },
          { listen: false, controllers: { auth: true, platform: true } }
        )
        const passwordHash = await booted.app.get(PasswordService).hash('SuperSecret123!')
        booted.platformRepo.seed({
          id: 'p1',
          email: 'admin@example.com',
          name: 'A',
          passwordHash,
          role: 'SUPER_ADMIN',
          status: 'active',
          mfaEnabled: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          lastLoginAt: null
        })
        const find = booted.platformRepo.findByEmail.bind(booted.platformRepo)
        booted.platformRepo.findByEmail = async (...args: Parameters<typeof find>) => {
          const user = await find(...args)
          return user === null ? user : trapped(user, trap, fault)
        }
        return { service: booted.app.get(PlatformAuthService), close: () => booted.app.close() }
      },
      async ({ service, close }) => {
        try {
          return await service.login(
            { email: 'admin@example.com', password: 'SuperSecret123!' },
            '127.0.0.1',
            'sweep'
          )
        } finally {
          await close()
        }
      },
      (error, fault) =>
        wrapsFault(error, fault) &&
        error instanceof AuthException &&
        (error.getResponse() as { error: { code: string } }).error.code ===
          AUTH_ERROR_CODES.INTERNAL,
      200
    )

    expect(outcome.ops).toBeGreaterThan(24)
    expect(outcome.failures).toEqual([])
  })

  // Scenario: the API key row the repository returns to the verification of a key. Expected: every read that throws
  // ends in AuthException INTERNAL with the fault as its cause. Why: the verifier reads the digest, the scopes and the
  // two dates of the row, and a host row whose getter throws must not let the host's own error out.
  it('ends every failed read of a returned API key in an internal error with the cause', async () => {
    const outcome = await sweep(
      apiKeyHarness,
      async ({ verifier, key, close }) => {
        try {
          return await verifier.verify(key)
        } finally {
          await close()
        }
      },
      (error, fault) =>
        wrapsFault(error, fault) &&
        error instanceof AuthException &&
        (error.getResponse() as { error: { code: string } }).error.code ===
          AUTH_ERROR_CODES.INTERNAL,
      200
    )

    expect(outcome.ops).toBeGreaterThan(20)
    expect(outcome.failures).toEqual([])
  })

  // Scenario: the workspace and the membership rows the repositories return to the resolution of a member's access.
  // Expected: every read that throws, in either row, ends in AuthException INTERNAL with the fault as its cause. Why:
  // the workspace plane reads two repositories by two contracts, and a host row whose getter throws must become the
  // library's internal error whichever repository it came from.
  it.each(['workspace', 'membership'] as const)(
    'ends every failed read of a returned %s row in an internal error with the cause',
    async (which) => {
      const ref = { tenantId: 't1', workspaceId: 'w1', userId: 'u1' }
      const outcome = await sweep(
        async (trap, fault) => accessService(which, ref, trap, fault),
        (service) => service.resolveMembership(ref),
        (error, fault) =>
          wrapsFault(error, fault) &&
          error instanceof AuthException &&
          (error.getResponse() as { error: { code: string } }).error.code ===
            AUTH_ERROR_CODES.INTERNAL,
        200
      )

      expect(outcome.ops).toBeGreaterThan(12)
      expect(outcome.failures).toEqual([])
    }
  )
})
