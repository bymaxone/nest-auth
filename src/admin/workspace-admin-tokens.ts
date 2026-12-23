/**
 * @fileoverview Injection tokens of the workspace administration. Not exported from the subpath.
 *
 * @layer Admin
 */

/** The host's workspace repository as the administration reads it, behind the guard. */
export const BYMAX_AUTH_ADMIN_WORKSPACES = Symbol('BYMAX_AUTH_ADMIN_WORKSPACES')
