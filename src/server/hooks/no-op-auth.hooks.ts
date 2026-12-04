/**
 * @fileoverview No-operation default implementation of {@link IAuthHooks}.
 *
 * All methods resolve immediately without performing any action. Used as the
 * fallback when the consuming application does not register a custom hooks provider.
 *
 * @layer Hooks
 */
import { Injectable } from '@nestjs/common'

import type {
  BeforeRegisterResult,
  HookContext,
  IAuthHooks,
  OAuthLoginResult
} from '../interfaces/auth-hooks.interface'
import type { OAuthProfile } from '../interfaces/oauth-provider.interface'
import type { SafeAuthUser } from '../interfaces/user-repository.interface'
import { normalizeEmail } from '../utils/normalize-email'

/**
 * No-operation authentication hooks implementation.
 *
 * Implements {@link IAuthHooks} with safe, permissive defaults for all lifecycle
 * hooks. Register this as the default when no consumer-provided hooks are injected.
 *
 * @remarks
 * - {@link beforeRegister} returns `{ allowed: true }` unconditionally.
 * - {@link onOAuthLogin} applies the standard account-resolution strategy: create if this
 *   provider identity is not linked yet and its token carries an address; keep the link of an
 *   account found by the provider subject when the native token carries no `email` claim at all;
 *   keep a link when the linked user's address equals the profile's and the provider verified it;
 *   never link an account found by its address; reject otherwise.
 * - All other hooks are no-ops (return `void`).
 *
 * Replace this with a custom `IAuthHooks` implementation to enforce domain
 * allowlists, audit logging, or custom session policies.
 */
@Injectable()
export class NoOpAuthHooks implements IAuthHooks {
  /**
   * Permits all registration attempts unconditionally.
   *
   * @param _data - Registration payload containing `email`, `name`, and `tenantId`.
   * @param _context - Hook execution context carrying request metadata.
   * @returns `{ allowed: true }` — never blocks registration.
   */
  beforeRegister(
    _data: { email: string; name: string; tenantId: string },
    _context: HookContext
  ): BeforeRegisterResult | Promise<BeforeRegisterResult> {
    return { allowed: true }
  }

  /**
   * Resolves OAuth login: creates an account for an unlinked identity that carries an address,
   * keeps an existing link when the address still matches and the provider vouches for it, and
   * rejects otherwise.
   *
   * An Apple token carries its `email` claim only on the first sign-in of an app. When
   * `context.oauthLogin` says the account came from the subject link and the token carried no
   * `email` claim at all, the link is kept: the subject, not the address, identified the account.
   * Without a subject link such a token is refused, never created. Nothing here is inferred from
   * comparing addresses.
   *
   * @param profile - Normalized OAuth profile from the provider.
   * @param existingUser - The user the library found for this sign-in, or `null`.
   * @param context - Hook execution context; `oauthLogin` says how `existingUser` was found.
   * @returns An {@link OAuthLoginResult} controlling the account resolution strategy.
   */
  onOAuthLogin(
    profile: OAuthProfile,
    existingUser: SafeAuthUser | null,
    context: HookContext
  ): OAuthLoginResult | Promise<OAuthLoginResult> {
    const login = context.oauthLogin
    if (existingUser === null) {
      if (login?.emailClaimed === false) return { action: 'reject', reason: 'No email' }
      return { action: 'create' }
    }

    if (login?.linkedBySubject === false) {
      return { action: 'reject', reason: 'Not linked by subject' }
    }

    if (login?.linkedBySubject === true && login.emailClaimed === false) {
      return { action: 'link' }
    }

    if (normalizeEmail(existingUser.email) !== normalizeEmail(profile.email)) {
      return { action: 'reject', reason: 'Email mismatch' }
    }

    // A link is trusted on the address, so a provider that does not vouch for it never links.
    // Strictly `true`: a missing or loosely truthy value is not a verification.
    if (profile.emailVerified !== true) {
      return { action: 'reject', reason: 'Email not verified' }
    }

    return { action: 'link' }
  }
}
