/**
 * @fileoverview Reads who the members of a workspace are, for the member list.
 *
 * @layer Service
 */

import { Inject, Injectable } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS, GUARDED_USER_REPOSITORY } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import type { ResolvedWorkspaceOptions } from '../config/workspace-options'
import type { WorkspaceActor } from '../interfaces/acting-member.interface'
import type { AuthMembership, MembershipPage } from '../interfaces/membership-repository.interface'
import type { IUserRepository, SafeAuthUser } from '../interfaces/user-repository.interface'
import type { WorkspaceRef } from '../interfaces/workspace-repository.interface'
import { PinnedAll, checked, pinned } from '../utils/settle'
import { acceptsWorkspaceRole } from '../utils/workspace-access-decision'
import { readTenantAccounts } from '../utils/workspace-accounts'
import type { MemberWithIdentity } from '../utils/workspace-views'
import { MembershipService } from './membership.service'

/**
 * Adds a name and an address to the rows of a workspace's member list.
 *
 * The accounts are read with the workspace's own tenant, so an id that belongs to another tenant
 * never resolves, and a member whose account no longer exists stays in the page with an empty name
 * and no address: dropping the row would make the page size and the cursor disagree with the
 * repository's.
 *
 * Who sees an address is one rule: the member's own row, a reader who holds
 * `workspaces.permissions.manageMembers`, or every reader when `workspaces.memberEmailVisibility`
 * is `'members'`. Everyone else gets `null`, never a partial mask.
 */
@PinnedAll()
@Injectable()
export class WorkspaceMemberIdentityService {
  private readonly group: ResolvedWorkspaceOptions

  constructor(
    @Inject(MembershipService) private readonly memberships: MembershipService,
    @Inject(GUARDED_USER_REPOSITORY) private readonly users: IUserRepository,
    @Inject(BYMAX_AUTH_OPTIONS) options: ResolvedOptions
  ) {
    if (options.workspaces === undefined) {
      throw new Error('[BymaxAuthModule] WorkspaceMemberIdentityService needs workspaces.enabled.')
    }
    this.group = options.workspaces
  }

  /**
   * Lists a workspace's members with their names and, where the reader may see them, addresses.
   *
   * @param ref - The workspace.
   * @param viewer - The reader, as the guard resolved them.
   * @param page - The cursor and size.
   * @returns One page of members, in the order the repository returned them.
   */
  async listMembers(
    ref: WorkspaceRef,
    viewer: WorkspaceActor,
    page: { cursor?: string; limit?: number } = {}
  ): Promise<MembershipPage<MemberWithIdentity>> {
    const listed = await pinned(this.memberships.listMembers(ref, page))
    const accounts = await pinned(
      readTenantAccounts(
        this.users,
        ref.tenantId,
        listed.items.map((member) => member.userId)
      )
    )
    const mayReadAll = this.mayReadEveryAddress(viewer)
    return checked({
      items: listed.items.map((member) => this.identify(member, accounts, mayReadAll, viewer)),
      nextCursor: listed.nextCursor
    })
  }

  private identify(
    member: AuthMembership,
    accounts: ReadonlyMap<string, SafeAuthUser>,
    mayReadAll: boolean,
    viewer: WorkspaceActor
  ): MemberWithIdentity {
    const account = accounts.get(member.userId)
    if (account === undefined) return { member, name: '', email: null }
    const visible = mayReadAll || member.userId === viewer.userId
    return { member, name: account.name, email: visible ? account.email : null }
  }

  private mayReadEveryAddress(viewer: WorkspaceActor): boolean {
    return (
      this.group.memberEmailVisibility === 'members' ||
      acceptsWorkspaceRole(
        this.group.permissions.manageMembers,
        viewer.role,
        this.group.roles.hierarchy
      )
    )
  }
}
