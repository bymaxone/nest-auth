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

/** Names a credential, a factor's secret or a session's secret, in the spellings the library and its hosts use. */
type SecretKey =
  | 'passwordHash'
  | 'password'
  | 'mfaSecret'
  | 'mfaRecoveryCodes'
  | 'recoveryCodes'
  | 'sessionHash'
  | 'refreshToken'
  | 'refreshTokenHash'
  | 'tokenHash'
  | 'accessToken'

/** Every key a type reaches through arrays, objects and unions, as a union of names. */
type DeepKeys<T> = T extends readonly (infer Item)[]
  ? DeepKeys<Item>
  : T extends object
    ? { [K in keyof T & string]: K | DeepKeys<T[K]> }[keyof T & string]
    : never

/** `true` when no secret-named key appears anywhere in `T`. */
type CarriesNoSecret<T> = [Extract<DeepKeys<T>, SecretKey>] extends [never] ? true : false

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
  // Scenario: the check is applied to a type that does carry a secret. Expected: it reports `false`, so the
  // assertions above are able to fail.
  it('detects a secret-named key when one is present', () => {
    const detected: CarriesNoSecret<{ items: { passwordHash: string }[] }> = false

    expect(detected).toBe(false)
  })

  // Scenario: the compile-time assertions above hold. Expected: the file compiled, so the list is complete.
  it('compiles with no secret in any result type', () => {
    const compiled: NoSecretInAnyResult extends readonly true[] ? true : false = true

    expect(compiled).toBe(true)
  })
})
