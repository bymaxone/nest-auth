/**
 * @fileoverview Request body of the native sign-in, `POST /oauth/:provider/token`: the ID token a provider's SDK
 * handed the app, the raw nonce the app generated for it, the display name the provider gave the app, and the
 * tenant.
 *
 * Every field is bounded before it reaches the verifier: the token is parsed and its signature checked, so an
 * unbounded string would cost work before it could be refused.
 *
 * @layer DTO
 */

import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator'

import { NO_CONTROL_CHARACTERS } from './no-control-characters'

/** Body of `POST /oauth/:provider/token`. */
export class OAuthIdTokenDto {
  /** The provider's ID token, a compact JWS. A provider's token is a few kilobytes; 8192 bounds it. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(8192)
  idToken!: string

  /**
   * The raw nonce the app generated for this sign-in. Apple requires it: the token carries its SHA-256. Google
   * checks it against the token's `nonce` when it is sent.
   */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  nonce?: string

  /**
   * The display name the provider gave the app. Apple hands it to the app on the first sign-in only and never
   * puts it in the token; it names a created account and nothing else.
   */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(NO_CONTROL_CHARACTERS, { message: 'name must not contain control characters' })
  name?: string

  /** The tenant of the sign-in, resolved as password login resolves it. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(NO_CONTROL_CHARACTERS, { message: 'tenantId must not contain control characters' })
  tenantId?: string
}
