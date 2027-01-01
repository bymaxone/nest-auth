/**
 * @fileoverview The second-factor proof that withdraws a scheduled deletion runs through the REAL
 * record service: a recovery code spends, and a secret held under a retired key re-encrypts, on an
 * account whose deletion is scheduled, while every other transition keeps refusing that account.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { encrypt } from '../crypto/aes-gcm'
import { generateHotp, generateTotpSecret } from '../crypto/totp'
import { generateRecoveryCodes } from '../utils/mfa-recovery-codes'
import { decryptWithRotation } from '../utils/mfa-secret-cipher'
import { expectEvent } from '../__tests__/log-events'
import { MfaChallengeService } from './mfa-challenge.service'
import { MfaManagementService } from './mfa-management.service'
import { MfaRecordService } from './mfa-record.service'

/** TEST FIXTURE ONLY: structurally valid 32-byte AES-256-GCM keys, not credentials. */
const KEY = Buffer.from('nest-auth-test-encryption-key-32').toString('base64')
const OLD_KEY = Buffer.from('nest-auth-test-retired-key-32-by').toString('base64')
const HMAC = 'f'.repeat(64)
const MFA = { encryptionKey: KEY, issuer: 'T', totpWindow: 1, recoveryCodeCount: 2 } as never
const MFA_ROTATED = {
  encryptionKey: KEY,
  previousEncryptionKeys: [OLD_KEY],
  issuer: 'T',
  totpWindow: 1,
  recoveryCodeCount: 2
} as never
const SCHEDULED = new Date('2030-01-01T00:00:00.000Z')

type Row = Record<string, unknown>

/** The lockout and token doubles the two services are built over. */
function doubles(): { lockout: unknown; tokenManager: unknown } {
  const lockout = {
    isLockedOut: jest.fn(async () => false),
    settleCode: jest.fn(
      async (
        _f: string,
        _c: string,
        _u: string,
        _t: string,
        proof: { valid: boolean; claim: () => Promise<boolean> }
      ) => (proof.valid && (await proof.claim()) ? 'ok' : 'wrong')
    )
  }
  const tokenManager = {
    verifyMfaTempToken: jest.fn(async () => ({
      userId: 'user-1',
      context: 'dashboard',
      tenantId: 'tenant-1',
      epoch: 0,
      jti: 'jti-1'
    }))
  }
  return { lockout, tokenManager }
}

/** The real record service and challenge service over an in-memory account row. */
function build(row: Row): {
  challenge: MfaChallengeService
  management: MfaManagementService
  records: MfaRecordService
  row: Row
} {
  const options = {
    hmacKey: HMAC,
    previousHmacKeys: [],
    blockedStatuses: ['BANNED'],
    tenants: { mode: 'off' }
  } as never
  const repo = {
    findById: jest.fn(async () => row),
    updateMfa: jest.fn(async (arg: { data: Row }) => {
      Object.assign(row, arg.data)
    })
  }
  const redis = {
    setIfAbsent: jest.fn(async () => true),
    setnx: jest.fn(async () => true),
    eval: jest.fn(async () => 1)
  }
  const records = new MfaRecordService(options, repo as never, null, redis as never)
  const { lockout, tokenManager } = doubles()
  const management = new MfaManagementService(
    options,
    null,
    redis as never,
    lockout as never,
    records,
    {} as never,
    {} as never,
    repo as never,
    null
  )
  const challenge = new MfaChallengeService(
    options,
    {} as never,
    null,
    tokenManager as never,
    lockout as never,
    records,
    {} as never,
    {} as never,
    null
  )
  return { challenge, management, records, row }
}

function account(over: Row, base32: string, codes: string[], key = KEY): Row {
  return {
    id: 'user-1',
    tenantId: 'tenant-1',
    email: 'a@b.co',
    status: 'ACTIVE',
    mfaEnabled: true,
    mfaSecret: encrypt(base32, key),
    mfaRecoveryCodes: codes,
    ...over
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve))
}

