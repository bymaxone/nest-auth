/**
 * @fileoverview The routes whose tenant is read from a record or a token the request presents.
 *
 * One list, read by two specs: the inventory spec requires every route it files under `B` to be in
 * it, and the end-to-end spec that drives these routes requires its scenarios to be exactly these
 * routes. A route cannot be filed as record-bound without a scenario that proves the gate refuses
 * there, and a scenario cannot exist for a route the inventory does not file as record-bound.
 *
 * @layer Test
 */

/** `<METHOD> <path>` of every route that reads its tenant from a record or a token. */
export const RECORD_BOUND_ROUTES: readonly string[] = [
  'POST /refresh',
  'POST /mfa/challenge',
  'POST /invitations/accept',
  'POST /email/change/confirm',
  'POST /workspaces/invitations/preview',
  'POST /workspaces/invitations/accept',
  'POST /workspaces/invitations/accept-signup'
]
