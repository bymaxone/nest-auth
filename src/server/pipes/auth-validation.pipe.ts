/**
 * @fileoverview The validation pipe every auth controller mounts.
 *
 * @layer Pipe
 */
import { ValidationPipe } from '@nestjs/common'
import type { ArgumentMetadata, ValidationError, ValidationPipeOptions } from '@nestjs/common'
import * as classTransformer from 'class-transformer'
import * as classValidator from 'class-validator'

import { NO_CONTROL_CHARACTERS } from '../dto/no-control-characters'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { exceedsCodePoints } from '../utils/code-points'
import { checked, pinned } from '../utils/settle'
import { hasUnpairedSurrogate } from '../utils/unpaired-surrogate'

/** One rejected request field, as it serializes under `error.details`. */
export interface AuthFieldError {
  /** The offending field. Dotted path for nested objects (`address.zip`). */
  field: string
  /** Human-readable reason the field was rejected. */
  message: string
}

/** The longest unknown property name a response will repeat, in code points. */
export const MAX_REPORTED_KEY_CODE_POINTS = 128

/** What an unknown property that is not repeated is reported as. */
const UNNAMEABLE_KEY: AuthFieldError = {
  field: 'body',
  message: 'the request body has a property that is not accepted'
}

/**
 * Whether an unknown property name may be repeated in a response: not over
 * {@link MAX_REPORTED_KEY_CODE_POINTS} code points and free of control characters.
 */
function isNameable(property: string): boolean {
  return (
    !exceedsCodePoints(property, MAX_REPORTED_KEY_CODE_POINTS) &&
    NO_CONTROL_CHARACTERS.test(property)
  )
}

/** How many levels of objects and arrays a request value may nest before it is refused. */
export const MAX_REQUEST_NESTING = 32

/**
 * Finds the first string in a request value, or the first property name, that holds an unpaired
 * surrogate, and refuses a value nested deeper than {@link MAX_REQUEST_NESTING}.
 *
 * An unpaired surrogate has no UTF-8 form, so a hash or a Redis key built from it equals that of
 * U+FFFD, and `isEmail` throws on it: the request would otherwise end as a 500. The depth cap bounds
 * the walk, which a parsed body with thousands of levels would turn into a stack overflow, and it
 * ends a cycle. A property name is never repeated in the answer: a name that cannot be shown names
 * the field `body`, as an unknown property does.
 *
 * @param value - A body, a query, or one route parameter.
 * @param path - The dotted path to `value`, `''` at the root, or `undefined` once a name on it
 *   cannot be shown.
 * @param depth - How many objects and arrays enclose `value`.
 * @returns The first problem found, or `undefined` for a clean value.
 */
