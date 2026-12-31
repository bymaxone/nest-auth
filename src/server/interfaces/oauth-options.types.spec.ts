/**
 * @fileoverview The two forms of `oauth.google` at compile time: the redirect credentials all together, or the
 * audiences alone. A partial set of credentials, an empty group and a scope without credentials do not compile.
 *
 * @layer Test
 */

import type { OAuthOptions } from './oauth-options.interface'

type Google = NonNullable<OAuthOptions['google']>

const REDIRECT = { clientId: 'id', clientSecret: 'secret', callbackUrl: 'https://app.example/cb' }

describe('the oauth.google options type', () => {
  // Scenario: each accepted form, assigned to the type. Expected: it compiles; the test body only has to run.
  it('accepts the three credentials, with or without audiences or a scope, and audiences alone', () => {
    const forms: Google[] = [
      REDIRECT,
      { ...REDIRECT, idTokenAudiences: ['ios'] },
      { ...REDIRECT, scope: ['openid'] },
      { idTokenAudiences: ['ios'] }
    ]

    expect(forms).toHaveLength(4)
  })

  // Scenario: each refused form and one accepted form, tested against the type with a conditional type. Expected:
  // the tuple annotation compiles only while every refused form does not fit and the accepted one does; a form that
  // starts to fit turns its `false` into a type error, so the check needs no suppression comment.
  it('refuses a partial set of credentials, an empty group and a scope without credentials', () => {
    type Fits<T> = [T] extends [Google] ? true : false
    const fit: [
      Fits<{ clientId: string }>,
      Fits<{ clientSecret: string }>,
      Fits<{ callbackUrl: string }>,
      Fits<{ clientId: string; clientSecret: string }>,
      Fits<{ clientId: string; callbackUrl: string }>,
      Fits<{ clientSecret: string; callbackUrl: string }>,
      Fits<{ callbackUrl: string; idTokenAudiences: string[] }>,
      Fits<object>,
      Fits<{ idTokenAudiences: string[]; scope: string[] }>,
      Fits<{ idTokenAudiences: string[] }>
    ] = [false, false, false, false, false, false, false, false, false, true]

    expect(fit).toStrictEqual([false, false, false, false, false, false, false, false, false, true])
  })
})
