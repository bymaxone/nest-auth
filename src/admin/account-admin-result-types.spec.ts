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
import type { PlatformAdministratorPage, PlatformAdministratorView } from './platform-admin.types'

/** Fragments that mark a key as a credential, a factor's secret or a session's secret, whatever its spelling. */
type SecretFragment = 'password' | 'secret' | 'token' | 'hash' | 'recovery' | 'credential' | 'otp'

/** Each key of a union of names whose lower-cased name contains a secret fragment. */
type IsSecretKey<K extends string> = K extends unknown
  ? Lowercase<K> extends `${string}${SecretFragment}${string}`
    ? K
    : never
  : never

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

/** Fails to compile unless `T` is `false`. */
type ExpectFalse<T extends false> = T

/** One assertion per result type of the account surface; each stops compiling when a secret-named key appears. */
export type NoSecretInAnyResult = [
  Expect<CarriesNoSecret<AdminUserSummary>>,
  Expect<CarriesNoSecret<AdminUserDetail>>,
  Expect<CarriesNoSecret<AdminUserPage>>,
  Expect<CarriesNoSecret<ReverificationResult>>,
  Expect<CarriesNoSecret<AdminSessionView>>,
  Expect<CarriesNoSecret<AdminMembershipView>>,
  Expect<CarriesNoSecret<AdminOwnedWorkspaceView>>,
  Expect<CarriesNoSecret<PlatformAdministratorView>>,
  Expect<CarriesNoSecret<PlatformAdministratorPage>>
]

/** Types that carry a secret under different spellings and shapes; each must be reported as carrying one. */
export type SecretIsDetected = [
  ExpectFalse<CarriesNoSecret<{ items: { passwordHash: string }[] }>>,
  ExpectFalse<CarriesNoSecret<{ secret: string }>>,
  ExpectFalse<CarriesNoSecret<{ nested: { sessionToken: string } }>>,
  ExpectFalse<CarriesNoSecret<{ MfaRecoveryCodes: string[] }>>,
  ExpectFalse<
    CarriesNoSecret<{ id: string; name: string; passwordHash: string; mfaSecret: string }>
  >,
  ExpectFalse<CarriesNoSecret<{ id: string; refreshToken?: string }>>,
  ExpectFalse<CarriesNoSecret<{ id: string } | { id: string; otpCode: string }>>,
  ExpectFalse<CarriesNoSecret<{ rows: { id: string; apiCredential: string }[] }>>,
  ExpectFalse<CarriesNoSecret<{ rows: readonly [{ id: string; mfaSecret: string }] }>>,
  ExpectFalse<CarriesNoSecret<{ id: string } & { sessionHash: string }>>,
  Expect<CarriesNoSecret<{ id: string; rows: { email: string; status: string }[] }>>
]

describe('the results of the account surface', () => {
  // Scenario: the check is applied to types that carry a secret, or none, in many shapes. Expected: the
  // assertions above compiled, so each secret is reported and plain keys are not refused.
  it('reports a secret-named key wherever it sits and accepts plain keys', () => {
    const compiled: SecretIsDetected extends readonly boolean[] ? true : false = true

    expect(compiled).toBe(true)
  })

  // Scenario: the compile-time assertions above hold. Expected: the file compiled, so the list is complete.
  it('compiles with no secret in any result type', () => {
    const compiled: NoSecretInAnyResult extends readonly true[] ? true : false = true

    expect(compiled).toBe(true)
  })
})
