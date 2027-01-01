/**
 * @fileoverview The tenant question every credential check asks: the gate answers it when there is
 * one, and with no gate `enforce` refuses with `FEATURE_NOT_CONFIGURED` while the other modes admit.
 *
 * @layer Test
 */

import {
  assertRefreshTenantUsable,
  assertTenantUsable,
  tenantObserver
} from './assert-tenant-usable'
import type { RefreshSession } from './refresh-session'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

type Mode = 'off' | 'observe' | 'enforce'

const optionsOf = (mode: Mode) => ({
  tenants: { mode, reservedLabels: [], cacheTtlSeconds: 0, minDeletionDelayDays: 1 }
})

/** A refresh session of the given owner. */
function sessionOf(userId: string, tenantId: string): RefreshSession {
  return {
    userId,
    tenantId,
    role: 'member',
    device: 'Browser',
    ip: '1.2.3.4',
    createdAt: '2026-01-01T00:00:00.000Z',
    familyId: '4d6e1c2a-8b3f-4a5e-9c7d-0e1f2a3b4c5d'
  } as RefreshSession
}

/** The code a refused call answered with, or `undefined` when it resolved. */
async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('assertTenantUsable', () => {
  it.each(['off', 'observe', 'enforce'] as const)(
    'asks the gate about the tenant when there is one, in %s',
    async (mode) => {
      // Scenario: a gate is present, whatever the mode.
      // Expected: the gate is asked once with the tenant id and its answer stands.
      const gate = { assertUsable: jest.fn().mockResolvedValue(undefined) }

      await assertTenantUsable(optionsOf(mode), gate, 'tenant-1')

      expect(gate.assertUsable).toHaveBeenCalledWith('tenant-1')
    }
  )

  it('passes the gate refusal through', async () => {
    // Scenario: the gate refuses the tenant.
    // Expected: the same refusal reaches the caller.
    const gate = {
      assertUsable: jest
        .fn()
        .mockRejectedValue(new AuthException(AUTH_ERROR_CODES.TENANT_SUSPENDED))
    }

    expect(await codeOf(assertTenantUsable(optionsOf('enforce'), gate, 'tenant-1'))).toBe(
      AUTH_ERROR_CODES.TENANT_SUSPENDED
    )
  })

  it('refuses with FEATURE_NOT_CONFIGURED when there is no gate in enforce', async () => {
    // Scenario: no gate, tenants.mode 'enforce'.
    // Expected: FEATURE_NOT_CONFIGURED.
    expect(await codeOf(assertTenantUsable(optionsOf('enforce'), null, 'tenant-1'))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
  })

  it.each(['off', 'observe'] as const)('admits with no gate in %s', async (mode) => {
    // Scenario: no gate, a non-enforce mode.
    // Expected: the call resolves.
    await expect(assertTenantUsable(optionsOf(mode), null, 'tenant-1')).resolves.toBeUndefined()
  })
})

describe('tenantObserver', () => {
  it.each(['off', 'observe', 'enforce'] as const)(
    'returns the gate itself when there is one, in %s',
    (mode) => {
      // Scenario: a gate is present.
      // Expected: the same object comes back.
      const gate = { assertUsable: jest.fn() }

      expect(tenantObserver(optionsOf(mode), gate)).toBe(gate)
    }
  )

  it.each(['off', 'observe'] as const)('returns none with no gate in %s', (mode) => {
    // Scenario: no gate, a non-enforce mode.
    // Expected: null, so the flow asks nobody.
    expect(tenantObserver(optionsOf(mode), null)).toBeNull()
  })

  it('returns an observer that refuses with FEATURE_NOT_CONFIGURED with no gate in enforce', async () => {
    // Scenario: no gate, tenants.mode 'enforce'.
    // Expected: an observer whose answer is the refusal, whatever tenant it is asked about.
    const observer = tenantObserver(optionsOf('enforce'), null)

    expect(observer).not.toBeNull()
    expect(await codeOf((observer as NonNullable<typeof observer>).assertUsable('tenant-1'))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
  })
})

describe('assertRefreshTenantUsable', () => {
  it('asks the gate about the seed tenant', async () => {
    // Scenario: a live seed, a gate, no grace record.
    // Expected: the gate is asked about the seed's tenant.
    const gate = { assertUsable: jest.fn().mockResolvedValue(undefined) }

    await assertRefreshTenantUsable(optionsOf('enforce'), gate, sessionOf('u', 'tenant-seed'), null)

    expect(gate.assertUsable).toHaveBeenCalledWith('tenant-seed')
  })

  it('asks the gate about the grace record in place of the seed', async () => {
    // Scenario: a grace record exists next to the seed.
    // Expected: the gate is asked about the grace record's tenant only.
    const gate = { assertUsable: jest.fn().mockResolvedValue(undefined) }

    await assertRefreshTenantUsable(
      optionsOf('enforce'),
      gate,
      sessionOf('u', 'tenant-seed'),
      sessionOf('u', 'tenant-grace')
    )

    expect(gate.assertUsable).toHaveBeenCalledTimes(1)
    expect(gate.assertUsable).toHaveBeenCalledWith('tenant-grace')
  })

  it('refuses with FEATURE_NOT_CONFIGURED when there is no gate in enforce', async () => {
    // Scenario: a live seed, no gate, tenants.mode 'enforce'.
    // Expected: FEATURE_NOT_CONFIGURED.
    expect(
      await codeOf(
        assertRefreshTenantUsable(optionsOf('enforce'), null, sessionOf('u', 'tenant-seed'), null)
      )
    ).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
  })

  it.each(['off', 'observe'] as const)('admits a live seed with no gate in %s', async (mode) => {
    // Scenario: a live seed, no gate, a non-enforce mode.
    // Expected: the call resolves.
    await expect(
      assertRefreshTenantUsable(optionsOf(mode), null, sessionOf('u', 'tenant-seed'), null)
    ).resolves.toBeUndefined()
  })

  it('returns early for the placeholder seed even in enforce with no gate', async () => {
    // Scenario: the placeholder record that names no user, no gate, tenants.mode 'enforce'.
    // Expected: nothing can be rotated from it, so nothing is asked and nothing is refused.
    await expect(
      assertRefreshTenantUsable(optionsOf('enforce'), null, sessionOf('', ''), null)
    ).resolves.toBeUndefined()
  })

  it('refuses a record that names a user and no tenant before asking anyone', async () => {
    // Scenario: a seed that names a user and no tenant, with a gate.
    // Expected: REFRESH_TOKEN_INVALID and the gate is not asked.
    const gate = { assertUsable: jest.fn() }

    expect(
      await codeOf(assertRefreshTenantUsable(optionsOf('enforce'), gate, sessionOf('u', ''), null))
    ).toBe(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID)

    expect(gate.assertUsable).not.toHaveBeenCalled()
  })
})
