/**
 * @fileoverview The provider lists `BymaxAuthModule.registerAsync` derives from the host's own
 * `extraProviders`: which tokens it supplied, which defaults fill the rest, which ports leave.
 * @layer Module
 */
import type { Provider, Type } from '@nestjs/common'

import {
  BYMAX_AUTH_BREACH_CHECKER,
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY
} from './bymax-auth.constants'
import { NoOpAuthHooks } from './hooks/no-op-auth.hooks'
import { CommonPasswordChecker } from './providers/common-password-checker.provider'
import { NoOpEmailProvider } from './providers/no-op-email.provider'
import { ADMIN_CAPABILITY_TOKENS } from './utils/admin-capabilities'

/**
 * Whether an injection token is already declared in a providers array, which decides the NoOp
 * fallbacks. Only object-form providers carry a `provide` token; class shorthand ones are skipped.
 */
export function hasProviderToken(providers: Provider[], token: symbol): boolean {
  return providers.some((p) => {
    if (typeof p === 'function') return false
    return 'provide' in p && p.provide === token
  })
}

/**
 * The user ports the module exports: the host's repository always, the account directory, the
 * platform user repository, the tenant registry and the event repository the `admin` subpath reads
 * only when the host supplied them, and that subpath's drop of pending codes.
 *
 * @param providers - The host's `extraProviders`.
 * @returns The tokens to export.
 */
export function userPortExports(providers: Provider[]): symbol[] {
  return [
    BYMAX_AUTH_USER_REPOSITORY,
    ...ADMIN_CAPABILITY_TOKENS,
    ...[
      BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
      BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
      BYMAX_AUTH_TENANT_REGISTRY,
      BYMAX_AUTH_EVENT_REPOSITORY
    ].filter((token) => hasProviderToken(providers, token))
  ]
}

/**
 * The fallback binding of `token` to `useClass`, or nothing when the host already supplied that
 * token in `have`.
 */
function fallback(have: Provider[], token: symbol, useClass: Type<object>): Provider[] {
  return hasProviderToken(have, token) ? [] : [{ provide: token, useClass }]
}

/**
 * The defaults for the tokens the host left out: the no-op mailer and hooks, and
 * `CommonPasswordChecker`, an offline check that refuses common, sequential and repeated
 * passwords. The credential path makes no network call unless the host wires a real checker
 * (e.g. `HibpBreachChecker`).
 *
 * @param have - The host's `extraProviders`.
 * @returns The fallback providers, none for a token `have` already declares.
 */
export function fallbackProvidersOf(have: Provider[]): Provider[] {
  return [
    ...fallback(have, BYMAX_AUTH_EMAIL_PROVIDER, NoOpEmailProvider),
    ...fallback(have, BYMAX_AUTH_BREACH_CHECKER, CommonPasswordChecker),
    ...fallback(have, BYMAX_AUTH_HOOKS, NoOpAuthHooks)
  ]
}
