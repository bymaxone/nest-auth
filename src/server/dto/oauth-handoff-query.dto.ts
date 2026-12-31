import { Matches } from 'class-validator'

/**
 * Query of the handoff route (`GET /oauth/handoff`): the code the central callback minted.
 *
 * A code is 64 lowercase hexadecimal characters; anything else is refused with `auth.validation` before the store
 * is read, so a malformed value never becomes a key.
 *
 * @layer DTO
 */
export class OAuthHandoffQueryDto {
  /** The raw handoff code from the redirect the central callback issued. */
  @Matches(/^[0-9a-f]{64}$/, { message: 'code must be 64 lowercase hexadecimal characters' })
  code!: string
}
