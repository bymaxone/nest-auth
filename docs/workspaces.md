# Workspaces: reference

Hooks, events, account deletion, invitations through OAuth and the threat model for [workspaces](../README.md).

## Hooks and events

`beforeWorkspaceCreate(user, { name }, context)` can refuse a creation. On an invitation signup that creates a workspace, by
password or through an OAuth provider, it is called before the account exists, so that a refusal
leaves no account behind: `context.accountPending` is `true`, and `user` is provisional, with an
empty `id`, `role` and `status`. Test the flag rather than looking the user up by id.

`onWorkspaceEvent(event,
context)` receives, after what it reports has happened, `workspace.created`, `.renamed`,
`.deletion_scheduled`, `.restored`, `.deleted`, `.suspended` and `.reactivated` (the last two, and a
`.restored` an operator made, carry `actorUserId: null` and name the operator in `actorPlane` and `actorId`;
`.suspended` may carry the `reason`); `member.invited`, `invitation.resent`,
`.revoked` and `.accepted`; `member.role_changed`, `.removed` and `.left`; `ownership.transferred`;
`workspace.switched`; and `access.denied` (with the `surface`, the public `code` and a host-only
`reason`). It is best-effort and informational. The repository gets no audit row from a
write for `member.invited`, `invitation.resent`, `invitation.revoked`, `access.denied` or
`workspace.switched`; the first three reach `IWorkspaceAuditRepository.append` instead, when the
host provides it. It gets one for `invitation.accepted` only when
`IMembershipRepository.create` added the membership. A bootstrap acceptance that creates the workspace persists
`workspace.created` and reports `workspace.created` to the hook, as well as the `invitation.accepted` of every acceptance.
A membership or workspace change that committed is reported even when dropping the cached access
afterwards fails; the call still fails.

## Deleting an account

`GET /account/deletion` lists the workspaces the account solely owns before the user tries to delete
(`{ id, name, status }`, at most 100): the same ones that make the deletion answer `409
auth.last_owner`.

`POST /account/delete` (`controllers.accountDeletion: true`) removes the caller's memberships
before it deletes the account, as described in the README. A host that deletes or anonymises a user
row through its own flow must remove that user's memberships first, or the rows stay behind, still
count as members of their workspaces, and a deleted owner keeps a workspace from ever being seen as
orphaned. Call `MembershipService.removeAllForUser(tenantId, userId, actorUserId, context)` before
the delete. `actorUserId` is the account itself, an administrator, or `null` for a job.

It removes every membership of the account, in every membership status and every workspace, with one
`member.removed` event per removal and the cached access of each dropped, so access ends at the next
request. Only the repository can find them all (`listForUser` lists active memberships of active
workspaces only), so it is one call on the membership port, `removeAllForUser`, which you implement
in one transaction together with the audit rows.

- **It refuses while the account is the only owner of an active or suspended workspace:** `409
auth.last_owner` with `details.workspaces` (`{ id, name, status }`, at most 100; `{ id }` alone for one the repository found during the write), and nothing is
  removed. Transfer ownership or schedule the workspace's deletion first.
- **The request can settle them itself.** A `workspaces` array in the body of `POST /account/delete`
  (`[{ workspaceId, action: 'transfer' | 'delete', toUserId? }]`, at most 100) transfers ownership or
  schedules deletion for the named workspaces before the memberships are removed; with a grace period they are applied after the date is written, and the memberships go when the deletion is finalized. Every sole-owned
  workspace must be named, or the answer is the same `409 auth.last_owner` and nothing is written.
  A request with a non-empty `workspaces` array from an account that solely owns more than 100 is refused that way, with `details.more: true`,
  because the list cannot name them all: settle some first, then send the request again.
  The same refusal answers an account whose blocking workspaces the read could not reach the end of
  (it takes at most `MAX_SOLE_OWNED_PAGES` pages from the store, and the store leaves workspaces
  pending deletion out through `excludeStatuses`;
  the service drops those rows itself when a store does not, but then spends pages on them): nothing is written, because the rest cannot be known.
  The targets and rights are judged first. A transfer keeps both users as owners, so a later failure
  leaves the caller a co-owner and a retry completes.
- **A change between the check and the write can still refuse an entry.** The caller then sees
  `auth.validation` (a transfer target no longer an active member), `auth.insufficient_workspace_role`
  (the caller is no longer an owner), `auth.workspace_not_found` (the workspace is gone or no longer
  active), `auth.workspace_pending_deletion` (it was scheduled meanwhile) or `auth.workspace_status_conflict`
  (it was suspended meanwhile). Entries applied before it
  stay applied; send the same request again and they are skipped. With a grace period the sessions have
  ended, so the caller signs in again first; if the date could not be withdrawn, the account stays scheduled, a
  repeat that reaches the service answers the stored date and applies no entry, and the way back is a cancel.
