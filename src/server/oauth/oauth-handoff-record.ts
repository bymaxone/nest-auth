/**
 * @fileoverview The record the central callback leaves for the originating host, and the check
 * that a value read back is one.
 *
 * It names the resolved account by id and holds the facts the sign-in cannot recompute: the epoch
 * read before the account, whether the flow created it, how it was found, and the invitation it
 * carries. It never holds an account, an address, a token or a credential: everything else is read
 * again where the session opens.
 *
 * @layer OAuth
 */

import type { OAuthLoginContext } from '../interfaces/auth-hooks.interface'

/** A sha256 digest as lowercase hexadecimal. */
const SHA256_HEX = /^[0-9a-f]{64}$/

/** The invitation a flow carries into the handoff. */
export interface HandoffInvitation {
  /** The sha256 of the invitation token, as the state record holds it. */
  readonly hash: string
  /** Whether the host's `beforeWorkspaceCreate` was already asked at the callback. */
  readonly hostAsked: boolean
}

/** Stored under `oh:{sha256(code)}` for `handoffTtlSeconds`. */
export interface HandoffRecord {
  readonly v: 1
  readonly userId: string
  readonly tenantId: string
  readonly provider: string
  /** The origin (scheme, host, port) the flow started on. */
  readonly originHost: string
  /** The sha256 of the `oauth_state` cookie value the originating browser must present. */
  readonly stateHash: string
  /** The token epoch read before the account was. */
  readonly epoch: number
  /** Whether the flow created the account. */
  readonly created: boolean
  readonly oauthLogin: OAuthLoginContext
  readonly invitation?: HandoffInvitation
}

/** Every key a record may carry. */
export const HANDOFF_RECORD_KEYS: readonly string[] = [
  'v',
  'userId',
  'tenantId',
  'provider',
  'originHost',
  'stateHash',
  'epoch',
  'created',
  'oauthLogin',
  'invitation'
]

const REQUIRED_KEYS = HANDOFF_RECORD_KEYS.filter((key) => key !== 'invitation')

/** Whether `value` is a plain object whose own keys are all in `allowed` and include `required`. */
function hasExactKeys(
  value: unknown,
  required: readonly string[],
  allowed: readonly string[]
): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return keys.every((key) => allowed.includes(key)) && required.every((key) => keys.includes(key))
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX.test(value)
}

/** Narrows an unknown value to {@link HandoffRecord} after `JSON.parse`; the key set is exact. */
export function isHandoffRecord(value: unknown): value is HandoffRecord {
  if (!hasExactKeys(value, REQUIRED_KEYS, HANDOFF_RECORD_KEYS)) return false
  const { epoch, oauthLogin, invitation } = value
  if (value['v'] !== 1) return false
  if (!isText(value['userId']) || !isText(value['tenantId'])) return false
  if (!isText(value['provider']) || !isText(value['originHost'])) return false
  if (!isDigest(value['stateHash'])) return false
  if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) return false
  if (typeof value['created'] !== 'boolean') return false
  const loginKeys = ['linkedBySubject', 'emailClaimed']
  if (!hasExactKeys(oauthLogin, loginKeys, loginKeys)) return false
  if (typeof oauthLogin['linkedBySubject'] !== 'boolean') return false
  if (typeof oauthLogin['emailClaimed'] !== 'boolean') return false
  if (!('invitation' in value)) return true
  const invitationKeys = ['hash', 'hostAsked']
  return (
    hasExactKeys(invitation, invitationKeys, invitationKeys) &&
    isDigest(invitation['hash']) &&
    typeof invitation['hostAsked'] === 'boolean'
  )
}
