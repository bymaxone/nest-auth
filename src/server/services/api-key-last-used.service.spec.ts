import { Logger } from '@nestjs/common'

import { expectEvent } from '../__tests__/log-events'
import { ApiKeyLastUsedService } from './api-key-last-used.service'
import { KEY_ID, MemoryApiKeyRepository, makeOptions, makeRow } from './__tests__/api-key-fixtures'

const OTHER_ID = '5a1d9e40-7b3c-4f6a-8c21-0e9d4b6a3f12'
const T0 = new Date('2026-06-01T12:00:00.000Z')
const at = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000)

function build(flushSeconds = 60): {
  service: ApiKeyLastUsedService
  repo: MemoryApiKeyRepository
} {
  const repo = new MemoryApiKeyRepository([makeRow(), makeRow({ id: OTHER_ID })])
  const service = new ApiKeyLastUsedService(
    repo,
    makeOptions({ lastUsedFlushSeconds: flushSeconds })
  )
  return { service, repo }
}

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe('ApiKeyLastUsedService', () => {
  // The whole point: recording a use does no I/O, however often it happens.
  it('writes nothing when a use is recorded', () => {
    const { service, repo } = build()
    for (let i = 0; i < 1000; i++) service.record(KEY_ID, at(i))
    expect(repo.calls).toEqual([])
  })

  // However many uses arrive in a window, exactly one timer is armed for it.
  it('arms a single timer per window', () => {
    const { service } = build()
    const spy = jest.spyOn(global, 'setTimeout')
    service.record(KEY_ID, at(1))
    service.record(KEY_ID, at(2))
    service.record(OTHER_ID, at(3))
    expect(spy).toHaveBeenCalledTimes(1)
  })

  // After the configured window, every key used in it is written in ONE batch, with its latest use.
  it('flushes once per window with the latest use of each key', async () => {
    const { service, repo } = build()
    service.record(KEY_ID, at(1))
    service.record(KEY_ID, at(5))
    service.record(KEY_ID, at(3))
    service.record(OTHER_ID, at(2))
    await jest.advanceTimersByTimeAsync(59_999)
    expect(repo.calls).toEqual([])
    await jest.advanceTimersByTimeAsync(1)
    expect(repo.calls).toEqual(['touchLastUsed'])
    expect(repo.rows.get(KEY_ID)?.lastUsedAt).toEqual(at(5))
    expect(repo.rows.get(OTHER_ID)?.lastUsedAt).toEqual(at(2))
  })

  // A second use at the very same instant leaves the Date already held in place, so the object a
  // flush hands the repository does not change on a tie.
  it('keeps the Date it holds when a later use is at the same instant', async () => {
    const { service, repo } = build()
    const first = at(4)
    service.record(KEY_ID, first)
    service.record(KEY_ID, new Date(first.getTime()))
    await jest.advanceTimersByTimeAsync(60_000)
    expect(repo.rows.get(KEY_ID)?.lastUsedAt).toBe(first)
  })

  // The window length comes from configuration.
  it('honours the configured window', async () => {
    const { service, repo } = build(5)
    service.record(KEY_ID, at(1))
    await jest.advanceTimersByTimeAsync(5000)
    expect(repo.calls).toEqual(['touchLastUsed'])
  })

  // A second window starts only when something is recorded again: an idle process has no timer.
  it('schedules a new window only after the next use', async () => {
    const { service, repo } = build()
    service.record(KEY_ID, at(1))
    await jest.advanceTimersByTimeAsync(60_000)
    await jest.advanceTimersByTimeAsync(120_000)
    expect(repo.calls).toEqual(['touchLastUsed'])
    service.record(KEY_ID, at(200))
    await jest.advanceTimersByTimeAsync(60_000)
    expect(repo.calls).toEqual(['touchLastUsed', 'touchLastUsed'])
  })

  // The timer never keeps the process alive.
  it('unrefs its timer', () => {
    const { service } = build()
    const unref = jest.fn()
    jest.spyOn(global, 'setTimeout').mockReturnValue({ unref } as unknown as NodeJS.Timeout)
    service.record(KEY_ID, at(1))
    expect(unref).toHaveBeenCalledTimes(1)
  })

  // A failed flush keeps the entries, merged by latest use, and retries on the next window.
  it('keeps entries when a flush fails and retries them', async () => {
    const { service, repo } = build()
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    repo.failWith = new Error('db down with secret=SHOULD-NOT-LEAK')
    service.record(KEY_ID, at(1))
    await jest.advanceTimersByTimeAsync(60_000)
    expect(warn).toHaveBeenCalledTimes(1)
    expectEvent(
      warn,
      'AUTH_STORE_DEGRADED',
      { operation: 'api_key_last_used_flush', detail: '<error>' },
      ['SHOULD-NOT-LEAK']
    )
    // Nothing is recorded again: the retry must come from the entries the failure kept.
    repo.failWith = null
    await jest.advanceTimersByTimeAsync(60_000)
    expect(repo.rows.get(KEY_ID)?.lastUsedAt).toEqual(at(1))
  })

  // An empty flush does not touch the store.
  it('does nothing when there is nothing to flush', async () => {
    const { service, repo } = build()
    await service.flush()
    expect(repo.calls).toEqual([])
  })

  // A clean shutdown writes what is left and stops scheduling.
  it('flushes on shutdown and schedules nothing afterwards', async () => {
    const { service, repo } = build()
    service.record(KEY_ID, at(1))
    await service.onApplicationShutdown()
    expect(repo.rows.get(KEY_ID)?.lastUsedAt).toEqual(at(1))
    service.record(KEY_ID, at(9))
    await jest.advanceTimersByTimeAsync(120_000)
    expect(repo.calls).toEqual(['touchLastUsed'])
  })

  // Shutdown with no timer pending and nothing recorded is a no-op.
  it('shuts down cleanly when idle', async () => {
    const { service, repo } = build()
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined()
    expect(repo.calls).toEqual([])
  })

  // A store that never answers cannot hold the shutdown past its deadline, and the loss is logged.
  it('stops waiting for a write that never settles after five seconds', async () => {
    const { service, repo } = build()
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(repo, 'touchLastUsed').mockReturnValue(new Promise<void>(() => undefined))
    service.record(KEY_ID, at(1))
    let done = false
    const shutdown = service.onApplicationShutdown().then(() => {
      done = true
    })
    await jest.advanceTimersByTimeAsync(4_999)
    expect(done).toBe(false)
    await jest.advanceTimersByTimeAsync(1)
    await shutdown
    expectEvent(warn, 'AUTH_STORE_DEGRADED', {
      operation: 'api_key_last_used_flush',
      detail: '<error>'
    })
  })

  // A write the timer started is waited for, even with nothing left in memory.
  it('waits at shutdown for a write already in flight', async () => {
    const { service, repo } = build()
    const release: Array<() => void> = []
    jest
      .spyOn(repo, 'touchLastUsed')
      .mockImplementation(() => new Promise<void>((resolve) => release.push(resolve)))
    service.record(KEY_ID, at(1))
    await jest.advanceTimersByTimeAsync(60_000)
    let done = false
    const shutdown = service.onApplicationShutdown().then(() => {
      done = true
    })
    await jest.advanceTimersByTimeAsync(1_000)
    expect(done).toBe(false)
    release[0]?.()
    await shutdown
    expect(done).toBe(true)
  })

  // An in-flight write that fails puts its entries back, and shutdown writes them once more.
  it('writes again what an in-flight write failed to write', async () => {
    const { service, repo } = build()
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    let fail: (reason: Error) => void = () => undefined
    const touch = jest.spyOn(repo, 'touchLastUsed').mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject
        })
    )
    service.record(KEY_ID, at(1))
    await jest.advanceTimersByTimeAsync(60_000)
    const shutdown = service.onApplicationShutdown()
    fail(new Error('db down'))
    await shutdown
    expect(touch).toHaveBeenCalledTimes(2)
    expect(repo.rows.get(KEY_ID)?.lastUsedAt).toEqual(at(1))
  })

  // A hung earlier write does not keep the entries still in memory from being written.
  it('writes what is pending while an earlier write is still hung', async () => {
    const { service, repo } = build()
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest
      .spyOn(repo, 'touchLastUsed')
      .mockImplementationOnce(() => new Promise<void>(() => undefined))
    service.record(KEY_ID, at(1))
    await jest.advanceTimersByTimeAsync(60_000)
    service.record(OTHER_ID, at(2))
    const shutdown = service.onApplicationShutdown()
    await jest.advanceTimersByTimeAsync(5_000)
    await shutdown
    expect(repo.rows.get(OTHER_ID)?.lastUsedAt).toEqual(at(2))
  })

  // A hung earlier write does not keep a later failed one from being tried again at shutdown.
  it('retries a failed in-flight write while an earlier one is still hung', async () => {
    const { service, repo } = build()
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    let fail: (reason: Error) => void = () => undefined
    jest
      .spyOn(repo, 'touchLastUsed')
      .mockImplementationOnce(() => new Promise<void>(() => undefined))
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            fail = reject
          })
      )
    service.record(KEY_ID, at(1))
    await jest.advanceTimersByTimeAsync(60_000)
    service.record(OTHER_ID, at(2))
    await jest.advanceTimersByTimeAsync(60_000)
    const shutdown = service.onApplicationShutdown()
    fail(new Error('db down'))
    await jest.advanceTimersByTimeAsync(5_000)
    await shutdown
    expect(repo.rows.get(OTHER_ID)?.lastUsedAt).toEqual(at(2))
  })

  // One write the store never answers does not leave every later flush pending behind it.
  it('resolves a later flush while an earlier write is still hung', async () => {
    const { service, repo } = build()
    jest
      .spyOn(repo, 'touchLastUsed')
      .mockImplementationOnce(() => new Promise<void>(() => undefined))
    service.record(KEY_ID, at(1))
    void service.flush()
    service.record(OTHER_ID, at(2))
    let done = false
    void service.flush().then(() => {
      done = true
    })
    await jest.advanceTimersByTimeAsync(0)
    expect(done).toBe(true)
  })

  // A settled write is let go, so the service holds only what is still in flight.
  it('keeps no reference to a write that has settled', async () => {
    const { service } = build()
    const inFlight = (service as unknown as { writes: Set<Promise<void>> }).writes
    service.record(KEY_ID, at(1))
    const flushed = service.flush()
    expect(inFlight.size).toBe(1)
    await flushed
    expect(inFlight.size).toBe(0)
  })
})
