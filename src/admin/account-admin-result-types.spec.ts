/**
 * @fileoverview Fixes at the type level that no result of the account surface can carry a credential or a
 * session's secret: a field of that kind added to a result type stops this file compiling.
 *
 * @layer Test
 */

import type {
  AdminMembershipView,
  AdminOwnedWorkspaceView,
  AdminSessionView,
  AdminUserDetail,
  AdminUserPage,
  AdminUserSummary,
  ReverificationResult
} from './account-admin.types'

/** Fragments that mark a key as a credential, a factor's secret or a session's secret, whatever its spelling. */
type SecretFragment = 'password' | 'secret' | 'token' | 'hash' | 'recovery' | 'credential' | 'otp'

/** A key whose lower-cased name contains a secret fragment. */
type IsSecretKey<K extends string> =
  Lowercase<K> extends `${string}${SecretFragment}${string}` ? K : never

/** Every key a type reaches through arrays, objects and unions, as a union of names. */
type DeepKeys<T> = T extends readonly (infer Item)[]
  ? DeepKeys<Item>
  : T extends object
    ? { [K in keyof T & string]: K | DeepKeys<T[K]> }[keyof T & string]
    : never

/** `true` when no secret-named key appears anywhere in `T`. */
type CarriesNoSecret<T> = [IsSecretKey<DeepKeys<T>>] extends [never] ? true : false

/** Fails to compile unless `T` is `true`. */
type Expect<T extends true> = T

export type NoSecretInAnyResult = [
  Expect<CarriesNoSecret<AdminUserSummary>>,
  Expect<CarriesNoSecret<AdminUserDetail>>,
  Expect<CarriesNoSecret<AdminUserPage>>,
  Expect<CarriesNoSecret<ReverificationResult>>,
  Expect<CarriesNoSecret<AdminSessionView>>,
  Expect<CarriesNoSecret<AdminMembershipView>>,
  Expect<CarriesNoSecret<AdminOwnedWorkspaceView>>
]

describe('the results of the account surface', () => {
  // Scenario: the check is applied to types that carry a secret under different spellings. Expected: it reports
  // `false` for each, so the assertions above are able to fail and do not depend on one list of names.
  it.each([
    ['passwordHash', false as CarriesNoSecret<{ items: { passwordHash: string }[] }>],
    ['secret', false as CarriesNoSecret<{ secret: string }>],
    ['sessionToken', false as CarriesNoSecret<{ nested: { sessionToken: string } }>],
    ['MfaRecoveryCodes', false as CarriesNoSecret<{ MfaRecoveryCodes: string[] }>]
  ])('detects a secret-named key when one is present: %s', (_key, detected) => {
    expect(detected).toBe(false)
  })

  // Scenario: the compile-time assertions above hold. Expected: the file compiled, so the list is complete.
  it('compiles with no secret in any result type', () => {
    const compiled: NoSecretInAnyResult extends readonly true[] ? true : false = true

    expect(compiled).toBe(true)
  })
})
