/**
 * @fileoverview A refresh that runs while the account's sessions are being ended, against a REAL
 * Redis.
 *
 * Every script runs on the server. What a case forces is the moment the revocation lands and, in
 * the re-sign cases, the account's role, from inside a spied store or repository call.
 *
 * @layer Test
 */

import Redis from 'ioredis'
import request from 'supertest'

import { BYMAX_AUTH_REDIS_CLIENT } from '../../../src/server/bymax-auth.constants'
import { sha256 } from '../../../src/server/crypto/secure-token'
import { AuthRedisService } from '../../../src/server/redis/auth-redis.service'
import { PasswordService } from '../../../src/server/services/password.service'
import { SessionService } from '../../../src/server/services/session.service'
import { JWT_SECRET, bootstrapTestApp, type BootstrappedTestApp } from '../setup'
import { startRedisContainer, type StartedRedis } from './redis-container'

const USER = { email: 'grace@example.com', password: 'GraceSecret123!', tenantId: 'tenant-1' }
const ADMIN = { email: 'grace-admin@platform.test', password: 'GraceSecret123!' }
const ADMIN_ID = 'platform-admin-grace'

/** The routes and the account of one identity plane. */
interface PlaneUnderTest {
  kind: 'dashboard' | 'platform'
  prefix: string
  credentials: Record<string, string>
  tenantId: string | undefined
}

const PLANES: PlaneUnderTest[] = [
  { kind: 'dashboard', prefix: '', credentials: USER, tenantId: USER.tenantId },
  { kind: 'platform', prefix: '/platform', credentials: ADMIN, tenantId: undefined }
]

/** Seeds the platform administrator the platform cases sign in as. */
async function seedAdmin(boot: BootstrappedTestApp): Promise<void> {
  boot.platformRepo.seed({
    id: ADMIN_ID,
    email: ADMIN.email,
    name: 'Grace Admin',
    passwordHash: await boot.app.get(PasswordService).hash(ADMIN.password),
    role: 'SUPER_ADMIN',
    status: 'active',
    mfaEnabled: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastLoginAt: null
  })
}

