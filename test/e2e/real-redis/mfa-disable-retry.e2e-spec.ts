/**
 * @fileoverview Removing a second factor while a REAL Redis refuses part of it, then the same call
 * again.
 *
 * `disable` and `resetMfa` clear the factor in the host's repository and end the sessions in Redis.
 * The refusal here is the server's own: the application connects as an ACL user whose write access
 * to one key family is taken away for the first call and given back for the retry. Expected of the
 * pair: the retry ends every session, and the owner is told — the notice and `afterMfaDisabled` —
 * exactly once. The server is this file's own, so the ACL user does not reach other suites.
 *
 * @layer Test
 */

import Redis from 'ioredis'
import request from 'supertest'

import { BYMAX_AUTH_HOOKS, BYMAX_AUTH_REDIS_CLIENT } from '../../../src/server/bymax-auth.constants'
import { encrypt } from '../../../src/server/crypto/aes-gcm'
import { generateHotp, generateTotpSecret } from '../../../src/server/crypto/totp'
import { MfaService } from '../../../src/server/services/mfa.service'
import { PasswordService } from '../../../src/server/services/password.service'
import { bootstrapTestApp, MFA_ENCRYPTION_KEY, type BootstrappedTestApp } from '../setup'
import { FAMILIES } from './key-families'
import { startRedisContainer, type StartedRedis } from './redis-container'

const PASSWORD = 'MfaRetry123!-xyz'
const TENANT = 'tenant-1'
const ACL_USER = 'mfa-retry'
const ACL_PASSWORD = 'mfa-retry-secret'
const PLATFORM_ID = 'platform-admin-mfa-retry'
const PLATFORM_EMAIL = 'mfa-retry-admin@example.com'

interface Tokens {
  accessToken: string
  refreshToken: string
}

/** One signed-in account on a plane, with its factor enrolled after the sign-in. */
interface Enrolled {
  userId: string
  tenantId: string | undefined
  tokens: Tokens
  /** The TOTP secret, to mint the code each `disable` attempt submits. */
  secret: string
}

/** The routes and key families of one plane. */
const PLANES = {
  dashboard: { refresh: '/refresh', me: '/me', sessions: 'sess', epoch: 'ep' },
  platform: { refresh: '/platform/refresh', me: '/platform/me', sessions: 'psess', epoch: 'pep' }
} as const

type Plane = keyof typeof PLANES

/** The TOTP counter of the current 30-second step. */
const currentCounter = (): number => Math.floor(Date.now() / 1000 / 30)