function findIllFormed(
  value: unknown,
  path: string | undefined,
  depth: number
): AuthFieldError | undefined {
  const field = path === undefined || path === '' ? 'body' : path
  if (typeof value === 'string') {
    return hasUnpairedSurrogate(value)
      ? { field, message: 'must not contain an unpaired surrogate' }
      : undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  if (depth >= MAX_REQUEST_NESTING) {
    return { field, message: `must not nest more than ${MAX_REQUEST_NESTING} levels deep` }
  }
  for (const [key, child] of Object.entries(value)) {
    if (hasUnpairedSurrogate(key)) {
      return { field: 'body', message: 'a property name must not contain an unpaired surrogate' }
    }
    const shown = path !== undefined && isNameable(key)
    const found = findIllFormed(
      child,
      shown ? (path === '' ? key : `${path}.${key}`) : undefined,
      depth + 1
    )
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * Flattens class-validator's tree of errors into the flat `[{ field, message }]` list.
 *
 * Nested DTOs nest their errors, and a field can fail several constraints at once, so one
 * request field can produce several entries — each naming its own dotted path. Constraint
 * messages arrive keyed by constraint name; the values are what a caller can act on.
 *
 * @param errors - The errors class-validator produced, in its own nested shape.
 * @param parentPath - Dotted path accumulated by the recursion. Empty at the top level.
 * @returns The flattened list, in traversal order.
 */
function flattenValidationErrors(
  errors: readonly ValidationError[],
  parentPath = ''
): AuthFieldError[] {
  const flattened: AuthFieldError[] = []

  for (const error of errors) {
    const path = parentPath === '' ? error.property : `${parentPath}.${error.property}`

    // An unknown property is named by the caller, so its name would carry the caller's bytes into
    // the answer. One that is too long or holds a control character is reported once, under `body`.
    if (error.constraints?.['whitelistValidation'] !== undefined && !isNameable(error.property)) {
      flattened.push(UNNAMEABLE_KEY)
      continue
    }

    for (const message of Object.values(error.constraints ?? {})) {
      flattened.push({ field: path, message })
    }

    // No emptiness check: recursing into an empty child list returns an empty list, so the guard
    // that used to be here only ever saved a call whose result was already nothing. Presence is
    // the condition that matters — `children` is optional, and reading `.length` off an absent
    // one is what this arm exists to avoid.
    if (error.children !== undefined) {
      flattened.push(...flattenValidationErrors(error.children, path))
    }
  }

  return flattened
}

/**
 * A `ValidationPipe` that never hands a handler a missing body.
 *
 * With `transform` off, `ValidationPipe` validates an empty object in place of a nil body and then
 * returns the original nil. A DTO with a required field refuses that empty object; one whose
 * fields are all optional accepts it, and a handler reading `dto.field` then fails on `undefined`.
 * A body that validated as empty is returned as an empty DTO instance, so a request without a body
 * is the same request as `{}`.
 */
class AuthValidationPipe extends ValidationPipe {
  override async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    if (metadata.type === 'body' || metadata.type === 'query' || metadata.type === 'param') {
      const refused = findIllFormed(value, metadata.data ?? '', 0)
      if (refused !== undefined) throw new AuthException(AUTH_ERROR_CODES.VALIDATION, [refused])
    }

    const validated: unknown = await pinned(super.transform(value, metadata))

    const missing = validated === undefined || validated === null

    if (!missing || metadata.type !== 'body' || !this.toValidate(metadata)) return validated

    return checked(classTransformer.plainToInstance(metadata.metatype as new () => object, {}))
  }
}

/**
 * Builds the `ValidationPipe` the auth controllers mount.
 *
 * The pipe exists for one reason beyond the usual whitelisting: its `exceptionFactory`. Nest's
 * default answers a malformed body with the framework's own shape — `{ statusCode, message,
 * error }` — while every other failure in this library answers with `{ error: { code, message,
 * details } }`. A client parsing auth errors therefore needed two parsers, and the one shape it
 * could not read by `error.code` was the one that says which field to fix. Validation failures
 * now carry `auth.validation` with the per-field list under `error.details`, which is the same
 * code and the same details rust-auth emits for the same failure.
 *
 * @param options - Extra `ValidationPipe` options, merged over the defaults
 *   (`whitelist`, `forbidNonWhitelisted`). Pass `forbidUnknownValues` where a route needs it.
 * @returns A configured pipe instance, ready for `@UsePipes()`.
 */
export function createAuthValidationPipe(options: ValidationPipeOptions = {}): ValidationPipe {
  return new AuthValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    // Handed over so Nest starts no asynchronous `import()` of either package: one still pending when a
    // test runner tears down ends the process. Spread before `options`, so a caller's own package replaces
    // these. Nest keeps one pair of packages per process: the last pipe built decides for all of them.
    validatorPackage: classValidator,
    transformerPackage: classTransformer,
    ...options,
    exceptionFactory: (errors: ValidationError[]): AuthException => {
      const entries = flattenValidationErrors(errors)
      // Entries are distinct objects except the shared one that stands for every unnameable property,
      // so keeping the first of each keeps that one once.
      return new AuthException(
        AUTH_ERROR_CODES.VALIDATION,
        entries.filter((entry, at) => entries.indexOf(entry) === at)
      )
    }
  })
}
