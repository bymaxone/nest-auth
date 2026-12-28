/**
 * @fileoverview Unit tests for the error responses an operation contributes: how a row becomes
 * response objects, and how the fragment builder attaches them to every operation it describes.
 *
 * @layer Test
 */
import { STATUS_CODES } from 'node:http'

import { buildAuthOpenApiFragment } from './auth-openapi-fragment'
import {
  ERROR_CODES_EXTENSION,
  OPERATION_ERRORS,
  envelopeSchema,
  errorResponses,
  isLayer
} from './operation-errors'
import { EVERYTHING, optionsFor } from './__tests__/fragment-fixtures'
import { AUTH_ERROR_STATUS } from '../errors/auth-error-codes'
import type { AuthErrorCode } from '../errors/auth-error-codes'
import type { ResolvedOptions } from '../config/resolved-options'

/** The options of a deployment with `rateLimit.enabled` set as given. */
function withRateLimit(enabled: boolean): ResolvedOptions {
  const options = optionsFor('cookie')
  return { ...options, rateLimit: { ...options.rateLimit, enabled } }
}

/** The response one status contributes: its description, its codes and the envelope's body. */
function response(description: string, codes: AuthErrorCode[]): Record<string, unknown> {
  return {
    description,
    [ERROR_CODES_EXTENSION]: codes,
    content: { 'application/json': { schema: envelopeSchema(codes) } }
  }
}

/**
 * What a 429 that lists `auth.too_many_requests` declares for `Retry-After`. Written out here, not
 * imported, so a change to the wording or the schema is a red test and not a silent edit.
 */
const RETRY_AFTER = {
  'Retry-After': {
    description:
      'Whole seconds to wait before retrying. Sent when the refusal names a wait; a refusal at ' +
      'this status that names none omits it.',
    schema: { type: 'integer', minimum: 1 }
  }
}

/** The responses of an operation that refuse; success bodies are pinned in their own spec. */
const errorsOf = (operation: object | undefined): Record<string, object> =>
  Object.fromEntries(
    Object.entries((operation as { responses: Record<string, object> }).responses).filter(
      ([status]) => Number(status) >= 400
    )
  )

describe('envelopeSchema', () => {
  // Scenario: the codes of one status. Expected: the `{ error: { code, message, details } }` body
  // the exception filter writes, `code` limited to those codes. Why: a generated client reads the
  // code from `error.code`, and an enum lets it switch on exactly the answers this status gives.
  it('describes the error envelope with code restricted to the given codes', () => {
    expect(envelopeSchema(['auth.token_invalid', 'auth.mfa_required'])).toEqual({
      type: 'object',
      required: ['error'],
      properties: {
        error: {
          type: 'object',
          required: ['code', 'message', 'details'],
          properties: {
            code: { type: 'string', enum: ['auth.token_invalid', 'auth.mfa_required'] },
            message: { type: 'string' },
            details: { nullable: true }
          }
        }
      }
    })
  })
})

