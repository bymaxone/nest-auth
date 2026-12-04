/**
 * @fileoverview Part 2 of 3 of the exact failure messages of the kit's assertions: each row names a
 * case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { MessageRow } from './message-rows'

export const messageRows2: readonly MessageRow[] = [
  {
    name: 'm.listForWorkspace.order-and-pages',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.listForWorkspace.order-and-pages',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.listForWorkspace.order-and-pages',
    at: { call: 3, kind: 'field:items:text' },
    message:
      'rows come in creation order: expected ["<id>","<id>","<id>"], got [null,null,null,null,null,null,null,null,null]'
  },
  {
    name: 'm.listForWorkspace.order-and-pages',
    at: { call: 4, kind: 'field:items:text' },
    message:
      'pages of two cover the list once: expected [["<id>","<id>","<id>"],2], got [[null,null,null,null,null,null,null,null,null,"<id>"],2]'
  },
  {
    name: 'm.listForWorkspace.bad-cursor-restarts',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listForWorkspace.bad-cursor-restarts',
    at: { call: 2, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.listForWorkspace.bad-cursor-restarts',
    at: { call: 2, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.listForWorkspace.bad-cursor-restarts',
    at: { call: 4, kind: 'field:nextCursor:null' },
    message: 'the other workspace has a second page'
  },
  {
    name: 'm.listForWorkspace.bad-cursor-restarts',
    at: { call: 5, kind: 'field:items:empty' },
    message: 'listForWorkspace: the list has a first page: expected 1, got 0'
  },
  {
    name: 'm.listForWorkspace.bad-cursor-restarts',
    at: { call: 6, kind: 'field:items:empty' },
    message:
      'listForWorkspace: a cursor it did not issue restarts from the first page: expected ["<id>"], got []'
  },
  {
    name: 'm.create.ok',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.create.ok',
    at: { call: 1, kind: 'null' },
    message: 'a new member is added: expected "ok", got null'
  },
  {
    name: 'm.create.ok',
    at: { call: 2, kind: 'null' },
    message:
      'with its role, status and inviter: expected ["MEMBER","active","<id>"], got [null,null,null]'
  },
  {
    name: 'm.create.duplicate-is-already_member',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.create.duplicate-is-already_member',
    at: { call: 1, kind: 'null' },
    message: 'an existing member is refused: expected "already_member", got null'
  },
  {
    name: 'm.create.duplicate-is-already_member',
    at: { call: 2, kind: 'null' },
    message: 'the role is kept: expected "OWNER", got null'
  },
  {
    name: 'm.create.suspended-is-already_member',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.create.suspended-is-already_member',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.create.suspended-is-already_member',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.create.suspended-is-already_member',
    at: { call: 2, kind: 'null' },
    message: 'a suspended member is refused: expected "already_member", got null'
  },
  {
    name: 'm.create.suspended-is-already_member',
    at: { call: 3, kind: 'null' },
    message: 'and stays as it was: expected ["MEMBER","suspended"], got [null,null]'
  },
  {
    name: 'm.create.missing-workspace',
    at: { call: 0, kind: 'null' },
    message: 'a missing workspace is reported: expected "workspace_not_found", got null'
  },
  {
    name: 'm.create.missing-workspace',
    at: { call: 1, kind: 'text' },
    message: 'and no membership is stored: expected null, got "perturbed"'
  },
  {
    name: 'm.changeRole.ok',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.changeRole.ok',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.changeRole.ok',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.changeRole.ok',
    at: { call: 2, kind: 'null' },
    message: 'a member is promoted: expected "ok", got null'
  },
  {
    name: 'm.changeRole.ok',
    at: { call: 3, kind: 'null' },
    message: 'the new role is stored: expected "OWNER", got null'
  },
  {
    name: 'm.changeRole.ok',
    at: { call: 4, kind: 'null' },
    message: 'an owner is demoted while another remains: expected "ok", got null'
  },
  {
    name: 'm.changeRole.ok',
    at: { call: 5, kind: 'null' },
    message: 'the demotion is stored: expected "MEMBER", got null'
  },
  {
    name: 'm.changeRole.sole-owner-last_owner',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.changeRole.sole-owner-last_owner',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.changeRole.sole-owner-last_owner',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.changeRole.sole-owner-last_owner',
    at: { call: 2, kind: 'null' },
    message: 'the sole owner is protected: expected "last_owner", got null'
  },
  {
    name: 'm.changeRole.sole-owner-last_owner',
    at: { call: 3, kind: 'null' },
    message: 'and keeps the role: expected "OWNER", got null'
  },
  {
    name: 'm.changeRole.suspended-owner-does-not-count',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.changeRole.suspended-owner-does-not-count',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.changeRole.suspended-owner-does-not-count',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.changeRole.suspended-owner-does-not-count',
    at: { call: 2, kind: 'null' },
    message: 'a suspended co-owner does not count: expected "last_owner", got null'
  },
  {
    name: 'm.changeRole.suspended-owner-does-not-count',
    at: { call: 3, kind: 'null' },
    message: 'the active owner keeps the role: expected "OWNER", got null'
  },
  {
    name: 'm.changeRole.stale-expected-role-not_found',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.changeRole.stale-expected-role-not_found',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.changeRole.stale-expected-role-not_found',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.changeRole.stale-expected-role-not_found',
    at: { call: 2, kind: 'null' },
    message: 'a role other than the stored one is not found: expected "not_found", got null'
  },
  {
    name: 'm.changeRole.stale-expected-role-not_found',
    at: { call: 3, kind: 'null' },
    message: 'the role is kept: expected "MEMBER", got null'
  },
  {
    name: 'm.changeRole.stale-expected-role-not_found',
    at: { call: 4, kind: 'null' },
    message: 'a missing member is not found: expected "not_found", got null'
  },
  {
    name: 'm.changeRole.demoted-actor-actor_changed',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.changeRole.demoted-actor-actor_changed',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.changeRole.demoted-actor-actor_changed',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.changeRole.demoted-actor-actor_changed',
    at: { call: 3, kind: 'null' },
    message: 'a demoted actor is refused: expected "actor_changed", got null'
  },
  {
    name: 'm.changeRole.demoted-actor-actor_changed',
    at: { call: 4, kind: 'null' },
    message: 'the member is unchanged: expected "MEMBER", got null'
  },
  {
    name: 'm.remove.ok',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.remove.ok',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.remove.ok',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.remove.ok',
    at: { call: 2, kind: 'null' },
    message: 'a member is removed: expected "ok", got null'
  },
  {
    name: 'm.remove.ok',
    at: { call: 3, kind: 'text' },
    message: 'the membership is gone: expected null, got "perturbed"'
  },
  {
    name: 'm.remove.sole-owner-last_owner',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.remove.sole-owner-last_owner',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.remove.sole-owner-last_owner',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.remove.sole-owner-last_owner',
    at: { call: 2, kind: 'null' },
    message: 'the sole owner is protected: expected "last_owner", got null'
  },
  {
    name: 'm.remove.sole-owner-last_owner',
    at: { call: 3, kind: 'null' },
    message: 'and stays: expected "OWNER", got null'
  },
  {
    name: 'm.remove.leave-without-actor',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.remove.leave-without-actor',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.remove.leave-without-actor',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.remove.leave-without-actor',
    at: { call: 2, kind: 'null' },
    message: 'a co-owner leaves: expected "ok", got null'
  },
  {
    name: 'm.remove.leave-without-actor',
    at: { call: 3, kind: 'null' },
    message: 'the last owner cannot leave: expected "last_owner", got null'
  },
  {
    name: 'm.remove.leave-without-actor',
    at: { call: 4, kind: 'null' },
    message: 'and stays: expected "OWNER", got null'
  },
  {
    name: 'm.remove.stale-expected-role-not_found',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.remove.stale-expected-role-not_found',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.remove.stale-expected-role-not_found',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.remove.stale-expected-role-not_found',
    at: { call: 2, kind: 'null' },
    message: 'a role other than the stored one is not found: expected "not_found", got null'
  },
  {
    name: 'm.remove.stale-expected-role-not_found',
    at: { call: 3, kind: 'null' },
    message: 'the member stays: expected "MEMBER", got null'
  },
  {
    name: 'm.remove.stale-expected-role-not_found',
    at: { call: 4, kind: 'null' },
    message: 'a missing member is not found: expected "not_found", got null'
  },
  {
    name: 'm.remove.demoted-actor-actor_changed',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.remove.demoted-actor-actor_changed',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.remove.demoted-actor-actor_changed',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.remove.demoted-actor-actor_changed',
    at: { call: 3, kind: 'null' },
    message: 'a demoted actor is refused: expected "actor_changed", got null'
  },
  {
    name: 'm.remove.demoted-actor-actor_changed',
    at: { call: 4, kind: 'null' },
    message: 'the member stays: expected "MEMBER", got null'
  },
  {
    name: 'm.transfer.ok-demotes',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.transfer.ok-demotes',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.transfer.ok-demotes',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.transfer.ok-demotes',
    at: { call: 2, kind: 'null' },
    message: 'the transfer applies: expected "ok", got null'
  },
  {
    name: 'm.transfer.ok-demotes',
    at: { call: 3, kind: 'null' },
    message: 'roles are swapped: expected ["MEMBER","OWNER"], got [null,"OWNER"]'
  },
  {
    name: 'm.transfer.null-keeps-two-owners',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.transfer.null-keeps-two-owners',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.transfer.null-keeps-two-owners',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.transfer.null-keeps-two-owners',
    at: { call: 2, kind: 'null' },
    message: 'the transfer applies: expected "ok", got null'
  },
  {
    name: 'm.transfer.null-keeps-two-owners',
    at: { call: 3, kind: 'null' },
    message: 'both are owners: expected ["OWNER","OWNER"], got [null,"OWNER"]'
  },
  {
    name: 'm.transfer.non-owner-from-not_found',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.transfer.non-owner-from-not_found',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.transfer.non-owner-from-not_found',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.transfer.non-owner-from-not_found',
    at: { call: 2, kind: 'null' },
    message: 'a member cannot hand ownership over: expected "not_found", got null'
  },
  {
    name: 'm.transfer.non-owner-from-not_found',
    at: { call: 3, kind: 'null' },
    message: 'nothing moved: expected ["OWNER","MEMBER"], got [null,"MEMBER"]'
  },
  {
    name: 'm.transfer.non-owner-from-not_found',
    at: { call: 5, kind: 'null' },
    message: 'a missing workspace is not found: expected "not_found", got null'
  },
  {
    name: 'm.transfer.target-not-active-member',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.transfer.target-not-active-member',
    at: { call: 1, kind: 'null' },
    message: 'a stranger cannot receive ownership: expected "target_not_member", got null'
  },
  {
    name: 'm.transfer.target-not-active-member',
    at: { call: 2, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.transfer.target-not-active-member',
    at: { call: 2, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  }
]
