/**
 * @fileoverview Tests for the Redis outage classifier and the mapping that answers it with a 503.
 *
 * The error shapes below are not invented: each message and name was captured from a real ioredis
 * client against a paused container, a stopped one, and the two other client configurations a host
 * may use, and from a real Redis 8 server for the reply errors. The maintenance failures were
 * captured from a client against a local server that announces a migration or a handoff.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'

import { Logger } from '@nestjs/common'
import type { Redis } from 'ioredis'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import {
  isServiceUnavailable,
  mappingOutages,
  NETWORK_CODES,
  redisOutageKindOf,
  UNAVAILABLE_REPLIES
} from './redis-outage'

/** An error with the given name and message, as ioredis and its reply parser build them. */
function named(name: string, message: string, extra: object = {}): Error {
  return Object.assign(new Error(message), { name }, extra)
}

const MAX_RETRIES = named(
  'MaxRetriesPerRequestError',
  'Reached the max retries per request limit (which is 1). Refer to "maxRetriesPerRequest" option for details.'
)

const NETWORK_CODES_UNDER_TEST = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH'
] as const

interface Case {
  readonly label: string
  readonly error: unknown
  readonly kind: string | undefined
}

const OUTAGES: readonly Case[] = [
  {
    label: 'a paused or partitioned server',
    error: new Error('Command timed out'),
    kind: 'timeout'
  },
  { label: 'a closed connection', error: new Error('Connection is closed.'), kind: 'closed' },
  {
    label: 'a client with no offline queue',
    error: new Error("Stream isn't writeable and enableOfflineQueue options is false"),
    kind: 'closed'
  },
  { label: 'a bounded retry count', error: MAX_RETRIES, kind: 'unreachable' },
  {
    label: 'a command that timed out during server maintenance',
    error: named(
      'CommandTimeoutDuringMaintenanceError',
      'Command timed out during server maintenance (relaxed timeout: 400ms)'
    ),
    kind: 'timeout'
  },
  {
    label: 'a socket that timed out during server maintenance',
    error: named(
      'SocketTimeoutDuringMaintenanceError',
      "Socket timeout during server maintenance. Expecting data, but didn't receive any in 400ms."
    ),
    kind: 'timeout'
  },
  {
    label: 'a connection handoff with no offline queue',
    error: new Error(
      'Command cannot be queued during a connection handoff because enableOfflineQueue is false'
    ),
    kind: 'closed'
  },
  ...NETWORK_CODES_UNDER_TEST.map((code) => ({
    label: `a ${code} network error`,
    error: named('Error', `connect ${code}`, { code }),
    kind: 'unreachable'
  })),
  ...['READONLY', 'LOADING', 'MASTERDOWN', 'CLUSTERDOWN', 'TRYAGAIN'].map((word) => ({
    label: `a ${word} reply`,
    error: named('ReplyError', `${word} the server cannot serve this now`),
    kind: 'unavailable'
  }))
]

const NOT_OUTAGES: readonly Case[] = [
  {
    label: 'a script that is not loaded',
    error: named('ReplyError', 'NOSCRIPT No matching script. Please use EVAL.'),
    kind: undefined
  },
  {
    label: 'a key of the wrong type',
    error: named('ReplyError', 'WRONGTYPE Operation against a key holding the wrong kind of value'),
    kind: undefined
  },
  {
    label: 'a script that fails',
    error: named('ReplyError', 'ERR Unknown Redis command called from script'),
    kind: undefined
  },
  { label: 'a reply error with no text', error: named('ReplyError', ''), kind: undefined },
  {
    label: 'a reply error whose later words are ours',
    error: named('ReplyError', 'ERR READONLY'),
    kind: undefined
  },
  { label: 'an error nobody classifies', error: new Error('boom'), kind: undefined },
  {
    label: 'a network code outside the list',
    error: named('Error', 'x', { code: 'EACCES' }),
    kind: undefined
  },
  {
    label: 'a code that is not a string',
    error: named('Error', 'x', { code: 111 }),
    kind: undefined
  },
  {
    label: 'a message that only contains one of ours',
    error: new Error('the Command timed out again'),
    kind: undefined
  },
  {
    label: 'an error that only mentions a maintenance timeout class',
    error: new Error('CommandTimeoutDuringMaintenanceError'),
    kind: undefined
  },
  {
    label: 'a class name that only contains a maintenance timeout class',
    error: named('NotCommandTimeoutDuringMaintenanceError', 'x'),
    kind: undefined
  },
  {
    label: 'a message that only contains the handoff refusal',
    error: new Error(
      'ERR Command cannot be queued during a connection handoff because enableOfflineQueue is false'
    ),
    kind: undefined
  },
  { label: 'a string', error: 'Command timed out', kind: undefined },
  { label: 'a plain object', error: { message: 'Command timed out' }, kind: undefined },
  { label: 'null', error: null, kind: undefined },
  { label: 'undefined', error: undefined, kind: undefined }
]

