/**
 * @fileoverview Part 3 of 3 of the exact failure messages of the kit's assertions: each row names a
 * case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { MessageRow } from './message-rows'

export const messageRows3: readonly MessageRow[] = [
  {
    name: 'm.transfer.target-not-active-member',
    at: { call: 3, kind: 'null' },
    message: 'nor can a suspended member: expected "target_not_member", got null'
  },
  {
    name: 'm.transfer.target-not-active-member',
    at: { call: 4, kind: 'null' },
    message: 'the suspended member keeps the role: expected "MEMBER", got null'
  },
  {
    name: 'm.transfer.target-not-active-member',
    at: { call: 5, kind: 'null' },
    message: 'the owner keeps the role: expected "OWNER", got null'
  },
  {
    name: 'm.removeAll.every-status-and-workspace',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.removeAll.every-status-and-workspace',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.removeAll.every-status-and-workspace',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.removeAll.every-status-and-workspace',
    at: { call: 2, kind: 'null' },
    message:
      'the arranged workspace is in the status the case needs: expected "active", got undefined'
  },
  {
    name: 'm.removeAll.every-status-and-workspace',
    at: { call: 5, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'm.removeAll.every-status-and-workspace',
    at: { call: 5, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'm.removeAll.every-status-and-workspace',
    at: { call: 17, kind: 'text' },
    message:
      'every membership is reported as removed: expected ["<id>","<id>","<id>","<id>","<id>"], got []'
  },
  {
    name: 'm.removeAll.every-status-and-workspace',
    at: { call: 18, kind: 'text' },
    message: 'each membership is gone: expected null, got "perturbed"'
  },
  {
    name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing',
    at: { call: 3, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing',
    at: { call: 3, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing',
    at: { call: 5, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing',
    at: { call: 5, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing',
    at: { call: 6, kind: 'text' },
    message:
      'the blocking workspaces are named, a suspended one among them: expected ["<id>","<id>","<id>"], got []'
  },
  {
    name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing',
    at: { call: 7, kind: 'null' },
    message: 'the first ownership is kept: expected "OWNER", got null'
  },
  {
    name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing',
    at: { call: 8, kind: 'null' },
    message: 'and the membership that did not block: expected "MEMBER", got null'
  },
  {
    name: 'm.removeAll.pending-deletion-does-not-block',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.removeAll.pending-deletion-does-not-block',
    at: { call: 1, kind: 'null' },
    message: 'the arranged workspace is owned by them: expected "OWNER", got null'
  },
  {
    name: 'm.removeAll.pending-deletion-does-not-block',
    at: { call: 2, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'm.removeAll.pending-deletion-does-not-block',
    at: { call: 2, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'm.removeAll.pending-deletion-does-not-block',
    at: { call: 3, kind: 'null' },
    message:
      'the arranged workspace is in the status the case needs: expected "pending_deletion", got undefined'
  },
  {
    name: 'm.removeAll.pending-deletion-does-not-block',
    at: { call: 8, kind: 'text' },
    message:
      'a workspace that cannot be finalized early does not block: expected "ok", got undefined'
  },
  {
    name: 'm.removeAll.pending-deletion-does-not-block',
    at: { call: 9, kind: 'text' },
    message: 'the membership in it is removed: expected null, got "perturbed"'
  },
  {
    name: 'm.removeAll.pending-deletion-does-not-block',
    at: { call: 10, kind: 'text' },
    message: 'so is the one in a deleted workspace: expected null, got "perturbed"'
  },
  {
    name: 'm.removeAll.stays-in-tenant',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.removeAll.stays-in-tenant',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.removeAll.stays-in-tenant',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.removeAll.stays-in-tenant',
    at: { call: 4, kind: 'text' },
    message: 'only the memberships of the tenant are removed: expected 1, got false'
  },
  {
    name: 'm.removeAll.stays-in-tenant',
    at: { call: 5, kind: 'null' },
    message: 'another tenant is untouched: expected "MEMBER", got null'
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 2, kind: 'null' },
    message: 'the arranged workspace is owned by them: expected "OWNER", got null'
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 3, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 3, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 4, kind: 'null' },
    message:
      'the arranged workspace is in the status the case needs: expected "pending_deletion", got undefined'
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 14, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 14, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 15, kind: 'null' },
    message:
      'active, pending and suspended workspaces count, a deleted one and a plain membership do not: expected 3, got null'
  },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    at: { call: 18, kind: 'null' },
    message: 'a suspended ownership does not count: expected 3, got null'
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 2, kind: 'null' },
    message: 'the arranged workspace is owned by them: expected "OWNER", got null'
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 3, kind: 'null' },
    message:
      'the arranged workspace is in the status the case needs: expected "active", got undefined'
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 4, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 4, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 7, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 7, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 21, kind: 'field:items:empty' },
    message:
      'the sole ownerships of live workspaces, whatever their order: expected ["<id>","<id>","<id>","<id>"], got []'
  },
  {
    name: 'm.listSoleOwned.excludes-co-owned-and-deleted',
    at: { call: 22, kind: 'field:items:empty' },
    message:
      'a status named in excludeStatuses is left out of the list: expected ["<id>","<id>","<id>"], got []'
  },
  {
    name: 'm.listSoleOwned.order-and-pages',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listSoleOwned.order-and-pages',
    at: { call: 1, kind: 'null' },
    message: 'the arranged workspace is owned by them: expected "OWNER", got null'
  },
  {
    name: 'm.listSoleOwned.order-and-pages',
    at: { call: 2, kind: 'null' },
    message:
      'the arranged workspace is in the status the case needs: expected "active", got undefined'
  },
  {
    name: 'm.listSoleOwned.order-and-pages',
    at: { call: 9, kind: 'field:items:text' },
    message:
      'rows come in creation order: expected ["<id>","<id>","<id>"], got [null,null,null,null,null,null,null,null,null]'
  },
  {
    name: 'm.listSoleOwned.order-and-pages',
    at: { call: 10, kind: 'field:items:text' },
    message:
      'pages of two cover the list once: expected [["<id>","<id>","<id>"],2], got [[null,null,null,null,null,null,null,null,null,"<id>"],2]'
  },
  {
    name: 'm.listSoleOwned.bad-cursor-restarts',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listSoleOwned.bad-cursor-restarts',
    at: { call: 4, kind: 'field:nextCursor:null' },
    message: 'the other member has a second page'
  },
  {
    name: 'm.listSoleOwned.bad-cursor-restarts',
    at: { call: 5, kind: 'field:items:empty' },
    message: 'listSoleOwned: the list has a first page: expected 1, got 0'
  },
  {
    name: 'm.listSoleOwned.bad-cursor-restarts',
    at: { call: 6, kind: 'field:items:empty' },
    message:
      'listSoleOwned: a cursor it did not issue restarts from the first page: expected ["<id>"], got []'
  },
  {
    name: 'm.listSoleOwned.cursor-bound-to-exclusion',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listSoleOwned.cursor-bound-to-exclusion',
    at: { call: 10, kind: 'field:nextCursor:null' },
    message: 'the list has a second page'
  },
  {
    name: 'm.listSoleOwned.cursor-bound-to-exclusion',
    at: { call: 11, kind: 'field:items:empty' },
    message:
      'a cursor issued under another exclusion restarts from the first page: expected ["<id>"], got []'
  },
  {
    name: 'm.listSoleOwned.cursor-bound-to-exclusion',
    at: { call: 12, kind: 'field:items:empty' },
    message: 'a cursor issued under the same exclusion resumes the list: expected ["<id>"], got []'
  },
  {
    name: 'm.cursors.another-list-restarts',
    at: { call: 6, kind: 'field:nextCursor:null' },
    message: 'the member has a second page'
  },
  {
    name: 'm.cursors.another-list-restarts',
    at: { call: 8, kind: 'field:items:empty' },
    message: 'a cursor issued for another list: the list has a first page: expected 1, got 0'
  },
  {
    name: 'm.cursors.another-list-restarts',
    at: { call: 9, kind: 'field:items:empty' },
    message:
      'a cursor issued for another list: a cursor it did not issue restarts from the first page: expected ["<id>"], got []'
  },
  {
    name: 'm.lastActive.round-trip',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.lastActive.round-trip',
    at: { call: 1, kind: 'null' },
    message: 'the arranged workspace is owned by them: expected "OWNER", got null'
  },
  {
    name: 'm.lastActive.round-trip',
    at: { call: 2, kind: 'null' },
    message:
      'the arranged workspace is in the status the case needs: expected "active", got undefined'
  },
  {
    name: 'm.lastActive.round-trip',
    at: { call: 6, kind: 'text' },
    message: 'none is recorded at first: expected null, got "perturbed"'
  },
  {
    name: 'm.lastActive.round-trip',
    at: { call: 8, kind: 'null' },
    message: 'the recorded workspace is returned: expected "<id>", got null'
  },
  {
    name: 'm.lastActive.round-trip',
    at: { call: 10, kind: 'null' },
    message: 'the latest one replaces it: expected "<id>", got null'
  },
  {
    name: 'm.lastActive.round-trip',
    at: { call: 11, kind: 'text' },
    message: 'another member has none: expected null, got "perturbed"'
  },
  {
    name: 'm.lastActive.round-trip',
    at: { call: 12, kind: 'text' },
    message: 'the same account in another tenant has none: expected null, got "perturbed"'
  },
  {
    name: 'm.concurrent.mutual-demotion-keeps-an-owner',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.concurrent.mutual-demotion-keeps-an-owner',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.concurrent.mutual-demotion-keeps-an-owner',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.concurrent.mutual-demotion-keeps-an-owner',
    at: { call: 2, kind: 'null' },
    message:
      'one of two mutual demotions applies, the other is stale: expected ["ok","stale"], got ["null","stale"]'
  },
  {
    name: 'm.concurrent.mutual-demotion-keeps-an-owner',
    at: { call: 4, kind: 'field:items:text' },
    message: 'the workspace keeps an owner: expected 1, got 0'
  },
  {
    name: 'm.concurrent.co-owners-leave-keep-an-owner',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.concurrent.co-owners-leave-keep-an-owner',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.concurrent.co-owners-leave-keep-an-owner',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.concurrent.co-owners-leave-keep-an-owner',
    at: { call: 2, kind: 'null' },
    message:
      'one leaves, the other is the last owner: expected ["ok","stale"], got ["null","stale"]'
  },
  {
    name: 'm.concurrent.co-owners-leave-keep-an-owner',
    at: { call: 4, kind: 'field:items:text' },
    message: 'the workspace keeps an owner: expected 1, got 0'
  },
  {
    name: 'm.concurrent.removeAll-co-owners-keep-an-owner',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.concurrent.removeAll-co-owners-keep-an-owner',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.concurrent.removeAll-co-owners-keep-an-owner',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.concurrent.removeAll-co-owners-keep-an-owner',
    at: { call: 2, kind: 'text' },
    message:
      'one account is removed, the other is the last owner: expected ["ok","stale"], got ["stale","undefined"]'
  },
  {
    name: 'm.concurrent.removeAll-co-owners-keep-an-owner',
    at: { call: 4, kind: 'field:items:text' },
    message: 'the workspace keeps an owner: expected 1, got 0'
  },
  {
    name: 'm.concurrent.transfer-vs-removal',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.concurrent.transfer-vs-removal',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.concurrent.transfer-vs-removal',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.concurrent.transfer-vs-removal',
    at: { call: 2, kind: 'null' },
    message:
      'one of the two applies, the other is stale: expected ["ok","stale"], got ["null","stale"]'
  },
  {
    name: 'm.concurrent.transfer-vs-removal',
    at: { call: 4, kind: 'field:items:text' },
    message: 'the workspace has one owner: expected 1, got 0'
  },
  {
    name: 'm.concurrent.double-transfer-applies-once',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.concurrent.double-transfer-applies-once',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.concurrent.double-transfer-applies-once',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.concurrent.double-transfer-applies-once',
    at: { call: 3, kind: 'null' },
    message:
      'one transfer applies, the other finds no owner: expected ["ok","stale"], got ["null","stale"]'
  },
  {
    name: 'm.concurrent.double-transfer-applies-once',
    at: { call: 5, kind: 'field:items:text' },
    message: 'one owner remains: expected 1, got 0'
  },
  {
    name: 'm.concurrent.expected-role-applies-once',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.concurrent.expected-role-applies-once',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.concurrent.expected-role-applies-once',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.concurrent.expected-role-applies-once',
    at: { call: 2, kind: 'null' },
    message:
      'one applies, the other sees a moved role: expected ["ok","stale"], got ["null","stale"]'
  },
  {
    name: 'm.concurrent.removal-vs-role-change',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.concurrent.removal-vs-role-change',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.concurrent.removal-vs-role-change',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.concurrent.removal-vs-role-change',
    at: { call: 2, kind: 'null' },
    message:
      'one applies, the other finds a member it did not judge: expected ["ok","stale"], got ["null","stale"]'
  },
  {
    name: 'm.countForWorkspace.active-only',
    at: { call: 6, kind: 'num' },
    message:
      'a suspended member is not counted, and another workspace is not counted: expected [2,3], got [3,3]'
  },
  {
    name: 'm.countForWorkspace.active-only',
    at: { call: 7, kind: 'num' },
    message:
      'a suspended member is not counted, and another workspace is not counted: expected [2,3], got [2,4]'
  },
  {
    name: 'm.countForWorkspace.active-only',
    at: { call: 8, kind: 'num' },
    message: 'the count is scoped by the tenant: expected 0, got 1'
  }
]