describe('errorResponses', () => {
  // Scenario: a throttled row on a deployment that enabled `rateLimit`. Expected: 429 lists
  // `auth.too_many_requests`. Why: the guard answers it on every throttled route.
  it('lists auth.too_many_requests at 429 when rateLimit is enabled', () => {
    expect(errorResponses(['throttle'], true, 'nested')).toEqual({
      '429': {
        ...response('Too Many Requests: auth.too_many_requests', ['auth.too_many_requests']),
        headers: RETRY_AFTER
      }
    })
  })

  // Scenario: a 429 that lists `auth.too_many_requests` next to another code, and the same row with
  // the bodies off. Expected: the header is declared either way. Why: the throttle and the resend
  // interval both set it, and the option only decides the body.
  it('declares Retry-After on a 429 that lists the throttle code, with or without bodies', () => {
    for (const bodies of ['nested', 'none'] as const) {
      const declared = errorResponses(['throttle', 'auth.account_locked'], true, bodies)['429']
      expect(declared).toHaveProperty('headers', RETRY_AFTER)
    }
  })

  // Scenario: a 429 that lists only a handler's own code. Expected: no `headers` key at all. Why:
  // `auth.account_locked` is answered without the header, and the document must not promise it.
  it('declares no Retry-After on a 429 that does not list the throttle code', () => {
    expect(errorResponses(['auth.account_locked'], true, 'none')['429']).not.toHaveProperty(
      'headers'
    )
  })

  // Scenario: every non-429 status of a row that also has a 429. Expected: none carries `headers`.
  // Why: only the 429 names a wait.
  it('declares no headers on a status other than 429', () => {
    const responses = errorResponses(['jwt', 'dto', 'throttle'], true, 'nested')

    expect(Object.keys(responses)).toEqual(['400', '401', '429'])
    expect(responses['400']).not.toHaveProperty('headers')
    expect(responses['401']).not.toHaveProperty('headers')
  })

  // Scenario: the same row with `rateLimit` disabled. Expected: no 429 at all. Why: the guard is
  // not installed, so the document would promise an answer the deployment never gives.
  it('contributes nothing for the throttle when rateLimit is disabled', () => {
    expect(errorResponses(['throttle'], false, 'nested')).toEqual({})
  })

  // Scenario: a code the handler throws at 429 on a deployment without `rateLimit`. Expected: it
  // stays. Why: only the throttle layer depends on the option, not the status.
  it('keeps a handler code at 429 when rateLimit is disabled', () => {
    expect(errorResponses(['throttle', 'auth.account_locked'], false, 'nested')).toEqual({
      '429': response('Too Many Requests: auth.account_locked', ['auth.account_locked'])
    })
  })

  // Scenario: the encoding layer. Expected: `auth.validation` at 415 and nothing at 400. Why: the
  // guard answers 415 with that code, which is not the code's catalogue status.
  it('answers the encoding layer at 415, not at the code’s catalogue status', () => {
    expect(errorResponses(['encoding'], true, 'nested')).toEqual({
      '415': response('Unsupported Media Type: auth.validation', ['auth.validation'])
    })
  })

  // Scenario: layers and handler codes sharing statuses, one code named twice. Expected: one
  // response per status, statuses ascending, codes sorted and listed once. Why: the document lists
  // each status once, and a stable order keeps the generated artifact's diff readable.
  it('groups codes by status, sorted and deduplicated', () => {
    const responses = errorResponses(
      ['jwt', 'dto', 'auth.mfa_required', 'auth.token_invalid'],
      true,
      'nested'
    )

    expect(Object.keys(responses)).toEqual(['400', '401', '403'])
    expect(responses['401']).toEqual(
      response('Unauthorized: auth.token_invalid', ['auth.token_invalid'])
    )
    expect(
      errorResponses(['auth.otp_invalid', 'auth.mfa_invalid_code'], true, 'nested')['401']
    ).toEqual(
      response('Unauthorized: auth.mfa_invalid_code, auth.otp_invalid', [
        'auth.mfa_invalid_code',
        'auth.otp_invalid'
      ])
    )
  })

  // Scenario: the same row declared with `'none'`. Expected: every response keeps its description
  // and codes and has no `content` key at all. Why: a host whose own filter writes another body
  // documents it there, and an empty or absent schema would still claim a shape.
  it('declares no content key when the bodies are none', () => {
    const responses = errorResponses(['jwt', 'dto', 'auth.mfa_required'], true, 'none')

    expect(responses['401']).toEqual({
      description: 'Unauthorized: auth.token_invalid',
      [ERROR_CODES_EXTENSION]: ['auth.token_invalid']
    })
    for (const response of Object.values(responses)) expect(response).not.toHaveProperty('content')
  })

  // Scenario: one response built for a single code. Expected: the codes sit under the literal key
  // `x-bymax-error-codes`. Why: the name is pinned here as written, not through the constant that
  // produces it, so renaming the constant fails this case.
  it('writes the codes under the x-bymax-error-codes key', () => {
    const responses = errorResponses(['auth.token_invalid'], true, 'none')

    expect(responses['401']).toHaveProperty(['x-bymax-error-codes'], ['auth.token_invalid'])
    expect(ERROR_CODES_EXTENSION).toBe('x-bymax-error-codes')
  })

  // Scenario: every status the catalogue maps a code to. Expected: Node names each one. Why: the
  // description starts with that reason phrase, and an unnamed status would print "undefined".
  it('has a reason phrase for every status in the catalogue', () => {
    const unnamed = Object.values(AUTH_ERROR_STATUS).filter((status) => !STATUS_CODES[status])

    expect(unnamed).toEqual([])
  })
})

describe('isLayer', () => {
  // Scenario: a layer name and a code. Expected: only the layer is one. Why: the conformance spec
  // reads the layers of a row back from the route metadata, and a code is not route metadata.
  it('tells a layer from a code', () => {
    expect(isLayer('workspace')).toBe(true)
    expect(isLayer('auth.workspace_not_found')).toBe(false)
  })
})