describe('the deletion proof on an account whose deletion is scheduled', () => {
  it.each<[string, Row]>([
    ['scheduled', { deletionScheduledAt: SCHEDULED }],
    ['scheduled and banned', { deletionScheduledAt: SCHEDULED, status: 'BANNED' }]
  ])('spends a recovery code (%s) and keeps the rest of the row', async (_name, over) => {
    const { base32 } = generateTotpSecret()
    const { plainCodes, hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { challenge, row } = build(account(over, base32, hashedCodes))

    await expect(
      challenge.proveDashboardCode('user-1', 'tenant-1', plainCodes[0] as string, MFA)
    ).resolves.toBeUndefined()

    expect(row['mfaRecoveryCodes']).toEqual([hashedCodes[1]])
    expect(row['deletionScheduledAt']).toBe(SCHEDULED)
    expect(row['status']).toBe(over['status'] ?? 'ACTIVE')
  })

  it('re-encrypts a secret held under a retired key', async () => {
    const { base32 } = generateTotpSecret()
    const { challenge, row } = build(
      account({ deletionScheduledAt: SCHEDULED }, base32, [], OLD_KEY)
    )
    const code = generateHotp(base32, Math.floor(Date.now() / 30_000))

    await challenge.proveDashboardCode('user-1', 'tenant-1', code, MFA_ROTATED)
    await flush()

    const stored = row['mfaSecret'] as string
    expect(decryptWithRotation(stored, { encryptionKey: KEY })).toEqual({
      secret: base32,
      stale: false
    })
  })
})

describe('the deletion proof reads the row inside the lock by its deletion state', () => {
  const STARTED = new Date('2030-01-02T00:00:00.000Z')

  // Scenario: a banned account with nothing scheduled proves with a recovery code. Expected: the
  // status gate still refuses it, and the codes stay.
  it('refuses a banned account with no date and keeps its codes', async () => {
    const { base32 } = generateTotpSecret()
    const { plainCodes, hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { challenge, row } = build(account({ status: 'BANNED' }, base32, hashedCodes))

    await expect(
      challenge.proveDashboardCode('user-1', 'tenant-1', plainCodes[0] as string, MFA)
    ).rejects.toMatchObject({ response: { error: { code: 'auth.account_banned' } } })
    expect(row['mfaRecoveryCodes']).toEqual(hashedCodes)
  })

  // Scenario: the final deletion began between the first read and the lock. Expected: 409
  // auth.account_state_conflict, and neither the codes nor the secret are written.
  it.each<[string, Row]>([
    ['scheduled', { deletionScheduledAt: SCHEDULED, deletionStartedAt: STARTED }],
    ['banned', { deletionScheduledAt: SCHEDULED, deletionStartedAt: STARTED, status: 'BANNED' }]
  ])('refuses a row whose final deletion began (%s) and writes nothing', async (_n, over) => {
    const { base32 } = generateTotpSecret()
    const { plainCodes, hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { challenge, row } = build(account(over, base32, hashedCodes))
    const secret = row['mfaSecret']

    await expect(
      challenge.proveDashboardCode('user-1', 'tenant-1', plainCodes[0] as string, MFA)
    ).rejects.toMatchObject({ response: { error: { code: 'auth.account_state_conflict' } } })
    expect(row['mfaRecoveryCodes']).toEqual(hashedCodes)
    expect(row['mfaSecret']).toBe(secret)
  })

  // Scenario: an active account with no date proves with a recovery code. Expected: accepted.
  it('accepts an active account with no date', async () => {
    const { base32 } = generateTotpSecret()
    const { plainCodes, hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { challenge, row } = build(account({}, base32, hashedCodes))

    await expect(
      challenge.proveDashboardCode('user-1', 'tenant-1', plainCodes[0] as string, MFA)
    ).resolves.toBeUndefined()
    expect(row['mfaRecoveryCodes']).toEqual([hashedCodes[1]])
  })

  // Scenario: the detached re-encryption on a row whose final deletion began. Expected: it
  // resolves, the secret is unchanged and the failure is logged.
  it('does not re-encrypt a row whose final deletion began', async () => {
    const { base32 } = generateTotpSecret()
    const { records, row } = build(
      account({ deletionScheduledAt: SCHEDULED, deletionStartedAt: STARTED }, base32, [], OLD_KEY)
    )
    const before = row['mfaSecret']
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation()

    await expect(
      records.reencryptSecret('user-1', 'dashboard', base32, 'tenant-1', MFA_ROTATED, true)
    ).resolves.toBeUndefined()

    expect(row['mfaSecret']).toBe(before)
    expectEvent(spy, 'AUTH_STORE_FAILED', { operation: 'mfa_reencryption', detail: '<error>' })
    spy.mockRestore()
  })
})

describe('every other transition keeps the status gate', () => {
  it('refuses a transition on a scheduled account and writes nothing', async () => {
    const { base32 } = generateTotpSecret()
    const { records, row } = build(account({ deletionScheduledAt: SCHEDULED }, base32, ['d']))
    const mutate = jest.fn(() => ({ mfaEnabled: false, mfaSecret: null, mfaRecoveryCodes: null }))

    await expect(
      records.transition('dashboard', 'user-1', 'tenant-1', mutate)
    ).rejects.toMatchObject({
      response: { error: { code: 'auth.account_pending_deletion' } }
    })
    expect(mutate).not.toHaveBeenCalled()
    expect(row['mfaRecoveryCodes']).toEqual(['d'])
  })

  // Scenario: the sign-in challenge, with a recovery code, on a scheduled account. Expected: 403
  // auth.account_pending_deletion, and the row keeps its codes.
  it('refuses the sign-in challenge and keeps the codes', async () => {
    const { base32 } = generateTotpSecret()
    const { plainCodes, hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { challenge, row } = build(
      account({ deletionScheduledAt: SCHEDULED }, base32, hashedCodes)
    )

    await expect(
      challenge.challenge('temp', plainCodes[0] as string, '1.1.1.1', 'ua', MFA)
    ).rejects.toMatchObject({ response: { error: { code: 'auth.account_pending_deletion' } } })
    expect(row['mfaRecoveryCodes']).toEqual(hashedCodes)
  })

  // Scenario: a management call, regenerating the codes, on a scheduled account. Expected: the
  // same 403, and the codes stay.
  it('refuses regenerating the recovery codes and keeps the codes', async () => {
    const { base32 } = generateTotpSecret()
    const { hashedCodes } = generateRecoveryCodes(2, HMAC)
    const { management, row } = build(
      account({ deletionScheduledAt: SCHEDULED }, base32, hashedCodes)
    )

    await expect(
      management.regenerateRecoveryCodes(
        'user-1',
        '123456',
        '1.1.1.1',
        'ua',
        'dashboard',
        'tenant-1',
        MFA
      )
    ).rejects.toMatchObject({ response: { error: { code: 'auth.account_pending_deletion' } } })
    expect(row['mfaRecoveryCodes']).toEqual(hashedCodes)
  })

  // Scenario: the default re-encryption on a scheduled account. Expected: it resolves after
  // logging the store failure, and the secret is untouched.
  it('does not re-encrypt through the default path on a scheduled account', async () => {
    const { base32 } = generateTotpSecret()
    const { records, row } = build(account({ deletionScheduledAt: SCHEDULED }, base32, [], OLD_KEY))
    const before = row['mfaSecret']
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation()

    await expect(
      records.reencryptSecret('user-1', 'dashboard', base32, 'tenant-1', MFA_ROTATED)
    ).resolves.toBeUndefined()

    expect(row['mfaSecret']).toBe(before)
    expectEvent(spy, 'AUTH_STORE_FAILED', { operation: 'mfa_reencryption', detail: '<error>' })
    spy.mockRestore()
  })
})
