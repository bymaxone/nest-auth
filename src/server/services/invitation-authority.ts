/**
 * @fileoverview What the invitation service judges about the account that invites or revokes: its
 * standing, and whether it meets `invitations.requiredRole`.
 * @layer Service
 */

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { assertAccountUsable } from '../utils/assert-not-blocked'
import { assertRootIsStandard } from '../utils/object-prototype-guard'
import { hasRole } from '../utils/roles.util'

/**
 * Whether `role` meets `invitations.requiredRole`, judged by `roles.hierarchy`.
 *
 * An unset option admits every role. Called with the role an account holds NOW, read from the
 * repository: the guard in front of the routes judges the role claim of the access token, which
 * can be older than the account.
 *
 * @param options - The resolved module options.
 * @param role - The role to judge.
 * @returns `true` when the option is unset, or when `role` is the required role or includes it.
 */
export function holdsRequiredRole(options: ResolvedOptions, role: string): boolean {
  // Decided after a repository read, so the hierarchy lookup must not see a planted prototype key.
  assertRootIsStandard()
  const required = options.invitations.requiredRole
  return required === undefined || hasRole(role, required, options.roles.hierarchy)
}

/**
 * Whether an account's status still permits it to act.
 *
 * Routed through `assertAccountUsable` rather than an inline status test: one definition of
 * "blocked", and an inline version would have to re-implement its case-insensitive comparison.
 *
 * @param options - The resolved module options.
 * @param user - The account to judge.
 * @returns `true` when the status is not one of the configured blocked ones.
 */
export function inGoodStanding(
  options: ResolvedOptions,
  user: { status: string; deletionScheduledAt?: Date | null }
): boolean {
  try {
    assertAccountUsable(user, options.blockedStatuses)
    return true
  } catch {
    return false
  }
}

/**
 * Whether an inviter may issue `role` into `tenantId`, judged by the account as it is now.
 *
 * Refused with `INSUFFICIENT_ROLE` when the account:
 * - belongs to another tenant. Without this the only authorization would be the hierarchy check,
 *   which says nothing about *where* the role is held: an ADMIN of tenant A could mint an
 *   invitation that provisions an ADMIN account inside tenant B. The shipped controller sources
 *   `tenantId` from the caller's own claims, which hides it, but this is a library whose service
 *   layer consumers call directly, so the contract belongs here rather than in one caller;
 * - is not in good standing, or does not meet `invitations.requiredRole` when it is set: the
 *   guard in front of the route judges the role claim of the access token, which can be older
 *   than the account, and a direct caller never meets the guard at all;
 * - does not hold a role at or above the one being issued.
 *
 * @param options - The resolved module options.
 * @param inviter - The account issuing the invitation.
 * @param role - The role the invitation grants.
 * @param tenantId - The tenant the invitee will join.
 */
export function assertMayInvite(
  options: ResolvedOptions,
  inviter: { tenantId: string; status: string; role: string; deletionScheduledAt?: Date | null },
  role: string,
  tenantId: string
): void {
  if (
    inviter.tenantId !== tenantId ||
    !inGoodStanding(options, inviter) ||
    !holdsRequiredRole(options, inviter.role) ||
    !hasRole(inviter.role, role, options.roles.hierarchy)
  ) {
    throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
  }
}
