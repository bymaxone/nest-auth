/**
 * @fileoverview The query of the workspace audit read: a window, filters, and the page.
 *
 * @layer DTO
 */

import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator'

import { NO_CONTROL_CHARACTERS } from './no-control-characters'
import { WorkspacePageQueryDto } from './workspace-page-query.dto'

/** An ISO-8601 instant with a date, a time to the second and an offset: `2026-12-01T00:00:00Z`. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/

/** Event types separated by commas, as the audit types are spelled: `member.invited,member.left`. */
const EVENT_TYPE_LIST = /^[a-z_]+(?:\.[a-z_]+)*(?:,[a-z_]+(?:\.[a-z_]+)*)*$/

/**
 * Query parameters of `GET /workspaces/:workspaceId/audit`: the page parameters of the other
 * workspace lists plus the window and the filters.
 *
 * The workspace always comes from the guarded route. The window is bounded by the service (a
 * default of 30 days, at most 90), so nothing here lets a request ask for the whole table.
 *
 * @layer DTO
 */
export class WorkspaceAuditQueryDto extends WorkspacePageQueryDto {
  /** Inclusive lower bound of the window, an ISO-8601 instant. Default: 30 days before `to`. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(ISO_INSTANT, {
    message: 'from must be an ISO-8601 instant such as 2026-12-01T00:00:00Z'
  })
  from?: string

  /** Exclusive upper bound of the window, an ISO-8601 instant. Default: now. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(ISO_INSTANT, { message: 'to must be an ISO-8601 instant such as 2026-12-01T00:00:00Z' })
  to?: string

  /** Only events of these types, separated by commas. The service refuses a type no trail holds. */
  @IsOptional()
  @IsString()
  @MaxLength(512)
  @Matches(EVENT_TYPE_LIST, { message: 'types must be event types separated by commas' })
  types?: string

  /** Only events this user made, 1 to 128 characters with no control character. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(NO_CONTROL_CHARACTERS, { message: 'actorUserId must not contain control characters' })
  actorUserId?: string

  /** Only events about this member, 1 to 128 characters with no control character. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(NO_CONTROL_CHARACTERS, { message: 'subjectUserId must not contain control characters' })
  subjectUserId?: string
}