describe('redisOutageKindOf', () => {
  // Scenario: each way a real client reports a store that does not answer. Expected: the kind that
  // says why, so the conditions a host can be in stay distinguishable in one place.
  it.each(OUTAGES)('reads $label as $kind', ({ error, kind }) => {
    expect(redisOutageKindOf(error)).toBe(kind)
  })

  // Scenario: errors that are mistakes, not outages. Expected: not classified, so they stay the
  // internal failure they are and are never answered as "try again".
  it.each(NOT_OUTAGES)('does not read $label as an outage', ({ error }) => {
    expect(redisOutageKindOf(error)).toBeUndefined()
  })
})

describe('isServiceUnavailable', () => {
  it('recognises the typed 503 and nothing else', () => {
    expect(isServiceUnavailable(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))).toBe(true)
    expect(isServiceUnavailable(new AuthException(AUTH_ERROR_CODES.INTERNAL))).toBe(false)
    expect(isServiceUnavailable(new Error('Command timed out'))).toBe(false)
    expect(isServiceUnavailable(undefined)).toBe(false)
  })
})

describe('mappingOutages', () => {
  const NAMESPACE = 'app:auth'
  const SECRET = '9f2c4e1ab7'

  /** A client of arbitrary methods, as the proxy sees one. */
  function client(): Record<string, unknown> {
    return {
      status: 'ready',
      get: jest.fn(),
      anyCommandAddedLater: jest.fn(),
      synchronous: jest.fn()
    }
  }
  /** The proxy over a fake client. */
  function proxy(target: object): Redis {
    return mappingOutages(target as Redis, NAMESPACE)
  }
  /** The proxy read as the plain method table it behaves as. */
  function view(target: object): Record<string, (...args: unknown[]) => unknown> {
    const proxied: unknown = proxy(target)
    return proxied as Record<string, (...args: unknown[]) => unknown>
  }

  /** What a call of the proxy rejected with. */
  async function rejectionOf(call: unknown): Promise<AuthException> {
    return (await Promise.resolve(call).catch((error: unknown) => error)) as AuthException
  }

  // Scenario: any method of the client rejects with an outage, a name nobody listed included.
  // Expected: the typed 503, because the proxy wraps every method rather than a list of commands.
  it.each(['get', 'anyCommandAddedLater'])('maps an outage raised by %s', async (method) => {
    const target = client()
    ;(target[method] as jest.Mock).mockRejectedValue(new Error('Connection is closed.'))

    const rejection = await rejectionOf(view(target)[method]?.('k'))

    expect(rejection.getStatus()).toBe(503)
    expect(rejection.getResponse()).toEqual(
      new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE).getResponse()
    )
  })

  // Scenario: each way the store can fail to answer. Expected: the cause is named after the class of
  // the client's error and the kind of the outage, so an operator can tell them apart.
  it.each(OUTAGES)(
    'names the cause of $label after its class and kind',
    async ({ error, kind }) => {
      const target = client()
      ;(target['get'] as jest.Mock).mockRejectedValue(error)

      const cause = (await rejectionOf(view(target)['get']?.('k'))).cause as Error

      expect(cause.name).toBe(`${(error as Error).name} (${kind})`)
    }
  )

  // Scenario: a server that is out of memory, busy with a script, or that wants a password. Expected:
  // `auth.internal`, because the wire contract names the replies that are outages and these are not.
  it.each(['OOM', 'BUSY', 'NOAUTH'])('answers a %s reply as auth.internal', async (word) => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const target = client()
    ;(target['get'] as jest.Mock).mockRejectedValue(named('ReplyError', `${word} refused`))

    const rejection = await rejectionOf(view(target)['get']?.('k'))

    expect(rejection.getResponse()).toEqual(
      new AuthException(AUTH_ERROR_CODES.INTERNAL).getResponse()
    )
    logged.mockRestore()
  })

  // Scenario: an outage whose error carries the command. Expected: the cause is named after the
  // class of that error and the kind of the outage, says the family of the key, and holds nothing
  // else of it.
  it('keeps only the class and the family of the error behind an outage', async () => {
    const target = client()
    const key = `${NAMESPACE}:lf:${SECRET}`
    const original = Object.assign(named('ReplyError', `READONLY ${SECRET}`), {
      command: { name: 'get', args: [key] }
    })
    ;(target['get'] as jest.Mock).mockRejectedValue(original)

    const cause = (await rejectionOf(view(target)['get']?.(key))).cause as Error

    expect(cause).not.toBe(original)
    expect({ name: cause.name, message: cause.message, stack: cause.stack }).toEqual({
      name: 'ReplyError (unavailable)',
      message: 'redis:lf',
      stack: 'ReplyError (unavailable): redis:lf'
    })
    expect(cause).not.toHaveProperty('command')
    expect(inspect(cause, { depth: 6 })).not.toContain(SECRET)
  })

  // Scenario: a rejection that is neither an outage nor a reply of the server, an error class the
  // library has never seen included. Expected: `auth.internal` with no cause, and one line naming
  // the class, or `Error` when what was thrown names none.
  it.each([
    ['an aborted command', named('AbortError', `Command aborted ${SECRET}`), 'AbortError'],
    ['a class nobody wrote down', named('SomeNewRedisError', SECRET), 'SomeNewRedisError'],
    ['a name that is not a class', named(`${NAMESPACE}:${SECRET}`, 'x'), 'Error'],
    ['a name that only ends like one', named(`${SECRET}:Error`, 'x'), 'Error'],
    ['a name that only starts like one', named(`TypeError ${SECRET}`, 'x'), 'Error'],
    ['a name that is no string', Object.assign(new Error('x'), { name: 7 }), 'Error'],
    ['a thrown string', SECRET, 'Error'],
    ['a thrown object', { name: 'AbortError', message: SECRET }, 'Error']
  ])('answers %s as auth.internal', async (_label, thrown, detail) => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const target = client()
    ;(target['get'] as jest.Mock).mockRejectedValue(thrown)

    const rejection = await rejectionOf(view(target)['get']?.(`${NAMESPACE}:ep:${SECRET}`))

    expect(rejection.getResponse()).toEqual(
      new AuthException(AUTH_ERROR_CODES.INTERNAL).getResponse()
    )
    expect(rejection.cause).toBeUndefined()
    expect(logged.mock.calls).toEqual([
      [expect.objectContaining({ event: 'AUTH_STORE_FAILED', operation: 'redis:ep', detail })]
    ])
    expect(JSON.stringify(logged.mock.calls)).not.toContain(SECRET)
    logged.mockRestore()
  })

  // Scenario: the server answers a command with an error, which ioredis raises with the command it
  // failed. Expected: `auth.internal` with no cause, and one log line naming the family of the key
  // and the class of the error.
  it.each([
    ['get', [`${NAMESPACE}:ep:${SECRET}`], 'redis:ep'],
    ['eval', ['return 1', 1, `${NAMESPACE}:rl:route:${SECRET}`, '60'], 'redis:rl'],
    ['get', [`${NAMESPACE}:pw_reset:${SECRET}`], 'redis:pw_reset'],
    ['eval', ['return 1', 0, SECRET], 'redis'],
    ['get', [`other:rl:${SECRET}`], 'redis'],
    ['get', [`${NAMESPACE}:${SECRET}`], 'redis'],
    ['get', [`${NAMESPACE}:Not-a-family:${SECRET}`], 'redis'],
    ['get', [`${NAMESPACE}:x.rl:${SECRET}`], 'redis'],
    ['get', [], 'redis']
  ] as const)(
    'answers a refused %s of %j as auth.internal under %s',
    async (method, args, store) => {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const target: Record<string, unknown> = { [method]: jest.fn() }
      const refused = Object.assign(named('ReplyError', `WRONGTYPE ${SECRET}`), {
        command: { name: method, args }
      })
      ;(target[method] as jest.Mock).mockRejectedValue(refused)

      const call: unknown = view(target)[method]?.(...args)
      const rejection = (await Promise.resolve(call).catch(
        (error: unknown) => error
      )) as AuthException

      expect(rejection.getResponse()).toEqual(
        new AuthException(AUTH_ERROR_CODES.INTERNAL).getResponse()
      )
      expect(rejection.cause).toBeUndefined()
      expect(logged.mock.calls).toEqual([
        [expect.objectContaining({ event: 'AUTH_STORE_FAILED', operation: store })]
      ])
      expect(logged.mock.calls[0]?.[0]).toHaveProperty('detail', 'ReplyError')
      expect(JSON.stringify(logged.mock.calls)).not.toContain(SECRET)
      logged.mockRestore()
    }
  )

  // Scenario: a reply error that says the server cannot serve the command now. Expected: the typed
  // 503, not the answer of a refused command, and nothing logged.
  it('keeps a READONLY reply an outage', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const target = client()
    const original = named('ReplyError', 'READONLY the server cannot serve this now')
    ;(target['get'] as jest.Mock).mockRejectedValue(original)

    const rejection = await rejectionOf(view(target)['get']?.('k'))

    expect(isServiceUnavailable(rejection)).toBe(true)
    expect(logged).not.toHaveBeenCalled()
    logged.mockRestore()
  })

  // Scenario: the line of a refused command. Expected: written under the name of the service whose
  // calls pass here, which is what a host filters its log by.
  it('logs a refused command as AuthRedisService', async () => {
    const written = jest.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const failed = jest.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const target = client()
    ;(target['get'] as jest.Mock).mockRejectedValue(named('ReplyError', 'ERR refused'))

    await expect(view(target)['get']?.('k')).rejects.toBeInstanceOf(AuthException)

    const text = [...written.mock.calls, ...failed.mock.calls].map(([chunk]) => chunk).join('')
    written.mockRestore()
    failed.mockRestore()
    expect(text).toContain('[AuthRedisService]')
  })

  // Scenario: a command that succeeds. Expected: its value, with the arguments it was given and
  // the client as `this`.
  it('resolves a successful call with its value and calls it on the client', async () => {
    const target = client()
    ;(target['get'] as jest.Mock).mockImplementation(function (this: unknown, key: string) {
      return Promise.resolve(this === target ? `value:${key}` : 'wrong this')
    })

    await expect(view(target)['get']?.('k')).resolves.toBe('value:k')
  })

  // Scenario: a method that returns no promise, and a property that is not a method. Expected:
  // both pass through as they are.
  it('leaves a synchronous return value and a plain property as they are', () => {
    const target = client()
    ;(target['synchronous'] as jest.Mock).mockReturnValue('now')

    expect(view(target)['synchronous']?.()).toBe('now')
    expect(Reflect.get(proxy(target), 'status')).toBe('ready')
  })

  // Scenario: methods that return null, or an object that is not waited on (a pipeline-like
  // handle). Expected: returned as they are, never read for a `then`.
  it('passes through a null and a plain object return', () => {
    const target = client()
    const handle = { exec: jest.fn() }
    ;(target['synchronous'] as jest.Mock).mockReturnValueOnce(null).mockReturnValueOnce(handle)

    expect(view(target)['synchronous']?.()).toBeNull()
    expect(view(target)['synchronous']?.()).toBe(handle)
  })
})

