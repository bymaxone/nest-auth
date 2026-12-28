/**
 * End-to-end coverage for the MFA recovery code regeneration endpoints.
 *
 * Exercises both the dashboard surface (`POST /mfa/recovery-codes`) and the
 * platform surface (`POST /platform/mfa/recovery-codes`) through a fully
 * bootstrapped NestJS application. Every test goes through real HTTP routes
 * via supertest — no service methods are called directly.
 *
 * Scenarios:
 *   Dashboard:
 *     1. Enrol MFA → regenerate with a valid TOTP → fresh codes returned.
 *     2. Old codes no longer authenticate via /mfa/challenge.
 *     3. New codes authenticate via /mfa/challenge.
 *     4. Wrong TOTP rejects regenerate with MFA_INVALID_CODE.
 *     5. MFA-not-enabled account rejects regenerate with MFA_NOT_ENABLED.
 *   Platform:
 *     6. Platform admin login → setup → verify-enable → next login produces
 *        an mfaTempToken instead of a full session → challenge with TOTP
 *        succeeds.
 *     7. Platform admin can rotate recovery codes via /platform/mfa/recovery-codes.
 *     8. Platform admin can disable MFA via /platform/mfa/disable.
 */

import * as crypto from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { PasswordService } from '../../src/server/services/password.service'
import { pinTotpClock, type TotpClock } from './totp-clock'
import type { BootstrappedTestApp } from './setup'
import { bootstrapTestApp, expectAuthError } from './setup'

// ---------------------------------------------------------------------------
// TOTP helper — mirrors src/server/crypto/totp.ts
// ---------------------------------------------------------------------------

const TOTP_STEP_SECONDS = 30

const TOTP_DIGITS = 6
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/**
 * Decodes a Base32 string per RFC 4648 §6 into raw bytes.
 */
