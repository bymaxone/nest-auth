/**
 * @fileoverview {@link assertTenantBinding}: what a credential on a transport with no Express request is
 * refused for, and what is an outage the caller can retry.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, type AuthErrorCode } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { TenantResolverRequest } from '../interfaces/auth-module-options.interface'
import { assertTenantBinding } from './assert-tenant-binding'

const HANDSHAKE = { headers: { host: 'acme.example.com' }, url: '/' }

/** Options that enforce the binding with a resolver that runs `resolve`. */
function optionsOf(resolve: (req: TenantResolverRequest) => string | Promise<string>): {
  enforceTenantBinding: true
  tenantIdResolver: (req: TenantResolverRequest) => string | Promise<string>
  isTrustedProxy: () => boolean
} {
  return { enforceTenantBinding: true, tenantIdResolver: resolve, isTrustedProxy: () => false }
}

/** The code `run` rejected with. */
async function codeOf(run: () => Promise<unknown>): Promise<AuthErrorCode | undefined> {
  const error = await run().then(
    () => null,
    (e: unknown) => e
  )
  if (!(error instanceof AuthException)) return undefined
  return (error.getResponse() as { error: { code: AuthErrorCode } }).error.code
}

describe('assertTenantBinding', () => {
  it('admits the tenant the request resolves to', async () => {
    await expect(
      assertTenantBinding(
        optionsOf(() => 't-1'),
        HANDSHAKE,
        't-1'
      )
    ).resolves.toBeUndefined()
  })

  it('refuses another tenant as an invalid token', async () => {
    await expect(
      codeOf(() =>
        assertTenantBinding(
          optionsOf(() => 't-2'),
          HANDSHAKE,
          't-1'
        )
      )
    ).resolves.toBe(AUTH_ERROR_CODES.TOKEN_INVALID)
  })

  it('refuses a resolver that throws an ordinary error as an invalid token', async () => {
    const options = optionsOf(() => {
      throw new Error('unknown host')
    })

    await expect(codeOf(() => assertTenantBinding(options, HANDSHAKE, 't-1'))).resolves.toBe(
      AUTH_ERROR_CODES.TOKEN_INVALID
    )
  })

  it.each([AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, AUTH_ERROR_CODES.SERVICE_UNAVAILABLE])(
    'rethrows %s unchanged, so the caller sees the 503 and not an invalid token',
    async (code) => {
      const outage = new AuthException(code)
      const options = optionsOf(() => Promise.reject(outage))

      await expect(assertTenantBinding(options, HANDSHAKE, 't-1')).rejects.toBe(outage)
    }
  )

  it('does nothing when the binding is not enforced', async () => {
    const options = { ...optionsOf(() => 'other'), enforceTenantBinding: false } as never

    await expect(assertTenantBinding(options, HANDSHAKE, 't-1')).resolves.toBeUndefined()
  })
})
