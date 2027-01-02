/**
 * @fileoverview The `invitations` group of the module options.
 *
 * @layer Interface
 */

/** Options for the tenant invitation system. See {@link BymaxAuthModuleOptions.invitations}. */
export interface InvitationOptions {
  /**
   * Enables the invitation system (send, accept, revoke invitations).
   * Default: `false`
   */
  enabled?: boolean

  /**
   * TTL for invitation tokens in seconds.
   * Default: `172800` (48 hours)
   */
  tokenTtlSeconds?: number

  /**
   * Lowest role allowed to create or revoke an invitation, judged by `roles.hierarchy`: a caller
   * holding it, or a role that includes it, passes. Must name a role the hierarchy declares.
   * The route that accepts an invitation stays public, but an invitation is redeemable only while
   * its inviter still meets this role, read from the account at the moment it is redeemed; a refused
   * redemption consumes the invitation, so a new one is needed. The service holds `invite()` and
   * `revokeInvitation()` to the same role, so a direct caller is held to it as well.
   *
   * Unset by default, which leaves both routes open to every signed-in account of the tenant,
   * subject only to the rule that an inviter cannot grant a role above their own. Set it when
   * registration is invitation-only, so that an ordinary account cannot mint accounts.
   */
  requiredRole?: string
}

/** The invitation options once defaults are applied: `requiredRole` stays optional, its absence being the default. */
export type ResolvedInvitationOptions = Required<Omit<InvitationOptions, 'requiredRole'>> &
  Pick<InvitationOptions, 'requiredRole'>