describe('buildAuthOpenApiFragment — error responses', () => {
  // Scenario: every family mounted. Expected: each operation carries exactly its row's responses.
  // Why: the fragment is where the document learns them.
  it('attaches every operation’s row as its responses', () => {
    const { operations } = buildAuthOpenApiFragment(withRateLimit(true), EVERYTHING)
    const rows = Object.values(OPERATION_ERRORS).flatMap((handlers) => Object.entries(handlers))

    expect(rows).toHaveLength(Object.keys(operations).length)
    for (const [handler, row] of rows) {
      expect(errorsOf(operations[handler])).toEqual(errorResponses(row, true, 'nested'))
    }
  })

  // Scenario: the same deployment with `rateLimit` on and off. Expected: a throttled operation
  // lists 429 only when it is on. Why: the guard exists only then.
  it('lists the throttle’s 429 only when rateLimit is enabled', () => {
    const on = buildAuthOpenApiFragment(withRateLimit(true), EVERYTHING).operations
    const off = buildAuthOpenApiFragment(withRateLimit(false), EVERYTHING).operations

    expect(on['PasswordResetController.forgotPassword']?.['responses']).toHaveProperty('429')
    expect(off['PasswordResetController.forgotPassword']?.['responses']).not.toHaveProperty('429')
  })

  // Scenario: a deployment with `rateLimit` on and every family. Expected: every operation whose 429
  // lists `auth.too_many_requests` declares `Retry-After`, and at least the resend route is one.
  // Why: the header is what a client backs off on, so no throttled route may leave it out.
  it('declares Retry-After on every operation that lists the throttle code at 429', () => {
    const operations = buildAuthOpenApiFragment(withRateLimit(true), EVERYTHING).operations
    const throttled = Object.entries(operations).filter(([, operation]) => {
      const codes = (errorsOf(operation)['429'] as Record<string, unknown> | undefined)?.[
        ERROR_CODES_EXTENSION
      ]
      return Array.isArray(codes) && codes.includes('auth.too_many_requests')
    })

    expect(throttled.map(([handler]) => handler)).toContain('EmailChangeController.resendChange')
    for (const [, operation] of throttled) {
      expect(errorsOf(operation)['429']).toHaveProperty('headers', RETRY_AFTER)
    }
  })

  // Scenario: `openapi.errorBodies: 'none'` on a deployment with every family. Expected: no
  // operation's response carries `content`, and every one still lists its codes. Why: the option
  // reaches the fragment, not only the function.
  it('declares no error body on any operation when openapi.errorBodies is none', () => {
    const options = { ...withRateLimit(true), openapi: { errorBodies: 'none' as const } }
    const responses = Object.values(
      buildAuthOpenApiFragment(options, EVERYTHING).operations
    ).flatMap((operation) => Object.values(errorsOf(operation)))

    expect(responses.length).toBeGreaterThan(0)
    for (const response of responses) {
      expect(response).not.toHaveProperty('content')
      expect(response).toHaveProperty([ERROR_CODES_EXTENSION])
    }
  })

  // Scenario: an operation with no row in the table. Expected: building the fragment throws and
  // names the handler. Why: a missing row would describe no errors at all, silently.
  it('refuses an operation that has no row', () => {
    jest.isolateModules(() => {
      jest.doMock('./operation-errors', () => ({
        ...jest.requireActual<typeof import('./operation-errors')>('./operation-errors'),
        OPERATION_ERRORS: { ...OPERATION_ERRORS, auth: {} }
      }))
      const isolated =
        require('./auth-openapi-fragment') as typeof import('./auth-openapi-fragment')

      expect(() => isolated.buildAuthOpenApiFragment(withRateLimit(true), EVERYTHING)).toThrow(
        'no OPERATION_ERRORS row for AuthController.register'
      )
    })
    jest.dontMock('./operation-errors')
  })
})

describe('the account deletion row', () => {
  // Scenario: deleting an account schedules the deletion of a workspace its owner chose to delete, and the
  // write refuses a workspace that was suspended after the check. Expected: the operation declares the code.
  it('declares the status conflict a scheduled workspace deletion can answer', () => {
    const row = OPERATION_ERRORS.accountDeletion['AccountDeletionController.deleteAccount']

    expect(row).toContain('auth.workspace_status_conflict')
  })
})
