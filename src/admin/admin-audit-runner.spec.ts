/**
 * @fileoverview `AdminAuditRunner` — the audit steps around every administrative write.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES, AuthException, NoOpAuthHooks } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IAuthHooks } from '@bymax-one/nest-auth'

import { ADMIN_AUDIT_TIMEOUT_MS, AdminAuditRunner } from './admin-audit-runner'

const AUDITED = {
  action: 'auth.user.created',
  actor: { id: 'u1', plane: 'platform' as const },
  target: { type: 'user', tenantId: 't1' }
}

/** The error code of a rejection, and its HTTP status. */
async function refusal(
  call: Promise<unknown>
): Promise<{ status: number; code: string; error: AuthException }> {
  try {
    await call
  } catch (error) {
    if (!(error instanceof AuthException)) throw error
    const body = error.getResponse() as { error: { code: string } }
    return { status: error.getStatus(), code: body.error.code, error }
  }
  throw new Error('The call was not refused.')
}

/** A runner over hooks that record what they are given, in order. */
function runnerWith(hook?: IAuthHooks['onAdminAction']): {
  runner: AdminAuditRunner
  seen: AdminAuditEvent[]
} {
  const seen: AdminAuditEvent[] = []
  const onAdminAction =
    hook ??
    ((event: AdminAuditEvent): void => {
      seen.push(event)
    })
  const hooks: IAuthHooks = { onAdminAction: (event, ctx) => onAdminAction.call(hooks, event, ctx) }
  const recorded: IAuthHooks = hook === undefined ? hooks : { onAdminAction: hook }
  return { runner: new AdminAuditRunner(recorded), seen }
}