describe('a second-factor removal the store refuses part-way (real Redis)', () => {
  let store: StartedRedis
  let admin: Redis
  let boot: BootstrappedTestApp
  let client: Redis
  let sequence = 0
  /** Every `afterMfaDisabled` call of one row, by account id. */
  let disabledHookCalls: string[]

  /** Gives the application's user write access to every key family but the ones named. */
  async function refuseWrites(...families: string[]): Promise<void> {
    const namespace = boot.options.redisNamespace as string
    const keys = FAMILIES.map(
      (family) => `${families.includes(family) ? '%R' : ''}~${namespace}:${family}:*`
    )
    await admin.call('ACL', 'SETUSER', ACL_USER, 'resetkeys', ...keys)
  }

  beforeAll(async () => {
    store = await startRedisContainer()
    admin = new Redis(store.url)
  })

  afterAll(async () => {
    admin.disconnect()
    await store.container.stop()
  })

  beforeEach(async () => {
    await admin.call(
      'ACL',
      'SETUSER',
      ACL_USER,
      'reset',
      'on',
      `>${ACL_PASSWORD}`,
      '~*',
      '&*',
      '+@all'
    )
    client = new Redis(store.url, { username: ACL_USER, password: ACL_PASSWORD })
    disabledHookCalls = []
    const hooks = {
      afterMfaDisabled: (user: { id: string }): void => {
        disabledHookCalls.push(user.id)
      }
    }
    boot = await bootstrapTestApp(
      { platform: { enabled: true } },
      {
        controllers: { auth: true, sessions: true, platform: true, mfa: true },
        mutateBuilder: (builder) =>
          builder
            .overrideProvider(BYMAX_AUTH_REDIS_CLIENT)
            .useValue(client)
            .overrideProvider(BYMAX_AUTH_HOOKS)
            .useValue(hooks)
      }
    )
    await refuseWrites()
  })

  afterEach(async () => {
    await boot.app.close()
    client.disconnect()
  })

  const server = (): ReturnType<BootstrappedTestApp['app']['getHttpServer']> =>
    boot.app.getHttpServer()

  /** The factor's stored form, as enrolment writes it. */
  function factor(secret: string) {
    return {
      mfaEnabled: true,
      mfaSecret: encrypt(secret, MFA_ENCRYPTION_KEY),
      mfaRecoveryCodes: [] as string[]
    }
  }

  /** Registers a dashboard account, signs it in, then enrols a factor behind the session. */
  async function enrolDashboard(): Promise<Enrolled> {
    sequence += 1
    const res = await request(server())
      .post('/register')
      .send({
        email: `mfa-retry-${sequence}@example.com`,
        password: PASSWORD,
        name: 'Retry',
        tenantId: TENANT
      })
    expect(res.status).toBe(201)
    const body = res.body as Tokens & { user: { id: string } }
    const { base32 } = generateTotpSecret()
    await boot.repo.updateMfa({ id: body.user.id, tenantId: TENANT, data: factor(base32) })
    return { userId: body.user.id, tenantId: TENANT, tokens: body, secret: base32 }
  }

  /** Seeds a platform administrator, signs it in, then enrols a factor behind the session. */
  async function enrolPlatform(): Promise<Enrolled> {
    boot.platformRepo.seed({
      id: PLATFORM_ID,
      email: PLATFORM_EMAIL,
      name: 'Retry Admin',
      passwordHash: await boot.app.get(PasswordService).hash(PASSWORD),
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null
    })
    const res = await request(server())
      .post('/platform/login')
      .send({ email: PLATFORM_EMAIL, password: PASSWORD })
    expect(res.status).toBe(200)
    const { base32 } = generateTotpSecret()
    await boot.platformRepo.updateMfa(PLATFORM_ID, factor(base32))
    return { userId: PLATFORM_ID, tenantId: undefined, tokens: res.body as Tokens, secret: base32 }
  }

  async function refreshStatus(plane: Plane, tokens: Tokens): Promise<number> {
    const res = await request(server())
      .post(PLANES[plane].refresh)
      .send({ refreshToken: tokens.refreshToken })
    return res.status
  }

  async function meStatus(plane: Plane, tokens: Tokens): Promise<number> {
    const res = await request(server())
      .get(PLANES[plane].me)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
    return res.status
  }

  /** How many removal notices reached the account's address. */
  function noticesTo(plane: Plane): number {
    const to = plane === 'platform' ? PLATFORM_EMAIL : `mfa-retry-${sequence}@example.com`
    return boot.email.sentEmails.filter((m) => m.to === to && m.subject === 'MFA disabled').length
  }

  /** The removal each row exercises; `attempt` picks a fresh TOTP step for each `disable` call. */
  const REMOVALS = {
    resetMfa: (account: Enrolled, plane: Plane, _attempt: number): Promise<void> =>
      boot.app.get(MfaService).resetMfa(account.userId, plane, account.tenantId),
    disable: (account: Enrolled, plane: Plane, attempt: number): Promise<void> =>
      boot.app
        .get(MfaService)
        .disable(
          account.userId,
          generateHotp(account.secret, currentCounter() + attempt),
          '127.0.0.1',
          'jest',
          plane,
          account.tenantId
        )
  } as const

  // Scenario: a removal whose session deletion or epoch bump the server refuses, repeated once it
  // accepts writes. Expected: the first call fails and leaves the factor in place, with no notice
  // and no hook; the repeat clears the factor, ends the sign-in, and the notice and the hook arrive
  // exactly once. Why: a first call that cleared the factor before failing would make the repeat
  // read an account with nothing to remove, and the owner would never be told it was removed.
  describe.each(['dashboard', 'platform'] as const)('on the %s plane', (plane) => {
    it.each([
      ['resetMfa', 'sessions'],
      ['resetMfa', 'epoch'],
      ['disable', 'sessions'],
      ['disable', 'epoch']
    ] as const)('%s completes on a retry after the %s write is refused', async (name, part) => {
      const account = plane === 'dashboard' ? await enrolDashboard() : await enrolPlatform()
      const remove = (attempt: number): Promise<void> => REMOVALS[name](account, plane, attempt)
      const factorOn = async (): Promise<{ enabled: boolean; secret: string | null }> => {
        const stored =
          plane === 'dashboard'
            ? await boot.repo.findById({ id: account.userId, tenantId: TENANT })
            : await boot.platformRepo.findById(account.userId)
        return { enabled: stored?.mfaEnabled === true, secret: stored?.mfaSecret ?? null }
      }

      await refuseWrites(PLANES[plane][part])
      await expect(remove(0)).rejects.toThrow()
      await refuseWrites()

      expect((await factorOn()).enabled).toBe(true)
      expect(noticesTo(plane)).toBe(0)
      expect(disabledHookCalls).toStrictEqual([])

      // A fresh code for `disable`: the anti-replay set already holds the first one.
      await remove(1)
      // The notice and the hook are detached; let them run.
      await new Promise((resolve) => setImmediate(resolve))

      expect(await factorOn()).toStrictEqual({ enabled: false, secret: null })
      expect(noticesTo(plane)).toBe(1)
      expect(disabledHookCalls).toStrictEqual([account.userId])
      expect(await meStatus(plane, account.tokens)).toBe(401)
      expect(await refreshStatus(plane, account.tokens)).toBe(401)
    })
  })
})
