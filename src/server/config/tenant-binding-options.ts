/**
 * @fileoverview Startup checks on the options that bind a request to its tenant.
 * @layer Config
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

/**
 * Reject `enforceTenantBinding: true` configured without a `tenantIdResolver`.
 *
 * The binding check re-resolves the request's tenant and refuses a token minted for another —
 * but it has nothing to resolve the request tenant WITH unless a resolver is set, so the flag on
 * its own is a silent no-op: every token is accepted while the deployment believes host binding
 * is enforced. That is precisely the false sense of security a security control must never give,
 * so the pair fails at startup rather than shipping a guard that reports success and does nothing.
 *
 * @param userOptions - The full option object, read for the flag and the resolver together.
 * @throws When `enforceTenantBinding` is `true` but no `tenantIdResolver` is provided.
 */
export function validateTenantBinding(userOptions: BymaxAuthModuleOptions): void {
  if (userOptions.enforceTenantBinding === true && !userOptions.tenantIdResolver) {
    throw new Error(
      `[BymaxAuthModule] enforceTenantBinding is true but no tenantIdResolver is set. The binding ` +
        `check re-resolves the request's tenant and refuses a token minted for a different one, so ` +
        `with no resolver there is nothing to compare against and every token is accepted — the ` +
        `control reports success while enforcing nothing. Provide a tenantIdResolver (typically the ` +
        `same host-to-tenant function used on the credential flows), or remove enforceTenantBinding.`
    )
  }
  if (
    userOptions.isTrustedProxy !== undefined &&
    typeof userOptions.isTrustedProxy !== 'function'
  ) {
    throw new Error(
      `[BymaxAuthModule] isTrustedProxy must be a function that takes the peer address and ` +
        `answers a boolean. Pass \`(peer) => expressApp.get('trust proxy fn')(peer, 0)\` with ` +
        `\`expressApp = app.getHttpAdapter().getInstance()\`, or remove it.`
    )
  }
}
