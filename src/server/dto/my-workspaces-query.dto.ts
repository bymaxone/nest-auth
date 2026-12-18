/**
 * @fileoverview Query parameters of `GET /workspaces`.
 *
 * @layer DTO
 */

import { IsOptional, Matches } from 'class-validator'

import { WorkspacePageQueryDto } from './workspace-page-query.dto'

/**
 * The page of the caller's own workspaces, and whether each workspace also carries its member
 * count.
 */
export class MyWorkspacesQueryDto extends WorkspacePageQueryDto {
  /**
   * Set to `memberCount` to add the number of active members to each workspace of the page. Costs
   * one count per row, so it is off unless asked for. Any other value is refused.
   */
  @IsOptional()
  @Matches(/^memberCount$/)
  include?: 'memberCount'
}
