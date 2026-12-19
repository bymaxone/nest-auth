/**
 * @fileoverview `AuthRateLimitIdentity` as `BymaxAuthRateLimitModule` provides it, on a booted application.
 *
 * @layer Test
 */

import { Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  AuthRateLimitIdentity,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'
import type { AuthRateLimitPlane } from '@bymax-one/nest-auth'

import { BymaxAuthRateLimitModule } from './bymax-auth-rate-limit.module'

const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: { get: jest.fn(), set: jest.fn(), ping: jest.fn().mockResolvedValue('PONG') }
}
const USERS = { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} }

async function identityOf(planes?: readonly AuthRateLimitPlane[]): Promise<AuthRateLimitIdentity> {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () =>
      ({
        jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
        roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
        rateLimit: { enabled: true, clientIpSource: 'peer' }
      }) as never,
    extraProviders: [REDIS, USERS] as never
  })
  @Module({
    imports: [
      auth,
      BymaxAuthRateLimitModule.forRoot({ auth, ...(planes === undefined ? {} : { planes }) })
    ]
  })
  class Host {}
  const moduleRef = await Test.createTestingModule({ imports: [Host] }).compile()
  return moduleRef.get(AuthRateLimitIdentity)
}

describe('AuthRateLimitIdentity on a booted application', () => {
  it('names nobody for a request with no credential', async () => {
    const identity = await identityOf()
    await expect(identity.identify({ headers: {} })).resolves.toBeUndefined()
  })

  it('names nobody for a bearer token that is not a valid token, and does not throw', async () => {
    const identity = await identityOf()
    await expect(
      identity.identify({ headers: { authorization: 'Bearer not-a-jwt' } })
    ).resolves.toBeUndefined()
  })

  it('accepts a plane list', async () => {
    const identity = await identityOf(['dashboard'])
    await expect(
      identity.identify({ headers: { authorization: 'Bearer not-a-jwt' } })
    ).resolves.toBeUndefined()
  })
})
