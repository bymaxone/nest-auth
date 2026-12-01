/**
 * @fileoverview A slow store and a request deadline, for the rows that cut a request while the
 * library is still working on it.
 *
 * `SlowStore` is a TCP proxy in front of the real Redis of the run that holds every reply for a
 * delay the row sets: the commands reach the server at once, only the answers are late, which is
 * how a degraded store looks to a client. It also tells when the work a request left behind has
 * finished, by waiting until no command has passed for a while.
 *
 * `requestDeadline` is the producer the rows need on the other side: an Express middleware that,
 * at its bound, aborts a signal and answers `504` when nothing was written yet, then makes every
 * later write of that response a no-op. It mirrors the request deadline of `@bymax-one/nest-core`
 * (`applyHttpFloors({ requestDeadline })`, `src/http/http-floors.deadline.ts`), including the
 * registered symbol under which that deadline leaves its signal on the request, so a row can be
 * rewired to whatever the library ends up reading without changing how the cut is made. This
 * package does not depend on nest-core, so the copy lives here.
 *
 * @layer Test
 */

import { createServer, connect, type Server, type Socket } from 'node:net'

import type { NextFunction, Request, Response } from 'express'

/** The key under which nest-core's request deadline leaves its `AbortSignal` on the request. */
export const DEADLINE_SIGNAL = Symbol.for('@bymax-one/nest-core:request-deadline-signal')

/** A proxy that delays every reply of a real Redis server by {@link SlowStore.delayMs}. */
export class SlowStore {
  /** How long each reply is held, in milliseconds; 0 passes replies through at once. */
  delayMs = 0
  private server: Server | undefined
  private readonly sockets = new Set<Socket>()
  private lastCommandAt = 0
  private held = 0

  constructor(private readonly target: { host: string; port: number }) {}

  /** Starts listening on a loopback port and returns the `redis://` URL a client connects to. */
  async start(): Promise<string> {
    this.server = createServer((client) => this.pipe(client))
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve))
    const address = this.server.address() as { port: number }
    return `redis://127.0.0.1:${address.port}`
  }

  /** Closes the listener and every connection through it. */
  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    await new Promise<void>((resolve) => this.server?.close(() => resolve()))
  }

  /**
   * Resolves once no command has passed for `quietMs` and no reply is still held: the work a cut
   * request left running has reached its end.
   */
  async drained(quietMs: number, capMs = 30_000): Promise<void> {
    const started = Date.now()
    while (this.held > 0 || Date.now() - this.lastCommandAt < quietMs) {
      if (Date.now() - started > capMs) throw new Error('the store never went quiet')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  /** Forwards one client connection: commands at once, replies after the current delay. */
  private pipe(client: Socket): void {
    const upstream = connect(this.target.port, this.target.host)
    this.sockets.add(client).add(upstream)
    client.on('data', (chunk) => {
      this.lastCommandAt = Date.now()
      upstream.write(chunk)
    })
    upstream.on('data', (chunk) => this.reply(client, chunk))
    const end = (): void => {
      client.destroy()
      upstream.destroy()
    }
    client.on('error', end).on('close', end)
    upstream.on('error', end).on('close', end)
  }

  /** Delivers one reply chunk after the current delay, keeping the order of the chunks. */
  private reply(client: Socket, chunk: Buffer): void {
    this.held += 1
    setTimeout(() => {
      this.held -= 1
      if (client.writable) client.write(chunk)
    }, this.delayMs)
  }
}

/** The response methods silenced once the deadline has answered, as nest-core's floors do. */
const WRITERS = [
  'send',
  'json',
  'status',
  'set',
  'header',
  'cookie',
  'clearCookie',
  'setHeader',
  'writeHead',
  'write',
  'end',
  'redirect'
] as const

/** A request deadline the row arms and disarms: `boundMs` undefined lets every request through. */
export interface Deadline {
  boundMs: number | undefined
}

/**
 * The deadline middleware: with a bound armed, the request's signal is aborted at the bound and,
 * when nothing was written yet, the response is the `504` nest-core's floors answer.
 *
 * @param deadline - The switch the row holds.
 * @returns An Express middleware to mount before the routes.
 */
export function requestDeadline(
  deadline: Deadline
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    const bound = deadline.boundMs
    if (bound === undefined) {
      next()
      return
    }
    const controller = new AbortController()
    Object.defineProperty(req, DEADLINE_SIGNAL, { value: controller.signal, configurable: true })
    const timer = setTimeout(() => {
      controller.abort(new Error('Request deadline exceeded'))
      if (res.headersSent || res.writableEnded) {
        res.destroy()
        return
      }
      res.statusCode = 504
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end('{"statusCode":504,"code":"BYMAX_GATEWAY_TIMEOUT"}')
      for (const name of WRITERS) {
        Object.defineProperty(res, name, { value: () => res, configurable: true, writable: true })
      }
    }, bound)
    res.once('close', () => clearTimeout(timer))
    next()
  }
}
