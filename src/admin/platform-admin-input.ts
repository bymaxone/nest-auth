/**
 * Reads and bounds the parameters of the platform administrator operations.
 *
 * Layer: validation.
 *
 * Every value is untrusted: a caller may be a script or a dashboard, so nothing here trusts a type
 * annotation. Each failure is `auth.validation` and carries no echo of the value.
 */
import { isEmail } from 'class-validator'

import { MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE, invalid, text } from './account-admin-input'
import { namedParameter } from './named-parameter'

const MAX_FILTER_VALUES = 10
const MAX_CURSOR = 4096
const MIN_NAME = 2
const MAX_NAME = 128
const MAX_PASSWORD = 128
const CONTROL = /\p{Cc}/u
const UNPAIRED = /\p{Cs}/u
const NOT_BLANK = /\S/

/** The parameters of a page read, as a caller supplies them. */
export interface PlatformAdministratorListInput {
  query?: string
  statuses?: string[]
  cursor?: string
  limit?: number
}

/** The parameters of a create, as a caller supplies them. */
export interface CreatePlatformAdministratorInput {
  email: string
  name: string
  password: string
  role: string
}

/** The page parameters after validation. */
export interface PlatformPageParams {
  query?: string
  statuses?: string[]
  cursor?: string
  limit: number
}

function objectOf(value: unknown): object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid()
  return value
}

function statusList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  // An empty list would reach the store as "no status passes", which no host reads the same way.
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FILTER_VALUES) {
    throw invalid()
  }
  return Array.from(value as unknown[], (item) => text(item))
}

function pageSize(limit: unknown): number {
  if (limit === undefined) return DEFAULT_PAGE_SIZE
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw invalid()
  }
  return limit
}

/**
 * Validates one page request.
 *
 * @param raw - The caller's parameters.
 * @returns The filters that were given, and `limit` (25 when absent).
 * @throws {@link AuthException} `auth.validation` for a non-object, an empty or oversized `statuses`, a
 *   `limit` outside 1..100, a cursor above 4096 characters, or any value of the wrong type.
 *   A named parameter that is an own accessor or an inherited value is refused, and the getter never runs.
 */
export function readPlatformPage(raw: unknown): PlatformPageParams {
  const input = raw === undefined ? {} : objectOf(raw)
  const query = namedParameter(input, 'query')
  const cursor = namedParameter(input, 'cursor')
  const statuses = statusList(namedParameter(input, 'statuses'))
  if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > MAX_CURSOR)) {
    throw invalid()
  }
  return {
    ...(query === undefined ? {} : { query: text(query) }),
    ...(statuses === undefined ? {} : { statuses }),
    ...(cursor === undefined ? {} : { cursor: cursor as string }),
    limit: pageSize(namedParameter(input, 'limit'))
  }
}

/**
 * Validates the `{ id }` of one administrator.
 *
 * @param raw - The caller's input.
 * @returns The id.
 * @throws {@link AuthException} `auth.validation` unless `raw` is an object with a printable `id` of 1..128 characters.
 */
export function readPlatformId(raw: unknown): string {
  return text(namedParameter(objectOf(raw), 'id'))
}

/** A password the platform sign-in would accept: a string of at most 128 characters, not blank, no unpaired surrogate. */
function passwordOf(value: unknown): string {
  if (typeof value !== 'string' || UNPAIRED.test(value)) throw invalid()
  if (value.length > MAX_PASSWORD || !NOT_BLANK.test(value)) throw invalid()
  return value
}

/** A name the console shows: 2 to 128 characters counted as the registration counts them, no control character. */
function nameOf(value: unknown): string {
  if (typeof value !== 'string' || UNPAIRED.test(value) || CONTROL.test(value)) throw invalid()
  const length = Array.from(value).length
  if (length < MIN_NAME || length > MAX_NAME) throw invalid()
  return value
}

/**
 * Validates one create request, normalising the e-mail the way the platform sign-in does.
 *
 * @param raw - The caller's input.
 * @param hierarchy - `roles.platformHierarchy`; the role must be one of its keys.
 * @returns The e-mail trimmed and lower-cased, the name, the role and the password as given.
 * @throws {@link AuthException} `auth.validation` for any missing, mistyped or unknown value.
 */
