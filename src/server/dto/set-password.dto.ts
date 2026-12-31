/**
 * @fileoverview The request body of the set-password route and the password rules it enforces.
 *
 * @layer DTO
 */

import { IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'

/**
 * Data Transfer Object for storing the first password of an already-authenticated account.
 *
 * Submitted to `POST {prefix}/password/set`. It has no current password because the account has
 * none: the proof is a recent real sign-in of the caller's own session, which the service checks.
 *
 * @layer DTO
 */
export class SetPasswordDto {
  /**
   * New plaintext password chosen by the user.
   *
   * The 8-character floor is STRUCTURAL, the same as `ChangePasswordDto.newPassword`: it is what a
   * decorator can express before any configuration exists. The deployment's policy floor
   * (`password.minLength`) is enforced by `PasswordService` and answers the same `auth.validation`
   * code. Hashed immediately by the service layer, never persisted in plaintext.
   */
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string

  /**
   * The caller's own refresh token, so the device making the change stays signed in.
   *
   * Declared for the same reason as `ChangePasswordDto.refreshToken`: under bearer delivery it
   * arrives in the body, and the controller pipe refuses an undeclared property. Optional, because
   * under cookie delivery the credential arrives in the cookie.
   */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  refreshToken?: string
}