- **A suspended workspace keeps its data.** `finalizeDeletion` answers `not_pending` for it, and a workspace an
  operator reactivated is `active` with no schedule, so it stays `not_pending` until an owner schedules a deletion
  again. A member's `scheduleDeletion` or `restore` that loses a race to a suspension answers
  `409 auth.workspace_status_conflict`; where it reads the suspended status first it answers as before.
- **A suspended workspace can be handed over, not deleted.** Only an active workspace can be scheduled
  for deletion, so a `delete` entry for a suspended one is refused with `403 auth.workspace_suspended`
  before anything is written. A `transfer` entry for it is accepted. If no active member can receive
  it, the account stays undeletable until whoever suspended the workspace reactivates it.
- **A workspace pending deletion does not block.** No one can finalize a pending deletion before
  its grace period ends, so an owner who scheduled one would otherwise be unable to delete their own
  account for the whole period. Their membership there is removed with the rest. On the restore route
  only an owner can restore a workspace pending deletion, and the owner role must also hold
  `deleteWorkspace`; widening `deleteWorkspace` to another role does not let that role restore. So a
  co-owner still can. When the removed account was the only owner, no member can restore the workspace any
  more, but an operator still can during the grace period (`WorkspaceAdminService.restoreWorkspace`), and the
  workspace then comes back `active` with no owner: `ownerCount` is `0` when the repository has a `list`, and
  no member can become owner through the library, so the host assigns one in its own store. The restore also
  cancels the deletion that owner asked for. Left alone, your finalize job deletes the workspace when the
  grace period ends.
- **If a cache bump fails after the commit,** the call throws `MembershipBumpFailedError` with
  `removed` and `failed`. The removal is already committed, so calling it again removes nothing: drop
  the access of each entry of `failed` with `WorkspaceAccessService.invalidateMembership`, or wait out
  `membershipCacheTtlSeconds`.

## Accepting an invitation through OAuth, and MFA

An OAuth flow started with a workspace invitation vets the invitation against the provider's profile
before your `onOAuthLogin` hook runs, and completes it for the account that results. **When that
account has a second factor, the library does not complete the invitation:** the callback answers the
MFA challenge as it does for any OAuth sign-in, the invitation stays pending and unspent, and it is
not resumed after the challenge. The signed-in caller accepts it with `POST
workspaces/invitations/accept` and the same token, so a host whose members use MFA should send the
token again from its accept page after sign-in.

## Jobs, storage and caches

The guard protects a request. Anything the host keeps or runs outside one, a queued job, an uploaded
file, a cache entry or a socket room, needs the workspace carried with it and checked again where it
is used.

- **A queued job** carries a `WorkspaceJobContext`: `tenantId`, `workspaceId` and `actorUserId`,
  built with `stampJobContext(workspace)` from what `@CurrentWorkspace()` returned. It holds no role
  on purpose. It is a claim, not a proof: the job can run long after the request, and the member
  may have been removed, demoted or banned in between. Before any side effect the worker calls
  `WorkspaceAccessService.assertStillAuthorized(context, roles, { allowPending? })`, which reads the
  workspace, the membership and the account from the repositories and never from a cache, refuses
  exactly as the guard would, and returns the role held now. A `workspaceId` read from a job payload
  is never used without that call.
- **Stored objects, cache keys and room names** are built with
  `workspaceScopedName(tenantId, workspaceId, ...parts)`, with the tenant and workspace from the
  guard or from a `WorkspaceJobContext` that passed `assertStillAuthorized`, never from the body.
  Each piece is written as its UTF-8 length, a colon and its text (`workspaceScopedName('t1', 'w1',
'room')` is `2:t12:w14:room`), so no text in a part can move the boundary between pieces and two
  workspaces never share a name. It refuses C0 controls and DEL, which several storage backends
  reject or mangle, and unpaired surrogates, which have no UTF-8 form. `decodeWorkspaceScopedName(name)` reads a name
  back into its tenant, workspace and parts, so a listing or a cleanup job can tell which workspace
  an object belongs to without parsing it by hand.
- **Deleting a workspace** leaves the host's own data alone: the library finalizes the workspace
  row and reports `workspace.deleted`. Objects and cache entries named under it are the host's to
  remove. `workspaceScopedName(tenantId, workspaceId)` with no parts is the prefix every name of
  that workspace starts with, and no other workspace's names do, so a cleanup job can list by it.

## Threat model

A workspace id is never trusted from the body, a header or a stored default; the guard resolves it
from the route and the membership from the repository. Non-members and nonexistent workspaces are
indistinguishable. A platform token has no implicit bypass. Memberships are cached for
`membershipCacheTtlSeconds` and read under version counters, so a stale value is never served after a
change the library made. The host's rate limiting on guarded routes is what bounds a caller probing
workspace ids.

## Who a member is, and how many there are

