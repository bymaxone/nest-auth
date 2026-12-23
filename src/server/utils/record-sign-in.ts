/**
 * @fileoverview The authentication events of a sign-in that opens a session without a password:
 * OAuth, an ID token, or an accepted invitation.
 * @layer utils
 *
 * An account the flow created is recorded as `register` as soon as it exists, before any gate can
 * refuse it, so it is the first of the account's events. The sign-in follows, just before the
 * session: `oauth_login` for the redirect flow, `login` for the others. A refused append in
 * required mode therefore leaves no session.
 */

import type { AuthUser } from '../interfaces/user-repository.interface'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { normalizeEmail } from './normalize-email'
import { pinned } from './settle'

/** How the flow reached the sign-in. */
export type SignInVia = 'oauth' | 'id_token' | 'invitation'

/** The request facts and the route of the event. */
export interface SignInClient {
  readonly via: SignInVia
  readonly ip: string
  readonly userAgent: string
}

/** Who signed in, and from where. */
interface Subject {
  readonly plane: 'dashboard'
  readonly tenantId: string
  readonly userId: string
  readonly email: string
  readonly ip: string
  readonly userAgent: string
}

function whoSignedIn(authUser: AuthUser, { ip, userAgent }: SignInClient): Subject {
  return {
    plane: 'dashboard',
    tenantId: authUser.tenantId,
    userId: authUser.id,
    email: normalizeEmail(authUser.email),
    ip,
    userAgent
  }
}

/**
 * Records `register` for an account a flow just created.
 *
 * @param events - The recorder, or `null` when the deployment records nothing.
 * @param authUser - The account just created.
 * @param client - The route, and the request's address and agent.
 */
export async function recordRegistered(
  events: AuthEventsRecorder | null,
  authUser: AuthUser,
  client: SignInClient
): Promise<void> {
  if (!events) return
  await pinned(
    events.settle({ ...whoSignedIn(authUser, client), type: 'register', via: client.via })
  )
}

/**
 * Records the sign-in that is about to open a session: `oauth_login` through the redirect flow,
 * `login` through the others.
 *
 * @param events - The recorder, or `null` when the deployment records nothing.
 * @param authUser - The account signing in.
 * @param client - The route, and the request's address and agent.
 */
export async function recordSignedIn(
  events: AuthEventsRecorder | null,
  authUser: AuthUser,
  client: SignInClient
): Promise<void> {
  if (!events) return
  const who = whoSignedIn(authUser, client)
  const { via } = client
  await pinned(
    events.settle(
      via === 'oauth' ? { ...who, type: 'oauth_login', via } : { ...who, type: 'login', via }
    )
  )
}

/**
 * Records the events of an account a flow created and signed in: `register`, then the sign-in.
 *
 * @param events - The recorder, or `null` when the deployment records nothing.
 * @param authUser - The account just created.
 * @param client - The route, and the request's address and agent.
 */
export async function recordSignIn(
  events: AuthEventsRecorder | null,
  authUser: AuthUser,
  client: SignInClient
): Promise<void> {
  await pinned(recordRegistered(events, authUser, client))
  await pinned(recordSignedIn(events, authUser, client))
}
