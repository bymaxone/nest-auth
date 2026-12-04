/**
 * @fileoverview A second-factor challenge that read the account before a removal of the factor, and
 * issues its session after it.
 *
 * `disable` and `resetMfa` end every session and clear the factor. A challenge that has already read
 * the account (factor enabled, secret present) and passed its code goes on to consume the temp token
 * and issue a session. Expected: the session that challenge issues does not outlive the removal that
 * finished first. Observed on main: it does, because the TOTP path never takes the account's lock
 * and the recovery-code path discards the result of its locked transition.
 *
 * @layer Test
 */

import request from 'supertest'

import { generateHotp } from '../../src/server/crypto/totp'
import { MfaService } from '../../src/server/services/mfa.service'
import { TokenManagerService } from '../../src/server/services/token-manager.service'
import { FROZEN_CLOCK_MS, bootstrapTestApp, freezeClock, restoreClock } from './setup'
import type { BootstrappedTestApp } from './setup'

const PASSWORD = 'ChallengeRace123!-xyz'
const TENANT = 'tenant-1'

interface Tokens {
  accessToken: string
  refreshToken: string
}

describe('an MFA challenge that read the account before a removal of the factor (E2E)', () => {
  let boot: BootstrappedTestApp
  let sequence = 0

  beforeEach(async () => {
    freezeClock()
    boot = await bootstrapTestApp(
      { sessions: { enabled: true } },
      { controllers: { auth: true, mfa: true, sessions: true } }
    )
  })

  afterEach(async () => {
    restoreClock()
    await boot.app.close()
  })

  const server = (): ReturnType<BootstrappedTestApp['app']['getHttpServer']> =>
    boot.app.getHttpServer()

  const codeAt = (secret: string, step: number): string =>
    generateHotp(secret, Math.floor(FROZEN_CLOCK_MS / 1000 / 30) + step)

  /** An account with its factor enrolled, and a challenge waiting for a code. */
  async function pendingChallenge(): Promise<{
    userId: string
    secret: string
    recoveryCodes: string[]
    mfaTempToken: string
  }> {
    sequence += 1
    const email = `race-${sequence}@example.com`
    const registered = await request(server())
      .post('/register')
      .send({ email, password: PASSWORD, name: 'Race', tenantId: TENANT })
      .expect(201)
    const body = registered.body as Tokens & { user: { id: string } }
    const setup = await request(server())
      .post('/mfa/setup')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .send({ password: PASSWORD })
    const { secret, recoveryCodes } = setup.body as { secret: string; recoveryCodes: string[] }
    await request(server())
      .post('/mfa/verify-enable')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .send({ code: codeAt(secret, 0) })
      .expect(204)
    const login = await request(server())
      .post('/login')
      .send({ email, password: PASSWORD, tenantId: TENANT })
      .expect(200)
    const { mfaTempToken } = login.body as { mfaTempToken: string }
    return { userId: body.user.id, secret, recoveryCodes, mfaTempToken }
  }

  /**
   * Runs a whole `resetMfa` at the moment the challenge consumes its temp token, which is after it
   * has read the account and checked the code and before it issues the session.
   */
  function removeFactorWhenTheChallengeConsumes(userId: string): void {
    const tokens = boot.app.get(TokenManagerService)
    const consume = tokens.consumeMfaTempToken.bind(tokens)
    jest.spyOn(tokens, 'consumeMfaTempToken').mockImplementationOnce(async (jti: string) => {
      await boot.app.get(MfaService).resetMfa(userId, 'dashboard', TENANT)
      return consume(jti)
    })
  }

  // Scenario: the TOTP challenge read the account, the factor was removed, then the challenge
  // issued its session. Expected: the removal finished first, so no session issued by that
  // challenge is usable. Why: the removal's own sweeps ended every session that existed then, and
  // nothing ends the one the challenge adds afterwards.
  it('does not leave a session after a removal finished first (TOTP)', async () => {
    const pending = await pendingChallenge()
    removeFactorWhenTheChallengeConsumes(pending.userId)

    const challenged = await request(server())
      .post('/mfa/challenge')
      .send({ mfaTempToken: pending.mfaTempToken, code: codeAt(pending.secret, 1) })
    const issued = challenged.body as Tokens

    const me = await request(server())
      .get('/me')
      .set('Authorization', `Bearer ${issued.accessToken}`)
    const factorOn = (me.body as { mfaEnabled?: boolean }).mfaEnabled
    expect({ challenge: challenged.status, me: me.status, factorOn }).toEqual({
      challenge: 401,
      me: 401,
      factorOn: undefined
    })
  })

  // Scenario: the same, with a recovery code. Expected: the same. Why: the recovery path's locked
  // transition finds the factor gone, returns false, and the challenge goes on to issue a session.
  it('does not leave a session after a removal finished first (recovery code)', async () => {
    const pending = await pendingChallenge()
    removeFactorWhenTheChallengeConsumes(pending.userId)

    const challenged = await request(server())
      .post('/mfa/challenge')
      .send({ mfaTempToken: pending.mfaTempToken, code: pending.recoveryCodes[0] })
    const issued = challenged.body as Tokens

    const me = await request(server())
      .get('/me')
      .set('Authorization', `Bearer ${issued.accessToken}`)
    const factorOn = (me.body as { mfaEnabled?: boolean }).mfaEnabled
    expect({ challenge: challenged.status, me: me.status, factorOn }).toEqual({
      challenge: 401,
      me: 401,
      factorOn: undefined
    })
  })
})
