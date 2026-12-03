/**
 * @fileoverview Tests for the startup Redis check of an application that closes while it is still
 * trying: nothing the check started may outlive the application, in the fake clock and in a real
 * process.
 *
 * @layer Test
 */

import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { buildSync } from 'esbuild'

import { BYMAX_AUTH_REDIS_CLIENT } from '../bymax-auth.constants'
import { RedisReadinessService } from './redis-readiness.service'

/** The message of the refusal an application that closed first gets. */
const CLOSED = /closed before Redis answered PING/

/** The service over a client, built through the injector as the module builds it. */
async function check(client: object): Promise<RedisReadinessService> {
  const module = await Test.createTestingModule({
    providers: [RedisReadinessService, { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: client }]
  }).compile()
  return module.get(RedisReadinessService)
}

/** A client with a command timeout whose PING rejects, as a Redis that refuses connections does. */
function refusing(): Record<string, unknown> {
  return {
    status: 'ready',
    options: { commandTimeout: 500 },
    once: jest.fn(),
    off: jest.fn(),
    ping: jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED'))
  }
}

/** How many things closing would still cancel: what the check started and has not finished. */
function pending(service: RedisReadinessService): number {
  const cancels: unknown = Reflect.get(service, 'cancels')
  if (!(cancels instanceof Set)) throw new Error('the service keeps no set of cancels')
  return cancels.size
}

describe('RedisReadinessService when the application closes', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  // Scenario: the application closes during the pause between two attempts. Expected: the pause
  // ends, the check refuses with its own message at once, and no timer is left to hold the process.
  it('ends the pause between attempts and leaves no timer', async () => {
    const redis = refusing()
    const service = await check(redis)
    const outcome = service.onApplicationBootstrap().then(
      () => 'resolved',
      (error: Error) => error.message
    )
    await jest.advanceTimersByTimeAsync(100)
    expect(jest.getTimerCount()).toBe(1)

    service.onModuleDestroy()

    await expect(outcome).resolves.toMatch(CLOSED)
    expect(jest.getTimerCount()).toBe(0)
    expect(redis['ping']).toHaveBeenCalledTimes(1)
  })

  // Scenario: the application closes while the client is still connecting. Expected: the wait for
  // `ready` ends with its listeners and its timer, and the check does not try again.
  it('ends the wait for a connecting client and removes its listeners', async () => {
    const emitter = new EventEmitter()
    const redis = Object.assign(refusing(), {
      status: 'connecting',
      once: emitter.once.bind(emitter),
      off: emitter.off.bind(emitter)
    })
    const service = await check(redis)
    const outcome = service.onApplicationBootstrap().then(
      () => 'resolved',
      (error: Error) => error.message
    )
    await jest.advanceTimersByTimeAsync(100)
    expect(emitter.listenerCount('ready')).toBe(1)

    service.onModuleDestroy()

    await expect(outcome).resolves.toMatch(CLOSED)
    expect(emitter.listenerCount('ready')).toBe(0)
    expect(emitter.listenerCount('end')).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
    expect(redis['ping']).not.toHaveBeenCalled()
  })

  // Scenario: the application closes while a PING that never answers is in flight. Expected: the
  // deadline of the attempt, which would run for the whole budget, is cleared.
  it('stops waiting for a PING in flight and leaves no timer', async () => {
    const redis = { ...refusing(), ping: jest.fn(() => new Promise(() => undefined)) }
    const service = await check(redis)
    const outcome = service.onApplicationBootstrap().then(
      () => 'resolved',
      (error: Error) => error.message
    )
    await jest.advanceTimersByTimeAsync(100)
    expect(jest.getTimerCount()).toBe(1)

    service.onModuleDestroy()

    await expect(outcome).resolves.toMatch(CLOSED)
    expect(jest.getTimerCount()).toBe(0)
    expect(redis.ping).toHaveBeenCalledTimes(1)
  })

  // Scenario: the application closes before the check begins. Expected: no command is sent.
  it('sends no command once the application has closed', async () => {
    const redis = refusing()
    const service = await check(redis)

    service.onModuleDestroy()

    await expect(service.onApplicationBootstrap()).rejects.toThrow(CLOSED)
    expect(redis['ping']).not.toHaveBeenCalled()
    expect(jest.getTimerCount()).toBe(0)
  })

  // Scenario: the application has closed and something still asks for a PING or a wait for `ready`.
  // Expected: both refuse at once and register nothing, because a cancel added after closing would
  // never run.
  it.each(['ping', 'whenReachable'])('refuses %s once the application has closed', async (name) => {
    const emitter = new EventEmitter()
    const redis = Object.assign(refusing(), {
      status: 'connecting',
      once: emitter.once.bind(emitter),
      off: emitter.off.bind(emitter)
    })
    const service = await check(redis)
    service.onModuleDestroy()
    const run: unknown = Reflect.get(service, name)
    if (typeof run !== 'function') throw new Error(`the service has no ${name}`)

    await expect(Promise.resolve(run.call(service, 1000))).rejects.toThrow()

    expect(pending(service)).toBe(0)
    expect(emitter.listenerCount('ready')).toBe(0)
    expect(redis['ping']).not.toHaveBeenCalled()
    expect(jest.getTimerCount()).toBe(0)
  })

  // Scenario: one cancel throws while the application closes. Expected: closing does not throw and
  // the cancels after it still run.
  it('closes without throwing when a cancel throws, and runs the others', async () => {
    const service = await check(refusing())
    const register: unknown = Reflect.get(service, 'cancelOnClose')
    if (typeof register !== 'function') throw new Error('the service has no cancelOnClose')
    const after = jest.fn()
    register.call(service, () => {
      throw new Error('a cancel failed')
    })
    register.call(service, after)

    expect(() => {
      service.onModuleDestroy()
    }).not.toThrow()
    expect(after).toHaveBeenCalledTimes(1)
  })

  // Scenario: the check passed and the application closes later. Expected: closing is harmless.
  it('closes without effect after the check passed', async () => {
    const redis = { ...refusing(), ping: jest.fn().mockResolvedValue('PONG') }
    const service = await check(redis)
    await service.onApplicationBootstrap()

    expect(() => {
      service.onModuleDestroy()
      service.onModuleDestroy()
    }).not.toThrow()
    expect(jest.getTimerCount()).toBe(0)
  })
  // Scenario: attempts keep failing, so the check pauses again and again. Expected: only the pause
  // in progress is held for closing, not the ones that already ended.
  it('holds only the pause in progress across several attempts', async () => {
    const service = await check(refusing())
    void service.onApplicationBootstrap().catch(() => undefined)

    await jest.advanceTimersByTimeAsync(1500)

    expect(pending(service)).toBe(1)
    service.onModuleDestroy()
    expect(pending(service)).toBe(0)
  })

  // Scenario: the client becomes ready and its PING is still in flight. Expected: the wait for
  // `ready` is no longer held, only the PING is; closing then holds nothing.
  it('holds only the PING once the client is ready', async () => {
    const emitter = new EventEmitter()
    const redis = Object.assign(refusing(), {
      status: 'connecting',
      once: emitter.once.bind(emitter),
      off: emitter.off.bind(emitter),
      ping: jest.fn(() => new Promise(() => undefined))
    })
    const service = await check(redis)
    void service.onApplicationBootstrap().catch(() => undefined)
    await jest.advanceTimersByTimeAsync(100)
    expect(pending(service)).toBe(1)

    emitter.emit('ready')
    await jest.advanceTimersByTimeAsync(0)

    expect(redis.ping).toHaveBeenCalledTimes(1)
    expect(pending(service)).toBe(1)
    service.onModuleDestroy()
    expect(pending(service)).toBe(0)
  })

  // Scenario: the check passed. Expected: nothing is held for closing.
  it('holds nothing once the check passed', async () => {
    const redis = { ...refusing(), ping: jest.fn().mockResolvedValue('PONG') }
    const service = await check(redis)

    await service.onApplicationBootstrap()

    expect(pending(service)).toBe(0)
  })
})

