/**
 * @fileoverview The resolved `oauth` options, and each provider in them, hold no prototype: a key planted on
 * `Object.prototype` after the module started is not an `errorRedirectUrl` or a provider setting the host never wrote.
 *
 * @layer Test
 */

import { resolveOptions } from './resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const GOOGLE = { clientId: 'id', clientSecret: 'secret', callbackUrl: 'https://app.example/cb' }

/** Valid options with a Google provider and no `errorRedirectUrl`. */
function withGoogle(): BymaxAuthModuleOptions {
  const given: Partial<Record<keyof BymaxAuthModuleOptions, unknown>> = {
    jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
    roles: { hierarchy: { MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    oauth: { google: { ...GOOGLE } }
  }
  return given as BymaxAuthModuleOptions
}

describe('the resolved oauth options', () => {
  // Scenario: the options resolved with a Google provider, then a key planted on Object.prototype under the name of an option
  // the host did not write. Expected: neither the `oauth` group nor the provider answers it. Why: `errorRedirectUrl` is where a
  // failed callback sends the browser, so a planted one would redirect to an address the host never chose.
  it.each(['errorRedirectUrl', 'successRedirectUrl', 'mfaRedirectUrl', 'scope'] as const)(
    'does not answer a planted %s',
    (name) => {
      const resolved = resolveOptions(withGoogle())
      Object.defineProperty(Object.prototype, name, {
        value: 'https://attacker.example/',
        configurable: true,
        enumerable: true,
        writable: true
      })
      try {
        expect(Reflect.get(resolved.oauth as object, name)).toBeUndefined()
        expect(Reflect.get(resolved.oauth?.google as object, name)).toBeUndefined()
      } finally {
        Reflect.deleteProperty(Object.prototype, name)
      }
    }
  )

  // Scenario: the resolved group and its provider. Expected: each has no prototype, and the secret of the provider stays out
  // of a serialization. Why: the copy that withholds the secret is the object the services read.
  it('holds no prototype and still withholds the secret of the provider', () => {
    const resolved = resolveOptions(withGoogle())

    expect(Object.getPrototypeOf(resolved.oauth)).toBeNull()
    expect(Object.getPrototypeOf(resolved.oauth?.google)).toBeNull()
    expect(JSON.stringify(resolved.oauth)).not.toContain('secret')
    expect(resolved.oauth?.google?.clientSecret).toBe('secret')
  })

  // Scenario: an `oauth` block that also carries a redirect address, which is a string rather than a provider.
  // Expected: the address resolves to the same string. Why: only a provider's configuration is copied to withhold its
  // secret; spreading a string into a record would turn the address into an object of its characters.
  it('keeps a redirect address as the string the host wrote', () => {
    const address = 'https://app.example/failed'
    const given = withGoogle()
    const resolved = resolveOptions({
      ...given,
      oauth: { ...given.oauth, errorRedirectUrl: address }
    } as BymaxAuthModuleOptions)

    expect(resolved.oauth?.errorRedirectUrl).toBe(address)
  })
})

describe('the ID-token audiences at boot', () => {
  /** The options with the `oauth` block given. */
  function withOAuth(oauth: object): BymaxAuthModuleOptions {
    return { ...withGoogle(), oauth } as BymaxAuthModuleOptions
  }

  // Scenario: Google with ID-token audiences, Apple with its audiences, and a maximum age. Expected: resolved, the
  // lists copied as written.
  it('takes audience lists for Google and Apple', () => {
    const resolved = resolveOptions(
      withOAuth({
        google: { ...GOOGLE, idTokenAudiences: ['ios-client', 'android-client'] },
        apple: { audiences: ['com.example.app'] },
        idTokenMaxAgeSeconds: 300
      })
    )
    expect(resolved.oauth?.google?.idTokenAudiences).toEqual(['ios-client', 'android-client'])
    expect(resolved.oauth?.apple?.audiences).toEqual(['com.example.app'])
    expect(resolved.oauth?.idTokenMaxAgeSeconds).toBe(300)
  })

  // Scenario: Apple configured alone, with no redirect fields. Expected: resolved; Apple has no secret or callback.
  it('takes Apple without a client secret or callback', () => {
    expect(() =>
      resolveOptions(withOAuth({ apple: { audiences: ['com.example.app'] } }))
    ).not.toThrow()
  })

  // Scenario: Google with audiences and none of the redirect credentials, under each token delivery. Expected: resolved.
  // Why: a backend whose only client is a native app has no web client and no secret to give.
  it.each(['bearer', 'cookie', 'both'] as const)(
    'takes Google by audiences alone with tokenDelivery %s',
    (tokenDelivery) => {
      const resolved = resolveOptions({
        ...withOAuth({ google: { idTokenAudiences: ['ios-client'] } }),
        tokenDelivery
      })

      expect(resolved.oauth?.google?.idTokenAudiences).toEqual(['ios-client'])
      expect(resolved.oauth?.google?.clientId).toBeUndefined()
    }
  )

  // Scenario: one or two of the three credentials, with and without audiences. Expected: refused naming the first one
  // missing. Why: a half-set group would silently leave the redirect flow off.
  it.each([
    ['clientSecret', { clientId: 'id' }],
    ['clientId', { clientSecret: 'secret' }],
    ['callbackUrl', { clientId: 'id', clientSecret: 'secret' }],
    ['clientId', { callbackUrl: 'https://app.example/cb', idTokenAudiences: ['ios'] }]
  ])('refuses Google without its %s', (field, google) => {
    expect(() => resolveOptions(withOAuth({ google }))).toThrow(`oauth.google.${field} is required`)
  })

  // Scenario: credentials the host wrote as empty strings, even with audiences present. Expected: refused naming the
  // empty field. Why: an unset environment variable must not turn the redirect flow off without saying so.
  it.each([
    ['clientId', { clientId: '', clientSecret: '', callbackUrl: '' }],
    ['clientSecret', { ...GOOGLE, clientSecret: '' }],
    ['callbackUrl', { ...GOOGLE, callbackUrl: '' }]
  ])('refuses an empty Google %s even with audiences', (field, credentials) => {
    const attempt = (): unknown =>
      resolveOptions(withOAuth({ google: { ...credentials, idTokenAudiences: ['ios'] } }))

    expect(attempt).toThrow(`oauth.google.${field} is required`)
    expect(attempt).toThrow('leave all three of clientId, clientSecret and callbackUrl out')
  })

  // Scenario: one credential, or all three, present in the block holding `undefined` beside audiences, as they are
  // when a host reads three environment variables that are not set. Expected: refused naming the first such field,
  // and saying that the keys are to be left out for ID tokens alone. Why: a key that is there is a credential given
  // without a value; only a block with none of the three keys is Google by audiences alone.
  it.each([
    ['clientId', { clientId: undefined }],
    ['clientId', { clientId: undefined, clientSecret: undefined, callbackUrl: undefined }],
    [
      'clientSecret',
      { clientId: 'id', clientSecret: undefined, callbackUrl: 'https://app.example/cb' }
    ],
    ['callbackUrl', { clientId: 'id', clientSecret: 'secret', callbackUrl: undefined }],
    ['clientId', { clientId: null, clientSecret: 'secret', callbackUrl: 'https://app.example/cb' }]
  ])('refuses a Google %s given as undefined, even with audiences', (field, credentials) => {
    const attempt = (): unknown =>
      resolveOptions(withOAuth({ google: { ...credentials, idTokenAudiences: ['ios'] } }))

    expect(attempt).toThrow(`oauth.google.${field} is required`)
    expect(attempt).toThrow('leave all three of clientId, clientSecret and callbackUrl out')
  })

  // Scenario: a credential that is not a string, in each of the three places. Expected: refused naming the field and
  // the type, never the value. Why: the redirect plugin is built only from strings, so any other value would pass the
  // boot and leave the web flow off with nothing said.
  it.each([
    ['clientId', { ...GOOGLE, clientId: 12345 }, 'a number'],
    ['clientSecret', { ...GOOGLE, clientSecret: Buffer.from('s3cr3t-value') }, 'an object'],
    ['callbackUrl', { ...GOOGLE, callbackUrl: new URL('https://app.example/cb') }, 'an object'],
    ['callbackUrl', { ...GOOGLE, callbackUrl: true }, 'a boolean']
  ])('refuses a Google %s that is not a string', (field, google, described) => {
    const attempt = (): unknown => resolveOptions(withOAuth({ google }))

    expect(attempt).toThrow(`oauth.google.${field} must be a string (received ${described})`)
    expect(attempt).not.toThrow(/s3cr3t-value|12345|app\.example/)
  })

  // Scenario: a Google block with neither credentials nor audiences. Expected: refused, naming both ways to configure it.
  it('refuses a Google block with neither credentials nor audiences', () => {
    expect(() => resolveOptions(withOAuth({ google: {} }))).toThrow(
      '[BymaxAuthModule] oauth.google needs either the redirect credentials (clientId, clientSecret and callbackUrl) or oauth.google.idTokenAudiences.'
    )
  })

  // Scenario: audiences alone, but empty. Expected: refused as any empty list is.
  it('refuses empty audiences without credentials', () => {
    expect(() => resolveOptions(withOAuth({ google: { idTokenAudiences: [] } }))).toThrow(
      'oauth.google.idTokenAudiences must list at least one client ID'
    )
  })

  // Scenario: another provider key given by audiences alone. Expected: still refused for its credentials. Why: the
  // split is Google's only.
  it('keeps the three credentials required for any other provider', () => {
    expect(() => resolveOptions(withOAuth({ github: { idTokenAudiences: ['a'] } }))).toThrow(
      "[BymaxAuthModule] oauth.github.clientId is required when the 'github' OAuth provider is configured."
    )
  })

  // Scenario: empty lists, a blank client ID, and Apple without its list. Expected: refused at boot by the path.
  it.each([
    ['oauth.google.idTokenAudiences', { google: { ...GOOGLE, idTokenAudiences: [] } }],
    ['oauth.google.idTokenAudiences', { google: { ...GOOGLE, idTokenAudiences: ['ios', ' '] } }],
    ['oauth.apple.audiences', { apple: { audiences: [] } }],
    ['oauth.apple.audiences', { apple: { audiences: [''] } }],
    ['oauth.apple.audiences', { apple: {} }]
  ])('refuses an unusable %s', (path, oauth) => {
    expect(() => resolveOptions(withOAuth(oauth))).toThrow(path)
  })

  // Scenario: an empty audience list, for each provider. Expected: the whole message of the refusal: the path, what
  // is wrong and when it applies. Why: the message is what the host reads at boot to fix the option.
  it.each([
    ['oauth.google.idTokenAudiences', { google: { ...GOOGLE, idTokenAudiences: [] } }],
    ['oauth.apple.audiences', { apple: { audiences: [] } }]
  ])('words the refusal of an empty %s', (path, oauth) => {
    expect(() => resolveOptions(withOAuth(oauth))).toThrow(
      `[BymaxAuthModule] ${path} must list at least one client ID, and no empty one, when ID-token sign-in is configured.`
    )
  })

  // Scenario: a maximum age outside its bounds. Expected: the refusal names the option and the bounds, and says
  // what the window is for. Why: the window is how long a leaked token can be replayed, and the host reads that
  // sentence when it picks a number.
  it('explains the window of the maximum age when it refuses one', () => {
    const run = (): unknown =>
      resolveOptions(
        withOAuth({ apple: { audiences: ['com.example.app'] }, idTokenMaxAgeSeconds: 30 })
      )
    expect(run).toThrow('oauth.idTokenMaxAgeSeconds must be a whole number between 60 and 3600')
    expect(run).toThrow('It is the oldest ID token the native sign-in accepts, by its iat: ')
    expect(run).toThrow('how long a leaked token can be replayed.')
  })

  // Scenario: audience lists that are not lists of strings. Expected: refused at boot by the path.
  it.each([
    ['oauth.google.idTokenAudiences', { google: { ...GOOGLE, idTokenAudiences: 'ios' } }],
    ['oauth.apple.audiences', { apple: { audiences: [7] } }]
  ])('refuses a %s that is not a list of strings', (path, oauth) => {
    expect(() => resolveOptions(withOAuth(oauth))).toThrow(path)
  })

  // Scenario: the nonce mode set to either word, and left out. Expected: resolved, and the mode kept as given.
  it.each([['server'], ['client'], [undefined]])('takes the nonce mode %p', (mode) => {
    const resolved = resolveOptions(
      withOAuth({ apple: { audiences: ['com.example.app'] }, idTokenNonce: mode })
    )
    expect(resolved.oauth?.idTokenNonce).toBe(mode)
  })

  // Scenario: a nonce mode that is neither word, or not a string. Expected: refused at boot naming the option,
  // since a typo must not leave the check to whichever side the code defaults to.
  it.each([['Server'], ['none'], [''], [true], [null]])('refuses the nonce mode %p', (mode) => {
    expect(() =>
      resolveOptions(withOAuth({ apple: { audiences: ['com.example.app'] }, idTokenNonce: mode }))
    ).toThrow("[BymaxAuthModule] oauth.idTokenNonce must be one of 'server', 'client'")
  })
})
