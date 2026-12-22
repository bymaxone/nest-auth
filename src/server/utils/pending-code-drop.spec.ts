/**
 * @fileoverview The token the main entry binds and the one the `admin` subpath injects are one symbol,
 * and the bound function drops a record through the one-time code service and does nothing else.
 *
 * @layer Test
 */

import { OtpService } from '../services/otp.service'
import { BYMAX_AUTH_PENDING_CODE_DROP as ADMIN_TOKEN } from '../../admin/pending-code-drop'
import { BYMAX_AUTH_PENDING_CODE_DROP, PENDING_CODE_DROP } from './pending-code-drop'

describe('pending code drop', () => {
  // Scenario: the two bundles each declare the token. Expected: they are the same symbol.
  it('is one token for the main entry and the admin subpath', () => {
    expect(ADMIN_TOKEN).toBe(BYMAX_AUTH_PENDING_CODE_DROP)
  })

  // Scenario: the provider is registered in the module. Expected: it binds the token and asks the container for the one-time code service.
  it('is injected with the one-time code service', () => {
    const provider = PENDING_CODE_DROP as { provide: unknown; inject: unknown }
    expect(provider.provide).toBe(BYMAX_AUTH_PENDING_CODE_DROP)
    expect(provider.inject).toEqual([OtpService])
  })

  // Scenario: the factory is given the service. Expected: calling the drop invalidates that purpose and identifier, and the result has no other member.
  it('drops one record through the service', async () => {
    const invalidate = jest.fn().mockResolvedValue(undefined)
    const factory = (PENDING_CODE_DROP as { useFactory: (otp: unknown) => unknown }).useFactory
    const drop = factory({ invalidate, store: jest.fn(), verify: jest.fn() }) as (
      purpose: string,
      identifier: string
    ) => Promise<void>
    await drop('password_reset', 'h')
    expect(invalidate).toHaveBeenCalledWith('password_reset', 'h')
    expect(typeof drop).toBe('function')
    expect(Object.keys(drop)).toEqual([])
  })
})