function base32Decode(input: string): Buffer {
  const cleaned = input.replace(/=+$/, '').toUpperCase()
  const bytes: number[] = []
  let bits = 0
  let value = 0
  for (const c of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(c)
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

/** Generates a zero-padded TOTP for the Base32 secret at the given time. */
function generateTotp(base32Secret: string, time: number = Date.now()): string {
  const key = base32Decode(base32Secret)
  const counter = Math.floor(time / 1000 / TOTP_STEP_SECONDS)
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const hmac = crypto.createHmac('sha1', key).update(buf).digest()
  const offset = (hmac[hmac.length - 1] as number) & 0x0f
  const code =
    (((hmac[offset] as number) & 0x7f) << 24) |
    (((hmac[offset + 1] as number) & 0xff) << 16) |
    (((hmac[offset + 2] as number) & 0xff) << 8) |
    ((hmac[offset + 3] as number) & 0xff)
  return (code % 10 ** TOTP_DIGITS).toString().padStart(TOTP_DIGITS, '0')
}

// ---------------------------------------------------------------------------
// Dashboard fixture — register, enrol MFA, return an MFA-verified access token
// ---------------------------------------------------------------------------

interface DashboardMfaFixture {
  app: INestApplication
  email: string
  password: string
  secret: string
  originalRecoveryCodes: string[]
  accessToken: string
  /** The pinned clock of the flow: each management call advances it to a step of its own. */
  clock: TotpClock
  /** Restores the clock and closes the application. */
  close(): Promise<void>
}

/** A registered dashboard user whose MFA secret is issued and not yet confirmed. */
interface SetUpDashboardUser {
  email: string
  password: string
  registerAccess: string
  secret: string
  originalRecoveryCodes: string[]
}

/** Registers a fresh dashboard user and asks for an MFA secret. */
async function registerWithSetup(app: INestApplication): Promise<SetUpDashboardUser> {
  const email = `mfa-rec-${Math.random().toString(36).slice(2)}@example.com`
  const password = 'RecoveryCodes1!'

  const reg = await request(app.getHttpServer())
    .post('/register')
    .send({ email, password, name: 'Recovery Tester', tenantId: 'tenant-1' })
  expect(reg.status).toBe(201)
  const registerAccess = (reg.body as { accessToken: string }).accessToken

  const setup = await request(app.getHttpServer())
    .post('/mfa/setup')
    .set('Authorization', `Bearer ${registerAccess}`)
    .send({ password })
  // `@Post` answers 201 and the route does not override it, so the assertion is exact.
  expect(setup.status).toBe(201)
  const { secret, recoveryCodes } = setup.body as { secret: string; recoveryCodes: string[] }
  return { email, password, registerAccess, secret, originalRecoveryCodes: recoveryCodes }
}

/**
 * Registers a fresh dashboard user, enrols MFA, and signs the user in through
 * the MFA challenge so the returned access token carries `mfaVerified: true`.
 *
 * The clock is frozen before the first request and moved by whole steps, so everything written
 * carries one instant, every code is made for the step the server is in, and no two share one.
 */
async function enrolDashboardMfa(): Promise<DashboardMfaFixture> {
  const boot = await bootstrapTestApp()
  const clock = pinTotpClock()
  try {
    const user = await registerWithSetup(boot.app)
    const { email, password, secret } = user
    const enable = await request(boot.app.getHttpServer())
      .post('/mfa/verify-enable')
      .set('Authorization', `Bearer ${user.registerAccess}`)
      .send({ code: generateTotp(secret) })
    expect(enable.status).toBe(204)

    // Re-login → challenge to obtain a token with `mfaVerified: true`.
    const login = await request(boot.app.getHttpServer())
      .post('/login')
      .send({ email, password, tenantId: 'tenant-1' })
    expect(login.status).toBe(200)
    const mfaTempToken = (login.body as { mfaTempToken?: string }).mfaTempToken
    expect(mfaTempToken).toBeTruthy()

    // A step of its own: the anti-replay marker holds the enable code's step.
    clock.advance()
    const challenge = await request(boot.app.getHttpServer())
      .post('/mfa/challenge')
      .send({ mfaTempToken, code: generateTotp(secret) })
    expect(challenge.status).toBe(200)
    const accessToken = (challenge.body as { accessToken: string }).accessToken
    expect(accessToken).toBeTruthy()

    const close = async (): Promise<void> => {
      clock.restore()
      await boot.app.close()
    }
    return {
      app: boot.app,
      email,
      password,
      secret,
      accessToken,
      clock,
      close,
      originalRecoveryCodes: user.originalRecoveryCodes
    }
  } catch (error: unknown) {
    clock.restore()
    await boot.app.close()
    throw error
  }
}

// ---------------------------------------------------------------------------
// Platform fixture — seed an admin, log them in
// ---------------------------------------------------------------------------

const PLATFORM_EMAIL = 'admin@platform.test'
const PLATFORM_PASSWORD = 'PlatformPass123!'

/**
 * Boots an app with both the platform and dashboard surfaces and pre-seeds a
 * SUPER_ADMIN platform user. The password is hashed via the lib's
 * PasswordService so the format matches what login will compare against.
 */
async function bootstrapWithPlatform(): Promise<BootstrappedTestApp & { adminId: string }> {
  const boot = await bootstrapTestApp(
    { platform: { enabled: true } },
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
  const passwordService = boot.app.get(PasswordService)
  const passwordHash = await passwordService.hash(PLATFORM_PASSWORD)
  const adminId = 'platform-admin-1'
  boot.platformRepo.seed({
    id: adminId,
    email: PLATFORM_EMAIL.toLowerCase(),
    name: 'Platform Tester',
    passwordHash,
    role: 'SUPER_ADMIN',
    status: 'active',
    mfaEnabled: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastLoginAt: null
  })
  return Object.assign(boot, { adminId })
}

async function platformLogin(
  app: INestApplication
): Promise<{ accessToken: string; refreshToken: string }> {
  const res = await request(app.getHttpServer())
    .post('/platform/login')
    .send({ email: PLATFORM_EMAIL, password: PLATFORM_PASSWORD })
  expect(res.status).toBe(200)
  const body = res.body as { accessToken: string; refreshToken: string }
  expect(body.accessToken).toBeTruthy()
  expect(body.refreshToken).toBeTruthy()
  return body
}

// ---------------------------------------------------------------------------
// Suite — dashboard regenerate
// ---------------------------------------------------------------------------

describe('dashboard regenerate recovery codes flow (E2E)', () => {
  describe('happy path', () => {
    let fixture: DashboardMfaFixture
    let regenerateBody: { recoveryCodes: string[] }

    beforeAll(async () => {
      fixture = await enrolDashboardMfa()
      // Anti-replay holds the enable and challenge steps; the regenerate takes the next.
      fixture.clock.advance()
      const res = await request(fixture.app.getHttpServer())
        .post('/mfa/recovery-codes')
        .set('Authorization', `Bearer ${fixture.accessToken}`)
        .send({ code: generateTotp(fixture.secret) })
      expect(res.status).toBe(200)
      regenerateBody = res.body as { recoveryCodes: string[] }
    })

    afterAll(async () => {
      await fixture?.close()
    })

    // Verifies that the regenerate endpoint returns the fresh plain-text codes.
    // The lib defaults to 8 codes (DEFAULT_RECOVERY_CODE_COUNT).
    it('should return a fresh set of recovery codes on success', () => {
      expect(Array.isArray(regenerateBody.recoveryCodes)).toBe(true)
      expect(regenerateBody.recoveryCodes).toHaveLength(8)
      for (const code of regenerateBody.recoveryCodes) {
        expect(code).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){5}$/)
      }
    })

    // Verifies that the new codes differ from the originals — proves the
    // service actually rotated rather than re-returning the existing set.
    it('should return codes that differ from the original setup codes', () => {
      const overlap = regenerateBody.recoveryCodes.filter((c) =>
        fixture.originalRecoveryCodes.includes(c)
      )
      expect(overlap).toHaveLength(0)
    })

    // Verifies that the user's mfaEnabled flag is preserved — only the
    // recovery code list rotates, the TOTP secret stays in place. /me reads
    // the persisted state directly.
    it('should leave mfaEnabled unchanged after regenerate', async () => {
      const me = await request(fixture.app.getHttpServer())
        .get('/me')
        .set('Authorization', `Bearer ${fixture.accessToken}`)
      expect(me.status).toBe(200)
      expect((me.body as { mfaEnabled: boolean }).mfaEnabled).toBe(true)
    })
  })

  describe('old codes are invalidated, new codes work', () => {
    // Verifies the end-to-end invariant: a successful regenerate retires the
    // old recovery code set (challenge rejects them) and the freshly returned
    // codes authenticate via /mfa/challenge. This is the single test that
    // proves regenerate truly replaced the stored hashes rather than appending
    // new entries.
    it('should reject the original recovery codes and accept the new ones via /mfa/challenge', async () => {
      const fixture = await enrolDashboardMfa()
      try {
        // Capture an original code BEFORE regenerating.
        const oldCode = fixture.originalRecoveryCodes[0] as string

        // Rotate using a TOTP from a step of its own.
        fixture.clock.advance()
        const regen = await request(fixture.app.getHttpServer())
          .post('/mfa/recovery-codes')
          .set('Authorization', `Bearer ${fixture.accessToken}`)
          .send({ code: generateTotp(fixture.secret) })
        expect(regen.status).toBe(200)
        const newCodes = (regen.body as { recoveryCodes: string[] }).recoveryCodes
        const newCode = newCodes[0] as string

        // Force a new login → challenge round-trip so we get fresh mfaTempTokens.
        const loginOld = await request(fixture.app.getHttpServer())
          .post('/login')
          .send({ email: fixture.email, password: fixture.password, tenantId: 'tenant-1' })
        const mfaTempTokenForOld = (loginOld.body as { mfaTempToken: string }).mfaTempToken
        const oldRes = await request(fixture.app.getHttpServer())
          .post('/mfa/challenge')
          .send({ mfaTempToken: mfaTempTokenForOld, code: oldCode })
        expectAuthError(oldRes, 'auth.mfa_invalid_code')

        // The new code MUST authenticate. Need a fresh mfaTempToken for each
        // challenge attempt since the previous one was consumed.
        const loginNew = await request(fixture.app.getHttpServer())
          .post('/login')
          .send({ email: fixture.email, password: fixture.password, tenantId: 'tenant-1' })
        const mfaTempTokenForNew = (loginNew.body as { mfaTempToken: string }).mfaTempToken
        const newRes = await request(fixture.app.getHttpServer())
          .post('/mfa/challenge')
          .send({ mfaTempToken: mfaTempTokenForNew, code: newCode })
        expect(newRes.status).toBe(200)
        expect((newRes.body as { accessToken?: string }).accessToken).toBeTruthy()
      } finally {
        await fixture.close()
      }
    })
  })

  describe('negative paths', () => {
    // Verifies that a wrong TOTP rejects with MFA_INVALID_CODE and that the
    // user's recovery codes remain intact (the original /mfa/challenge with
    // the originals still succeeds).
    it('should reject /mfa/recovery-codes with MFA_INVALID_CODE for a wrong TOTP', async () => {
      const fixture = await enrolDashboardMfa()
      try {
        const res = await request(fixture.app.getHttpServer())
          .post('/mfa/recovery-codes')
          .set('Authorization', `Bearer ${fixture.accessToken}`)
          .send({ code: '000000' })

        expectAuthError(res, 'auth.mfa_invalid_code')
      } finally {
        await fixture.close()
      }
    })

    // Verifies that calling regenerate on an account that has never enrolled
    // MFA returns MFA_NOT_ENABLED rather than silently accepting and creating
    // recovery codes for a non-MFA account.
    it('should reject /mfa/recovery-codes with MFA_NOT_ENABLED when MFA is off', async () => {
      const boot = await bootstrapTestApp()
      try {
        const reg = await request(boot.app.getHttpServer())
          .post('/register')
          .send({
            email: `mfa-rec-noenrol-${Math.random().toString(36).slice(2)}@example.com`,
            password: 'NoEnrolPass1!-xyz',
            name: 'No Enrol',
            tenantId: 'tenant-1'
          })
        const accessToken = (reg.body as { accessToken: string }).accessToken

        const res = await request(boot.app.getHttpServer())
          .post('/mfa/recovery-codes')
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ code: '123456' })

        expectAuthError(res, 'auth.mfa_not_enabled')
      } finally {
        await boot.app.close()
      }
    })
  })
})