`GET workspaces/:workspaceId/members` answers each member with `name` and `email` beside the role and
status. The accounts are read through `IUserRepository.findManyByIds`, an optional method taking a
`tenantId` and at most 100 ids. Without it the library calls `findById` per member,
so implement it when a workspace is large. A member whose account cannot be read stays on the list with
an empty `name` and `email: null`.

An address is personal data, so `workspaces.memberEmailVisibility` decides who sees one. `'managers'`
(the default) shows it to the member itself and to a caller whose role holds `manageMembers`; everyone
else gets `email: null`, never a masked address. `'members'` shows it to every member of the workspace: it exposes every member's address to every member, so choose it only when members already know each other's addresses.

`GET workspaces/:workspaceId/access` carries `memberCount`, and `GET workspaces?include=memberCount` adds
it to each workspace of the page. It is the number of **active** members, read
through the optional `IMembershipRepository.countForWorkspace`; without that method the field is `null`.
Any other `include` value answers `400 auth.validation`.

## The audit trail

`GET workspaces/:workspaceId/audit` reads the events a host recorded for one workspace. It exists only
when the host provides `BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY` (an `IWorkspaceAuditRepository`); the
provider without `controllers.workspaces` and `workspaces.enabled` is a boot refusal. A caller who is
not a member gets the answer of a workspace that does not exist (`404`), a member whose role lacks
`workspaces.permissions.viewAudit` (owners by default, a permission separate from `manageMembers`)
gets `403`, and a workspace scheduled for deletion stays readable. Rows carry the actor and the
subject as ids and a name, plus the action; an address appears only for a reader whose role holds
`manageMembers`, and is `null` for everyone else.

Paging takes `limit` (at most 100) and an opaque `cursor` bound to the workspace.
The window is 30 days by default and at most 90 (`from`, `to`), `types` is a comma-separated list of
event types, and `actorUserId` and `subjectUserId` narrow the rows. `list` is the only read with a
route. `WorkspaceAuditService.listForTenant` and `listAcrossTenants` have no route and take no actor:
the application must authorize the caller before it calls them. A repository without the optional
reads answers `501 auth.feature_not_configured`.

An event id is unique only inside its tenant, so `listAcrossTenants`, which reads every tenant, orders
by `at`, then `id`, then `tenantId`, all descending, and resumes strictly after the triple its
`after` carries (`at`, `id` and `tenantId` of the last row of the previous page). The reads of one
workspace or one tenant need no third key. A cursor missing the tenant, or tampered with, restarts
from the first page.

## Paging in your repository

`listForUser`, `listForWorkspace` and `listSoleOwned` page by a keyset, and the port requires one rule
of every cursor a repository reads: a malformed cursor, or one issued for another query, restarts from
the first page and never widens the scope. The library exports the codec so an adapter does not write
its own:

```typescript
import {
  decodeWorkspaceCursor,
  encodeWorkspaceCursor,
  readWorkspacePosition,
  workspacePositionOf,
  workspaceQueryKey
} from '@bymax-one/nest-auth'

// The query names everything that scopes the listing, so a cursor never reads in another one.
const query = workspaceQueryKey('listForUser', tenantId, userId)

// Resume after the cursor's position, or from the start when it reads as none.
const resume = readWorkspacePosition(decodeWorkspaceCursor(cursor, query) ?? '')

// ... read limit + 1 rows after `resume`, in (createdAt, id) order ...
const nextCursor = hasMore
  ? encodeWorkspaceCursor(query, workspacePositionOf(last.createdAt, last.id))
  : null
```

- The scope of a listing comes from the query the store builds, never from the cursor. A cursor is a
  bookmark and not a signature: a well-formed position another instant names moves within the same scope
  and nowhere else.
- `decodeWorkspaceCursor` never throws.
- `encodeWorkspaceCursor` throws a `RangeError` rather than issue a cursor the next request could not
  follow: a position that is not an instant followed by an id of 1 to 128 code points of well-formed text
  without control characters, or a cursor over 4096 characters, which only a key part over 128 code
  points can cause. A cross-tenant tie-break tenant may be up to 256 code points, which the token
  guards enforce as 256 UTF-16 code units, and a tenant id with a control character is refused by them. Keep every id you issue within that.
- The cursor is readable by the client: it is base64url, not encrypted. Its key holds only what the
  caller already knows, their own tenant, member and workspace, and never a value that must stay on the
  server. The position is checked on the way out and on the way in, so an adapter that binds it as a query
  value or logs it never sees a control character or a long id a client invented.
- `workspaceQueryKey` is `JSON.stringify` of its parts, and is also fit for any key that must stay
  unambiguous, a lock name for example.
- `workspaces.roles.ownerRole` is checked at startup with `isWorkspaceOwnerRole`: 1 to 32 code points of
  well-formed text with no control character, because it is part of the key of `listSoleOwned` and its
  length is what keeps that cursor under the bound. Its characters are free.
