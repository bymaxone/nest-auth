/**
 * The invitation an OAuth flow carries, from the moment the provider has answered until the
 * account it signs in is known.
 *
 * @layer OAuth
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type { OAuthProfile } from '../interfaces/oauth-provider.interface'
import type { AuthUser } from '../interfaces/user-repository.interface'
import type {
  LoadedInvitation,
  WorkspaceInvitationAcceptService
} from '../services/workspace-invitation-accept.service'
import { toSafeUser } from '../utils/mfa-safe-user'
import { checked, pinned } from '../utils/settle'
import type { HandoffInvitation } from './oauth-handoff-record'
import type { StoredOAuthState } from './oauth-state'

/** A vetted invitation, waiting for the account its flow signs in. */
export interface PendingInvitation {
  /** Told of an account the flow is about to create, for the host to judge; refuses by throwing. */
  judgeNewAccount(account: { email: string; name: string }, context: HookContext): Promise<void>
  /**
   * Writes the membership for `user` and spends the token; `created` is whether the flow made the
   * account. Answers what to call once the session of `user` is open.
   */
  complete(user: AuthUser, created: boolean, context: HookContext): Promise<() => void>
  /** What a central callback hands to the originating host so it can complete this invitation there. */
  state(): HandoffInvitation
}

/** What the invitation flow reads from the accept service. */
export type InvitationAccepts = Pick<
  WorkspaceInvitationAcceptService,
  'prepareOAuth' | 'judgeNewAccount' | 'completeOAuth' | 'announceCreated'
>

/**
 * Vets the invitation a flow was started with against the provider's profile.
 *
 * @param accepts - The accept service, or `null` when workspaces are not enabled.
 * @param record - The consumed state record.
 * @param profile - The provider's profile.
 * @returns What completes the invitation once the account is known, or `null` for a flow that
 *   carries none.
 * @throws `AuthException(INVALID_INVITATION_TOKEN)` when workspaces are not enabled, and the
 *   refusals of `WorkspaceInvitationAcceptService.prepareOAuth` otherwise.
 */
export async function vetInvitation(
  accepts: InvitationAccepts | null,
  record: StoredOAuthState,
  profile: OAuthProfile
): Promise<PendingInvitation | null> {
  if (record.workspaceInvitation === undefined) return null
  if (accepts === null) throw new AuthException(AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN)
  const loaded: LoadedInvitation = await pinned(
    accepts.prepareOAuth(record.workspaceInvitation, record.tenantId, {
      email: profile.email,
      emailVerified: profile.emailVerified
    })
  )
  let hostAsked = false
  return checked({
    state: (): HandoffInvitation => ({ hash: loaded.tokenHash, hostAsked }),
    judgeNewAccount: async (account, context): Promise<void> => {
      hostAsked = await pinned(accepts.judgeNewAccount(loaded, account, context))
    },
    complete: completer(accepts, loaded, () => hostAsked)
  })
}

/** What completes the invitation `loaded` names; `hostAsked` is read when it runs, not when it is built. */
function completer(
  accepts: InvitationAccepts,
  loaded: Pick<LoadedInvitation, 'tokenHash'>,
  hostAsked: () => boolean
): PendingInvitation['complete'] {
  return async (user, created, context): Promise<() => void> => {
    await pinned(accepts.completeOAuth(loaded, user, context, hostAsked()))
    return checked((): void => {
      if (created) accepts.announceCreated(toSafeUser(user), context)
    })
  }
}

/**
 * Rebuilds what completes an invitation on the originating host of a central callback, from what
 * {@link PendingInvitation.state} left in the handoff record.
 *
 * Only `complete` comes back: the host was asked about a new account at the callback, and nothing
 * after this can ask it again. `completeOAuth` reads the invitation again by its hash and checks
 * the tenant, the account's address and that the invitation can still be granted, so a revocation
 * in between refuses the sign-in.
 *
 * @param accepts - The accept service, or `null` when workspaces are not enabled.
 * @param state - The hash and the answer of the host that the record held.
 * @throws `AuthException(INVALID_INVITATION_TOKEN)` when workspaces are not enabled.
 */
export function reopenInvitation(
  accepts: InvitationAccepts | null,
  state: HandoffInvitation
): Pick<PendingInvitation, 'complete'> {
  if (accepts === null) throw new AuthException(AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN)
  return { complete: completer(accepts, { tokenHash: state.hash }, () => state.hostAsked) }
}