export function readCreateInput(
  raw: unknown,
  hierarchy: Readonly<Record<string, readonly string[]>>
): CreatePlatformAdministratorInput {
  const input = objectOf(raw)
  const email = namedParameter(input, 'email')
  if (typeof email !== 'string') throw invalid()
  const normalised = email.trim().toLowerCase()
  // The platform sign-in takes the address through `@IsEmail` (which itself stops at 254 bytes, inside the
  // sign-in's own `@MaxLength(255)`), and the password
  // through `@Matches(/\S/)` and `@MaxLength(128)`: an account stored with anything else could never sign in.
  // The sign-in pipe refuses an unpaired surrogate in any string, and `isEmail` throws a raw `URIError` on one.
  if (UNPAIRED.test(email)) throw invalid()
  if (!isEmail(normalised)) throw invalid()
  const password = passwordOf(namedParameter(input, 'password'))
  const role = text(namedParameter(input, 'role'))
  if (!Object.hasOwn(hierarchy, role)) throw invalid()
  return { email: normalised, name: nameOf(namedParameter(input, 'name')), password, role }
}

/** The longest reason an administrator may attach to a suspension. */
const MAX_REASON = 500

/**
 * Validates the `role` of a role change.
 *
 * @param raw - The caller's input.
 * @param hierarchy - `roles.platformHierarchy`; the role must be one of its keys.
 * @returns The role.
 * @throws {@link AuthException} `auth.validation` for a missing, mistyped or unknown role.
 */
export function readPlatformRole(
  raw: unknown,
  hierarchy: Readonly<Record<string, readonly string[]>>
): string {
  const role = text(namedParameter(objectOf(raw), 'role'))
  if (!Object.hasOwn(hierarchy, role)) throw invalid()
  return role
}

/**
 * Validates the optional `reason` of a suspension.
 *
 * @param raw - The caller's input.
 * @returns The reason, or `undefined` when none was given.
 * @throws {@link AuthException} `auth.validation` for a reason that is not a string of at most 500 characters.
 *   A `reason` that is an own accessor or an inherited value is refused, and the getter never runs.
 */
export function readPlatformReason(raw: unknown): string | undefined {
  const reason = namedParameter(objectOf(raw), 'reason')
  if (reason === undefined) return undefined
  if (typeof reason !== 'string' || reason.length > MAX_REASON) throw invalid()
  return reason
}

/** The parameters of a password set by the system caller. */
export interface SetPlatformAdministratorPasswordInput {
  id: string
  password: string
}

/**
 * Validates the `{ id, password }` of a password set.
 *
 * @param raw - The caller's input.
 * @returns The id and the password as given.
 * @throws {@link AuthException} `auth.validation` for a missing or mistyped id, or a password the sign-in could not take.
 */
export function readPasswordSet(raw: unknown): SetPlatformAdministratorPasswordInput {
  return {
    id: readPlatformId(raw),
    password: passwordOf(namedParameter(objectOf(raw), 'password'))
  }
}

/** The parameters of an administrator changing its own password. */
export interface ChangeOwnPasswordInput {
  currentPassword: string
  newPassword: string
  /** The refresh family of the caller's session, from its verified access token; every session ends when absent. */
  sid?: string
}

/**
 * Validates the input of an administrator changing its own password.
 *
 * @param raw - The caller's input.
 * @returns Both passwords as given, and `sid` when one was.
 * @throws {@link AuthException} `auth.validation` for a password the sign-in could not take, or a `sid` that is not a string.
 *   A `sid` that is an own accessor or an inherited value is refused, and the getter never runs.
 */
export function readOwnPasswordChange(raw: unknown): ChangeOwnPasswordInput {
  const input = objectOf(raw)
  const sid = namedParameter(input, 'sid')
  if (sid !== undefined && typeof sid !== 'string') throw invalid()
  return {
    currentPassword: passwordOf(namedParameter(input, 'currentPassword')),
    newPassword: passwordOf(namedParameter(input, 'newPassword')),
    ...(sid === undefined ? {} : { sid })
  }
}
