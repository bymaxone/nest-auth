/**
 * @fileoverview The exact contents of the list of `jsonwebtoken` signing options that no shadow can
 * hold. No production code reads the list: a signature is refused by the check of `Object.prototype`,
 * whichever name was planted. The sinks spec spreads the list into the option names it expects.
 *
 * @layer Test
 */

import { JWT_SIGN_UNSHADOWABLE } from './dependency-options'

describe('the signing options that cannot be shadowed', () => {
  // The list is the record of the signing options that have no neutral value.
  it('holds exactly the six options the schema refuses as undefined', () => {
    expect(JWT_SIGN_UNSHADOWABLE).toStrictEqual([
      'keyid',
      'notBefore',
      'jwtid',
      'subject',
      'issuer',
      'audience'
    ])
  })
})
