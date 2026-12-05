/**
 * @fileoverview A password change that signs the other devices out, against a session that appears
 * or moves while it runs.
 *
 * The change writes the new hash, then ends every session except the caller's and advances the token
 * epoch. Read as a list of steps, a session that is written or rotated between two of them survives:
 * a sign-in that proved the old password before the hash was written, and another device that
 * refreshes after the index was read. Both must end with no usable refresh token left over, whatever
 * the order the steps interleave in.
 *
 * @layer Test
 */

import request from 'supertest'

import { AuthRedisService } from '../../src/server/redis/auth-redis.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

const OLD_PASSWORD = 'OldSecret123!-xyz'
const NEW_PASSWORD = 'NewSecret456!-xyz'
const EMAIL = 'change-race@example.com'
const TENANT = 'tenant-1'

interface Tokens {
  accessToken: string
  refreshToken: string
}

/**
 * Holds the next session write of `redis` until `release` is called. `atWrite` settles once the write
 * is waiting, and `written` once it has stored the session.
 */
function stallNextSessionWrite(redis: AuthRedisService): {
  release: () => void
  atWrite: Promise<void>
  written: Promise<void>
} {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let reached: () => void = () => undefined
  const atWrite = new Promise<void>((resolve) => {
    reached = resolve
  })
  let stored: () => void = () => undefined
  const written = new Promise<void>((resolve) => {
    stored = resolve
  })
  const write = redis.writeNewSession.bind(redis)
  jest.spyOn(redis, 'writeNewSession').mockImplementationOnce(async (params) => {
    reached()
    await gate
    const done = await write(params)
    stored()
    return done
  })
  return { release, atWrite, written }
}

describe('a password change against a session that appears while it runs (E2E)', () => {
  let boot: BootstrappedTestApp

  beforeEach(async () => {
    boot = await bootstrapTestApp(
      { tokenDelivery: 'bearer' },
      { controllers: { auth: true, passwordReset: true } }
    )
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await boot.app.close()
  })

  const server = (): ReturnType<BootstrappedTestApp['app']['getHttpServer']> =>
    boot.app.getHttpServer()

  /** Signs in with the password the account holds and returns the tokens of that device. */
  async function signIn(password: string): Promise<Tokens> {
    const res = await request(server())
      .post('/login')
      .send({ email: EMAIL, password, tenantId: TENANT })
      .expect(200)
    return res.body as Tokens
  }

  /**
   * Runs `arm` the moment the new password hash is stored. The change reads the session index once
   * before that, to find the caller's session, and again afterwards to sweep; only the second read
   * sits inside the window these cases aim at.
   */
  function armOnceThePasswordIsWritten(arm: () => void): void {
    const update = boot.repo.updatePassword.bind(boot.repo)
    jest.spyOn(boot.repo, 'updatePassword').mockImplementation(async (params) => {
      await update(params)
      arm()
    })
  }

  /** The status a refresh token is answered with. */
  async function refreshStatus(refreshToken: string): Promise<number> {
    const res = await request(server()).post('/refresh').send({ refreshToken })
    return res.status
  }

  beforeEach(async () => {
    await request(server())
      .post('/register')
      .send({ email: EMAIL, password: OLD_PASSWORD, name: 'Race', tenantId: TENANT })
      .expect(201)
  })

  // Scenario: a sign-in with the old password has proved it, read the account and the epoch, and is
  // about to store its session. The change then writes the new hash and reads the session index; the
  // sign-in stores its session at that moment, after the read, and before the epoch advances.
  // Expected: the refresh token that sign-in was handed is refused. Why: the epoch it was written
  // under had not moved yet, so the write was admitted, and a sweep that works from the list it read
  // never sees the new session.
  it('leaves no refresh token from a sign-in that proved the old password', async () => {
    const caller = await signIn(OLD_PASSWORD)
    const redis = boot.app.get(AuthRedisService)

    const stall = stallNextSessionWrite(redis)
    const read = redis.smembers.bind(redis)
    let armed = false
    armOnceThePasswordIsWritten(() => {
      armed = true
    })
    jest.spyOn(redis, 'smembers').mockImplementation(async (key) => {
      const members = await read(key)
      if (armed) {
        armed = false
        stall.release()
        await stall.written
      }
      return members
    })

    const login = request(server())
      .post('/login')
      .send({ email: EMAIL, password: OLD_PASSWORD, tenantId: TENANT })
      .then((res) => res)
    await stall.atWrite
    await request(server())
      .post('/password/change')
      .set('Authorization', `Bearer ${caller.accessToken}`)
      .send({
        currentPassword: OLD_PASSWORD,
        newPassword: NEW_PASSWORD,
        refreshToken: caller.refreshToken
      })
      .expect(204)
    const late = await login

    const lateRefresh = (late.body as Partial<Tokens>).refreshToken
    expect(lateRefresh === undefined ? 401 : await refreshStatus(lateRefresh)).toBe(401)
  })

  // Scenario: another device refreshes after the change read the session index and before it removed
  // that device's session. Expected: neither the token it presented nor the one it was handed is
  // accepted afterwards, and the caller's own refresh token still is. Why: the removal found the
  // session under its old name already gone and went on, leaving the one under the new name alive.
  it('leaves no refresh token on a device that refreshed during the sweep', async () => {
    const caller = await signIn(OLD_PASSWORD)
    const other = await signIn(OLD_PASSWORD)
    const redis = boot.app.get(AuthRedisService)

    let handed: Tokens | undefined
    const read = redis.smembers.bind(redis)
    let armed = false
    armOnceThePasswordIsWritten(() => {
      armed = true
    })
    jest.spyOn(redis, 'smembers').mockImplementation(async (key) => {
      const members = await read(key)
      if (armed) {
        armed = false
        const res = await request(server())
          .post('/refresh')
          .send({ refreshToken: other.refreshToken })
        handed = res.body as Tokens
      }
      return members
    })

    await request(server())
      .post('/password/change')
      .set('Authorization', `Bearer ${caller.accessToken}`)
      .send({
        currentPassword: OLD_PASSWORD,
        newPassword: NEW_PASSWORD,
        refreshToken: caller.refreshToken
      })
      .expect(204)

    expect({
      handedRefresh: handed?.refreshToken ? await refreshStatus(handed.refreshToken) : 'none',
      presentedRefresh: await refreshStatus(other.refreshToken),
      callerRefresh: await refreshStatus(caller.refreshToken)
    }).toEqual({ handedRefresh: 401, presentedRefresh: 401, callerRefresh: 200 })
  })
})
