/**
 * @fileoverview What the client reads from each error body in `conformance/`, and from the near
 * misses of the flat envelope.
 *
 * @layer Tests
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { parseJsonOrThrow } from '../createAuthClient'

interface EnvelopeCase {
  case: string
  status: number
  statusText: string
  body: unknown
  expected: { code?: string; message: string; details?: unknown; correlationId?: string }
}

const { cases } = JSON.parse(
  readFileSync(resolve(process.cwd(), 'conformance/client-error-envelopes.json'), 'utf8')
) as { cases: EnvelopeCase[] }

/** The error the client throws for one response. A string body is sent as it is. */
async function thrownFor(
  body: unknown,
  status = 401,
  statusText = 'Unauthorized'
): Promise<AuthClientError> {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const failure: unknown = await parseJsonOrThrow(new Response(text, { status, statusText })).catch(
    (err: unknown) => err
  )
  if (!(failure instanceof AuthClientError)) throw new Error('expected an AuthClientError')
  return failure
}

describe('client error envelopes', () => {
  it.each(cases)('reads the $case body', async ({ body, status, statusText, expected }) => {
    const error = await thrownFor(body, status, statusText)

    expect(error.status).toBe(status)
    expect(error.code).toBe(expected.code)
    expect(error.message).toBe(expected.message)
    expect(error.body?.details).toStrictEqual(expected.details)
    expect(error.correlationId).toBe(expected.correlationId)
  })

  // The status text of the response names the error, which the flat envelope does not carry.
  it('fills the flat envelope into the response view', async () => {
    const body = {
      statusCode: 409,
      code: 'auth.last_owner',
      message: 'Last owner',
      timestamp: 't',
      path: '/p',
      correlationId: 'c',
      traceId: 'r',
      details: { workspaces: ['w1'] }
    }

    const error = await thrownFor(body, 409, 'Conflict')

    expect(error.body).toStrictEqual({
      message: 'Last owner',
      code: 'auth.last_owner',
      statusCode: 409,
      error: 'Conflict',
      details: { workspaces: ['w1'] },
      timestamp: 't',
      path: '/p',
      correlationId: 'c',
      traceId: 'r'
    })
  })

  // HTTP/2 sends no reason phrase, and a field of the wrong type is left out rather than passed on.
  it('leaves out what the flat envelope does not carry as text', async () => {
    const error = await thrownFor(
      { statusCode: 500, code: 'x', message: 'm', correlationId: 7, details: 'no' },
      500,
      ''
    )

    expect(error.body).toStrictEqual({
      message: 'm',
      code: 'x',
      statusCode: 500,
      error: 'Error',
      details: null
    })
  })

  // Nested wins over a top-level code.
  it('prefers the nested code', async () => {
    const error = await thrownFor({
      statusCode: 401,
      code: 'outer',
      message: 'outer',
      error: { code: 'inner', message: 'inner' }
    })

    expect(error.code).toBe('inner')
    expect(error.message).toBe('inner')
  })

  // A NestJS body that adds a code is passed through as it is.
  it('keeps the error text of a NestJS body that carries a code', async () => {
    const body = { statusCode: 403, code: 'x', message: 'm', error: 'Forbidden', extra: 1 }

    const error = await thrownFor(body)

    expect(error.body).toStrictEqual(body)
  })

  it.each([
    ['a code that is not a string', { statusCode: 401, code: 1, message: 'm' }],
    ['no message', { statusCode: 401, code: 'x' }],
    ['no numeric status', { statusCode: '401', code: 'x', message: 'm' }],
    ['a null body', null]
  ])('does not read an envelope with %s', async (_why, body) => {
    const error = await thrownFor(body)

    expect(error.body).toBeUndefined()
    expect(error.code).toBeUndefined()
    expect(error.message).toBe('Request failed with status 401')
  })

  // The body may echo submitted fields, so only the correlation id of it reaches a log.
  it('serializes the correlation id and not the body', async () => {
    const error = await thrownFor({
      statusCode: 400,
      code: 'x',
      message: 'm',
      correlationId: 'c',
      details: ['secret']
    })

    expect(JSON.parse(JSON.stringify(error))).toStrictEqual({
      name: 'AuthClientError',
      message: 'm',
      status: 401,
      code: 'x',
      correlationId: 'c'
    })
  })

  // The id comes from the response body and reaches a log line, so only a short plain token is kept.
  it.each([
    ['a 10 KB value', 'a'.repeat(10_240)],
    ['a value of 129 characters', 'a'.repeat(129)],
    ['a value with a newline', 'req-1\nINJECTED'],
    ['a value that ends in a newline', 'req-1\n'],
    ['a value with a space', 'req 1'],
    ['an empty value', '']
  ])('drops a correlation id that is %s', async (_name, correlationId) => {
    const error = await thrownFor({ statusCode: 500, code: 'x', message: 'm', correlationId })

    expect(error.correlationId).toBeUndefined()
    expect(JSON.parse(JSON.stringify(error))).not.toHaveProperty('correlationId', correlationId)
  })

  it.each(['a'.repeat(128), 'req_1.2:3-A'])(
    'keeps the correlation id %s',
    async (correlationId) => {
      const error = await thrownFor({ statusCode: 500, code: 'x', message: 'm', correlationId })

      expect(error.correlationId).toBe(correlationId)
    }
  )

  // A NestJS body is passed through as it is, so its id is bounded where the error reads it.
  it('drops an unbounded correlation id of a NestJS body', async () => {
    const error = await thrownFor({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'm',
      correlationId: 'a'.repeat(10_240)
    })

    expect(error.correlationId).toBeUndefined()
  })
})
