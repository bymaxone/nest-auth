/**
 * @fileoverview Request body of `POST /oauth/:provider/nonce`: the tenant of the native sign-in the nonce is for.
 *
 * @layer DTO
 */

import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator'

import { NO_CONTROL_CHARACTERS } from './no-control-characters'

/** Body of `POST /oauth/:provider/nonce`. */
export class OAuthIdTokenNonceDto {
  /** The tenant of the sign-in the nonce is for, resolved as the sign-in resolves it. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(NO_CONTROL_CHARACTERS, { message: 'tenantId must not contain control characters' })
  tenantId?: string
}