describe.each(PLANES)('refresh during a revocation, $kind plane (real Redis)', (plane) => {
  let store: StartedRedis
  let client: Redis
  let boot: BootstrappedTestApp
  let redis: AuthRedisService
  let accountId: string
  let rotatedAway: string
  let kept: string

  beforeAll(async () => {
    store = await startRedisContainer()
  })

  afterAll(async () => {
    await store?.container.stop()
  })

  const http = (): ReturnType<typeof request> => request(boot.app.getHttpServer())
  const login = (): request.Test => http().post(`${plane.prefix}/login`).send(plane.credentials)
  const refresh = (refreshToken: string): request.Test =>
    http().post(`${plane.prefix}/refresh`).send({ refreshToken })

  // One sign-in whose token is rotated once, so it sits in its grace window, and a second sign-in.
  beforeEach(async () => {
    client = new Redis(store.url)
    await client.flushall()
    boot = await bootstrapTestApp(
      { tokenDelivery: 'bearer', jwt: { secret: JWT_SECRET }, platform: { enabled: true } },
      {
        controllers: { auth: true, platform: true },
        mutateBuilder: (builder) =>
          builder.overrideProvider(BYMAX_AUTH_REDIS_CLIENT).useValue(client)
      }
    )
    redis = boot.app.get(AuthRedisService)
    await seedAdmin(boot)
    await http()
      .post('/register')
      .send({ ...USER, name: 'Grace' })
    const first = await login()
    accountId = plane.kind === 'platform' ? ADMIN_ID : (first.body.user.id as string)
    rotatedAway = first.body.refreshToken as string
    expect((await refresh(rotatedAway)).status).toBe(200)
    kept = (await login()).body.refreshToken as string
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await boot?.app.close()
    client?.disconnect()
  })

  /** Ends every session of the account but the second sign-in. */
  const endOthers = (): Promise<unknown> =>
    plane.kind === 'platform'
      ? redis.revokeSessionsAndBumpEpoch(accountId, plane.tenantId, plane.kind, sha256(kept))
      : boot.app.get(SessionService).revokeAllExceptCurrent({
          userId: accountId,
          tenantId: USER.tenantId,
          currentSessionHash: sha256(kept)
        })

  /** Ends every session of the account, then signs in again, so the session index exists. */
  const endAllThenSignIn = async (): Promise<void> => {
    await redis.revokeSessionsAndBumpEpoch(accountId, plane.tenantId, plane.kind)
    await login()
  }

  /** Runs `revoke` once, right after the rotation script has consumed the grace pointer. */
  function afterConsume(revoke: () => Promise<unknown>): void {
    const rotate = redis.rotateRefreshSession.bind(redis)
    jest.spyOn(redis, 'rotateRefreshSession').mockImplementationOnce(async (record) => {
      const outcome = await rotate(record)
      expect(outcome.kind).toBe('grace')
      await revoke()
      return outcome
    })
  }

  /** Runs `revoke` once, immediately before the recovered session is written. */
  function beforeWrite(revoke: () => Promise<unknown>): void {
    const write = redis.writeRecoveredSession.bind(redis)
    jest.spyOn(redis, 'writeRecoveredSession').mockImplementationOnce(async (params) => {
      await revoke()
      return write(params)
    })
  }

  /** The status of the recovery and, when it succeeds, of what it handed out. */
  async function recovery(): Promise<Record<string, number>> {
    const recovered = await refresh(rotatedAway)
    if (recovered.status !== 200) return { recovered: recovered.status }
    const me = await http()
      .get(`${plane.prefix}/me`)
      .set('Authorization', `Bearer ${recovered.body.accessToken as string}`)
    const again = await refresh(recovered.body.refreshToken as string)
    return { recovered: 200, me: me.status, again: again.status }
  }

  it('recovers when nothing is revoked', async () => {
    expect(await recovery()).toEqual({ recovered: 200, me: 200, again: 200 })
  })

  it('refuses when the other sessions ended before the request', async () => {
    await endOthers()
    expect(await recovery()).toEqual({ recovered: 401 })
  })

  it('refuses when the other sessions end right after the rotation script', async () => {
    afterConsume(endOthers)
    expect(await recovery()).toEqual({ recovered: 401 })
  })

  it('refuses when the other sessions end just before the write', async () => {
    beforeWrite(endOthers)
    expect(await recovery()).toEqual({ recovered: 401 })
  })

  it('refuses after all sessions end and the account signs in again mid-recovery', async () => {
    afterConsume(endAllThenSignIn)
    expect(await recovery()).toEqual({ recovered: 401 })
  })

  /** Gives the account another role on its next read, running `revoke` just before that read. */
  function duringAccountRead(revoke: () => Promise<unknown>): void {
    if (plane.kind === 'platform') {
      const read = boot.platformRepo.findById.bind(boot.platformRepo)
      jest.spyOn(boot.platformRepo, 'findById').mockImplementationOnce(async (id) => {
        await revoke()
        const admin = await read(id)
        return admin && { ...admin, role: 'SUPPORT' }
      })
      return
    }
    const read = boot.repo.findById.bind(boot.repo)
    jest.spyOn(boot.repo, 'findById').mockImplementationOnce(async (query) => {
      await revoke()
      const user = await read(query)
      return user && { ...user, role: 'viewer' }
    })
  }

  /** What a refresh that re-signs its access token hands out: the status of using each token. */
  async function resigned(
    token: string,
    revoke: () => Promise<unknown>
  ): Promise<Record<string, number>> {
    duringAccountRead(revoke)
    const response = await refresh(token)
    expect(response.status).toBe(200)
    const me = await http()
      .get(`${plane.prefix}/me`)
      .set('Authorization', `Bearer ${response.body.accessToken as string}`)
    const again = await refresh(response.body.refreshToken as string)
    return { me: me.status, again: again.status }
  }

  it.each(['live', 'grace'])(
    'accepts a re-signed %s token when nothing is revoked',
    async (arm) => {
      const token = arm === 'live' ? kept : rotatedAway
      expect(await resigned(token, () => Promise.resolve())).toEqual({ me: 200, again: 200 })
    }
  )

  it.each(['live', 'grace'])('rejects a %s token re-signed after a revoke-all', async (arm) => {
    const revoke = (): Promise<unknown> =>
      redis.revokeSessionsAndBumpEpoch(accountId, plane.tenantId, plane.kind)
    const token = arm === 'live' ? kept : rotatedAway
    expect(await resigned(token, revoke)).toEqual({ me: 401, again: 401 })
  })
})
