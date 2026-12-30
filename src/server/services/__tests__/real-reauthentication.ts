/**
 * @fileoverview A real `ReauthenticationService` over mocked collaborators, for a spec that must
 * prove what the callers hand it rather than what a mock of it would accept.
 *
 * @layer Test
 */

import { settleDefaults, settleMocks } from '../../__tests__/settle-mocks'
import type { AuthRedisService } from '../../redis/auth-redis.service'
import type { BruteForceService } from '../brute-force.service'
import { MfaFlowLockoutService } from '../mfa-flow-lockout.service'
import type { PasswordService } from '../password.service'
import { ReauthenticationService } from '../reauthentication.service'

/** The real service, with the password check the test drives. */
export interface RealReauthentication {
  readonly service: ReauthenticationService
  readonly compare: jest.Mock
}

/**
 * Builds the service over a store that holds, or does not hold, the recent sign-in mark.
 *
 * @param recentSignIn - Whether the store answers the `ra:` mark.
 * @param compare - What the password check answers.
 */
export function realReauthentication(recentSignIn: boolean, compare = false): RealReauthentication {
  const redis = {
    get: jest.fn(async (key: string) => (recentSignIn && key.startsWith('ra:') ? '1' : null))
  }
  const brute = { isLockedOut: jest.fn().mockResolvedValue(false), ...settleMocks() }
  settleDefaults(brute)
  const password = { compare: jest.fn().mockResolvedValue(compare) }
  const options = { hmacKey: 'k'.repeat(48) } as never
  const lockout = new MfaFlowLockoutService(options, brute as unknown as BruteForceService)
  const service = new ReauthenticationService(
    options,
    redis as unknown as AuthRedisService,
    password as unknown as PasswordService,
    lockout
  )
  return { service, compare: password.compare }
}