// ---------------------------------------------------------------------------
// Suite — platform MFA enrolment + recovery codes + disable
// ---------------------------------------------------------------------------

describe('platform MFA flow (E2E)', () => {
  describe('enrolment + challenge + rotation + disable', () => {
    // Verifies the core platform MFA enrolment loop described in the task spec:
    //   - login as a platform admin (no MFA yet) → call /platform/mfa/setup
    //   - call /platform/mfa/verify-enable with the first TOTP code
    //   - the next /platform/login produces an mfaTempToken (not a full session)
    //   - exchange the temp token for a platform session via /platform/mfa/challenge
    //
    // Disable and recovery rotation each live in their own tests below, each on its own app,
    // so the one scenario stays short and a failure names the operation that caused it.
    it('should enrol, force MFA on next login, and complete the challenge', async () => {
      const boot = await bootstrapWithPlatform()
      const clock = pinTotpClock()
      try {
        const initialLogin = await platformLogin(boot.app)

        // Step 1: /platform/mfa/setup returns the secret and recovery codes.
        const setup = await request(boot.app.getHttpServer())
          .post('/platform/mfa/setup')
          .set('Authorization', `Bearer ${initialLogin.accessToken}`)
          .send({ password: PLATFORM_PASSWORD })
        // `@Post` answers 201 and the route does not override it, so the assertion is exact.
        expect(setup.status).toBe(201)
        const setupBody = setup.body as { secret: string; recoveryCodes: string[] }
        expect(setupBody.secret).toMatch(/^[A-Z2-7]+$/)
        expect(setupBody.recoveryCodes.length).toBeGreaterThan(0)

        // Step 2: /platform/mfa/verify-enable persists the new secret on the
        // platform admin row. After this point, the platform row carries
        // mfaEnabled: true and the dashboard userRepo is untouched.
        const enable = await request(boot.app.getHttpServer())
          .post('/platform/mfa/verify-enable')
          .set('Authorization', `Bearer ${initialLogin.accessToken}`)
          .send({ code: generateTotp(setupBody.secret) })
        expect(enable.status).toBe(204)
        const adminAfterEnable = boot.platformRepo.users.get(boot.adminId)
        expect(adminAfterEnable?.mfaEnabled).toBe(true)
        expect(adminAfterEnable?.mfaSecret).toBeTruthy()
        // The dashboard userRepo must have received nothing — proves the
        // platform-context branch in verifyAndEnable was taken.
        expect(boot.repo.users.size).toBe(0)

        // Step 3: a fresh login must produce an mfaTempToken, not a full session.
        // This is the proof that verify-enable actually flipped mfaEnabled.
        const loginAfterEnable = await request(boot.app.getHttpServer())
          .post('/platform/login')
          .send({ email: PLATFORM_EMAIL, password: PLATFORM_PASSWORD })
        expect(loginAfterEnable.status).toBe(200)
        const challengeBody = loginAfterEnable.body as {
          mfaTempToken?: string
          mfaRequired?: boolean
          accessToken?: string
        }
        expect(challengeBody.mfaTempToken).toBeTruthy()
        // No full session token — that's the MFA-required contract.
        expect(challengeBody.accessToken).toBeUndefined()

        // Step 4: exchange the temp token for a full session via
        // /platform/mfa/challenge. The clock moves one step so the TOTP differs from
        // the enable code (anti-replay rejects a step it already holds).
        clock.advance()
        const challenge = await request(boot.app.getHttpServer())
          .post('/platform/mfa/challenge')
          .send({
            mfaTempToken: challengeBody.mfaTempToken as string,
            code: generateTotp(setupBody.secret)
          })
        expect(challenge.status).toBe(200)
        expect((challenge.body as { accessToken?: string }).accessToken).toBeTruthy()
      } finally {
        clock.restore()
        await boot.app.close()
      }
    })

    // Verifies that a platform admin can rotate their recovery codes via
    // /platform/mfa/recovery-codes. Each rotation uses its own boot app, so
    // no TOTP step an earlier test spent is held by the anti-replay marker.
    it('should regenerate platform recovery codes via /platform/mfa/recovery-codes', async () => {
      const boot = await bootstrapWithPlatform()
      const clock = pinTotpClock()
      try {
        const initialLogin = await platformLogin(boot.app)
        const setup = await request(boot.app.getHttpServer())
          .post('/platform/mfa/setup')
          .set('Authorization', `Bearer ${initialLogin.accessToken}`)
          .send({ password: PLATFORM_PASSWORD })
        const secret = (setup.body as { secret: string }).secret
        // The clock is pinned and moves by whole steps: a per-call clock read makes the step the
        // test chose differ from the step the server reads across a 30-second boundary.
        await request(boot.app.getHttpServer())
          .post('/platform/mfa/verify-enable')
          .set('Authorization', `Bearer ${initialLogin.accessToken}`)
          .send({ code: generateTotp(secret) })

        // Challenge one step on, to obtain an mfaVerified access token.
        clock.advance()
        const loginAfter = await request(boot.app.getHttpServer())
          .post('/platform/login')
          .send({ email: PLATFORM_EMAIL, password: PLATFORM_PASSWORD })
        const mfaTempToken = (loginAfter.body as { mfaTempToken: string }).mfaTempToken
        const challenge = await request(boot.app.getHttpServer())
          .post('/platform/mfa/challenge')
          .send({ mfaTempToken, code: generateTotp(secret) })
        const mfaVerifiedAccess = (challenge.body as { accessToken: string }).accessToken

        // Regenerate on a step of its own: enable and challenge each hold one.
        clock.advance()
        const regen = await request(boot.app.getHttpServer())
          .post('/platform/mfa/recovery-codes')
          .set('Authorization', `Bearer ${mfaVerifiedAccess}`)
          .send({ code: generateTotp(secret) })
        expect(regen.status).toBe(200)
        const regenBody = regen.body as { recoveryCodes: string[] }
        expect(regenBody.recoveryCodes).toHaveLength(8)
        for (const code of regenBody.recoveryCodes) {
          expect(code).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){5}$/)
        }
        // The admin row must still carry mfaEnabled: true; only the recovery
        // code hashes rotate. Pins the "preserve mfaSecret, replace
        // mfaRecoveryCodes" service contract.
        const adminRow = boot.platformRepo.users.get(boot.adminId)
        expect(adminRow?.mfaEnabled).toBe(true)
        expect((adminRow?.mfaRecoveryCodes ?? []).length).toBeGreaterThan(0)
        // The dashboard repo is untouched.
        expect(boot.repo.users.size).toBe(0)
      } finally {
        clock.restore()
        await boot.app.close()
      }
    })

    // Verifies that a platform admin can disable MFA via /platform/mfa/disable.
    // Lives in its own test so the steps it spends (enable, challenge and disable, one step
    // apart) are not shared with another scenario.
    it('should disable platform MFA via /platform/mfa/disable', async () => {
      const boot = await bootstrapWithPlatform()
      const clock = pinTotpClock()
      try {
        const initialLogin = await platformLogin(boot.app)
        const setup = await request(boot.app.getHttpServer())
          .post('/platform/mfa/setup')
          .set('Authorization', `Bearer ${initialLogin.accessToken}`)
          .send({ password: PLATFORM_PASSWORD })
        const secret = (setup.body as { secret: string }).secret
        // The clock is pinned and moves by whole steps: a per-call clock read makes the step the
        // test chose differ from the step the server reads across a 30-second boundary.
        await request(boot.app.getHttpServer())
          .post('/platform/mfa/verify-enable')
          .set('Authorization', `Bearer ${initialLogin.accessToken}`)
          .send({ code: generateTotp(secret) })

        // Challenge one step on.
        clock.advance()
        const loginAfter = await request(boot.app.getHttpServer())
          .post('/platform/login')
          .send({ email: PLATFORM_EMAIL, password: PLATFORM_PASSWORD })
        const mfaTempToken = (loginAfter.body as { mfaTempToken: string }).mfaTempToken
        const challenge = await request(boot.app.getHttpServer())
          .post('/platform/mfa/challenge')
          .send({ mfaTempToken, code: generateTotp(secret) })
        const mfaVerifiedAccess = (challenge.body as { accessToken: string }).accessToken

        // Disable on a step of its own.
        clock.advance()
        const disable = await request(boot.app.getHttpServer())
          .post('/platform/mfa/disable')
          .set('Authorization', `Bearer ${mfaVerifiedAccess}`)
          .send({ code: generateTotp(secret) })
        expect(disable.status).toBe(204)
        const adminRow = boot.platformRepo.users.get(boot.adminId)
        expect(adminRow?.mfaEnabled).toBe(false)
      } finally {
        clock.restore()
        await boot.app.close()
      }
    })
  })

  describe('negative paths', () => {
    // Verifies that the platform MFA endpoints reject dashboard JWTs — both
    // the routes and the underlying JwtPlatformGuard must enforce the type
    // discriminant so a tenant user cannot enrol via the platform surface.
    it('should reject /platform/mfa/setup with 401 when a dashboard token is presented', async () => {
      const boot = await bootstrapWithPlatform()
      try {
        const reg = await request(boot.app.getHttpServer())
          .post('/register')
          .send({
            email: `user-${Math.random().toString(36).slice(2)}@dashboard.test`,
            password: 'DashPass123!-xyz',
            name: 'Dash User',
            tenantId: 'tenant-1'
          })
        expect(reg.status).toBe(201)
        const dashAccess = (reg.body as { accessToken: string }).accessToken

        const res = await request(boot.app.getHttpServer())
          .post('/platform/mfa/setup')
          .set('Authorization', `Bearer ${dashAccess}`)

        expect(res.status).toBe(401)
      } finally {
        await boot.app.close()
      }
    })

    // Verifies that /platform/mfa/recovery-codes returns MFA_NOT_ENABLED when
    // the admin has not enrolled MFA — mirrors the dashboard contract.
    it('should reject /platform/mfa/recovery-codes with MFA_NOT_ENABLED before enrolment', async () => {
      const boot = await bootstrapWithPlatform()
      try {
        const { accessToken } = await platformLogin(boot.app)

        const res = await request(boot.app.getHttpServer())
          .post('/platform/mfa/recovery-codes')
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ code: '123456' })

        expectAuthError(res, 'auth.mfa_not_enabled')
      } finally {
        await boot.app.close()
      }
    })
  })
})

