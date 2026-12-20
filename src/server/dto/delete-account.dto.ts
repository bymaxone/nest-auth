/**
 * @fileoverview The body of `POST /account/delete`: the caller's proof of who they are.
 *
 * @layer DTO
 */

import 'reflect-metadata'

import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested
} from 'class-validator'

import { NO_CONTROL_CHARACTERS } from './no-control-characters'

/** How many workspaces one deletion request may resolve: the most the status read ever lists. */
export const MAX_WORKSPACE_RESOLUTIONS = 100

/** What the account does with a workspace it solely owns before it is deleted. */
export const WORKSPACE_RESOLUTION_ACTIONS = ['transfer', 'delete'] as const

/**
 * What to do with one workspace the account solely owns.
 *
 * Only shapes are checked here: that the workspace is one the account solely owns, that the
 * receiver is an active member of it and that the caller may delete it are decided by the service.
 */
export class WorkspaceResolutionDto {
  /** The workspace, 1 to 128 characters with no control character. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(NO_CONTROL_CHARACTERS, { message: 'workspaceId must not contain control characters' })
  workspaceId!: string

  /** `transfer` hands the workspace to `toUserId`; `delete` schedules it for deletion. */
  @IsIn(WORKSPACE_RESOLUTION_ACTIONS)
  action!: (typeof WORKSPACE_RESOLUTION_ACTIONS)[number]

  /** The member who becomes an owner, with `transfer` only; 1 to 128 characters, no control character. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(NO_CONTROL_CHARACTERS, { message: 'toUserId must not contain control characters' })
  toUserId?: string
}

/**
 * Re-proves the caller before their account is deleted.
 *
 * The account is never named here — it comes from the caller's own token. The password travels in
 * a POST body, never on a DELETE: RFC 9110 gives a DELETE body no defined semantics, so an
 * intermediary may drop it.
 */
export class DeleteAccountDto {
  /**
   * The account's current password.
   *
   * Bounded at 128 to match the hasher's input limit, so the field cannot be used to make someone
   * else pay for a key derivation. Optional because an account with no password (OAuth only)
   * proves itself by a recent sign-in and has none to send; for an account that has one, an absent
   * password is refused as a wrong one.
   */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password?: string

  /**
   * What to do with each workspace the account solely owns, at most {@link MAX_WORKSPACE_RESOLUTIONS}.
   *
   * Absent, the deletion is refused with `auth.last_owner` while any such workspace exists. A
   * workspace that no longer blocks (already handed over, scheduled or deleted) is skipped, so the
   * same body can be sent again after a partial failure.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_WORKSPACE_RESOLUTIONS)
  @ValidateNested({ each: true })
  @Type(() => WorkspaceResolutionDto)
  workspaces?: WorkspaceResolutionDto[]
}
