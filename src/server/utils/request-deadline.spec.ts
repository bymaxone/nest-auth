/**
 * @fileoverview Tests for the request deadline helpers: which value counts as the host's signal,
 * and what a write that checks it does once the signal has aborted.
 */

import { deadlineSignalOf, throwIfRequestCut, underDeadline } from './request-deadline'

const KEY = Symbol.for('@bymax-one/nest-core:request-deadline-signal')

describe('deadlineSignalOf', () => {
  // Scenario: the host left an AbortSignal under the registered symbol. Expected: that signal.
  it('should return the signal the host left on the request', () => {
    const signal = new AbortController().signal

    expect(deadlineSignalOf({ [KEY]: signal })).toBe(signal)
  })

  // Scenario: nothing under the key. Expected: no signal.
  it('should return undefined for a request without a deadline', () => {
    expect(deadlineSignalOf({})).toBeUndefined()
  })

  // Scenario: the host left something under the key that is not an AbortSignal. Expected: it is
  // ignored and never thrown on — a value that merely looks like a signal must not be trusted.
  it.each([
    ['a string', 'x'],
    ['a number', 1],
    ['null', null],
    ['a lookalike', { aborted: true, throwIfAborted: () => undefined }]
  ])('should ignore %s under the key', (_name, value) => {
    expect(deadlineSignalOf({ [KEY]: value })).toBeUndefined()
  })

  // Scenario: the key is on the prototype, not on the request. Expected: no signal. Why: a
  // planted prototype key must not decide whether a login is refused.
  it('should not read the key through the prototype', () => {
    const request = Object.create({ [KEY]: new AbortController().signal }) as object

    expect(deadlineSignalOf(request)).toBeUndefined()
  })
})

describe('throwIfRequestCut', () => {
  // Scenario: called outside any request. Expected: no throw — a service called from a job or a
  // script has no deadline to honour.
  it('should do nothing outside a request', () => {
    expect(() => throwIfRequestCut()).not.toThrow()
  })

  // Scenario: inside a request whose signal is still live. Expected: no throw.
  it('should do nothing while the deadline has not passed', () => {
    const { signal } = new AbortController()

    expect(() => underDeadline(signal, () => throwIfRequestCut())).not.toThrow()
  })

  // Scenario: the signal aborts after an await. Expected: the check throws the reason the host
  // gave. Why: the signal must survive every await of the handler, which is what the writes need.
  it('should throw the reason of an aborted signal, after an await', async () => {
    const controller = new AbortController()
    const reason = new Error('deadline')

    await expect(
      underDeadline(controller.signal, async () => {
        await Promise.resolve()
        controller.abort(reason)
        await new Promise<void>((resolve) => setImmediate(resolve))
        throwIfRequestCut()
      })
    ).rejects.toBe(reason)
  })

  // Scenario: two requests overlap, one cut and one not. Expected: each sees its own signal.
  it('should keep the signal of each request apart', async () => {
    const cut = new AbortController()
    cut.abort(new Error('cut'))
    const live = new AbortController()

    const outcomes = await Promise.allSettled([
      underDeadline(cut.signal, async () => {
        await Promise.resolve()
        throwIfRequestCut()
      }),
      underDeadline(live.signal, async () => {
        await Promise.resolve()
        throwIfRequestCut()
      })
    ])

    expect(outcomes.map((o) => o.status)).toEqual(['rejected', 'fulfilled'])
  })
})