describe('RedisReadinessService in a process whose application closed', () => {
  // Scenario: a Redis that refuses, and an application closed 200 ms in with its client left open.
  // Expected: the process ends on its own before the 5 s budget would have.
  it('exits long before the startup budget', () => {
    const bundle = buildSync({
      stdin: {
        contents: `
          import { RedisReadinessService } from './redis-readiness.service'
          const redis = {
            status: 'ready',
            options: { commandTimeout: 500 },
            once() {},
            off() {},
            ping: () => Promise.reject(new Error('refused'))
          }
          const service = new RedisReadinessService(redis)
          service.onApplicationBootstrap().catch(() => undefined)
          setTimeout(() => service.onModuleDestroy(), 200).unref()
          setTimeout(() => undefined, 200)
        `,
        resolveDir: __dirname,
        loader: 'ts'
      },
      bundle: true,
      platform: 'node',
      format: 'cjs',
      packages: 'external',
      write: false
    }).outputFiles[0]?.text as string
    const started = Date.now()

    const child = spawnSync(process.execPath, ['-e', bundle], {
      timeout: 15_000,
      env: { ...process.env, NODE_PATH: join(__dirname, '..', '..', '..', 'node_modules') }
    })

    expect(child.status).toBe(0)
    // The budget is 5000 ms and the unfixed service takes about 4900 ms, so this bound leaves the
    // exit a margin of seconds on a loaded machine and still fails the unfixed service.
    expect(Date.now() - started).toBeLessThan(4500)
  })
})
