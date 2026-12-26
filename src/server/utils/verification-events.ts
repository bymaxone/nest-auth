/**
 * @fileoverview What follows a verified email address and an unlocked account: the detached hook
 * and the account-event record.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'
import type { Request } from 'express'

import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { AuthUser } from '../interfaces/user-repository.interface'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { resolveClientAddress } from './client-address'
import { toSafeUser } from './mfa-safe-user'
import { normalizeEmail } from './normalize-email'
import { NO_REQUEST, recordAccountEvent } from './record-account-event'
import { runDetached } from './run-detached'
import { createEmptyHookContext } from './sanitize-headers'
import { pinned } from './settle'

/** What the verification tail reads from the service that runs it. */
export interface VerificationTail {
  readonly events: AuthEventsRecorder | null
  readonly hooks: IAuthHooks | null
  readonly logger: Logger
}

/**
 * Fires `afterEmailVerified` without waiting for it, then stores `email_verified` with the
 * request's address and agent. A refused append reaches the caller only when the deployment
 * requires the record.
 */
export async function finishEmailVerified(
  tail: VerificationTail,
  user: AuthUser,
  tenantId: string,
  req: Request
): Promise<void> {
  if (tail.hooks?.afterEmailVerified) {
    const notify = tail.hooks.afterEmailVerified.bind(tail.hooks)
    const verified = toSafeUser({ ...user, emailVerified: true })
    runDetached(
      tail.logger,
      () => notify(verified, { ...createEmptyHookContext(), plane: 'dashboard' }),
      'afterEmailVerified'
    )
  }

  await pinned(
    recordAccountEvent(
      tail.events,
      'email_verified',
      { userId: user.id, plane: 'dashboard', tenantId, email: user.email },
      { ip: resolveClientAddress(req), userAgent: String(req.headers['user-agent'] ?? '') }
    )
  )
}

/** Stores `unlock`. The call names the account by its address, so the record has no id and no request. */
export async function recordUnlock(
  events: AuthEventsRecorder | null,
  tenantId: string,
  email: string
): Promise<void> {
  await pinned(
    recordAccountEvent(
      events,
      'unlock',
      { userId: undefined, plane: 'dashboard', tenantId, email: normalizeEmail(email) },
      NO_REQUEST
    )
  )
}
