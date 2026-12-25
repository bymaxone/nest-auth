/**
 * @fileoverview What every write on one platform administrator shares: reading the row and recording
 * the audit events around the write.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditActor, IPlatformUserRepository } from '@bymax-one/nest-auth'

import type { AdminAuditRunner } from './admin-audit-runner'
import { readAdministrator } from './platform-admin-rows'
import type { AdministratorViewPolicy } from './platform-admin-rows'
import type { PlatformAdministratorView } from './platform-admin.types'

/** What a write's body returns: the answer, and whether the write changed nothing. */
export interface Written<T> {
  value: T
  unchanged?: boolean | undefined
}

/** The administrator the host stored, and the same row as projected. */
export interface ReadAdministrator {
  view: PlatformAdministratorView
  row: unknown
}

/**
 * Reads one administrator; the row must be the one asked for.
 *
 * @param users - The guarded repository.
 * @param id - The administrator.
 * @param policy - How the view is projected.
 * @returns The view, and the stored row for a caller that needs a field the view leaves out.
 * @throws {@link AuthException} `auth.user_not_found` when there is none, `auth.internal` for another row.
 */
export async function readStored(
  users: IPlatformUserRepository,
  id: string,
  policy: AdministratorViewPolicy
): Promise<ReadAdministrator> {
  const row = await users.findById(id)
  if (row === null) throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
  const view = readAdministrator(row, policy)
  if (view.id !== id) throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
  return { view, row }
}

/**
 * Runs `run` between the audit events of `action`; the closing event says whether the write changed nothing.
 *
 * @param audit - The runner.
 * @param action - The audit action name.
 * @param caller - Who acts.
 * @param id - The administrator acted on.
 * @param details - Facts safe to keep; never a password.
 * @param run - The write.
 * @returns What `run` answered.
 */
export async function auditedWrite<T>(
  audit: AdminAuditRunner,
  action: string,
  caller: AdminAuditActor,
  id: string,
  details: Record<string, string> | undefined,
  run: () => Promise<Written<T>>
): Promise<T> {
  const record = await audit.open({
    action,
    actor: caller,
    target: { type: 'platform_user', id },
    details
  })
  let done: Written<T>
  try {
    done = await run()
  } catch (error) {
    await record.close('failed')
    throw error
  }
  await record.close(
    'succeeded',
    done.unchanged === undefined ? undefined : { unchanged: done.unchanged }
  )
  return done.value
}
