/**
 * @fileoverview Tells the host, once, that a tenant's scheduled deletion has come due.
 *
 * The library deletes nothing. A lookup that reads a `pending_deletion` row whose instant has passed
 * reports `auth.tenant.deletion_due` through the host's `onAdminAction` hook, and the host purges. The
 * report is at least once: a claim of sixty seconds keeps concurrent lookups from reporting together, a
 * hook that throws leaves the claim to expire so a later lookup reports again, and a hook that returns
 * leaves a marker for ninety days. The wait for the hook is bounded at three seconds: a hook that does not
 * answer in that time is logged, writes no marker and leaves the claim to expire, so it is reported again.
 * A lookup never fails because of the report.
 *
 * The row a lookup read can come from the cache, which may still hold a deletion that has since been
 * cancelled or moved. Once a lookup holds the claim it reads the row again from the registry, within
 * {@link TENANT_STORE_DEADLINE_MS}, and reports only when the registry still holds that tenant pending
 * deletion at the same instant; any other row, no row, or a read that fails or is late reports nothing,
 * writes no marker and leaves the claim to expire. A lookup is therefore delayed by at most the store
 * read plus the wait for the hook. These bounds leave out the Redis commands (the claim, the marker),
 * which the client's `commandTimeout` bounds.
 *
 * @layer Services
 */

import type { LoggerService } from '@nestjs/common'

import { sha256 } from '../crypto/secure-token'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { AuthTenant } from '../interfaces/tenant-registry.interface'
import { logStore } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { awaiting, pinned, withDeadline } from '../utils/settle'
import { TENANT_STORE_DEADLINE_MS, type GateTenant } from './tenant-registry-cache'

/** How long one lookup holds the right to report, in seconds. */
const CLAIM_SECONDS = 60

/** How long a lookup waits for the host's hook, in milliseconds. */
const REPORT_TIMEOUT_MS = 3000

/** How long a reported instant is remembered, in seconds: ninety days. */
const REPORTED_SECONDS = 90 * 24 * 60 * 60

/** The audit action of the report. */
export const TENANT_DELETION_DUE_ACTION = 'auth.tenant.deletion_due'

/** The name the report carries as its actor. */
export const TENANT_DELETION_DUE_ACTOR = 'system'

/** The key, without the prefix, that records one tenant's one scheduled instant as claimed or reported. */
function markerKey(id: string, scheduledFor: Date): string {
  return `tn:due:${sha256(id)}:${scheduledFor.getTime()}`
}

/**
 * Removes the record of a scheduled instant, so a deletion scheduled again for the same instant is reported.
 *
 * @param redis - The store.
 * @param id - The tenant.
 * @param scheduledFor - The instant that is being cancelled.
 */
export async function forgetDeletionDue(
  redis: AuthRedisService,
  id: string,
  scheduledFor: Date
): Promise<void> {
  await pinned(redis.del(markerKey(id, scheduledFor)))
}

/**
 * Reports a tenant whose deletion instant has passed, when no one has yet.
 *
 * @param redis - The store holding the markers.
 * @param hooks - The host's hooks; one without `onAdminAction` reports nothing.
 * @param logger - Where a failure is logged.
 * @param read - Reads one tenant from the registry itself, never from the cache.
 * @param tenant - What a lookup read.
 * @param now - The instant to compare with.
 */
export async function reportDeletionDue(
  redis: AuthRedisService,
  hooks: IAuthHooks | undefined,
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  read: (id: string) => Promise<AuthTenant | null>,
  tenant: GateTenant,
  now: Date
): Promise<void> {
  try {
    const { deletionScheduledFor: scheduledFor } = tenant
    if (tenant.status !== 'pending_deletion' || scheduledFor === null) return
    const notify = hooks?.onAdminAction?.bind(hooks)
    if (scheduledFor.getTime() > now.getTime() || notify === undefined) return
    const key = markerKey(tenant.id, scheduledFor)
    if (!(await pinned(redis.setIfAbsent(key, '1', CLAIM_SECONDS)))) return
    const held = (await awaiting(withDeadline(() => read(tenant.id), TENANT_STORE_DEADLINE_MS)))
      .value
    if (
      held === null ||
      held.id !== tenant.id ||
      held.status !== 'pending_deletion' ||
      !(held.deletionScheduledFor instanceof Date) ||
      held.deletionScheduledFor.getTime() !== scheduledFor.getTime()
    )
      return
    const answered = await awaiting(
      withDeadline(
        async () =>
          void (await pinned(
            notify({
              action: TENANT_DELETION_DUE_ACTION,
              actor: { id: TENANT_DELETION_DUE_ACTOR },
              target: { type: 'tenant', id: tenant.id },
              outcome: 'succeeded',
              at: now.toISOString(),
              details: { deletionScheduledFor: scheduledFor.toISOString() }
            })
          )),
        REPORT_TIMEOUT_MS,
        'tenant deletion report timed out'
      )
    )
    // Read the box: a hook that threw or did not answer in time throws here and leaves the claim to expire.
    void answered.value
    await pinned(redis.set(key, '1', REPORTED_SECONDS))
  } catch (error: unknown) {
    logStore(logger, 'AUTH_STORE_DEGRADED', 'tenant_deletion_due', error)
  }
}
