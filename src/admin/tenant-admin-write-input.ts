/**
 * @fileoverview Validation of what a tenant write takes, before any port is called.
 *
 * Every value is untrusted: a caller may be a script or a dashboard, so nothing here trusts a type
 * annotation. Each failure is `auth.validation` and carries no echo of the value.
 *
 * @layer Admin
 */

import type { TenantPatch } from '@bymax-one/nest-auth'

import { invalid, text } from './account-admin-input'
import { namedParameter } from './named-parameter'

/** The most domains one tenant holds. */
export const MAX_TENANT_DOMAINS = 10

/** The most metadata keys one tenant holds. */
export const MAX_METADATA_KEYS = 20

/** The longest metadata key, in characters. */
export const MAX_METADATA_KEY = 64

/** The longest metadata value, in characters. */
export const MAX_METADATA_VALUE = 512

/**
 * A host label: lower case ASCII letters, digits and inner hyphens, 3 to 63 characters, not starting with
 * `xn--`. The gate reads a label from the first name under the base domain, and a punycode prefix there is
 * the reserved form of an internationalised name, so no tenant takes it as a label; a custom domain keeps it.
 */
const LABEL = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u

/** A host name of at least two lower case ASCII (or punycode) labels, no port and no wildcard. */
const DOMAIN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u

/** What the write checks beyond the shape of a value: the host's own configuration. */
export interface TenantWriteContext {
  /** Labels no tenant may take, besides any label that starts with `xn--`. */
  readonly reservedLabels: readonly string[]
  /** The domain host labels live under, or `null` when no registry resolver is bound. */
  readonly baseDomain: string | null
}

/** A tenant a caller asks to create, after validation. */
export interface NewTenantInput {
  readonly id: string
  readonly hostLabel: string | null
  readonly domains: readonly string[]
  readonly displayName: string
  readonly metadata: Readonly<Record<string, string>>
}

const CREATE_KEYS = ['id', 'hostLabel', 'domains', 'displayName', 'metadata'] as const
const PATCH_KEYS = ['displayName', 'hostLabel', 'domains', 'metadata'] as const

/**
 * Requires a plain object whose own keys are all strings, and all in `allowed` when it is given. The caller
 * reads each name through `namedParameter`, which refuses an accessor.
 */
export function recordOf(value: unknown, allowed?: readonly string[]): object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid()
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) throw invalid()
  if (
    Reflect.ownKeys(value).some(
      (key) => typeof key !== 'string' || (allowed !== undefined && !allowed.includes(key))
    )
  ) {
    throw invalid()
  }
  return value
}

/**
 * Reads a tenant id: one to 128 characters, none a control character, not starting with `~`.
 *
 * @param value - What the caller passed.
 * @returns The id.
 * @throws {@link AuthException} `auth.validation` otherwise.
 */
export function readNewTenantId(value: unknown): string {
  const id = text(value)
  if (id.startsWith('~')) throw invalid()
  return id
}

/**
 * Reads the version a caller read.
 *
 * @param value - What the caller passed.
 * @returns A positive safe integer.
 * @throws {@link AuthException} `auth.validation` otherwise.
 */
export function readExpectedVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw invalid()
  return value
}

function displayNameOf(value: unknown): string {
  if (typeof value !== 'string') throw invalid()
  const name = value.trim()
  return text(name)
}

function hostLabelOf(value: unknown, context: TenantWriteContext): string | null {
  if (value === null) return null
  if (
    typeof value !== 'string' ||
    !LABEL.test(value) ||
    value.startsWith('xn--') ||
    context.reservedLabels.includes(value)
  ) {
    throw invalid()
  }
  return value
}

function domainsOf(value: unknown, context: TenantWriteContext): readonly string[] {
  if (!Array.isArray(value) || value.length > MAX_TENANT_DOMAINS) throw invalid()
  // `Array.from` reads a hole as `undefined`, which the check below refuses; `map` would skip it.
  const domains = Array.from(value as unknown[], (item) => {
    if (typeof item !== 'string' || !DOMAIN.test(item)) throw invalid()
    // The base domain, and any name under it, is a host label's: the gate never resolves it as a domain.
    const base = context.baseDomain
    if (base !== null && (item === base || item.endsWith(`.${base}`))) throw invalid()
    return item
  })
  if (new Set(domains).size !== domains.length) throw invalid()
  return domains
}

/** The length of `value` in characters, as the port counts them: a code point is one. */
function characters(value: string): number {
  return Array.from(value).length
}

function metadataOf(value: unknown): Readonly<Record<string, string>> {
  const record = recordOf(value)
  // Every own name, enumerable or not: a name `Object.keys` skips would be dropped instead of read.
  const keys = Object.getOwnPropertyNames(record)
  if (keys.length > MAX_METADATA_KEYS) throw invalid()
  const entries = keys.map((key): [string, string] => {
    const item: unknown = namedParameter(record, key)
    if (
      key.length === 0 ||
      characters(key) > MAX_METADATA_KEY ||
      typeof item !== 'string' ||
      characters(item) > MAX_METADATA_VALUE
    ) {
      throw invalid()
    }
    return [key, item]
  })
  return Object.fromEntries(entries)
}

/**
 * Validates a tenant to create.
 *
 * @param raw - What the caller passed: `id`, `displayName`, and optionally `hostLabel`, `domains`, `metadata`.
 * @param context - The host's reserved labels and base domain.
 * @returns The tenant, with every optional field present.
 * @throws {@link AuthException} `auth.validation` for a missing, unknown or malformed field.
 */
export function readNewTenant(raw: unknown, context: TenantWriteContext): NewTenantInput {
  const input = recordOf(raw, CREATE_KEYS)
  const hostLabel = namedParameter(input, 'hostLabel')
  const domains = namedParameter(input, 'domains')
  const metadata = namedParameter(input, 'metadata')
  return {
    id: readNewTenantId(namedParameter(input, 'id')),
    displayName: displayNameOf(namedParameter(input, 'displayName')),
    hostLabel: hostLabel === undefined ? null : hostLabelOf(hostLabel, context),
    domains: domains === undefined ? [] : domainsOf(domains, context),
    metadata: metadata === undefined ? {} : metadataOf(metadata)
  }
}

/**
 * Validates a patch. `status`, `id` and every field the library derives are refused here: status moves
 * only through the four status methods.
 *
 * @param raw - What the caller passed.
 * @param context - The host's reserved labels and base domain.
 * @returns The patch, with only the fields the caller named.
 * @throws {@link AuthException} `auth.validation` for an empty patch, an unknown key or a malformed value.
 */
export function readTenantUpdate(raw: unknown, context: TenantWriteContext): TenantPatch {
  const input = recordOf(raw, PATCH_KEYS)
  const patch: TenantPatch = {}
  const displayName = namedParameter(input, 'displayName')
  const hostLabel = namedParameter(input, 'hostLabel')
  const domains = namedParameter(input, 'domains')
  const metadata = namedParameter(input, 'metadata')
  if (displayName !== undefined) patch.displayName = displayNameOf(displayName)
  if (hostLabel !== undefined) patch.hostLabel = hostLabelOf(hostLabel, context)
  if (domains !== undefined) patch.domains = domainsOf(domains, context)
  if (metadata !== undefined) patch.metadata = metadataOf(metadata)
  if (Object.keys(patch).length === 0) throw invalid()
  return patch
}