describe('AdminAuditRunner', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-17T10:00:00.000Z') })
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  // Scenario: the host registered no `onAdminAction` hook, or something that is not a function.
  // Expected: 503 auth.audit_unavailable and the action never runs (fail closed).
  it.each([[{}], [{ onAdminAction: 'audit' }], [new NoOpAuthHooks()]])(
    'refuses with audit_unavailable when the hooks are %j',
    async (hooks) => {
      const action = jest.fn()
      const runner = new AdminAuditRunner(
        Object.assign<IAuthHooks, object>(Object.create(Object.getPrototypeOf(hooks)), hooks)
      )

      const refused = await refusal(runner.run(AUDITED, action))

      expect(refused).toMatchObject({ status: 503, code: AUTH_ERROR_CODES.AUDIT_UNAVAILABLE })
      expect(action).not.toHaveBeenCalled()
    }
  )

  // Scenario: a write that succeeds. Expected: `requested` then `succeeded`, each carrying the action,
  // actor and target the caller named, the clock at that step, and the action's result is returned.
  it('records requested and succeeded around the action and returns its result', async () => {
    const { runner, seen } = runnerWith()
    const action = jest.fn(async () => {
      expect(seen.map((event) => event.outcome)).toEqual(['requested'])
      jest.setSystemTime(new Date('2026-12-17T10:00:03.000Z'))
      return 'created'
    })

    const result = await runner.run(AUDITED, action)

    expect(result).toBe('created')
    expect(seen).toEqual([
      { ...AUDITED, outcome: 'requested', at: '2026-12-17T10:00:00.000Z' },
      { ...AUDITED, outcome: 'succeeded', at: '2026-12-17T10:00:03.000Z' }
    ])
    expect(seen[0]).not.toHaveProperty('details')
    expect(jest.getTimerCount()).toBe(0)
  })

  // Scenario: details given. Expected: carried on every event.
  it('carries the details on every event', async () => {
    const { runner, seen } = runnerWith()

    await runner.run({ ...AUDITED, details: { role: 'MEMBER', hasPassword: false } }, async () => 1)

    expect(seen.map((event) => event.details)).toEqual([
      { role: 'MEMBER', hasPassword: false },
      { role: 'MEMBER', hasPassword: false }
    ])
  })

  // Scenario: the hook reads `this`. Expected: it is the hooks object the host registered.
  it('calls the hook on the hooks object', async () => {
    let receiver: unknown
    const hooks: IAuthHooks = {
      onAdminAction(this: IAuthHooks): void {
        receiver = this
      }
    }

    await new AdminAuditRunner(hooks).run(AUDITED, async () => 1)

    expect(receiver).toBe(hooks)
  })

  // Scenario: the `requested` write throws, rejects, or throws something that is not an Error.
  // Expected: 503 auth.audit_failed, the cause kept for the host's logger, the action not run and no
  // further event.
  it.each([
    [
      'throws',
      (): never => {
        throw new Error('sink down')
      }
    ],
    [
      'rejects',
      async (): Promise<never> => {
        throw new Error('sink down')
      }
    ],
    ['rejects with a string', async (): Promise<never> => Promise.reject('sink down')]
  ])('refuses with audit_failed when the requested write %s', async (_name, hook) => {
    const calls = jest.fn(hook)
    const action = jest.fn()

    const refused = await refusal(
      new AdminAuditRunner({ onAdminAction: calls }).run(AUDITED, action)
    )

    expect(refused).toMatchObject({ status: 503, code: AUTH_ERROR_CODES.AUDIT_FAILED })
    expect(refused.error.cause).toBeDefined()
    expect(action).not.toHaveBeenCalled()
    expect(calls).toHaveBeenCalledTimes(1)
  })

  // Scenario: the `requested` write does not answer. Expected: pending at 4,999 ms, refused with
  // audit_failed at 5,000 ms, the action never runs, and when the hook answers late no `succeeded` follows.
  it('refuses at the timeout and never runs the action if the hook answers late', async () => {
    let answer: () => void = () => undefined
    const hook = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve
        })
    )
    const action = jest.fn()
    let settled = false
    const pending = refusal(
      new AdminAuditRunner({ onAdminAction: hook }).run(AUDITED, action)
    ).finally(() => {
      settled = true
    })

    await jest.advanceTimersByTimeAsync(ADMIN_AUDIT_TIMEOUT_MS - 1)
    expect(settled).toBe(false)
    await jest.advanceTimersByTimeAsync(1)
    const refused = await pending
    answer()
    await jest.advanceTimersByTimeAsync(ADMIN_AUDIT_TIMEOUT_MS)

    expect(ADMIN_AUDIT_TIMEOUT_MS).toBe(5000)
    expect(refused).toMatchObject({ status: 503, code: AUTH_ERROR_CODES.AUDIT_FAILED })
    expect(refused.error.cause).toEqual(new Error('The audit hook did not answer in time.'))
    expect(action).not.toHaveBeenCalled()
    expect(hook).toHaveBeenCalledTimes(1)
  })

  // Scenario: the action throws. Expected: `failed` is recorded and the very error is rethrown.
  it('records failed and rethrows the actions own error', async () => {
    const { runner, seen } = runnerWith()
    const boom = new Error('duplicate')

    await expect(
      runner.run(AUDITED, async () => {
        throw boom
      })
    ).rejects.toBe(boom)

    expect(seen.map((event) => event.outcome)).toEqual(['requested', 'failed'])
  })

  // Scenario: the closing write fails after a success, or after a failure. Expected: the action's outcome
  // stands (the result, or the original error), and a log line names the step and the error class only.
  it('keeps the result when the succeeded write fails, and logs it by name', async () => {
    const hook = jest.fn(async (event: AdminAuditEvent) => {
      if (event.outcome === 'succeeded') throw new TypeError('secret detail')
    })

    const result = await new AdminAuditRunner({ onAdminAction: hook }).run(
      AUDITED,
      async () => 'ok'
    )

    expect(result).toBe('ok')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('AUTH_ADMIN_AUDIT_WRITE_FAILED outcome=succeeded')
  })

  it('keeps the original error when the failed write fails too', async () => {
    const hook = jest.fn(async (event: AdminAuditEvent) => {
      if (event.outcome === 'failed') return Promise.reject('secret detail')
    })
    const boom = new Error('duplicate')

    await expect(
      new AdminAuditRunner({ onAdminAction: hook }).run(AUDITED, async () => {
        throw boom
      })
    ).rejects.toBe(boom)

    expect(warn).toHaveBeenCalledWith('AUTH_ADMIN_AUDIT_WRITE_FAILED outcome=failed')
    expect(warn.mock.contexts[0]).toMatchObject({ context: 'BymaxAuthAdmin' })
  })

  // Scenario: the closing write never answers. Expected: the result is returned once the timeout ends it.
  it('stops waiting for a closing write after the timeout', async () => {
    const hook = jest.fn((event: AdminAuditEvent) =>
      event.outcome === 'succeeded' ? new Promise<void>(() => undefined) : undefined
    )
    const pending = new AdminAuditRunner({ onAdminAction: hook }).run(AUDITED, async () => 'ok')

    await jest.advanceTimersByTimeAsync(ADMIN_AUDIT_TIMEOUT_MS)

    await expect(pending).resolves.toBe('ok')
    expect(warn).toHaveBeenCalledWith('AUTH_ADMIN_AUDIT_WRITE_FAILED outcome=succeeded')
  })

  // Scenario: a record opened and closed later. Expected: `requested` at open, the closing event at
  // close, with the details the close adds merged over the ones the open named.
  it('closes a record later with the details of the close merged over the open', async () => {
    const { runner, seen } = runnerWith()

    const record = await runner.open({ ...AUDITED, details: { a: 1, b: 2 } })
    expect(seen.map((event) => event.outcome)).toEqual(['requested'])
    jest.setSystemTime(new Date('2026-12-17T10:00:09.000Z'))
    await record.close('succeeded', { b: 3, c: 4 })

    expect(seen[1]).toEqual({
      ...AUDITED,
      outcome: 'succeeded',
      at: '2026-12-17T10:00:09.000Z',
      details: { a: 1, b: 3, c: 4 }
    })
  })

  // Scenario: a record opened with no details and closed with some. Expected: the close's details stand.
  it('keeps the details of a close when the open named none', async () => {
    const { runner, seen } = runnerWith()

    await (await runner.open(AUDITED)).close('failed', { rows: 2 })

    expect(seen[1]?.details).toEqual({ rows: 2 })
  })

  // Scenario: a record with neither open details nor close details. Expected: no `details` key.
  it('adds no details when neither step names any', async () => {
    const { runner, seen } = runnerWith()

    await (await runner.open(AUDITED)).close('failed')

    expect(seen[1]).not.toHaveProperty('details')
  })

  // Scenario: open with no hook, or a hook that refuses the first event. Expected: no record is returned.
  it('refuses to open without a hook and when the requested write fails', async () => {
    const none = await refusal(new AdminAuditRunner({}).open(AUDITED))
    const failing = await refusal(
      new AdminAuditRunner({
        onAdminAction: () => Promise.reject(new Error('down'))
      }).open(AUDITED)
    )

    expect(none.code).toBe(AUTH_ERROR_CODES.AUDIT_UNAVAILABLE)
    expect(failing.code).toBe(AUTH_ERROR_CODES.AUDIT_FAILED)
  })

  // Scenario: the closing write of a record fails. Expected: the close resolves, the outcome is logged.
  it.each(['succeeded', 'failed'] as const)(
    'resolves a %s close whose write fails and logs the outcome only',
    async (outcome) => {
      const record = await new AdminAuditRunner({
        onAdminAction: (event: AdminAuditEvent) =>
          event.outcome === 'requested' ? undefined : Promise.reject(new Error('secret'))
      }).open(AUDITED)

      await expect(record.close(outcome)).resolves.toBeUndefined()

      expect(warn).toHaveBeenCalledWith(`AUTH_ADMIN_AUDIT_WRITE_FAILED outcome=${outcome}`)
    }
  )
})
