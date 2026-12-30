/**
 * @fileoverview Unit tests for what a dashboard logout tells the host.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { logoutNotice } from './announce-logout'
import { AuthEventsRecorder } from '../services/auth-events.recorder'

const ended = { userId: 'u1', tenantId: 't1', sessionHash: 'h1' }

/** Hooks that record what they are told. */
const recording = () => ({ onSessionsRevoked: jest.fn(), afterLogout: jest.fn() })
const named = { userId: 'u1', plane: 'dashboard', reason: 'logout', sessionIds: ['h1'] }

describe('logoutNotice', () => {
  // Scenario: the delete removed the session and the logout then completes. Expected: one event as
  // soon as the delete answers, and `afterLogout` only on completion.
  it('tells the revocation once, and the logout hook on completion', async () => {
    const hooks = recording()
    const notice = logoutNotice(hooks, new Logger(), ended)

    await notice.after(Promise.resolve(true))
    expect(hooks.onSessionsRevoked.mock.calls).toStrictEqual([[{ ...named, tenantId: 't1' }]])
    expect(hooks.afterLogout).not.toHaveBeenCalled()
    notice.completed()

    expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(1)
    expect(hooks.afterLogout).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ plane: 'dashboard', userId: 'u1', tenantId: 't1' })
    )
  })

  // Scenario: the delete removed nothing. Expected: silent until the logout completes.
  it('waits for completion when the delete removed nothing', async () => {
    const hooks = recording()
    const notice = logoutNotice(hooks, new Logger(), ended)

    await notice.after(Promise.resolve(false))
    expect(hooks.onSessionsRevoked).not.toHaveBeenCalled()
    notice.completed()

    expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(1)
  })

  // Scenario: the record named no tenant. Expected: neither hook gets the key.
  it('leaves the tenant out when the record named none', () => {
    const hooks = recording()

    logoutNotice(hooks, new Logger(), { ...ended, tenantId: undefined }).completed()

    expect(hooks.onSessionsRevoked.mock.calls).toStrictEqual([[named]])
    expect(Object.keys(hooks.afterLogout.mock.calls[0]?.[1] as object)).not.toContain('tenantId')
  })

  // Scenario: the platform plane. Expected: the event names it and `afterLogout` is not called.
  it('names the platform plane and leaves the dashboard hook alone', () => {
    const hooks = recording()

    logoutNotice(hooks, new Logger(), ended, 'platform').completed()

    expect(hooks.onSessionsRevoked.mock.calls[0]?.[0]).toMatchObject({ plane: 'platform' })
    expect(hooks.afterLogout).not.toHaveBeenCalled()
  })
})

describe('logoutNotice — the end of the sign-in', () => {
  // Scenario: the sign-in held a second session. Expected: the session signing out first, once,
  // then the other in an event of its own, and nothing again on completion.
  it('names the session signing out and then the others', () => {
    const hooks = recording()
    const notice = logoutNotice(hooks, new Logger(), ended)

    notice.signInEnded(['h2', 'h1'])
    expect(hooks.onSessionsRevoked.mock.calls).toStrictEqual([
      [{ ...named, tenantId: 't1' }],
      [{ ...named, tenantId: 't1', sessionIds: ['h2'] }]
    ])
    notice.completed()

    expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(2)
  })

  // Scenario: the sign-in held only the session signing out. Expected: its one event.
  it('says one thing for a sign-in of one session', () => {
    const hooks = recording()

    logoutNotice(hooks, new Logger(), ended).signInEnded(['h1'])

    expect(hooks.onSessionsRevoked.mock.calls).toStrictEqual([[{ ...named, tenantId: 't1' }]])
  })

  // Scenario: nothing was removed. Expected: no event.
  it('says nothing when the sign-in held no session', () => {
    const hooks = recording()

    logoutNotice(hooks, new Logger(), ended).signInEnded([])

    expect(hooks.onSessionsRevoked).not.toHaveBeenCalled()
  })
})

describe('logoutNotice — the logout row', () => {
  /** An event store whose `settle` records what it is asked to store, and refuses the rows of `only`. */
  const store = (refuse?: Error, only?: string) => {
    const settle = jest.fn(async (row: unknown) => {
      if (refuse && (only === undefined || (row as { type: string }).type === only)) throw refuse
    })
    const events = Object.assign(
      Object.create(AuthEventsRecorder.prototype) as AuthEventsRecorder,
      { settle }
    )
    return { events, settle }
  }

  // Scenario: a logout completes with the event store on. Expected: the `logout` row names the
  // account, tenant and family, and carries an empty address and agent because the session routes
  // hand the notice no request.
  it('stores the logout row with an empty address and agent', async () => {
    const { events, settle } = store()

    await logoutNotice(
      recording(),
      new Logger(),
      { ...ended, familyId: 'fam-1' },
      'dashboard',
      events
    ).completed()

    expect(settle.mock.calls.map(([row]) => row)).toContainEqual({
      type: 'logout',
      plane: 'dashboard',
      tenantId: 't1',
      userId: 'u1',
      ip: '',
      userAgent: '',
      sessionFamily: 'fam-1'
    })
  })

  // Scenario: the store refuses the `logout` row alone and accepts the `sessions_revoked` row.
  // Expected: the refusal is the store's own error, raised by `completed`, after the hooks were told.
  it('raises the refusal of the logout row', async () => {
    const refused = new Error('append refused')
    const { events } = store(refused, 'logout')
    const hooks = recording()

    await expect(
      logoutNotice(hooks, new Logger(), ended, 'dashboard', events).completed()
    ).rejects.toBe(refused)
    expect(hooks.afterLogout).toHaveBeenCalledTimes(1)
  })
})

describe('logoutNotice — the revocation rows', () => {
  /** An event store whose `sessions_revoked` rows answer in turn: the first is refused, the second waits. */
  const turns = () => {
    const refused = new Error('first row refused')
    const waiting: Array<() => void> = []
    let calls = 0
    const settle = jest.fn((row: unknown) => {
      if ((row as { type: string }).type !== 'sessions_revoked') return Promise.resolve()
      calls += 1
      if (calls === 1) return Promise.reject(refused)
      return new Promise<void>((resolve) => {
        waiting.push(resolve)
      })
    })
    const events = Object.assign(
      Object.create(AuthEventsRecorder.prototype) as AuthEventsRecorder,
      { settle }
    )
    return { events, refused, release: (): void => waiting.forEach((resolve) => resolve()) }
  }

  // Scenario: the first revocation row is refused while the second is still being stored.
  // Expected: `completed` waits for the second and then raises the first refusal.
  it('waits for every row after one is refused, then raises the first refusal', async () => {
    const { events, refused, release } = turns()
    const notice = logoutNotice(recording(), new Logger(), ended, 'dashboard', events)
    notice.signInEnded(['h2'])
    notice.signInEnded(['h3'])

    let outcome: unknown = 'pending'
    const call = notice.completed().then(
      () => (outcome = 'resolved'),
      (error: unknown) => (outcome = error)
    )
    await new Promise((resolve) => setImmediate(resolve))
    expect(outcome).toBe('pending')

    release()
    await call
    expect(outcome).toBe(refused)
  })
})
