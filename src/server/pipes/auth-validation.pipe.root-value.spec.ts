/**
 * @fileoverview Tests for the values the validation pipe inspects before class-validator runs.
 *
 * The pipe refuses an unpaired surrogate in a body, a query or a route parameter, names the field it
 * found it in, and leaves every other kind of argument alone.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { createAuthValidationPipe } from './auth-validation.pipe'

const LONE = '\uD800'

/** The `{ error: { code, details } }` body an `AuthException` carries. */
function envelopeOf(err: unknown): { code: string; details: unknown } {
  if (!(err instanceof AuthException)) throw new Error('not an AuthException')
  return (err.getResponse() as { error: { code: string; details: unknown } }).error
}

describe('createAuthValidationPipe — the value it inspects', () => {
  // Scenario: the whole body is one string holding a lone surrogate, so no property names the place.
  // Expected: the answer names the field `body`. Why: an empty field name would point at nothing.
  it('names the body when the value at the root is the ill-formed string', async () => {
    const pipe = createAuthValidationPipe()

    const caught = await pipe.transform(`a${LONE}`, { type: 'body' }).catch((err: unknown) => err)

    expect(envelopeOf(caught)).toMatchObject({
      code: AUTH_ERROR_CODES.VALIDATION,
      details: [{ field: 'body', message: 'must not contain an unpaired surrogate' }]
    })
  })

  // Scenario: an argument that is neither a body, a query nor a route parameter holds a lone surrogate.
  // Expected: it passes through untouched. Why: only those three carry caller input into a handler.
  it('leaves a custom argument alone even when it holds an unpaired surrogate', async () => {
    const pipe = createAuthValidationPipe()

    await expect(pipe.transform(`a${LONE}`, { type: 'custom' })).resolves.toBe(`a${LONE}`)
  })
})
