/**
 * @fileoverview Part 1 of 3 of the exact failure messages of the kit's assertions: each row names a
 * case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { MessageRow } from './message-rows'

export const messageRows1: readonly MessageRow[] = [
  {
    name: 'ws.create.active-with-owner',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.create.active-with-owner',
    at: { call: 0, kind: 'field:workspace:text' },
    message: 'a created workspace is active: expected "active", got undefined'
  },
  {
    name: 'ws.create.active-with-owner',
    at: { call: 1, kind: 'null' },
    message: 'the workspace is stored: expected "Conformance", got undefined'
  },
  {
    name: 'ws.create.active-with-owner',
    at: { call: 2, kind: 'null' },
    message: 'the creator is an owner: expected ["OWNER","active"], got [null,null]'
  },
  {
    name: 'ws.create.limit-reached-writes-nothing',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.create.limit-reached-writes-nothing',
    at: { call: 1, kind: 'null' },
    message: 'a creator at the cap is refused: expected {"status":"limit_reached"}, got null'
  },
  {
    name: 'ws.create.limit-reached-writes-nothing',
    at: { call: 2, kind: 'text' },
    message: 'a refused creation stores no workspace: expected null, got "perturbed"'
  },
  {
    name: 'ws.create.limit-reached-writes-nothing',
    at: { call: 3, kind: 'text' },
    message: 'nor an owner membership: expected null, got "perturbed"'
  },
  {
    name: 'ws.find.every-status',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.find.every-status',
    at: { call: 1, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'ws.find.every-status',
    at: { call: 1, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'ws.find.every-status',
    at: { call: 2, kind: 'null' },
    message: 'a suspended workspace is found: expected "suspended", got undefined'
  },
  {
    name: 'ws.find.every-status',
    at: { call: 4, kind: 'null' },
    message: 'a workspace pending deletion is found: expected "pending_deletion", got undefined'
  },
  {
    name: 'ws.find.every-status',
    at: { call: 4, kind: 'field:deletionScheduledAt:null' },
    message: 'with its deletion instant: expected 4102444800000, got undefined'
  },
  {
    name: 'ws.find.every-status',
    at: { call: 6, kind: 'null' },
    message: 'a deleted workspace is found: expected "deleted", got undefined'
  },
  {
    name: 'ws.find.both-halves',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.find.both-halves',
    at: { call: 1, kind: 'null' },
    message: 'the full key finds it: expected "<id>", got undefined'
  },
  {
    name: 'ws.find.both-halves',
    at: { call: 2, kind: 'text' },
    message:
      'the workspace id alone, under another tenant, finds nothing: expected null, got "perturbed"'
  },
  {
    name: 'ws.find.both-halves',
    at: { call: 3, kind: 'text' },
    message:
      'the tenant alone, with another workspace id, finds nothing: expected null, got "perturbed"'
  },
  {
    name: 'ws.rename.ok',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.rename.ok',
    at: { call: 1, kind: 'null' },
    message: 'a rename by the owner applies: expected "ok", got null'
  },
  {
    name: 'ws.rename.ok',
    at: { call: 2, kind: 'null' },
    message: 'the new name is stored: expected "Renamed", got undefined'
  },
  {
    name: 'ws.rename.missing-writes-nothing',
    at: { call: 0, kind: 'null' },
    message:
      'renaming a missing workspace answers not_found or actor_changed, got null: expected it to hold'
  },
  {
    name: 'ws.rename.missing-writes-nothing',
    at: { call: 0, kind: 'text' },
    message:
      'renaming a missing workspace answers not_found or actor_changed, got perturbed: expected it to hold'
  },
  {
    name: 'ws.rename.missing-writes-nothing',
    at: { call: 1, kind: 'text' },
    message: 'a refused rename creates nothing: expected null, got "perturbed"'
  },
  {
    name: 'ws.rename.demoted-actor-actor_changed-name-kept',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.rename.demoted-actor-actor_changed-name-kept',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'ws.rename.demoted-actor-actor_changed-name-kept',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'ws.rename.demoted-actor-actor_changed-name-kept',
    at: { call: 2, kind: 'null' },
    message: 'an actor who no longer owns is refused: expected "actor_changed", got null'
  },
  {
    name: 'ws.rename.demoted-actor-actor_changed-name-kept',
    at: { call: 3, kind: 'null' },
    message: 'the name is kept: expected "Conformance", got undefined'
  },
  {
    name: 'ws.status.cas-ok',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.cas-ok',
    at: { call: 1, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'ws.status.cas-ok',
    at: { call: 1, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'ws.status.cas-ok',
    at: { call: 2, kind: 'null' },
    message:
      'the status and instant are stored: expected ["pending_deletion",4102444800001], got [null,null]'
  },
  {
    name: 'ws.status.cas-ok',
    at: { call: 3, kind: 'null' },
    message: 'a restore by the owner applies: expected "ok", got null'
  },
  {
    name: 'ws.status.cas-ok',
    at: { call: 4, kind: 'null' },
    message: 'the instant is cleared: expected null, got undefined'
  },
  {
    name: 'ws.status.stale-status-conflict',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.stale-status-conflict',
    at: { call: 1, kind: 'null' },
    message: 'an expected status that is not stored conflicts: expected "status_conflict", got null'
  },
  {
    name: 'ws.status.stale-status-conflict',
    at: { call: 2, kind: 'null' },
    message: 'nothing moved: expected "active", got undefined'
  },
  {
    name: 'ws.status.operator-round-trip',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.operator-round-trip',
    at: { call: 1, kind: 'null' },
    message: 'an operator suspends an active workspace: expected "ok", got null'
  },
  {
    name: 'ws.status.operator-round-trip',
    at: { call: 2, kind: 'null' },
    message: 'the workspace is suspended: expected "suspended", got undefined'
  },
  {
    name: 'ws.status.operator-round-trip',
    at: { call: 3, kind: 'null' },
    message: 'a repeat finds it moved: expected "status_conflict", got null'
  },
  {
    name: 'ws.status.operator-round-trip',
    at: { call: 4, kind: 'null' },
    message: 'an operator reactivates it: expected "ok", got null'
  },
  {
    name: 'ws.status.operator-round-trip',
    at: { call: 5, kind: 'null' },
    message: 'it is active with no schedule: expected ["active",null], got [null,null]'
  },
  {
    name: 'ws.status.operator-round-trip',
    at: { call: 6, kind: 'null' },
    message: 'a second repeat conflicts: expected "status_conflict", got null'
  },
  {
    name: 'ws.status.stale-instant-conflict',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.stale-instant-conflict',
    at: { call: 1, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'ws.status.stale-instant-conflict',
    at: { call: 1, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'ws.status.stale-instant-conflict',
    at: { call: 2, kind: 'null' },
    message: 'another instant conflicts: expected "status_conflict", got null'
  },
  {
    name: 'ws.status.stale-instant-conflict',
    at: { call: 3, kind: 'null' },
    message: 'no instant, when one is stored, conflicts: expected "status_conflict", got null'
  },
  {
    name: 'ws.status.stale-instant-conflict',
    at: { call: 4, kind: 'null' },
    message: 'nothing moved: expected ["pending_deletion",4102444800002], got [null,null]'
  },
  {
    name: 'ws.status.equal-instant-other-object-ok',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.equal-instant-other-object-ok',
    at: { call: 1, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'ws.status.equal-instant-other-object-ok',
    at: { call: 1, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'ws.status.equal-instant-other-object-ok',
    at: { call: 2, kind: 'null' },
    message: 'the same instant, as another Date object, matches: expected "ok", got null'
  },
  {
    name: 'ws.status.undefined-instant-not-compared',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.undefined-instant-not-compared',
    at: { call: 1, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'ws.status.undefined-instant-not-compared',
    at: { call: 1, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'ws.status.undefined-instant-not-compared',
    at: { call: 2, kind: 'null' },
    message: 'an absent expected instant is not compared: expected "ok", got null'
  },
  {
    name: 'ws.status.demoted-actor-actor_changed',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.demoted-actor-actor_changed',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'ws.status.demoted-actor-actor_changed',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'ws.status.demoted-actor-actor_changed',
    at: { call: 2, kind: 'null' },
    message: 'an actor who no longer owns is refused: expected "actor_changed", got null'
  },
  {
    name: 'ws.status.demoted-actor-actor_changed',
    at: { call: 3, kind: 'null' },
    message: 'the status is kept: expected "active", got undefined'
  },
  {
    name: 'ws.status.no-actor-skips-check',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.no-actor-skips-check',
    at: { call: 1, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'ws.status.no-actor-skips-check',
    at: { call: 1, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'ws.status.no-actor-skips-check',
    at: { call: 2, kind: 'null' },
    message: 'a change without an actor applies: expected "suspended", got undefined'
  },
  {
    name: 'ws.status.missing-not-found',
    at: { call: 0, kind: 'null' },
    message: 'a missing workspace is not found: expected "not_found", got null'
  },
  {
    name: 'ws.status.lost-cas-race',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.status.lost-cas-race',
    at: { call: 1, kind: 'null' },
    message:
      'one writer wins, the other conflicts: expected ["ok","status_conflict"], got [null,"status_conflict"]'
  },
  {
    name: 'ws.status.lost-cas-race',
    at: { call: 3, kind: 'null' },
    message: 'the stored status is the winner\'s: expected "suspended", got undefined'
  },
  {
    name: 'm.find.every-status',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.find.every-status',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.find.every-status',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.find.every-status',
    at: { call: 2, kind: 'null' },
    message: 'an active member is found: expected "active", got undefined'
  },
  {
    name: 'm.find.every-status',
    at: { call: 3, kind: 'null' },
    message: 'a suspended member is found: expected "suspended", got undefined'
  },
  {
    name: 'm.find.all-three-parts',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.find.all-three-parts',
    at: { call: 1, kind: 'null' },
    message:
      'the full key finds the membership with its key and no inviter: expected ["<id>","<id>","<id>",null], got [null,null,null,null]'
  },
  {
    name: 'm.find.all-three-parts',
    at: { call: 2, kind: 'text' },
    message: 'another tenant finds nothing: expected null, got "perturbed"'
  },
  {
    name: 'm.find.all-three-parts',
    at: { call: 3, kind: 'text' },
    message: 'another workspace finds nothing: expected null, got "perturbed"'
  },
  {
    name: 'm.find.all-three-parts',
    at: { call: 4, kind: 'text' },
    message: 'another user finds nothing: expected null, got "perturbed"'
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 1, kind: 'null' },
    message: 'the arranged workspace is owned by them: expected "OWNER", got null'
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 2, kind: 'null' },
    message:
      'the arranged workspace is in the status the case needs: expected "active", got undefined'
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 5, kind: 'null' },
    message: "arranging a status: updateStatus answered 'null'"
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 5, kind: 'text' },
    message: "arranging a status: updateStatus answered 'perturbed'"
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 16, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 16, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 17, kind: 'field:items:empty' },
    message:
      'only the active membership of an active workspace is listed: expected ["<id>"], got []'
  },
  {
    name: 'm.listForUser.order-and-pages',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listForUser.order-and-pages',
    at: { call: 1, kind: 'null' },
    message: 'the arranged workspace is owned by them: expected "OWNER", got null'
  },
  {
    name: 'm.listForUser.order-and-pages',
    at: { call: 2, kind: 'null' },
    message:
      'the arranged workspace is in the status the case needs: expected "active", got undefined'
  },
  {
    name: 'm.listForUser.order-and-pages',
    at: { call: 9, kind: 'field:items:text' },
    message:
      'rows come in creation order: expected ["<id>","<id>","<id>"], got [null,null,null,null,null,null,null,null,null]'
  },
  {
    name: 'm.listForUser.order-and-pages',
    at: { call: 10, kind: 'field:items:text' },
    message:
      'pages of two cover the list once: expected [["<id>","<id>","<id>"],2], got [[null,null,null,null,null,null,null,null,null,"<id>"],2]'
  },
  {
    name: 'm.listForUser.bad-cursor-restarts',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listForUser.bad-cursor-restarts',
    at: { call: 4, kind: 'field:nextCursor:null' },
    message: 'the other member has a second page'
  },
  {
    name: 'm.listForUser.bad-cursor-restarts',
    at: { call: 5, kind: 'field:items:empty' },
    message: 'listForUser: the list has a first page: expected 1, got 0'
  },
  {
    name: 'm.listForUser.bad-cursor-restarts',
    at: { call: 6, kind: 'field:items:empty' },
    message:
      'listForUser: a cursor it did not issue restarts from the first page: expected ["<id>"], got []'
  },
  {
    name: 'm.listForWorkspace.includes-every-status',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'm.listForWorkspace.includes-every-status',
    at: { call: 1, kind: 'null' },
    message: "arranging a member: create answered 'null'"
  },
  {
    name: 'm.listForWorkspace.includes-every-status',
    at: { call: 1, kind: 'text' },
    message: "arranging a member: create answered 'perturbed'"
  },
  {
    name: 'm.listForWorkspace.includes-every-status',
    at: { call: 2, kind: 'field:items:text' },
    message: 'a suspended member is listed: expected [2,"active","suspended"], got [9,null,null]'
  },
  {
    name: 'm.listForWorkspace.order-and-pages',
    at: { call: 0, kind: 'text' },
    message: 'arranging a workspace: limit_reached'
  },
  {
    name: 'ws.create.active-with-owner',
    at: { call: 0, kind: 'field:workspace.id:text' },
    message: 'the created workspace keeps the id it was given: expected "<id>", got "perturbed"'
  },
  {
    name: 'ws.create.active-with-owner',
    at: { call: 0, kind: 'field:workspace.deletionScheduledAt:text' },
    message: 'a created workspace has no scheduled deletion: expected null, got "perturbed"'
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 17, kind: 'field:items.0.workspace.id:text' },
    message: 'each row carries its workspace: expected "<id>", got "perturbed"'
  },
  {
    name: 'm.listForUser.only-active-in-active',
    at: { call: 17, kind: 'field:items.0.workspace.status:text' },
    message: 'in its current status: expected "active", got "perturbed"'
  },
  {
    name: 'm.concurrent.transfer-vs-removal',
    at: { call: 4, kind: 'field:items.0.userId:text' },
    message:
      'the owner is the target, or the old owner when the target is gone: expected "perturbed", got "<id>"'
  }
]
