/**
 * @fileoverview `JwtPlatformGuard` in cookie delivery: the origin is judged before the credential is read.
 *
 * @layer Test
 */

import { Reflector } from '@nestjs/core'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { JwtService } from '@nestjs/jwt'

import { resolveOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthRevocationService } from '../services/auth-revocation.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { JwtPlatformGuard } from './jwt-platform.guard'

const ORIGIN = 'https://admin.example.com'
const SECRET = 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr'

function build() {
  const extract = jest.fn().mockReturnValue(undefined)
  const options = resolveOptions({
    jwt: { secret: SECRET },
    roles: { hierarchy: { ADMIN: [] }, platformHierarchy: { ADMIN: [] } },
    rateLimit: { clientIpSource: 'peer' },
    platform: { enabled: true, tokenDelivery: 'cookie', trustedOrigins: [ORIGIN] }
  })
  const delivery = new TokenDeliveryService(options)
  jest.spyOn(delivery, 'extractPlatformAccessToken').mockImplementation(extract)
  const reflector = new Reflector()
  jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false)
  const guard = new JwtPlatformGuard(
    new JwtService(),
    delivery,
    Object.create(AuthRevocationService.prototype),
    { assertPlatformAccountUsable: jest.fn().mockResolvedValue(undefined) } as never,
    reflector,
    options
  )
  return { guard, extract }
}

function context(method: string, headers: Record<string, string>): ExecutionContextHost {
  return new ExecutionContextHost([{ method, headers }])
}

describe('JwtPlatformGuard in cookie delivery', () => {
  // Scenario: a cross-site POST carrying the cookies. Expected: refused as untrusted before any token is read.
  it('refuses a cross-site write before it reads the credential', async () => {
    const { guard, extract } = build()

    await expect(
      guard.canActivate(context('POST', { 'sec-fetch-site': 'cross-site' }))
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.UNTRUSTED_ORIGIN } } })
    expect(extract).not.toHaveBeenCalled()
  })

  // Scenario: a trusted write with no credential. Expected: the usual token error, so the origin check passed.
  it('lets a trusted write on to the credential check', async () => {
    const { guard, extract } = build()

    await expect(guard.canActivate(context('DELETE', { origin: ORIGIN }))).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } }
    })
    expect(extract).toHaveBeenCalledTimes(1)
  })

  // Scenario: a cross-site GET. Expected: not an origin refusal; a read writes nothing.
  it('does not judge the origin of a read', async () => {
    const { guard } = build()

    await expect(
      guard.canActivate(context('GET', { 'sec-fetch-site': 'cross-site' }))
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } } })
  })
})
