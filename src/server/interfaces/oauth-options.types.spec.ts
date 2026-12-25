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

  // Scenario: one or two credentials, an empty group and a scope without credentials. Expected: each line below
  // fails to compile, which `@ts-expect-error` turns into a failing build if one ever compiles.
  it('refuses a partial set of credentials, an empty group and a scope without credentials', () => {
    const refused: unknown[] = [
      // @ts-expect-error — one credential
      { clientId: 'id' } satisfies Google,
      // @ts-expect-error — two credentials
      { clientId: 'id', clientSecret: 'secret' } satisfies Google,
      // @ts-expect-error — one credential beside audiences
      { callbackUrl: 'https://app.example/cb', idTokenAudiences: ['ios'] } satisfies Google,
      // @ts-expect-error — neither credentials nor audiences
      {} satisfies Google,
      // @ts-expect-error — a scope without credentials
      { idTokenAudiences: ['ios'], scope: ['openid'] } satisfies Google
    ]

    expect(refused).toHaveLength(5)
  })
})
