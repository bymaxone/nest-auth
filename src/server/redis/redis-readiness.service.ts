/**
 * @fileoverview The startup check of the Redis connection every guard and flow here depends on.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger } from '@nestjs/common'
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import type { Redis } from 'ioredis'

import { BYMAX_AUTH_REDIS_CLIENT } from '../bymax-auth.constants'
import { IntrinsicPromise } from '../utils/captured-builtins'
import { awaiting, withDeadline } from '../utils/settle'

/** How long boot keeps trying to PING Redis, in milliseconds. */
const STARTUP_PING_TIMEOUT_MS = 5000

/** The pause between two PING attempts, in milliseconds. */
const STARTUP_PING_RETRY_MS = 250

/** The states in which an ioredis client is on its way to `ready` without a command to start it. */
const CONNECTING_STATES: readonly string[] = ['connecting', 'connect', 'reconnecting']

/**
 * The command timeout of an ioredis client, `undefined` when it has none.
 *
 * A standalone client carries it in `options.commandTimeout` and a cluster in
 * `options.redisOptions.commandTimeout`. Only a number is a deadline: ioredis arms the timer for a
 * command when `typeof commandTimeout === 'number'`, so a string leaves every command unbounded.
 *
 * @param client - The client the host supplied.
 * @returns The timeout in milliseconds, or `undefined`.
 */
function commandTimeoutOf(client: unknown): number | undefined {
  const options = (client as { options?: unknown }).options
  if (typeof options !== 'object' || options === null) return undefined
  const own = (options as { commandTimeout?: unknown }).commandTimeout
  const nested = (options as { redisOptions?: { commandTimeout?: unknown } }).redisOptions
    ?.commandTimeout
  const found = typeof own === 'number' ? own : nested
  return typeof found === 'number' ? found : undefined
}

/**
 * The address a client was built to reach, for the startup error.
 *
 * Only `host` and `port` are read, never a URL or the options as a whole, so a password in a
 * connection string or in `options.password` cannot reach the message. A cluster, a socket or
 * sentinel client, or a host that is not a plain name has no single address to name and the message
 * says so by omission.
 *
 * @param client - The client the host supplied.
 * @returns `host:port`, or `undefined`.
 */
function addressOf(client: unknown): string | undefined {
  const options = (
    client as { options?: { host?: unknown; port?: unknown; path?: unknown; sentinels?: unknown } }
  ).options
  // ioredis fills `host` and `port` with `localhost:6379` for EVERY client and sets `sentinels` to
  // `null` when there are none, so a socket or sentinel client would be named by an address it never
  // dialled.
  if (options?.path != null || options?.sentinels != null) return undefined
  const host = options?.host
  const port = options?.port
  if (typeof host !== 'string' || typeof port !== 'number') return undefined
  // Only characters a host name or an address literal is made of: anything else (userinfo, a path,
  // a query, whitespace) is not a host, and echoing it could repeat a credential.
  if (!/^[A-Za-z0-9._:%-]+$/.test(host)) return undefined
  // An IPv6 literal is bracketed, so the port is not read as part of the address.
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
}

/**
 * Probes Redis at bootstrap and warns about a client that cannot bound its commands.
 *
 * Every authentication decision here awaits Redis and fails closed when ioredis rejects, but a
 * client with no command timeout and the default offline queue holds each request until ioredis
 * gives up, so an outage reads as a hang. The warning names that hazard at boot.
 *
 * The probe turns a mis-pointed address or a wrong password into a boot failure and not a
 * first-request 5xx. It keeps trying for the whole budget, because a Redis that is still starting
 * during a rolling deploy refuses its first connection, and because a client that is built to
 * connect lazily, or with the offline queue off, rejects the command that starts its connection.
 */
