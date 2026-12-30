/**
 * @fileoverview A real `ReauthenticationService` over mocked collaborators, for a spec that must
 * prove what the callers hand it rather than what a mock of it would accept.
 *
 * @layer Test
 */

import { settleDefaults, settleMocks } from '../../__tests__/settle-mocks'
import { resolveOptions } from '../../config/resolved-options'
import { AuthRedisService } from '../../redis/auth-redis.service'
import { BruteForceService } from '../brute-force.service'
import { MfaFlowLockoutService } from '../mfa-flow-lockout.service'
import { PasswordService } from '../password.service'
import { ReauthenticationService } from '../reauthentication.service'

/** A class instance whose named members are the doubles and whose other members are absent. */
function fake<T extends object>(
  type: { prototype: T },
  members: Partial<Record<keyof T, jest.Mock>>
): T {
  return Object.assign(Object.create(type.prototype), members)
}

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
  const redis = fake(AuthRedisService, {
    get: jest.fn(async (key: string) => (recentSignIn && key.startsWith('ra:') ? '1' : null))
  })
  const settle = settleMocks()
  settleDefaults(settle)
  const brute = fake(BruteForceService, {
    isLockedOut: jest.fn().mockResolvedValue(false),
    ...settle
  })
  const compareMock = jest.fn().mockResolvedValue(compare)
  const password = fake(PasswordService, { compare: compareMock })
  const options = resolveOptions({
    jwt: { secret: 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr' },
    roles: { hierarchy: { ADMIN: [] } },
    rateLimit: { enabled: true, clientIpSource: 'peer' }
  })
  const lockout = new MfaFlowLockoutService(options, brute)
  const service = new ReauthenticationService(options, redis, password, lockout)
  return { service, compare: compareMock }
}
