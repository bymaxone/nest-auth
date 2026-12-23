/**
 * @fileoverview The prose a handler needs in the rendered OpenAPI document.
 *
 * Kept apart from the fragment derivation so the derivation stays a function of configuration
 * and this stays a table of facts a security requirement cannot carry.
 *
 * @layer OpenAPI
 */

/**
 * Prose a handler needs in the rendered document, keyed the same way the table is.
 *
 * A `Map` rather than an object literal so the lookup is a method call: indexing a record by a
 * variable is an object-injection sink the security lint flags, and this repository's precedent
 * is to reach for `Map` there rather than to accept a warning.
 *
 * Contributed as a `description` because nest-core merges a fragment member only where the scan
 * produced none (`{...members, ...operation}`), so a consumer who wrote their own `@ApiOperation`
 * keeps it and one who wrote nothing gets this. Nothing here restates what `security` already
 * says — a description that paraphrases the requirement is noise. These are the facts a
 * requirement CANNOT carry.
 */
export const OPERATION_DESCRIPTIONS = new Map<string, string>([
  [
    // Measured by a consumer against a running deployment, and the reason this entry exists: a
    // logout called with no credential answers `204` and revokes NOTHING — the same access token
    // still gets `200` from `/me` afterwards. Every other imprecision in this fragment costs a
    // caller one rejected request; this one hands them a success while they stay signed in.
    //
    // The operation requires nothing, deliberately, so `security` cannot express any of that: an
    // empty requirement and an optional one render identically to a reader who is skimming. The
    // sentence is therefore the only place a person building a sign-out learns that the credential
    // they omitted was the one doing the work.
    'AuthController.logout',
    'Revokes the session and blacklists the access token, using whichever credentials the ' +
      'request carries. NEITHER is required — an operator whose access token has expired must ' +
      'still be able to sign out — but a call that carries none succeeds without revoking ' +
      'anything. Under `tokenDelivery: bearer` the refresh token in the request body is the only ' +
      'channel there is, so omitting it makes this a silent no-op.'
  ],
  // The two lists are the routes a reader would suspect of enumerating, and the requirement
  // cannot say that they do not: both answer only data the caller already belongs to.
  [
    'WorkspaceController.list',
    "Lists only the caller's own active memberships. The tenant and the member come from the " +
      'access token, and the cursor says where the next page starts, never whose memberships ' +
      'are listed.'
  ],
  [
    'WorkspaceController.scheduleDeletion',
    "Schedules the workspace for deletion and ends every member's access at once. The caller is " +
      're-proved: by the account password in the request body, or, for an account with no ' +
      'password, by a recent sign-in. It is a POST because a body on DELETE has no defined semantics.'
  ],
  [
    'WorkspaceController.transferOwnership',
    'Hands ownership to another active member. Only an owner may do it. The caller is re-proved: by ' +
      'the account password in the request body, or, for an account with no password, by a recent ' +
      'sign-in. The caller is checked as the owner before the password is looked at.'
  ],
  [
    'WorkspaceInvitationController.invite',
    'Invites an address to the workspace, or resends to one already invited. The answer is 204 ' +
      'whether or not the address has an account. An address that already belongs to the ' +
      'workspace is refused with 409, and a non-owner may invite only to a role strictly below ' +
      'their own.'
  ],
  [
    'WorkspaceInvitationController.preview',
    'Tells a token holder what the token is for, without signing in. A token that never ' +
      'existed, expired, was used, or names a workspace that is gone is answered with the same ' +
      'error.'
  ],
  [
    'WorkspaceController.members',
    'Lists the members of the workspace named in the path, to a caller the workspace guard ' +
      'admitted to it with a role the deployment allows to view members. The cursor says where ' +
      'the next page starts, never which workspace is listed.'
  ]
])
