/**
 * @fileoverview The program a child process runs for the specs that pin a rejection the library must hear: one scenario, then the
 * rejections the process reported as unhandled and what the scenario answered, printed as JSON when the process exits. Inside Jest
 * a listener for `unhandledRejection` is never called, because the sandbox gives each test file a `process` of its own, so only a
 * process of its own can count them. Each scenario is the one its spec runs in-process, named after it.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { trace, type TracerProvider } from '@opentelemetry/api'
import type { Redis } from 'ioredis'

import { AuthHealthProbe } from '../observability/auth-health-probe'
import { AuthTracing } from '../observability/auth-tracing'
import { mappingOutages } from '../redis/redis-outage'
import { SessionService } from '../services/session.service'
import { guardRepository, readHostOptionsAsync } from '../utils/host-read'
import { USER_REPOSITORY_CONTRACT } from '../utils/repository-contracts'
import {
  allOf,
  awaiting,
  detached,
  markHandled,
  pinned,
  started,
  withDeadline
} from '../utils/settle'

// The JSON line is the only thing printed: a log line of the library would be read as part of it.
Logger.overrideLogger(false)

const ownConstructor = Object.getOwnPropertyDescriptor(
  Promise.prototype,
  'constructor'
) as PropertyDescriptor
const ownThen = Promise.prototype.then
const ownSpecies = Object.getOwnPropertyDescriptor(Promise, Symbol.species) as PropertyDescriptor

let unhandled = 0
let outcome = 'unsettled'
process.on('unhandledRejection', () => {
  unhandled += 1
})
process.on('exit', () => {
  process.stdout.write(JSON.stringify({ unhandled, outcome }))
})

/** What a failure says, for the outcome. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A promise that already rejected and cannot take an own `constructor`, so the pin refuses it. */
function frozenRejection(message: string): Promise<never> {
  return Object.freeze(Promise.reject(new Error(message)))
}

/** Reads the answer of a helper, whose failure is thrown by `.value`. */
async function unbox(pending: Promise<{ readonly value: unknown }>): Promise<string> {
  try {
    return `value:${String((await pending).value)}`
  } catch (error) {
    return `threw:${messageOf(error)}`
  }
}

/** Lets the microtasks and two turns of the event loop run, which is when an unhandled rejection is reported. */
async function turn(): Promise<void> {
  await new Promise((done) => setImmediate(done))
  await new Promise((done) => setImmediate(done))
}

