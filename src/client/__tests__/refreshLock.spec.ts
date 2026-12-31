/**
 * The lock around a refresh: its name, when it applies, and what a refresh gets back when the
 * wait for it runs out. Runs against a fake lock manager with a real exclusive queue.
 */

import { refreshLockName, underRefreshLock } from '../refreshLock'
import { FakeLocks, installPage, uninstallPage } from './fakeBrowser'

const NAME = '@bymax-one/nest-auth:refresh:https://api.test/auth/refresh'

let locks: FakeLocks

beforeEach(() => {
  locks = new FakeLocks()
  installPage(locks)
})

afterEach(() => {
  uninstallPage()
  jest.useRealTimers()
})

describe('refreshLockName', () => {
  it('drops the fragment and keeps the query, which can select the route', () => {
    expect(refreshLockName('https://api.test/auth/refresh#x')).toBe(NAME)
    expect(refreshLockName('https://api.test/rpc?op=refresh')).not.toBe(
      refreshLockName('https://api.test/rpc?op=me')
    )
  })

  it('resolves a relative endpoint against the document base, whatever the page path', () => {
    uninstallPage()
    installPage(locks, 'https://app.test/a/x', 'https://app.test/')
    const first = refreshLockName('auth/refresh')
    uninstallPage()
    installPage(locks, 'https://app.test/b/y', 'https://app.test/')
    expect(refreshLockName('auth/refresh')).toBe(first)
    expect(first).toBe('@bymax-one/nest-auth:refresh:https://app.test/auth/refresh')
  })

  it('resolves a relative endpoint against the page', () => {
    expect(refreshLockName('/auth/refresh')).toBe(
      '@bymax-one/nest-auth:refresh:https://app.test/auth/refresh'
    )
  })

  it('gives two routes of one origin two names', () => {
    expect(refreshLockName('https://api.test/a/refresh')).not.toBe(
      refreshLockName('https://api.test/b/refresh')
    )
  })

  it('answers nothing for an endpoint that is not a URL', () => {
    expect(refreshLockName('http://')).toBeUndefined()
  })

  it('answers nothing for a relative endpoint when there is no page base', () => {
    Reflect.deleteProperty(globalThis, 'location')
    Reflect.deleteProperty(globalThis, 'document')

    expect(refreshLockName('/auth/refresh')).toBeUndefined()
    expect(refreshLockName('https://api.test/auth/refresh')).toBe(NAME)
  })
})

describe('underRefreshLock', () => {
  const expired = (): string => 'expired'

  it('answers what the refresh answers, holding the lock while it runs', async () => {
    let heldDuring = false
    const answer = await underRefreshLock(
      'https://api.test/auth/refresh',
      1_000,
      async () => {
        heldDuring = locks.requested.length === 1
        return 'done'
      },
      expired
    )

    expect({ answer, heldDuring, requested: locks.requested }).toEqual({
      answer: 'done',
      heldDuring: true,
      requested: [NAME]
    })
  })

  it('passes on a rejection of the refresh, which is not a failure to lock', async () => {
    const run = jest.fn(() => Promise.reject(new Error('refresh failed')))

    await expect(
      underRefreshLock('https://api.test/auth/refresh', 1_000, run, expired)
    ).rejects.toThrow('refresh failed')
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('runs the refresh directly without a lock manager', async () => {
    uninstallPage()
    installPage(undefined)

    await expect(
      underRefreshLock('https://api.test/auth/refresh', 1_000, async () => 'direct', expired)
    ).resolves.toBe('direct')
  })

  it('runs the refresh directly for an endpoint that has no name', async () => {
    await expect(underRefreshLock('http://', 1_000, async () => 'direct', expired)).resolves.toBe(
      'direct'
    )
    expect(locks.requested).toEqual([])
  })

  it('answers onExpired, and never runs the refresh, when the wait runs out', async () => {
    jest.useFakeTimers()
    const release = locks.hold(NAME)
    const run = jest.fn(async () => 'ran')

    const pending = underRefreshLock('https://api.test/auth/refresh', 250, run, expired)
    await jest.advanceTimersByTimeAsync(250)
    await expect(pending).resolves.toBe('expired')
    release()
    await jest.advanceTimersByTimeAsync(10)

    expect(run).not.toHaveBeenCalled()
  })

  it('lets onExpired throw', async () => {
    jest.useFakeTimers()
    locks.hold(NAME)

    const pending = underRefreshLock(
      'https://api.test/auth/refresh',
      250,
      async () => 'ran',
      () => {
        throw new Error('gave up')
      }
    )
    const settled = expect(pending).rejects.toThrow('gave up')
    await jest.advanceTimersByTimeAsync(250)

    await settled
  })

  it('arms no timer once the lock is held', async () => {
    jest.useFakeTimers()

    await underRefreshLock('https://api.test/auth/refresh', 250, async () => 'ok', expired)

    expect(jest.getTimerCount()).toBe(0)
  })

  it('arms no timer to wait without a bound', async () => {
    jest.useFakeTimers()
    const release = locks.hold(NAME)
    const pending = underRefreshLock('https://api.test/auth/refresh', 0, async () => 'ok', expired)

    expect(jest.getTimerCount()).toBe(0)
    release()
    await expect(pending).resolves.toBe('ok')
  })

  it('runs the refresh directly when the lock manager refuses the request', async () => {
    locks.rejectNextWith = new DOMException('opaque origin', 'SecurityError')

    await expect(
      underRefreshLock('https://api.test/auth/refresh', 1_000, async () => 'direct', expired)
    ).resolves.toBe('direct')
  })

  it('leaves no timer armed when the lock manager refuses the request', async () => {
    jest.useFakeTimers()
    locks.rejectNextWith = new DOMException('opaque origin', 'SecurityError')

    await expect(
      underRefreshLock('https://api.test/auth/refresh', 250, async () => 'direct', expired)
    ).resolves.toBe('direct')

    expect(jest.getTimerCount()).toBe(0)
  })

  it('runs the refresh once, and answers it, when navigator.locks is not a lock manager', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { locks: {} },
      configurable: true,
      writable: true
    })
    const run = jest.fn(async () => 'direct')

    await expect(
      underRefreshLock('https://api.test/auth/refresh', 1_000, run, expired)
    ).resolves.toBe('direct')

    expect(run).toHaveBeenCalledTimes(1)
  })
})
