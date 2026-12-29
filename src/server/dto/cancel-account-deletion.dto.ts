/**
 * @fileoverview The body of `POST /account/delete/cancel`: who is cancelling and the proof of it.
 *
 * @layer DTO
 */

import 'reflect-metadata'

import { Transform } from 'class-transformer'
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength
} from 'class-validator'

import { NO_CONTROL_CHARACTERS } from './no-control-characters'

/** A 6-digit TOTP code, or a recovery code of six hyphen-separated groups of four hex digits. */
const MFA_CODE_FORMAT =
  /^(\d{6}|[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4})$/

/**
 * Cancels a scheduled account deletion.
 *
 * The route is public: a scheduled account is refused every session, so the caller names the
 * account by e-mail and proves it with the password, and with a second-factor code when the
 * account has MFA. The shapes mirror the sign-in body, so one client form serves both.
 */
export class CancelAccountDeletionDto {
  /**
   * The account's e-mail, trimmed and lower-cased before it reaches the service, so the lockout
   * bucket is the one the case-insensitive lookup resolves, as at sign-in.
   */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value
  )
  @IsEmail()
  @MaxLength(255)
  email!: string

  /**
   * The account's current password. `@MinLength(1)` is the only floor, for the reason the sign-in
   * body gives: a policy minimum here would be a timing oracle before the hash runs.
   */
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string

  /** The tenant the account belongs to, 1 to 128 characters with no control character. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(NO_CONTROL_CHARACTERS, { message: 'tenantId must not contain control characters' })
  tenantId?: string

  /**
   * The second factor, required when the account has MFA: a 6-digit TOTP code or a recovery code
   * in `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX` format. Whether it is required is decided by the service,
   * which knows the account; an absent code is refused there, not here.
   */
  @IsOptional()
  @IsString()
  @MaxLength(29)
  @Matches(MFA_CODE_FORMAT, {
    message:
      'mfaCode must be a 6-digit TOTP code or a recovery code in XXXX-XXXX-XXXX-XXXX-XXXX-XXXX format'
  })
  mfaCode?: string
}
