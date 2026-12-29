/**
 * Unit tests for {@link MfaChallengeService.proveDashboardCode}: the second-factor proof a flow
 * that opens no session asks for. It spends the sign-in challenge's attempt counter.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import { encrypt } from '../crypto/aes-gcm'
import { generateHotp, generateTotpSecret } from '../crypto/totp'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { generateRecoveryCodes } from '../utils/mfa-recovery-codes'
import { MfaChallengeService } from './mfa-challenge.service'

/** TEST FIXTURE ONLY: a structurally valid 32-byte AES-256-GCM key, not a credential. */
const KEY = Buffer.from('nest-auth-test-encryption-key-32').toString('base64')
const HMAC = 'f'.repeat(64)
const MFA = { encryptionKey: KEY, issuer: 'T', totpWindow: 1, recoveryCodeCount: 2 } as never

function build(
  account: Record<string, unknown>,
  over: { locked?: boolean; atLimit?: boolean; antiReplay?: boolean; claim?: boolean } = {}
): {
  service: MfaChallengeService
  lockout: Record<string, jest.Mock>
  records: Record<string, jest.Mock>
} {
  // The settle call answers as the real one does: a wrong proof is `wrong`, a right proof is `ok`
  // once its claim is won, and an account at the limit is `locked` whatever the proof.
  const lockout = {
    isLockedOut: jest.fn(async () => over.locked ?? false),
    settleCode: jest.fn(
      async (
        _flow: string,
        _context: string,
        _userId: string,
        _tenantId: string,
        proof: { valid: boolean; claim: () => Promise<boolean> }
      ) => {
        if (over.atLimit) return 'locked'
        if (!proof.valid) return 'wrong'
        return (await proof.claim()) ? 'ok' : 'wrong'
      }
    )
  }
  const records = {
    loadForDeletionProof: jest.fn(async () => account),
    claimTotp: jest.fn(async () => over.antiReplay ?? true),
    claimRecoveryCode: jest.fn(async () => over.claim ?? true),
    transition: jest.fn(async () => undefined),
    transitionForDeletionProof: jest.fn(async () => undefined),
    reencryptSecret: jest.fn(async () => undefined)
  }
  const service = new MfaChallengeService(
    { hmacKey: HMAC, previousHmacKeys: [] } as never,
    {} as never,
    null,
    {} as never,
    lockout as never,
    records as never,
    {} as never,
    {} as never,
    null
  )
  return { service, lockout, records }
}

function enrolled(
  codes: string[] = [],
  base32: string = generateTotpSecret().base32
): Record<string, unknown> {
  return {
    id: 'user-1',
    tenantId: 'tenant-1',
    email: 'a@b.co',
    mfaEnabled: true,
    mfaSecret: encrypt(base32, KEY),
    mfaRecoveryCodes: codes
  }
}

/** The code the authenticator shows for `base32` at this moment. */
function currentCode(base32: string): string {
  return generateHotp(base32, Math.floor(Date.now() / 30_000))
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const err: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e
  )
  expect(err).toBeInstanceOf(AuthException)
  return JSON.stringify((err as AuthException).getResponse())
}

