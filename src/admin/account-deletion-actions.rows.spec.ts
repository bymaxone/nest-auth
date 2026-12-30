/**
 * @fileoverview `AccountDeletionActions` and the `sessions_revoked` rows of a removal: the row of the first
 * sweep never holds back the removal, the rows follow `account_deleted`, and the first refusal is the one
 * raised.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import { Logger } from '@nestjs/common'

import { AccountDeletionActions } from './account-deletion-actions'
import { AdminAuditRunner } from './admin-audit-runner'
import { DASH, REF, wire, type Setup } from './__tests__/account-deletion.fixtures'

const build = (setup: Setup = {}) =>
  wire(
    (onAdminAction, rest) =>
      new AccountDeletionActions(new AdminAuditRunner({ onAdminAction }), ...rest),
    setup
  )

describe('deleteUser sessions_revoked rows', () => {
  const REFUSED = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)

  /** Makes the nth sweep answer a row step that runs `row`. */
  function sweepAnswers(s: ReturnType<typeof build>, rows: Array<() => Promise<void>>): void {
    for (const row of rows) {
      s.removal.revokeSessions.mockImplementationOnce(() => {
        s.calls.push('revoke')
        return Promise.resolve(row)
      })
    }
  }

  // Scenario: the store refuses the first sweep's row in required mode. Expected: the account is still deleted and logged, the audit closes succeeded, and the refusal is raised afterwards.
  it('deletes the account when the first sweep row is refused, then raises the refusal', async () => {
    const s = build()
    const first = jest.fn().mockRejectedValue(REFUSED)
    sweepAnswers(s, [first, () => Promise.resolve()])
    await expect(s.actions.deleteUser(REF, DASH)).rejects.toBe(REFUSED)
    expect(s.calls).toContain('delete')
    expect(s.removal.logDeleted).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledTimes(1)
    expect(s.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
  })

  // Scenario: the first sweep's append is still pending. Expected: the removal reached the row's removal and the account_deleted row before that append was started, and it waits for it only at the end.
  it('does not wait for a pending append before it deletes', async () => {
    const s = build()
    let release: () => void = () => undefined
    const pending = new Promise<void>((resolve) => (release = resolve))
    sweepAnswers(s, [
      () => {
        s.calls.push('row')
        return pending
      }
    ])
    let settled = false
    const done = s.actions.deleteUser(REF, DASH).then(() => {
      settled = true
    })
    for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r))
    expect(s.calls).toContain('delete')
    expect(s.calls).toContain('log')
    expect(s.calls).toContain('row')
    expect(s.calls.indexOf('delete')).toBeLessThan(s.calls.indexOf('row'))
    expect(s.calls.indexOf('log')).toBeLessThan(s.calls.indexOf('row'))
    expect(settled).toBe(false)
    release()
    await expect(done).resolves.toBeUndefined()
    expect(settled).toBe(true)
  })

  // Scenario: the second sweep's row is refused after the account is gone. Expected: the refusal is raised, nothing is logged as a store failure, and the audit closed succeeded.
  it('raises a refused second row instead of logging a store failure', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const s = build()
    sweepAnswers(s, [() => Promise.resolve(), () => Promise.reject(REFUSED)])
    await expect(s.actions.deleteUser(REF, DASH)).rejects.toBe(REFUSED)
    expect(warn).not.toHaveBeenCalled()
    expect(s.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    warn.mockRestore()
  })

  // Scenario: the row cannot be removed and the first sweep's row is refused too. Expected: the removal's own error is raised, the sweep row was still attempted once, and no account_deleted row is stored.
  it('attempts the first sweep row once and stores no account_deleted when the account is not removed', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const s = build()
    const failure = new Error('directory down')
    ;(s.directory?.deleteGuarded as jest.Mock).mockRejectedValueOnce(failure)
    const first = jest.fn().mockRejectedValue(REFUSED)
    sweepAnswers(s, [first])
    await expect(s.actions.deleteUser(REF, DASH)).rejects.toBe(failure)
    expect(first).toHaveBeenCalledTimes(1)
    expect(s.removal.revokeSessions).toHaveBeenCalledTimes(1)
    expect(s.removal.logDeleted).not.toHaveBeenCalled()
    expect(warn.mock.calls).toStrictEqual([['AUTH_STORE_FAILED sessions_revoked_row']])
    warn.mockRestore()
  })
})
