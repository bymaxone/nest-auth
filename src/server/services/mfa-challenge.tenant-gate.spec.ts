/**
 * @fileoverview The MFA challenge asks the tenant gate about the temp token's tenant before the
 * lockout counter is read, so a refused tenant leaves the counter and the temp token untouched even
 * for an account that is locked.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { MfaChallengeService } from './mfa-challenge.service'

const MFA = { encryptionKey: 'unused', issuer: 'test', recoveryCodeCount: 8 } as never

/** The challenge service over doubles that record what they were asked. */
function build(
  locked: boolean,
  token: { context: 'dashboard' | 'platform'; tenantId: string | undefined } = {
    context: 'dashboard',
    tenantId: 'tenant-1'
  }
) {
  const refusal = new AuthException(AUTH_ERROR_CODES.TENANT_SUSPENDED)
  const gate = { assertUsable: jest.fn().mockRejectedValue(refusal) }
  const lockout = { isLockedOut: jest.fn().mockResolvedValue(locked) }
  const tokenManager = {
    verifyMfaTempToken: jest.fn().mockResolvedValue({
      userId: 'user-1',
      ...token,
      epoch: 0,
      jti: 'jti'
    }),
    consumeMfaTempToken: jest.fn()
  }
  const records = { loadAccount: jest.fn() }
  const service = new MfaChallengeService(
    { hmacKey: 'k', previousHmacKeys: [] } as never,
    {} as never,
    null,
    tokenManager as never,
    lockout as never,
    records as never,
    {} as never,
    {} as never,
    null,
    gate as never
  )
  return { service, gate, lockout, tokenManager, records }
}

/** The challenge service built with no tenant gate, over the given tenants mode. */
function buildWithoutGate(mode: 'off' | 'observe' | 'enforce', locked: boolean) {
  const lockout = { isLockedOut: jest.fn().mockResolvedValue(locked) }
  const tokenManager = {
    verifyMfaTempToken: jest.fn().mockResolvedValue({
      userId: 'user-1',
      context: 'dashboard',
      tenantId: 'tenant-1',
      epoch: 0,
      jti: 'jti'
    }),
    consumeMfaTempToken: jest.fn()
  }
  const records = { loadAccount: jest.fn() }
  const service = new MfaChallengeService(
    {
      hmacKey: 'k',
      previousHmacKeys: [],
      tenants: {
        mode,
        reservedLabels: [],
        cacheTtlSeconds: 30,
        minDeletionDelayDays: 1
      }
    } as never,
    {} as never,
    null,
    tokenManager as never,
    lockout as never,
    records as never,
    {} as never,
    {} as never,
    null,
    null
  )
  return { service, lockout, tokenManager, records }
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('MfaChallengeService and the tenant gate', () => {
  it.each([
    ['not locked', false],
    ['locked', true]
  ])(
    'answers the tenant refusal, not the lockout, for an account that is %s',
    async (_, locked) => {
      const { service, gate, lockout, tokenManager, records } = build(locked)

      expect(await codeOf(service.challenge('temp', '123456', '203.0.113.7', 'jest', MFA))).toBe(
        AUTH_ERROR_CODES.TENANT_SUSPENDED
      )

      expect(gate.assertUsable).toHaveBeenCalledWith('tenant-1')
      expect(lockout.isLockedOut).not.toHaveBeenCalled()
      expect(records.loadAccount).not.toHaveBeenCalled()
      expect(tokenManager.consumeMfaTempToken).not.toHaveBeenCalled()
    }
  )

  it('asks no tenant about a platform token and answers the lockout', async () => {
    const { service, gate } = build(true, { context: 'platform', tenantId: undefined })

    expect(await codeOf(service.challenge('temp', '123456', '203.0.113.7', 'jest', MFA))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_LOCKED
    )

    expect(gate.assertUsable).not.toHaveBeenCalled()
  })

  it('refuses with FEATURE_NOT_CONFIGURED and reads nothing when enforce has no gate', async () => {
    // Scenario: dashboard temp token, tenants.mode 'enforce', no TenantGateService built.
    // Expected: FEATURE_NOT_CONFIGURED; lockout, account read and temp-token consume are untouched.
    const { service, lockout, tokenManager, records } = buildWithoutGate('enforce', false)

    expect(await codeOf(service.challenge('temp', '123456', '203.0.113.7', 'jest', MFA))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )

    expect(lockout.isLockedOut).not.toHaveBeenCalled()
    expect(records.loadAccount).not.toHaveBeenCalled()
    expect(tokenManager.consumeMfaTempToken).not.toHaveBeenCalled()
  })

  it.each(['off', 'observe'] as const)(
    'admits past the tenant step with no gate when the mode is %s',
    async (mode) => {
      // Scenario: no gate and a non-enforce mode, over a locked account.
      // Expected: the flow reaches the lockout check and answers ACCOUNT_LOCKED.
      const { service, lockout } = buildWithoutGate(mode, true)

      expect(await codeOf(service.challenge('temp', '123456', '203.0.113.7', 'jest', MFA))).toBe(
        AUTH_ERROR_CODES.ACCOUNT_LOCKED
      )

      expect(lockout.isLockedOut).toHaveBeenCalled()
    }
  )
})
