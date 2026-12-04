/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * The channel runs the handler of the latest render. `useWorkspaceChannel` is exported, so a caller
 * can hand it a handler that changes between renders; a channel that kept the first one would run
 * code the caller has already replaced.
 *
 * @layer Test
 */

import { renderHook } from '@testing-library/react'

import { useWorkspaceChannel } from '../workspaceState'

/** The few members of `BroadcastChannel` the hook touches, recording every channel it opens. */
class FakeChannel {
  static readonly opened: FakeChannel[] = []
  onmessage: (() => void) | null = null
  closed = false

  constructor(readonly name: string) {
    FakeChannel.opened.push(this)
  }

  close(): void {
    this.closed = true
  }
}

describe('useWorkspaceChannel and the handler of the latest render', () => {
  const original = globalThis.BroadcastChannel

  beforeEach(() => {
    FakeChannel.opened.length = 0
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: FakeChannel,
      configurable: true,
      writable: true
    })
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: original,
      configurable: true,
      writable: true
    })
  })

  // Scenario: the handler is replaced by a rerender, then a message arrives on the open channel.
  // Expected: the second handler runs once, the first never runs, and the first channel is closed.
  // Why: the effect is keyed on the handler, so an array that omits it keeps the first one wired.
  it('wires the handler it was last given and closes the channel it replaced', () => {
    const first = jest.fn()
    const second = jest.fn()
    const { rerender } = renderHook(({ onMessage }) => useWorkspaceChannel(onMessage), {
      initialProps: { onMessage: first }
    })

    rerender({ onMessage: second })
    const live = FakeChannel.opened.at(-1)
    live?.onmessage?.()

    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
    expect(FakeChannel.opened[0]?.closed).toBe(true)
  })
})
