/**
 * @fileoverview What `underRefreshLock` does about an extra presentation of the page script that
 * is in flight when it is granted the lock: it waits for each one held, only for this endpoint,
 * inside the bound of the wait, and carries on when the lock manager cannot list locks.
 */

import { refreshLockName, underRefreshLock } from '../refreshLock'
import { FakeLocks, installPage, uninstallPage } from './fakeBrowser'

const ENDPOINT = 'https://app.test/api/auth/client-refresh'
const NAME = refreshLockName(ENDPOINT) as string
const hedgeOf = (id: string, name = NAME): string => `${name}:hedge:${id}`

/** A lock manager that lists what is held, the way a browser does. */
class Listing extends FakeLocks {
  private readonly heldNames = new Set<string>()
  failQuery: 'throw' | 'reject' | 'absent' | 'none' = 'none'
  refuseHedges = false
  hangQuery = false

  override request(
    name: string,
    options: { signal: AbortSignal },
    callback: () => Promise<unknown>
  ): Promise<unknown> {
    if (this.refuseHedges && name.includes(':hedge:')) return Promise.reject(new Error('refused'))
    return super.request(name, options, callback)
  }

  override hold(name: string): () => void {
    this.heldNames.add(name)
    const release = super.hold(name)
    return () => {
      this.heldNames.delete(name)
      release()
    }
  }

  async query(): Promise<{ held: Array<{ name: string }> }> {
    if (this.hangQuery) return new Promise(() => undefined)
    if (this.failQuery === 'reject') throw new Error('query refused')
    return { held: [...this.heldNames].map((name) => ({ name })) }
  }
}

describe('underRefreshLock with an extra presentation in flight', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    uninstallPage()
    jest.useRealTimers()
  })

  const setup = (): { locks: Listing; run: jest.Mock; expired: jest.Mock } => {
    const locks = new Listing()
    installPage(locks, 'https://app.test/dash')
    return { locks, run: jest.fn(async () => 'sent'), expired: jest.fn(() => 'expired') }
  }
  const elapse = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms)

  it('sends nothing while an extra presentation is held, and sends once it ends', async () => {
    const { locks, run, expired } = setup()
    const release = locks.hold(hedgeOf('a'))
    const call = underRefreshLock(ENDPOINT, 10_000, run, expired)
    await elapse(5_000)
    expect(run).not.toHaveBeenCalled()
    release()
    await expect(call).resolves.toBe('sent')
    expect(expired).not.toHaveBeenCalled()
  })

  it('waits for every extra presentation held', async () => {
    const { locks, run, expired } = setup()
    const first = locks.hold(hedgeOf('a'))
    const second = locks.hold(hedgeOf('b'))
    const call = underRefreshLock(ENDPOINT, 10_000, run, expired)
    first()
    await elapse(1_000)
    expect(run).not.toHaveBeenCalled()
    second()
    await expect(call).resolves.toBe('sent')
  })

  it('answers as expired and sends nothing when the wait runs out on an extra presentation', async () => {
    const { locks, run, expired } = setup()
    locks.hold(hedgeOf('a'))
    const call = underRefreshLock(ENDPOINT, 3_000, run, expired)
    await elapse(3_100)
    await expect(call).resolves.toBe('expired')
    expect(run).not.toHaveBeenCalled()
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('does not bound the wait when it is 0', async () => {
    const { locks, run, expired } = setup()
    const release = locks.hold(hedgeOf('a'))
    const call = underRefreshLock(ENDPOINT, 0, run, expired)
    await elapse(600_000)
    expect(run).not.toHaveBeenCalled()
    release()
    await expect(call).resolves.toBe('sent')
    expect(expired).not.toHaveBeenCalled()
  })

  it('does not wait on a held lock of another endpoint, nor on one whose name only starts like ours', async () => {
    const { locks, run, expired } = setup()
    locks.hold(hedgeOf('a', `${NAME}2`))
    locks.hold(hedgeOf('a', `${NAME}/other`))
    locks.hold(`${NAME}:hedge`)
    locks.hold(`@bymax-one/nest-auth:refresh:https://app.test/elsewhere:hedge:a`)
    await expect(underRefreshLock(ENDPOINT, 10_000, run, expired)).resolves.toBe('sent')
  })

  it.each(['throw', 'reject', 'absent'] as const)(
    'sends under the main lock when query is %s',
    async (mode) => {
      const locks = new Listing()
      locks.hold(hedgeOf('a'))
      if (mode === 'throw') {
        locks.query = (): never => {
          throw new Error('sync failure')
        }
      } else if (mode === 'reject') locks.failQuery = 'reject'
      else (locks as { query?: unknown }).query = undefined
      installPage(locks, 'https://app.test/dash')
      const run = jest.fn(async () => 'sent')
      await expect(underRefreshLock(ENDPOINT, 10_000, run, () => 'expired')).resolves.toBe('sent')
      expect(run).toHaveBeenCalledTimes(1)
    }
  )

  it('passes on a rejection of run unchanged, with nothing to wait for', async () => {
    const { expired } = setup()
    const failure = new Error('network')
    await expect(
      underRefreshLock(ENDPOINT, 10_000, () => Promise.reject(failure), expired)
    ).rejects.toBe(failure)
    expect(expired).not.toHaveBeenCalled()
  })

  it('calls a throwing onExpired once and lets its error reach the caller', async () => {
    const { locks, run } = setup()
    locks.hold(hedgeOf('a'))
    const failure = new Error('unreachable')
    const expired = jest.fn(() => {
      throw failure
    })
    const call = underRefreshLock(ENDPOINT, 3_000, run, expired)
    const seen = expect(call).rejects.toBe(failure)
    await elapse(3_100)
    await seen
    expect(expired).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('ends at the bound when the listing never settles, and frees the main lock', async () => {
    const { locks, run, expired } = setup()
    locks.hangQuery = true
    const first = underRefreshLock(ENDPOINT, 3_000, run, expired)
    await elapse(3_100)
    await expect(first).resolves.toBe('expired')
    expect(run).not.toHaveBeenCalled()
    locks.hangQuery = false
    await expect(underRefreshLock(ENDPOINT, 3_000, run, expired)).resolves.toBe('sent')
  })

  it('waits on a listing that never settles when the bound is 0', async () => {
    const { locks, run, expired } = setup()
    locks.hangQuery = true
    const call = underRefreshLock(ENDPOINT, 0, run, expired)
    await elapse(600_000)
    expect(run).not.toHaveBeenCalled()
    expect(expired).not.toHaveBeenCalled()
    void call
  })

  it('sends under the main lock when the lock manager refuses the request for an extra lock', async () => {
    const { locks, run, expired } = setup()
    locks.hold(hedgeOf('a'))
    locks.refuseHedges = true
    await expect(underRefreshLock(ENDPOINT, 10_000, run, expired)).resolves.toBe('sent')
  })
})
