/**
 * @fileoverview Tests for {@link isStoredOAuthState}: the `originHost` field of a stored OAuth state.
 *
 * @layer Test
 */

import { isStoredOAuthState } from './oauth-state'

const BASE = { provider: 'google', tenantId: 't1', codeVerifier: 'v' }

describe('isStoredOAuthState originHost', () => {
  it('accepts a record without one and with a text one', () => {
    expect(isStoredOAuthState(BASE)).toBe(true)
    expect(isStoredOAuthState({ ...BASE, originHost: 'https://app.example.com' })).toBe(true)
  })

  it.each([[''], [1], [null], [{}], [true]])('refuses an originHost of %p', (originHost) => {
    expect(isStoredOAuthState({ ...BASE, originHost })).toBe(false)
  })
})

describe('isStoredOAuthState', () => {
  it.each([
    ['a provider', { ...BASE, provider: undefined }],
    ['a provider of another type', { ...BASE, provider: 1 }],
    ['a tenant', { ...BASE, tenantId: undefined }],
    ['a tenant of another type', { ...BASE, tenantId: 1 }],
    ['a code verifier', { ...BASE, codeVerifier: undefined }],
    ['a code verifier of another type', { ...BASE, codeVerifier: 1 }],
    ['nothing', undefined],
    ['null', null]
  ])('refuses a record without %s', (_name, value) => {
    expect(isStoredOAuthState(value)).toBe(false)
  })

  const HASH = 'a'.repeat(64)

  it('accepts a record that carries an invitation digest', () => {
    expect(isStoredOAuthState({ ...BASE, workspaceInvitation: HASH })).toBe(true)
  })

  it.each([
    ['a number', 1],
    ['null', null],
    ['an object', {}],
    ['a short text', 'abc'],
    ['a digest with text before it', `x${HASH}`],
    ['a digest with text after it', `${HASH}x`],
    ['an upper-case digest', 'A'.repeat(64)],
    ['a digest of non-hexadecimal characters', 'g'.repeat(64)],
    ['a single hexadecimal character', 'a']
  ])('refuses an invitation that is %s', (_name, workspaceInvitation) => {
    expect(isStoredOAuthState({ ...BASE, workspaceInvitation })).toBe(false)
  })
})