describe('MfaChallengeService.proveDashboardCode', () => {
  // Scenario: a valid TOTP code. Expected: it passes, is checked against anti-replay and the
  // challenge counter is reset.
  it('accepts a valid TOTP code and resets the attempt counter', async () => {
    const { base32 } = generateTotpSecret()
    const { service, lockout, records } = build(enrolled([], base32))

    await expect(
      service.proveDashboardCode('user-1', 'tenant-1', currentCode(base32), MFA)
    ).resolves.toBe(undefined)

    expect(records.claimTotp).toHaveBeenCalledTimes(1)
    expect(lockout.settleCode).toHaveBeenCalledWith(
      'challenge',
      'dashboard',
      'user-1',
      'tenant-1',
      expect.objectContaining({ valid: true })
    )
    expect(records.transition).not.toHaveBeenCalled()
  })

  // Scenario: a valid code whose replay claim is lost. Expected: MFA_INVALID_CODE, settled on the challenge counter.
  it('counts a replayed code on the sign-in challenge counter', async () => {
    const { base32 } = generateTotpSecret()
    const { service, lockout } = build(enrolled([], base32), { antiReplay: false })

    const body = await codeOf(
      service.proveDashboardCode('user-1', 'tenant-1', currentCode(base32), MFA)
    )

    expect(JSON.stringify(body)).toContain(AUTH_ERROR_CODES.MFA_INVALID_CODE)
    expect(lockout.settleCode).toHaveBeenCalledTimes(1)
  })

  // Scenario: a code that is wrong. Expected: MFA_INVALID_CODE, settled as invalid on the challenge counter.
  it('counts a wrong code on the sign-in challenge counter', async () => {
    const { base32 } = generateTotpSecret()
    const { service, lockout } = build(enrolled([], base32))

    const body = await codeOf(service.proveDashboardCode('user-1', 'tenant-1', '000000', MFA))

    expect(JSON.stringify(body)).toContain(AUTH_ERROR_CODES.MFA_INVALID_CODE)
    expect(lockout.settleCode).toHaveBeenCalledWith(
      'challenge',
      'dashboard',
      'user-1',
      'tenant-1',
      expect.objectContaining({ valid: false })
    )
  })

  // Scenario: a wrong code. Expected: the invalid-code line is written with the dashboard plane
  // and the challenge flow, and names no account.
  it('logs a wrong code with its plane and flow', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const { base32 } = generateTotpSecret()
    const { service } = build(enrolled([], base32))

    await codeOf(service.proveDashboardCode('user-1', 'tenant-1', '000000', MFA))

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'AUTH_MFA_CODE_INVALID',
        plane: 'dashboard',
        flow: 'challenge'
      })
    )
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/user-1|tenant-1/)
    warn.mockRestore()
  })

  // Scenario: the account sits at the ceiling. Expected: ACCOUNT_LOCKED before any code is read.
  it('refuses a locked account before reading the account', async () => {
    const { service, records } = build(enrolled(), { locked: true })

    const body = await codeOf(service.proveDashboardCode('user-1', 'tenant-1', '123456', MFA))

    expect(JSON.stringify(body)).toContain(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(records.loadForDeletionProof).not.toHaveBeenCalled()
  })

  // Scenario: the counter crosses the ceiling between the early read and the settle. Expected:
  // ACCOUNT_LOCKED, and no recovery code or secret migration is written.
  it('refuses with ACCOUNT_LOCKED when the settle finds the account at the limit', async () => {
    const { base32 } = generateTotpSecret()
    const { service, records } = build(enrolled([], base32), { atLimit: true })

    const body = await codeOf(
      service.proveDashboardCode('user-1', 'tenant-1', currentCode(base32), MFA)
    )

    expect(JSON.stringify(body)).toContain(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(records.transition).not.toHaveBeenCalled()
    expect(records.reencryptSecret).not.toHaveBeenCalled()
  })

  // Scenario: no second factor stored. Expected: MFA_NOT_ENABLED.
  it.each([
    ['disabled', { mfaEnabled: false, mfaSecret: null }],
    ['no secret', { mfaEnabled: true, mfaSecret: null }]
  ])('refuses an account with %s', async (_name, patch) => {
    const { service } = build({ ...enrolled(), ...patch })

    const body = await codeOf(service.proveDashboardCode('user-1', 'tenant-1', '123456', MFA))

    expect(JSON.stringify(body)).toContain(AUTH_ERROR_CODES.MFA_NOT_ENABLED)
  })

  // Scenario: a stored recovery code is submitted. Expected: it is claimed and spent from the
  // stored list.
  it('claims and spends a recovery code', async () => {
    const { plainCodes, hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { service, records } = build(enrolled(hashedCodes))

    await service.proveDashboardCode('user-1', 'tenant-1', plainCodes[0] ?? '', MFA)

    expect(records.claimRecoveryCode).toHaveBeenCalledTimes(1)
    // The deletion proof's own serialized transition, never the status-gated one.
    expect(records.transitionForDeletionProof).toHaveBeenCalledTimes(1)
    expect(records.transition).not.toHaveBeenCalled()
  })

  // Scenario: a recovery code another request already claimed. Expected: refused as a wrong code.
  it('refuses a recovery code that was already claimed', async () => {
    const { plainCodes, hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { service, records } = build(enrolled(hashedCodes), { claim: false })

    const body = await codeOf(
      service.proveDashboardCode('user-1', 'tenant-1', plainCodes[0] ?? '', MFA)
    )

    expect(JSON.stringify(body)).toContain(AUTH_ERROR_CODES.MFA_INVALID_CODE)
    expect(records.transition).not.toHaveBeenCalled()
  })

  // Scenario: a recovery-shaped code that matches nothing stored. Expected: a wrong code.
  it('refuses a code that matches no stored recovery code', async () => {
    const { hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { service } = build(enrolled(hashedCodes))

    const body = await codeOf(
      service.proveDashboardCode('user-1', 'tenant-1', 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', MFA)
    )

    expect(JSON.stringify(body)).toContain(AUTH_ERROR_CODES.MFA_INVALID_CODE)
  })

  // Scenario: a TOTP code against a secret held under a retired key. Expected: it passes and the
  // secret is re-encrypted in the background.
  it('re-encrypts a secret held under a retired key', async () => {
    const { base32 } = generateTotpSecret()
    const old = Buffer.from('nest-auth-test-encryption-OLD-32').toString('base64')
    const account = { ...enrolled(), mfaSecret: encrypt(base32, old) }
    const { service, records } = build(account)

    await service.proveDashboardCode('user-1', 'tenant-1', currentCode(base32), {
      encryptionKey: KEY,
      previousEncryptionKeys: [old],
      issuer: 'T',
      totpWindow: 1,
      recoveryCodeCount: 2
    } as never)

    expect(records.reencryptSecret).toHaveBeenCalledTimes(1)
  })
})