/** A session service whose user lookup rejects while `Promise[Symbol.species]` throws once when read. */
function sessionOverRejectingLookup(): SessionService {
  const users = guardRepository(
    {
      findById: () => {
        Object.defineProperty(Promise, Symbol.species, {
          configurable: true,
          get() {
            Object.defineProperty(Promise, Symbol.species, ownSpecies)
            throw new Error('species')
          }
        })
        return Promise.reject(new Error('db down'))
      }
    } as never,
    USER_REPOSITORY_CONTRACT
  )
  const options = {
    hmacKey: 'k',
    jwt: { secret: 's', refreshExpiresInDays: 7 },
    sessions: { enabled: false, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
  }
  const answer =
    <T>(value: T) =>
    (): Promise<T> =>
      Promise.resolve(value)
  const redis = {
    eval: answer(0),
    set: answer('OK'),
    get: answer(null),
    sadd: answer(1),
    smembers: answer([]),
    expire: answer(1),
    pruneExpiredGraceMembers: answer(0),
    pruneDeadMembers: answer(0)
  }
  return new SessionService(
    options as never,
    users as never,
    { onNewSession: () => undefined } as never,
    redis as never
  )
}

/** Runs `body` and answers `threw:<message>` for what it threw, or `returned`. */
function thrownBy(body: () => unknown): string {
  try {
    body()
    return 'returned'
  } catch (error) {
    return `threw:${messageOf(error)}`
  }
}

/** A PING the caller gave up on, then settled by `settle`, and the probe that follows it. */
async function lateProbe(
  settle: (late: { resolve: (answer: string) => void; reject: (error: Error) => void }) => void
): Promise<string> {
  const late: { resolve: (answer: string) => void; reject: (error: Error) => void } = {
    resolve: () => undefined,
    reject: () => undefined
  }
  const answers = [
    new Promise<string>((resolve, reject) => {
      late.resolve = resolve
      late.reject = reject
    })
  ]
  const probe = new AuthHealthProbe({
    ping: (): Promise<string> => answers.shift() ?? Promise.resolve('PONG')
  })
  const controller = new AbortController()
  const waiting = probe.ping(controller.signal)
  controller.abort()
  let first = 'answered'
  try {
    await waiting
  } catch (error) {
    first = `threw:${messageOf(error)}`
  }
  settle(late)
  await turn()
  return `${first}|next:${String(await probe.ping())}`
}

const SCENARIOS: Record<string, () => Promise<string>> = {
  // redis-outage.roots.spec.ts: a command answers a rejected promise whose own `then` is a getter that throws.
  'outage:then-throws': async () => {
    const answer = Promise.reject(new Error('the command failed'))
    Object.defineProperty(answer, 'then', {
      get: (): never => {
        throw new Error('then read')
      }
    })
    const client = Object.assign(Object.create(null) as Redis, { command: (): unknown => answer })
    const method = Reflect.get(mappingOutages(client, 'auth'), 'command') as () => unknown
    const thrown = thrownBy(() => Reflect.apply(method, undefined, []))
    await turn()
    return thrown
  },

  // settle.spec.ts: `started` is given a call that rejected before anyone awaits it.
  'settle:started-early': async () => {
    const call = started(Promise.reject(new Error('early')))
    await turn()
    return unbox(call)
  },

  // settle.spec.ts: the second call of `allOf` rejects while the first never settles.
  'settle:all-of-second': async () => {
    const all = allOf([new Promise<number>(() => undefined), Promise.reject(new Error('second'))])
    const answer = await unbox(all)
    await turn()
    return answer
  },

  // settle.spec.ts: `Promise.prototype.constructor` throws while `started` is handed a call that already rejected.
  'settle:started-constructor-throws': async () => {
    const rejecting = Promise.reject(new Error('the read failed'))
    Object.defineProperty(Promise.prototype, 'constructor', {
      configurable: true,
      get(): never {
        throw new Error('planted')
      }
    })
    let answer: Promise<{ readonly value: unknown }>
    try {
      answer = started(rejecting)
    } finally {
      Object.defineProperty(Promise.prototype, 'constructor', ownConstructor)
    }
    await turn()
    return unbox(answer)
  },

  // settle.survivors.spec.ts: `detached` runs work that answers a frozen, rejected promise.
  'survivors:detached': async () => {
    const failures: string[] = []
    detached(
      () => frozenRejection('detached'),
      (kind) => void failures.push(kind)
    )
    await turn()
    return `failures:${failures.join(',')}`
  },

  // settle.survivors.spec.ts: `started` is given a frozen, rejected promise.
  'survivors:started': async () => {
    const answer = await unbox(started(frozenRejection('started')))
    await turn()
    return answer.startsWith('threw:') ? 'threw' : answer
  },

  // settle.survivors.spec.ts: `withDeadline` runs work that answers a frozen, rejected promise.
  'survivors:with-deadline': async () => {
    const answer = await unbox(withDeadline(() => frozenRejection('deadline'), 1000, 'late'))
    await turn()
    return answer.startsWith('threw:') ? 'threw' : answer
  },

  // settle.survivors.spec.ts: a frozen, rejected promise is pinned and the caller drops it on the refusal.
  'survivors:pinned': async () => {
    const thrown = thrownBy(() => pinned(frozenRejection('pinned')))
    await turn()
    return thrown.startsWith('threw:') ? 'threw' : thrown
  },

  // settle.survivors.spec.ts: the options factory of the host answers a frozen, rejected promise.
  'survivors:host-options': async () => {
    let answer = 'resolved'
    try {
      await readHostOptionsAsync(() => frozenRejection('options'))
    } catch (error) {
      answer = error instanceof Error ? 'refused' : 'threw-other'
    }
    await turn()
    return answer
  },

  // settle.survivors.spec.ts: the root is not standard when `awaiting` is given a promise that rejects.
  'survivors:awaiting-refused': async () => {
    Object.defineProperty(Promise.prototype, 'constructor', {
      ...ownConstructor,
      value: function Other() {
        // A constructor that is not the intrinsic Promise; its body is never run.
      }
    })
    let thrown: string
    try {
      thrown = thrownBy(() => awaiting(Promise.reject(new Error('refused first'))))
    } finally {
      Object.defineProperty(Promise.prototype, 'constructor', ownConstructor)
    }
    await turn()
    return thrown.startsWith('threw:') ? 'threw' : thrown
  },

  // settle.survivors.spec.ts: the constructor slot of the root holds another function when a frozen, rejected promise is marked.
  'survivors:replaced-slot': async () => {
    const work = frozenRejection('replaced slot')
    Object.defineProperty(Promise.prototype, 'constructor', {
      ...ownConstructor,
      value: function Other() {
        // A constructor that is not the intrinsic Promise; its body is never run.
      }
    })
    try {
      markHandled(work)
    } finally {
      Object.defineProperty(Promise.prototype, 'constructor', ownConstructor)
    }
    await turn()
    return 'marked'
  },

  // auth-health-probe.spec.ts: the caller gives up on a probe, and the store then answers the PING it was asked, or fails it.
  'probe:late-answer': () => lateProbe((late) => late.resolve('PONG')),
  'probe:late-failure': () => lateProbe((late) => late.reject(new Error('ECONNRESET'))),

  // auth-tracing.spec.ts: the operation fails and the tracer drops the promise it was handed.
  'tracing:dropped': async () => {
    let spans = 0
    const provider = {
      getTracer: (): object => ({
        startActiveSpan: (
          _name: string,
          _options: unknown,
          fn: (span: unknown) => unknown
        ): void => {
          spans += 1
          fn({ setStatus: () => undefined, end: () => undefined })
        }
      })
    }
    trace.setGlobalTracerProvider(provider as unknown as TracerProvider)
    const tracing = new AuthTracing()
    await tracing.onModuleInit()
    const failure = new Error('the operation failed')
    let thrown: unknown
    try {
      await tracing.span('auth.login', {}, () => Promise.reject(failure))
    } catch (error) {
      thrown = error
    }
    await turn()
    return `${thrown === failure ? 'threw:failure' : 'other'}|spans:${spans}`
  },

  // decision-pins.spec.ts: a rejected promise whose own constructor is not the language's, with a `then` that never calls back.
  'pins:forged-then': async () => {
    const real = Promise.reject(new Error('lost'))
    Object.defineProperty(real, 'constructor', { value: Object })
    Object.defineProperty(real, 'then', { value: () => undefined })
    markHandled(real)
    await new Promise((resolve) => setTimeout(resolve, 20))
    return 'marked'
  },

  // host-caller-pins.spec.ts: the species getter throws once while a session is created, and the lookup of the user rejects.
  'host-caller:session-lookup': async () => {
    const service = sessionOverRejectingLookup()
    let result: string
    try {
      await service.createSession({
        userId: 'u1',
        tenantId: 't1',
        rawRefreshToken: 'r'.repeat(40),
        ip: '1.2.3.4',
        userAgent: 'ua'
      } as never)
      result = 'created'
    } catch (error) {
      result = `threw:${messageOf(error)}`
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
    Object.defineProperty(Promise, Symbol.species, ownSpecies)
    return result
  },

  // host-caller-pins.spec.ts: a frozen host promise that rejects later, while `Promise[Symbol.species]` throws when read.
  'host-caller:frozen-species': async () => {
    let reject!: (error: Error) => void
    const host = Object.freeze(
      new Promise<never>((_resolve, fail) => {
        reject = fail
      })
    )
    Object.defineProperty(Promise, Symbol.species, {
      configurable: true,
      get() {
        throw new Error('species')
      }
    })
    try {
      markHandled(host)
    } finally {
      Object.defineProperty(Promise, Symbol.species, ownSpecies)
    }
    reject(new Error('host rejected'))
    await turn()
    return 'marked'
  },

  // host-caller-pins.spec.ts: a frozen host promise that rejects, and a constructor slot whose one-shot getter plants a no-op `then`.
  'host-caller:frozen-slot': async () => {
    const host = Object.freeze(Promise.reject(new Error('frozen-reject')))
    Object.defineProperty(Promise.prototype, 'constructor', {
      configurable: true,
      get() {
        Object.defineProperty(Promise.prototype, 'constructor', ownConstructor)
        Object.defineProperty(Promise.prototype, 'then', {
          configurable: true,
          writable: true,
          value() {
            Object.defineProperty(Promise.prototype, 'then', {
              configurable: true,
              writable: true,
              value: ownThen
            })
          }
        })
        return function NotPromise(): void {
          // A constructor that is not the intrinsic Promise; its body is never run.
        }
      }
    })
    try {
      markHandled(host)
    } finally {
      Object.defineProperty(Promise.prototype, 'constructor', ownConstructor)
      Object.defineProperty(Promise.prototype, 'then', {
        configurable: true,
        writable: true,
        value: ownThen
      })
    }
    await turn()
    return 'marked'
  }
}

const scenario = SCENARIOS[process.env['SCENARIO'] ?? '']
if (scenario === undefined) {
  outcome = 'unknown scenario'
  process.exitCode = 2
} else {
  scenario().then(
    (answer) => {
      outcome = answer
      setImmediate(() => process.exit())
    },
    (error: unknown) => {
      outcome = `scenario threw:${messageOf(error)}`
      setImmediate(() => process.exit())
    }
  )
}