@Injectable()
export class RedisReadinessService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RedisReadinessService.name)

  private closed = false

  /** What closing cancels: the pause, the wait for `ready` and the PING in flight. */
  private readonly cancels = new Set<() => void>()

  constructor(@Inject(BYMAX_AUTH_REDIS_CLIENT) private readonly redis: Redis) {}

  /** Registers what closing cancels; returns the function that withdraws it. */
  private cancelOnClose(cancel: () => void): () => void {
    this.cancels.add(cancel)
    return () => {
      this.cancels.delete(cancel)
    }
  }

  /** Pauses between two attempts; closing ends it early. */
  private pause(ms: number): Promise<void> {
    return new IntrinsicPromise((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        withdraw()
        resolve()
      }
      const timer = setTimeout(done, ms)
      const withdraw = this.cancelOnClose(done)
    })
  }

  /**
   * Waits for a client that is on its way to `ready`, and refuses one that has ended. A client in
   * any other state is left to the command, which is what starts a lazy connection.
   *
   * @param timeoutMs - The time left in the budget.
   * @throws {Error} When the client ends, or does not become ready in time.
   */
  private whenReachable(timeoutMs: number): Promise<void> {
    const { status } = this.redis
    // A cancel registered after closing would never run, so a closed service refuses here.
    if (status === 'end' || this.closed) {
      return new IntrinsicPromise<void>((_resolve, reject) => {
        reject(new Error())
      })
    }
    if (!CONNECTING_STATES.includes(status)) {
      return new IntrinsicPromise<void>((resolve) => {
        resolve()
      })
    }
    return new IntrinsicPromise((resolve, reject) => {
      const settle = (done: () => void): void => {
        clearTimeout(timer)
        withdraw()
        this.redis.off('ready', onReady)
        this.redis.off('end', onEnd)
        done()
      }
      const onReady = (): void => {
        settle(resolve)
      }
      const onEnd = (): void => {
        settle(() => {
          // Stryker disable next-line StringLiteral: equivalent. The text of this rejection is never read: the retry loop discards the reason and the final error is built from the client's address.
          reject(new Error('the client gave up connecting'))
        })
      }
      const timer = setTimeout(() => {
        // Stryker disable next-line BlockStatement: equivalent. The attempt's own deadline rejects at the same instant for the same reason, so the `reject` below adds nothing; what this branch adds is the cleanup `settle` does (listeners removed, which the specs count on a real emitter), and that call is not disabled.
        settle(() => {
          // Stryker disable next-line CallExpression,StringLiteral: equivalent. Same reason as above, and the text is never read (the retry loop discards it).
          reject(new Error('the client did not become ready'))
        })
      }, timeoutMs)
      const withdraw = this.cancelOnClose(() => {
        settle(() => {
          reject(new Error())
        })
      })
      this.redis.once('ready', onReady)
      this.redis.once('end', onEnd)
    })
  }

  /** Sends the PING; closing stops the wait for its answer. */
  private ping(): Promise<void> {
    return new IntrinsicPromise<void>((resolve, reject) => {
      if (this.closed) {
        reject(new Error())
        return
      }
      const withdraw = this.cancelOnClose(() => {
        withdraw()
        reject(new Error())
      })
      const run = async (): Promise<void> => {
        try {
          await awaiting(this.redis.ping())
          resolve()
        } catch (error: unknown) {
          reject(error)
        } finally {
          withdraw()
        }
      }
      void run()
    })
  }

  /**
   * One PING attempt: waits for the client if it is connecting, then sends the command.
   *
   * @param timeoutMs - The time left in the budget; the attempt gives up when it runs out.
   * @throws {Error} When the client is closed, the command fails or the time runs out.
   */
  private async attempt(timeoutMs: number): Promise<void> {
    const { value } = await awaiting(
      withDeadline(async () => {
        await this.whenReachable(timeoutMs)
        await this.ping()
      }, timeoutMs)
    )
    // Reading the box throws the reason of a PING that failed or did not finish in time.
    void value
  }

  /** Ends the startup check, so closing leaves no timer behind. */
  onModuleDestroy(): void {
    this.closed = true
    for (const cancel of [...this.cancels]) {
      try {
        cancel()
      } catch {
        // Closing must not reject, and one failed cancel must not leave the rest running.
      }
    }
  }

  /**
   * @throws {Error} When the client cannot PING, or Redis does not answer within the budget. The
   *   message names the address from the client's own `host` and `port` and never repeats what
   *   ioredis raised, which can quote a connection string.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (commandTimeoutOf(this.redis) === undefined) {
      this.logger.warn(
        'The Redis client has no commandTimeout, so a slow or unreachable Redis holds each ' +
          'request until ioredis gives up. Set commandTimeout, a small maxRetriesPerRequest and ' +
          'a bounded retryStrategy on the client you provide as BYMAX_AUTH_REDIS_CLIENT.'
      )
    }

    if (typeof this.redis.ping !== 'function') {
      throw new Error('[BymaxAuthModule] BYMAX_AUTH_REDIS_CLIENT must be an ioredis client.')
    }

    const budgetEnd = Date.now() + STARTUP_PING_TIMEOUT_MS
    while (!this.closed) {
      try {
        await this.attempt(Math.max(budgetEnd - Date.now(), 1))
        return
      } catch {
        // A closing application, a closed client and a spent budget are each the end of the attempts.
        if (
          this.closed ||
          this.redis.status === 'end' ||
          budgetEnd - Date.now() <= STARTUP_PING_RETRY_MS
        )
          break
        await this.pause(STARTUP_PING_RETRY_MS)
      }
    }
    if (this.closed) {
      throw new Error(
        '[BymaxAuthModule] The application closed before Redis answered PING at startup.'
      )
    }

    const address = addressOf(this.redis)
    throw new Error(
      `[BymaxAuthModule] Redis${address === undefined ? '' : ` at ${address}`} did not answer PING ` +
        `within ${STARTUP_PING_TIMEOUT_MS} ms at startup. Check the address, the credentials ` +
        `and the network.`
    )
  }
}
