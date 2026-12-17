/**
 * @fileoverview The request body that changes the caller's own display name.
 *
 * @layer DTO
 */

import { IsString, MaxLength, MinLength } from 'class-validator'

/**
 * Data Transfer Object for changing the caller's own display name.
 *
 * Validated via NestJS `ValidationPipe` before reaching the service layer.
 *
 * @remarks
 * The account is never named here — it comes from the caller's own claims. A body that could name
 * a user id would let any session edit any profile.
 *
 * The name is stored as given and is plain text; whatever renders it must escape it.
 *
 * @layer DTO
 */
export class UpdateProfileDto {
  /**
   * The new display name. Bounded exactly as `RegisterDto.name` is: at least 2 characters, so a
   * single-character placeholder is refused, and at most 128, so an unbounded string cannot
   * inflate a column or a log line.
   */
  @IsString()
  @MinLength(2)
  @MaxLength(128)
  name!: string
}
