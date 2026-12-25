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
