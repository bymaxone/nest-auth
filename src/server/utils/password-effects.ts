/**
 * @fileoverview The side effects of a password change: ending the other sessions and sending the
 * "your password changed" notice.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import { logDelivery } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import type { SessionService } from '../services/session.service'
import { sendDetached } from './detached-send'
import { sendWithLocale } from './email-locale'
import { NO_REQUEST, type AccountEventClient } from './record-account-event'
import { revokeEverySession, revokeOtherSessions, type RevocationRow } from './session-revocation'
import { checked, pinned } from './settle'

/** What the two effects read from the service that runs them. */
export interface PasswordEffects {
  readonly redis: AuthRedisService
  readonly hooks: IAuthHooks | null
  readonly logger: Logger
  readonly events: AuthEventsRecorder | null
  readonly sessions: SessionService
  readonly emailProvider: IEmailProvider | null
  readonly userRepo: IUserRepository
}

/** The envelope an {@link AuthException} carries, read to tell one refusal from another. */
interface ErrorBody {
  error?: { code?: string }
}

/** Ends every session the account has and advances its token epoch; returns the step that stores the row. */
export async function endAllSessions(
  fx: PasswordEffects,
  userId: string,
  tenantId: string,
  client: AccountEventClient,
  reason: 'password_changed' | 'password_reset' = 'password_changed'
): Promise<RevocationRow> {
  return checked(
    await pinned(
      revokeEverySession(
        fx.redis,
        fx.hooks,
        fx.logger,
        { userId, tenantId, plane: 'dashboard', reason },
        fx.events,
        client
      )
    )
  )
}

/**
 * Ends every session but the one to keep, once the new password is already written.
 *
 * With no session to keep every session ends. A kept session can rotate away while the new
 * password is hashed; the sweep follows it to its successor, and when it cannot be followed
 * there is no current session left to spare, so every session ends and the cleanup that makes
 * the change safe is never aborted by the session it was told to spare. Any other failure of
 * the sweep propagates.
 *
 * It returns the step that stores the `sessions_revoked` row, for the caller to run after its later
 * writes; a refusal of the row is raised by the step and never reaches the fallback above.
 */
export async function endOtherSessions(
  fx: PasswordEffects,
  userId: string,
  tenantId: string,
  keptHash: string | undefined,
  client: AccountEventClient = NO_REQUEST
): Promise<RevocationRow> {
  if (keptHash === undefined) {
    return checked(await pinned(endAllSessions(fx, userId, tenantId, client)))
  }
  try {
    return checked(
      await pinned(
        revokeOtherSessions(
          {
            redis: fx.redis,
            hooks: fx.hooks,
            logger: fx.logger,
            events: fx.events,
            resolveKept: (sessionHash) =>
              fx.sessions.resolveLiveSession({ userId, tenantId, sessionHash })
          },
          { userId, tenantId, currentSessionHash: keptHash, reason: 'password_changed', client }
        )
      )
    )
  } catch (err: unknown) {
    const body = err instanceof AuthException ? (err.getResponse() as ErrorBody) : undefined
    if (body?.error?.code !== AUTH_ERROR_CODES.SESSION_NOT_FOUND) throw err
    return checked(await pinned(endAllSessions(fx, userId, tenantId, client)))
  }
}

/**
 * Sends the "your password changed" notice, fire-and-forget.
 *
 * NIST SP 800-63B §4.6 asks for a notification through a channel independent of the
 * transaction that bound the new credential. The classic takeover starts with a compromised
 * mailbox — trigger a reset, complete it, delete the mail — so this notice is what turns
 * "the victim finds out days later, at a failed login" into "the victim finds out now".
 *
 * Never awaited and never allowed to throw: a delivery failure must not undo a password that
 * has already been written, nor answer differently to the caller.
 */
export async function sendPasswordChangedNotice(
  fx: PasswordEffects,
  user: AuthUser
): Promise<void> {
  const send = fx.emailProvider?.sendPasswordChangedNotification
  if (send === undefined) return

  const provider = fx.emailProvider

  sendDetached(
    () =>
      sendWithLocale(fx.userRepo, { id: user.id, tenantId: user.tenantId }, (...locale) =>
        send.call(provider, user.tenantId, user.email, ...locale)
      ),
    // The error is NOT handed to the logger, and nothing the channel wrote reaches this line:
    // `describeChannelStatus` publishes nothing it authored. An SMTP rejection routinely
    // NAMES the recipient it refused (`550 user@example.com: recipient rejected`) with no
    // quoted body involved, which makes it the likeliest exposure of the set.
    (err) => logDelivery(fx.logger, 'password_changed_notice', err)
  )
}
