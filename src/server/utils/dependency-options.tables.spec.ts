/**
 * @fileoverview The exact contents of the list of `jsonwebtoken` signing options that no shadow can
 * hold. Other specs spread the list into what they expect, so they follow whatever it says.
 *
 * @layer Test
 */

import { JWT_SIGN_UNSHADOWABLE } from './dependency-options'

describe('the signing options that cannot be shadowed', () => {
  // A name left out is one a signature no longer refuses to be signed under.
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
