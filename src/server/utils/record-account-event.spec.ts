/**
 * @fileoverview `recordAfter`: the writes that protect the account run first, the row follows, and
 * a failure of those writes is the error the caller gets.
 * @layer utils
 */

import type { Request } from 'express'

import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { recordAccountEvent, recordAfter, requestClient } from './record-account-event'

describe('recordAfter', () => {
  // Scenario: both succeed. Expected: the rest runs, then the record.
  it('runs the rest before the record', async () => {
    const order: string[] = []

    await recordAfter(
      async () => void order.push('rest'),
      async () => void order.push('record')
    )

    expect(order).toEqual(['rest', 'record'])
  })

  // Scenario: the record is refused. Expected: its refusal is raised after the rest finished.
  it('raises the refusal of the record after the rest', async () => {
    const rest = jest.fn().mockResolvedValue(undefined)

    await expect(recordAfter(rest, () => Promise.reject(new Error('record down')))).rejects.toThrow(
      'record down'
    )
    expect(rest).toHaveBeenCalledTimes(1)
  })

  // Scenario: the rest fails and the record is healthy. Expected: the row is still attempted and the
  // rest's error is the one raised.
  it('attempts the record when the rest fails', async () => {
    const record = jest.fn().mockResolvedValue(undefined)

    await expect(recordAfter(() => Promise.reject(new Error('rest down')), record)).rejects.toThrow(
      'rest down'
    )
    expect(record).toHaveBeenCalledTimes(1)
  })

  // Scenario: the rest answers a value and the record succeeds. Expected: the caller gets the value.
  it('returns what the rest returned', async () => {
    const answer = { due: 'soon' }

    await expect(
      recordAfter(
        async () => answer,
        async () => undefined
      )
    ).resolves.toBe(answer)
  })

  // Scenario: the rest answers a value and the record is refused. Expected: the refusal is raised
  // and the value is not returned.
  it('raises the refusal of the record instead of returning the value', async () => {
    await expect(
      recordAfter(
        async () => 'value',
        () => Promise.reject(new Error('record down'))
      )
    ).rejects.toThrow('record down')
  })

  // Scenario: both are refused. Expected: the rest's error wins.
  it('raises the error of the rest when both are refused', async () => {
    await expect(
      recordAfter(
        () => Promise.reject(new Error('rest down')),
        () => Promise.reject(new Error('record down'))
      )
    ).rejects.toThrow('rest down')
  })
})

describe('the client an account event stores', () => {
  const SUBJECT = { userId: 'user-1', plane: 'dashboard' as const, tenantId: 't-1', email: 'a@b.c' }
  const recorderOf = (settle: jest.Mock): AuthEventsRecorder =>
    ({ settle }) as Partial<AuthEventsRecorder> as AuthEventsRecorder

  // Scenario: a call with no request. Expected: the recorder receives an empty address and agent.
  it('hands the recorder an empty address and agent when the call has no request', async () => {
    const settle = jest.fn().mockResolvedValue(undefined)

    await recordAccountEvent(recorderOf(settle), 'unlock', SUBJECT)

    expect(settle).toHaveBeenCalledTimes(1)
    expect(settle.mock.calls[0][0]).toEqual(expect.objectContaining({ ip: '', userAgent: '' }))
  })

  // Scenario: a request that carries no user-agent header. Expected: the agent is the empty string.
  it('reads an empty agent from a request without a user-agent header', () => {
    const request = { ip: '203.0.113.9', headers: {}, socket: {} } as Request

    expect(requestClient(request).userAgent).toBe('')
  })
})
