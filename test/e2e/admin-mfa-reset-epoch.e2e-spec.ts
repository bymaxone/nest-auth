/**
 * @fileoverview Proves an administrative MFA reset ends the access token a session opened with the old
 * factor, and the refresh token with it: the reset is `MfaService.resetMfa`, which is what
 * `AccountSecurityActions.resetMfa` calls, so no separate token-epoch bump follows it.
 *
 * @layer Test
 */

import * as crypto from 'node:crypto'

import request from 'supertest'

import { MfaService } from '../../src/server/services/mfa.service'
import { bootstrapTestApp } from './setup'

const PASSWORD = 'AdminMfaReset1!-xyz'
const STEP_SECONDS = 30
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function base32Decode(input: string): Buffer {
  const bytes: number[] = []
  let bits = 0
  let value = 0
  for (const c of input.replace(/=+$/, '').toUpperCase()) {
    const idx = ALPHABET.indexOf(c)
    if (idx < 0) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

function totp(secret: string, counter: number): string {
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest()
  const offset = (hmac[hmac.length - 1] as number) & 0x0f
  const code =
    (((hmac[offset] as number) & 0x7f) << 24) |
    (((hmac[offset + 1] as number) & 0xff) << 16) |
    (((hmac[offset + 2] as number) & 0xff) << 8) |
    ((hmac[offset + 3] as number) & 0xff)
  return (code % 1_000_000).toString().padStart(6, '0')
}

interface Session {
  accessToken: string
  refreshToken: string
  userId: string
}

/** Registers an account, enables MFA on it and signs in through the challenge. */
async function signInWithMfa(http: Parameters<typeof request>[0]): Promise<Session> {
  const email = `admin-reset-${Math.random().toString(36).slice(2)}@example.com`
  const reg = await request(http)
    .post('/register')
    .send({ email, password: PASSWORD, name: 'Reset', tenantId: 'tenant-1' })
    .expect(201)
  const registered = reg.body as { accessToken: string; user: { id: string } }
  const bearer = `Bearer ${registered.accessToken}`
  const setup = await request(http)
    .post('/mfa/setup')
    .set('Authorization', bearer)
    .send({ password: PASSWORD })
  const secret = (setup.body as { secret: string }).secret
  const step = Math.floor(Date.now() / 1000 / STEP_SECONDS)
  await request(http)
    .post('/mfa/verify-enable')
    .set('Authorization', bearer)
    .send({ code: totp(secret, step) })
    .expect(204)
  const login = await request(http)
    .post('/login')
    .send({ email, password: PASSWORD, tenantId: 'tenant-1' })
    .expect(200)
  const challenge = await request(http)
    .post('/mfa/challenge')
    .send({
      mfaTempToken: (login.body as { mfaTempToken: string }).mfaTempToken,
      code: totp(secret, step + 1)
    })
    .expect(200)
  const session = challenge.body as { accessToken: string; refreshToken: string }
  return { ...session, userId: registered.user.id }
}

describe('administrative MFA reset and the token epoch (E2E)', () => {
  it('answers 401 to the access token and the refresh token opened with the old factor', async () => {
    const boot = await bootstrapTestApp({ sessions: { enabled: true } })
    try {
      const http = boot.app.getHttpServer()
      const session = await signInWithMfa(http)
      await request(http)
        .get('/me')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .expect(200)

      await boot.app.get(MfaService).resetMfa(session.userId, 'dashboard', 'tenant-1')

      await request(http)
        .get('/me')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .expect(401)
      await request(http).post('/refresh').send({ refreshToken: session.refreshToken }).expect(401)
    } finally {
      await boot.app.close()
    }
  })
})
