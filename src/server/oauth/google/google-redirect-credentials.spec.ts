/**
 * @fileoverview The one predicate for "Google has redirect credentials".
 *
 * @layer Test
 */

import { hasGoogleRedirectCredentials } from './google-redirect-credentials'

const ALL = { clientId: 'id', clientSecret: 'secret', callbackUrl: 'https://app.example/cb' }

describe('hasGoogleRedirectCredentials', () => {
  it('is true with the three credentials', () => {
    expect(hasGoogleRedirectCredentials(ALL)).toBe(true)
  })

  it('is false without the block', () => {
    expect(hasGoogleRedirectCredentials(undefined)).toBe(false)
  })

  it('is false with audiences alone', () => {
    expect(hasGoogleRedirectCredentials({})).toBe(false)
  })

  it.each(['clientId', 'clientSecret', 'callbackUrl'] as const)(
    'is false when %s is absent, undefined or empty',
    (field) => {
      const { [field]: _omitted, ...without } = ALL
      void _omitted

      expect(hasGoogleRedirectCredentials(without)).toBe(false)
      expect(hasGoogleRedirectCredentials({ ...ALL, [field]: undefined })).toBe(false)
      expect(hasGoogleRedirectCredentials({ ...ALL, [field]: '' })).toBe(false)
    }
  )
})
