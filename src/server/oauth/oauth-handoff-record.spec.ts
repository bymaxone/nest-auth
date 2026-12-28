/**
 * The record a handoff leaves: what it holds, what it never holds, and how it is read back.
 *
 * @layer Test
 */

import { HANDOFF_RECORD_KEYS, isHandoffRecord, type HandoffRecord } from './oauth-handoff-record'

const HASH = 'a'.repeat(64)

function record(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    userId: 'user-1',
    tenantId: 'tenant-1',
    provider: 'google',
    originHost: 'https://acme.example.com',
    stateHash: HASH,
    epoch: 3,
    created: false,
    oauthLogin: { linkedBySubject: true, emailClaimed: true },
    ...overrides
  }
}

describe('isHandoffRecord', () => {
  it('accepts the record without an invitation', () => {
    expect(isHandoffRecord(record())).toBe(true)
  })

  it('accepts the record with an invitation', () => {
    expect(isHandoffRecord(record({ invitation: { hash: HASH, hostAsked: true } }))).toBe(true)
  })

  it('names the keys a record may carry, and no address, token or credential among them', () => {
    expect([...HANDOFF_RECORD_KEYS].sort()).toEqual(
      [
        'created',
        'epoch',
        'invitation',
        'oauthLogin',
        'originHost',
        'provider',
        'stateHash',
        'tenantId',
        'userId',
        'v'
      ].sort()
    )
  })

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['an array', []],
    ['a wrong version', record({ v: 2 })],
    ['a missing user id', record({ userId: undefined })],
    ['an empty user id', record({ userId: '' })],
    ['a non-string tenant', record({ tenantId: 7 })],
    ['an empty provider', record({ provider: '' })],
    ['an empty origin', record({ originHost: '' })],
    ['a short state hash', record({ stateHash: 'abc' })],
    ['an upper-case state hash', record({ stateHash: 'A'.repeat(64) })],
    ['a fractional epoch', record({ epoch: 1.5 })],
    ['an unsafe epoch', record({ epoch: Number.MAX_SAFE_INTEGER + 1 })],
    ['a negative epoch', record({ epoch: -1 })],
    ['a string epoch', record({ epoch: '3' })],
    ['a non-boolean created', record({ created: 'yes' })],
    ['a missing oauthLogin', record({ oauthLogin: undefined })],
    [
      'an oauthLogin with an extra key',
      record({ oauthLogin: { linkedBySubject: true, emailClaimed: true, x: 1 } })
    ],
    ['an oauthLogin with a missing key', record({ oauthLogin: { linkedBySubject: true } })],
    [
      'an oauthLogin with a non-boolean',
      record({ oauthLogin: { linkedBySubject: 1, emailClaimed: true } })
    ],
    [
      'an oauthLogin with a non-boolean emailClaimed',
      record({ oauthLogin: { linkedBySubject: true, emailClaimed: 'y' } })
    ],
    ['an invitation with a short hash', record({ invitation: { hash: 'abc', hostAsked: true } })],
    [
      'an invitation with a non-boolean hostAsked',
      record({ invitation: { hash: HASH, hostAsked: 'y' } })
    ],
    [
      'an invitation with an extra key',
      record({ invitation: { hash: HASH, hostAsked: true, x: 1 } })
    ],
    ['an invitation that is null', record({ invitation: null })],
    ['an extra key', record({ email: 'a@b.c' })],
    ['an extra token key', record({ accessToken: 'x' })]
  ])('refuses %s', (_name, value) => {
    expect(isHandoffRecord(value)).toBe(false)
  })

  it.each(HANDOFF_RECORD_KEYS.filter((key) => key !== 'invitation'))(
    'refuses a record that carries no %s key at all',
    (key) => {
      const { [key]: _removed, ...rest } = record()

      expect(isHandoffRecord(rest)).toBe(false)
    }
  )

  it('refuses a record that carries one required key and nothing else', () => {
    expect(isHandoffRecord({ v: 1 })).toBe(false)
  })

  it('accepts an epoch of zero', () => {
    expect(isHandoffRecord(record({ epoch: 0 }))).toBe(true)
  })

  it.each([
    ['a digest with text before it', `x${HASH}`],
    ['a digest with text after it', `${HASH}x`],
    ['a digest of 65 characters', `${HASH}a`]
  ])('refuses %s, as the state hash and as the invitation hash', (_name, digest) => {
    expect(isHandoffRecord(record({ stateHash: digest }))).toBe(false)
    expect(isHandoffRecord(record({ invitation: { hash: digest, hostAsked: true } }))).toBe(false)
  })

  it('narrows to the record type', () => {
    const value: unknown = record()
    if (!isHandoffRecord(value)) throw new Error('expected a record')
    const typed: HandoffRecord = value
    expect(typed.epoch).toBe(3)
  })
})