/** The outage list both libraries pin, from the shared wire contract. */
const contract = JSON.parse(
  readFileSync(join(__dirname, '../../../conformance/wire-contract.json'), 'utf8')
) as {
  serviceUnavailable: {
    outage: {
      networkErrorCodes: string[]
      replyPrefixes: string[]
      notAnOutageReplyPrefixes: string[]
    }
  }
}

describe('redisOutageKindOf against the shared contract', () => {
  const { outage } = contract.serviceUnavailable

  // Scenario: each reply the contract lists as "cannot serve". Expected: an outage. The list is
  // the contract's, so a prefix added there that this classifier does not know fails here.
  it.each(outage.replyPrefixes)('reads a %s reply as an outage', (prefix) => {
    expect(
      redisOutageKindOf(named('ReplyError', `${prefix} the server cannot serve this now`))
    ).toBe('unavailable')
  })

  // Scenario: each reply the contract names as a mistake. Expected: not an outage.
  it.each(outage.notAnOutageReplyPrefixes)('does not read a %s reply as an outage', (prefix) => {
    expect(
      redisOutageKindOf(named('ReplyError', `${prefix} a mistake, not a condition`))
    ).toBeUndefined()
  })

  // Scenario: each network error code the contract lists. Expected: unreachable.
  it.each(outage.networkErrorCodes)('reads the network code %s as unreachable', (code) => {
    expect(redisOutageKindOf(named('Error', `connect ${code}`, { code }))).toBe('unreachable')
  })

  // Scenario: the classifier's own sets against the contract's lists, in both directions. Expected:
  // equal, so a prefix or a code added on either side alone fails here, not in production.
  it('holds exactly the contract lists', () => {
    expect([...UNAVAILABLE_REPLIES].sort()).toEqual([...outage.replyPrefixes].sort())
    expect([...NETWORK_CODES].sort()).toEqual([...outage.networkErrorCodes].sort())
  })
})