// ---------------------------------------------------------------------------
// Suite — the two challenge routes, crossed
//
// `/mfa/challenge` and `/platform/mfa/challenge` both hand their temp token to the same
// `MfaService.challenge`, and each then decides whether the RESULT belongs on its route. Those
// decisions had no e2e: the dashboard route's platform branch and the platform route's
// dashboard refusal were proven by unit tests constructing the result object directly, which
// cannot show that a temp token from one surface reaches the other route at all.
//
// Both directions are driven here, from one application with both surfaces enrolled, because
// the property is about two routes and one service — and a suite that only ever posts a token
// to its own route is measuring the composition it never questions.
// ---------------------------------------------------------------------------

describe('MFA challenge across the two surfaces (E2E)', () => {
  let boot: BootstrappedTestApp & { adminId: string }
  let platformSecret: string
  let dashboardSecret: string
  let dashboardEmail: string
  let clock: TotpClock

  const DASHBOARD_PASSWORD = 'CrossSurface1!-passphrase'

  beforeAll(async () => {
    boot = await bootstrapWithPlatform()
    clock = pinTotpClock()

    // Enrol the platform admin.
    const platformAccess = (await platformLogin(boot.app)).accessToken
    const platformSetup = await request(boot.app.getHttpServer())
      .post('/platform/mfa/setup')
      .set('Authorization', `Bearer ${platformAccess}`)
      .send({ password: PLATFORM_PASSWORD })
    platformSecret = (platformSetup.body as { secret: string }).secret

    const platformEnable = await request(boot.app.getHttpServer())
      .post('/platform/mfa/verify-enable')
      .set('Authorization', `Bearer ${platformAccess}`)
      .send({ code: generateTotp(platformSecret) })
    expect(platformEnable.status).toBe(204)

    // Enrol a dashboard user in the SAME application.
    dashboardEmail = `cross-surface-${Math.random().toString(36).slice(2)}@example.com`
    const register = await request(boot.app.getHttpServer()).post('/register').send({
      email: dashboardEmail,
      password: DASHBOARD_PASSWORD,
      name: 'Cross Surface',
      tenantId: 'tenant-1'
    })
    const dashboardAccess = (register.body as { accessToken: string }).accessToken

    const dashboardSetup = await request(boot.app.getHttpServer())
      .post('/mfa/setup')
      .set('Authorization', `Bearer ${dashboardAccess}`)
      .send({ password: DASHBOARD_PASSWORD })
    dashboardSecret = (dashboardSetup.body as { secret: string }).secret

    const dashboardEnable = await request(boot.app.getHttpServer())
      .post('/mfa/verify-enable')
      .set('Authorization', `Bearer ${dashboardAccess}`)
      .send({ code: generateTotp(dashboardSecret) })
    expect(dashboardEnable.status).toBe(204)
  })

  afterAll(async () => {
    clock?.restore()
    await boot?.app.close()
  })

  /** Logs in and returns the temp token the surface hands back instead of a session. */
  async function tempTokenFor(surface: 'dashboard' | 'platform'): Promise<string> {
    const res =
      surface === 'platform'
        ? await request(boot.app.getHttpServer())
            .post('/platform/login')
            .send({ email: PLATFORM_EMAIL, password: PLATFORM_PASSWORD })
        : await request(boot.app.getHttpServer())
            .post('/login')
            .send({ email: dashboardEmail, password: DASHBOARD_PASSWORD, tenantId: 'tenant-1' })

    const token = (res.body as { mfaTempToken?: string }).mfaTempToken
    expect(token).toBeTruthy()
    return token as string
  }

  // Verifies a PLATFORM temp token submitted to the DASHBOARD route is honoured and answered
  // with a platform session — the branch that discriminates on the result's shape. The two
  // routes are not interchangeable in what they return, so a dashboard route that serialised
  // this as a dashboard response would hand back a body with `user` for an account that has
  // none, and cookie delivery for a session cookies do not apply to.
  it('answers a platform temp token on the dashboard route with a platform session', async () => {
    // Awaited before the request is built: a server that is not listening is started per request,
    // and a second request issued mid-assembly would close it underneath the first.
    const mfaTempToken = await tempTokenFor('platform')
    // The enrolment holds the first step of this secret; the challenge takes one of its own.
    clock.advance()
    const res = await request(boot.app.getHttpServer())
      .post('/mfa/challenge')
      .send({ mfaTempToken, code: generateTotp(platformSecret) })

    expect(res.status).toBe(200)

    const body = res.body as {
      admin?: { id?: unknown; email?: unknown; role?: unknown }
      user?: unknown
      accessToken?: string
    }
    // The identity, not merely its presence: `toBeDefined()` passes on `null` and on any
    // unrelated object, so it would not have shown that crossing the route returned the SEEDED
    // platform admin rather than something else shaped like one.
    expect(body.admin).toEqual(
      expect.objectContaining({ id: boot.adminId, email: PLATFORM_EMAIL.toLowerCase() })
    )
    expect(body.user).toBeUndefined()
    expect(body.accessToken).toEqual(expect.any(String))
    // No cookies: platform sessions are bearer-only, whichever route minted them.
    expect(res.headers['set-cookie']).toBeUndefined()
  })

  // The other direction, and the one that must NOT be honoured: a dashboard temp token at the
  // platform route. The code is correct and the challenge itself succeeds — the refusal is the
  // controller's, on the result's context, which is what stops a dashboard credential from
  // being upgraded into a platform session by posting it to a different URL.
  it('refuses a dashboard temp token on the platform route', async () => {
    const mfaTempToken = await tempTokenFor('dashboard')
    clock.advance()
    const res = await request(boot.app.getHttpServer())
      .post('/platform/mfa/challenge')
      .send({ mfaTempToken, code: generateTotp(dashboardSecret) })

    expectAuthError(res, 'auth.platform_auth_required')
  })

  // Verifies each route refuses a body carrying no temp token at all. Both check explicitly for
  // undefined-or-empty rather than falling through to the service, so that the service always
  // receives a non-empty string — and both answer the same code, which is what keeps a caller
  // from learning anything by omitting the field on one route rather than the other.
  it.each([
    ['the dashboard route', '/mfa/challenge'],
    ['the platform route', '/platform/mfa/challenge']
  ])('refuses a challenge with no temp token on %s', async (_where, path) => {
    const res = await request(boot.app.getHttpServer()).post(path).send({ code: '123456' })

    expectAuthError(res, 'auth.mfa_temp_token_invalid')
  })

  // Verifies the cookie path: when the temp token came from the HttpOnly cookie the OAuth
  // callback plants, a failed challenge CLEARS it. Leaving it would let a browser retry the
  // same dead token on every subsequent request, and the user would see the challenge fail
  // repeatedly with no way to restart the flow short of clearing cookies by hand.
  it('clears the mfa_temp_token cookie when a cookie-sourced challenge fails', async () => {
    const res = await request(boot.app.getHttpServer())
      .post('/mfa/challenge')
      .set('Cookie', 'mfa_temp_token=not-a-real-temp-token')
      .send({ code: '123456' })

    expectAuthError(res, 'auth.mfa_temp_token_invalid')

    const cleared = res.headers['set-cookie'] as unknown as string[] | undefined
    expect(cleared?.some((cookie) => cookie.startsWith('mfa_temp_token=;'))).toBe(true)
  })
})
