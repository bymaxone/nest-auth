/**
 * @fileoverview The authentication events of a sign-in that opens a session without a password:
 * OAuth, an ID token, or an accepted invitation.
 * @layer utils
 *
 * An account the flow created is recorded first, so its `register` is the last of the account's own
 * events, then the sign-in: `oauth_login` for the redirect flow, `login` for the others. Both precede
 * the session, so a refused append in required mode leaves none.
 */

import type { AuthUser } from '../interfaces/user-repository.interface'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { normalizeEmail } from './normalize-email'
import { pinned } from './settle'

/** How the flow reached the sign-in. */
export type SignInVia = 'oauth' | 'id_token' | 'invitation'

/**
 * Records the events of a sign-in that is about to open its session.
 *
 * @param events - The recorder, or `null` when the deployment records nothing.
 * @param authUser - The account the flow resolved to.
 * @param created - Whether this flow created the account.
 * @param client - The route, and the request's address and agent.
 */
export async function recordSignIn(
  events: AuthEventsRecorder | null,
  authUser: AuthUser,
  created: boolean,
  client: { via: SignInVia; ip: string; userAgent: string }
): Promise<void> {
  if (!events) return
  const { via, ip, userAgent } = client
  const who = {
    plane: 'dashboard',
    tenantId: authUser.tenantId,
    userId: authUser.id,
    email: normalizeEmail(authUser.email),
    ip,
    userAgent
  } as const
  if (created) await pinned(events.settle({ ...who, type: 'register', via }))
  await pinned(
    events.settle(
      via === 'oauth' ? { ...who, type: 'oauth_login', via } : { ...who, type: 'login', via }
    )
  )
}
