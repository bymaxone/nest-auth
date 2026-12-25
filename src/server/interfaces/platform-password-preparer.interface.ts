/**
 * @fileoverview The narrow door the optional `admin` subpath turns a platform administrator's plaintext
 * password into a stored hash through.
 *
 * @layer Interface
 */

/**
 * Applies the password policy to a plaintext password and hashes it, for the `admin` subpath's writes
 * on platform accounts. It keeps `PasswordService` internal: nothing here compares, rehashes or reads a
 * stored hash.
 *
 * The plaintext never appears in an error, a log line or an audit event.
 */
export interface IPlatformPasswordPreparer {
  /**
   * @param plain - The plaintext password.
   * @param field - The request field a length failure names in its `details`.
   * @returns The hash to store.
   * @throws {@link AuthException} `VALIDATION` when the password is shorter than the deployment's minimum
   *   and `PASSWORD_COMPROMISED` when the breach corpus knows it.
   */
  prepare(plain: string, field: string): Promise<string>
}
