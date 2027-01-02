# Changelog

All notable changes to `@bymax-one/nest-auth` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

**Versioning, while the library is pre-adoption.** [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
is the target, not yet the practice. Until the API settles, breaking changes ship in **minor and
patch** releases rather than driving the major, deliberately: the library has no production
dependant, the surface is still being corrected as audits land, and a major per breaking change
would put a young library in double digits while saying nothing useful about its stability.
Strict SemVer starts when the API is declared stable, and that transition will be announced here.

**What this means for you:** do not infer compatibility from the version number in the `1.x` line
— `^1.4.0` and `~1.4.0` both resolve to releases that may break you. Read the entry before
upgrading. Every breaking change carries an **Apply to a derived backend** note saying exactly
what moves, and that note is the compatibility contract until strict SemVer begins.

## [Unreleased]

## [1.13.0] - 2027-01-02

### Breaking

- Every account view (sign-in, refresh, `GET /me`, `PATCH /me`) now carries `hasPassword`, and `AuthUserClient.hasPassword` is required; the type is exported from `@bymax-one/nest-auth/shared`. **Apply to a derived backend:** a client that types the user object adds `hasPassword`.
- An invitation is redeemable only while its inviter still meets `invitations.requiredRole`, read from the account when it is redeemed; below it, `POST /invitations/accept` answers `auth.invalid_invitation_token` and creates no account, so an invitation already pending stops working once its inviter has been demoted. A refused redemption consumes the invitation, so a new one is needed once the inviter meets the role again. `InvitationService.invite()` and `revokeInvitation()` hold a direct caller to the same option and to good standing, answering `INSUFFICIENT_ROLE`, and a refused `invite()` leaves a pending invitation for the address as it was. On `POST /invitations` and `POST /invitations/revoke` a demotion takes effect at once: a caller whose access token still carries the required role passes the guard and is refused by the service with `403 auth.insufficient_role`; a promotion still waits for the token to be refreshed. With the option unset nothing changes, apart from the good-standing check on `invite()`. **Apply to a derived backend:** a backend that calls `invite()` or `revokeInvitation()` directly for an inviter below `invitations.requiredRole`, or for an account that is not in good standing (a blocked status or a scheduled deletion), now gets `INSUFFICIENT_ROLE`; an inviter or revoker must be in good standing and hold the required role.

### Added

- `POST /password/set` creates the first password of an account that has none, for an account that signed up through a provider. The caller holds a live session with a recent sign-in; an account that already has a password answers `409 auth.password_already_set` and keeps its hash. The write goes through the new optional `IUserRepository.setPasswordIfAbsent({ id, tenantId, passwordHash })`, a compare-and-set that answers whether it stored the hash; a host without it answers `501 auth.feature_not_configured`; the route has its own throttle row, `setPassword`, 5 requests per 60 seconds, the ceiling `changePassword` has (`throttleConfigs` and the `rateLimits` of `conformance/wire-contract.json`). `createAccountClient()` gains `setPassword({ newPassword, refreshToken? })`. `POST /password/change` now sends the password-changed notice before a refused session sweep raises, as `POST /password/set` does. **Apply to a derived backend:** implement `setPasswordIfAbsent` as one conditional write (`UPDATE ... SET password_hash = $1 WHERE id = $2 AND tenant_id = $3 AND (password_hash IS NULL OR password_hash = '')`, true when a row changed; drop the empty-string arm only if your schema never stores one) to enable the route.
- `createSilentRefreshHandler` takes `serializeTabRefresh` (default off; `{ graceWindowSeconds }`, the server's `jwt.refreshGraceWindowSeconds`, an integer from 0 to 300, validated at construction) and `clientRefreshPath`. With the option on, a top-level document navigation (`Sec-Fetch-Dest: document` and `Sec-Fetch-Mode: navigate`) is answered with a small page that takes the client's refresh Web Lock, refreshes through the client refresh route while holding it, and then goes to the destination, so tabs a browser restores together stop presenting one cookie at once; the script is served by the same route as `?script=refresh-lock`. Every other request, and every request with the option off, gets the plain redirect. The page waits for the lock without a bound, never aborts the refresh, lets one waiting tab present the cookie once more inside the grace window while the holder's request is undecided (from a third of the window, 1.5 s to 10 s, until the later of the window minus 2 s and two thirds of it; none for a window below 3 s or without `localStorage`), and leaves for the plain handler on a refused or failed refresh, unless the extra presentation of another tab succeeds first, when it goes to the destination; a tab whose refresh failed keeps the lock until it has navigated, or for 60 s. The script cancels the page's 60 s deadline first thing (`window.stop()`, `document.open()`, `document.close()`), so the 60 s applies only when the script does not run (blocked or failed to load). The fragment of the URL is kept when the script runs. A tab whose own request is in flight leaves only on the success of that request, or, for the holder, of the extra presentation of the same attempt (the record carries the id of the attempt); a success recorded earlier and seen late, or the holder's success seen by the tab making the extra presentation, does not send it away while its request is unanswered. Once granted, that tab holds the refresh lock and its extra-presentation lock until its request ends, so a tab that loads later and a client refresh both wait for it. A client refresh that is granted the lock also waits, inside the bound of its own wait, for every extra presentation held at that moment, so it cannot rotate the token before that request arrives while the tab that made it stays open; a browser that cannot list locks skips that wait. The extra presentation can lose a session the plain lock would have kept when the server holds the first request longer than the grace window before it rotates the token. A refresh that never answers keeps the holder on the page, and a script request that never answers keeps the page's deadline from running. **Apply to a derived backend:** hosts using the Next.js adapter should turn `serializeTabRefresh` on with `{ graceWindowSeconds }` equal to the server's `jwt.refreshGraceWindowSeconds`, keep `clientRefreshPath` equal to the browser client's `refreshEndpoint`, and allow `'self'` for scripts and for `connect-src` in their `Content-Security-Policy`; deploy the client first and turn the option on in a later deploy, because a tab whose loaded client lacks the wait refreshes without it. The server and the wire contract are unchanged.
- `AuthEventsAdminService` on the admin entry point: `listEvents` reads the authentication event log of one tenant, newest first,
  and `describeConfig` reports whether the store is configured and reachable and the bounds it enforces. A caller sees a network and a
  keyed handle for each address, never the address. A cursor is sealed to the tenant, the window and every filter. A row the store
  returns outside the tenant or the filters is left out and counted. Every read is audited as `auth.events.read` through
  `onAdminAction` before the store is asked, so a host with no hook gets `503 auth.audit_unavailable`. A store cursor that is empty or
  too long answers `503`.
  **Apply to a derived backend:** nothing is required. The main module now exports `BYMAX_AUTH_EVENT_REPOSITORY` when the host binds
  it, so the admin module reads the instance the host supplied.
- `tenants.mode: 'enforce'`. The tenant gate now refuses where it used to count: an unregistered tenant answers
  `404 auth.tenant_not_found`, a suspended or pending-deletion tenant `403 auth.tenant_suspended`, and a registry or Redis that
  cannot answer `503 auth.tenant_registry_unavailable`, on the routes that resolve or present a tenant, before any account is
  read or any credential spent. The README gains the move from `observe` and a reference PostgreSQL table for a
  registry. **Apply to a derived backend:** nothing changes until `mode` is set to `enforce`. Run `observe` first and register every
  tenant you serve with `createTenant({ id })` before you switch. `POST /account/delete/cancel` is among the guarded routes, so a
  suspended tenant refuses it, while your `finalizeDue` job still deletes the accounts whose scheduled instant has passed: hold it
  for the accounts of a suspended tenant.
- `probeTenant(host)` on the cookie and the bearer client asks `GET tenants/probe?host=` with `credentials: 'omit'` and no
  `Authorization` header, never starts a refresh, and resolves `{ exists }`. It honours the client's `timeout` and the caller's
  `signal`. **Apply to a derived backend:** the route exists only with `controllers.tenantProbe: true`, so a host whose sign-up page
  checks a host name turns it on.
- The failure of a refresh that the tenant gate refuses carries the library's `code` (`auth.tenant_suspended` or
  `auth.tenant_not_found`) on the cookie and the bearer client, and keeps the session: on `getMe` (through its silent refresh) and on the bearer client the
  error's status stays `0`, so `AuthProvider` does not sign the user out. The cookie client's explicit `refresh()` is a plain
  POST and throws with the wire status, `403` or `404`, and the code. **Apply to a derived backend:** a client that switches on the error of a refresh can read
  `error.code` to tell a refused tenant from a network failure; nothing else changes, and the wire contract is unchanged.
- `GET /capabilities` reports `tenants: { registry: boolean }`, `true` when a tenant registry is bound and `tenants.mode` is not
  `off`. The conformance file `wire-contract.json` lists `tenants` among the members; the capabilities `schemaVersion` does not
  change. **Apply to a derived backend:** a client that compares the whole capabilities object, or pins its ETag, sees a new
  member and a new digest.
- `AuthEventsAdminService.exportEvents` walks the authentication event log of one tenant, or of the platform plane for a platform
  actor, newest first, as an async iterable that pages the store itself up to `events.maxExportRows`. An abort of its `signal`
  throws the signal's reason at the next pull, where the audit closes `failed`; a `break` after the abort closes it `succeeded`
  with `completed: false`, and a signal already aborted at the first pull records nothing. `purgeEvents` and `purgeEventsAcrossTenants` delete up to `limit`
  (1 to 10,000) events older than `before` for a platform actor and report `deleted` and `isComplete`; a store failure answers
  `503` with the outcome unknown and is never retried. Each is audited (`auth.events.exported`, `auth.events.purged`) before the
  store is asked. The port now states that `purge` deletes as many as `limit` allows. **Apply to a derived backend:** a store that
  caps a purge batch under `limit` of its own must stop doing so, or a purge reports itself complete too early.
- `AuthEventsAdminService` counts the authentication events: `countByReason` and `countByIp`, and `countByReasonAcrossTenants` and
  `countByIpAcrossTenants` for a platform actor. `countByIp` shows the busiest addresses as a network and a keyed handle, never the
  address, asks the store for one more than `topN` (1 to 50) and reports `isComplete`; `distinctAccounts` counts an account as its
  plane, tenant and user id together, never a bare user id. Each call is audited as `auth.events.read`
  before the store is asked. `describeConfig` also reports `maxExportRows`. **Apply to a derived backend:** nothing is required; a
  store passes `runAuthEventPortConformance` to be sure of the order, the empty answer and the account count of `countByIp`.
- `AuthEventsAdminService.listEventsAcrossTenants` on the admin entry point: a platform actor reads the event log of up to 50
  tenants, or of every tenant and the platform plane, newest first. Each view also carries the `tenantId` of its row (the empty
  string for the platform plane). A dashboard actor and the system caller are refused with `403` before the store is asked. The
  cursor is sealed to the kind of read and the tenants it named, and the audit record carries the scope and a tenant count, never a
  tenant id. New types: `AuthEventViewAcrossTenants` and `ListAuthEventsAcrossTenantsInput`; `AuthEventsPage` is generic over its
  view.
  **Apply to a derived backend:** nothing is required.
- `@bymax-one/nest-auth/testing` gains a conformance kit for the authentication event port: `runAuthEventPortConformance`, `authEventPortConformanceCases`, `authEventConformanceCaseNames`, `AuthEventCaseSkipped`, the `AuthEvent*` option, report, case and adapter types, and `createInMemoryAuthEventStore`, a reference store to compare against (for tests, not for production). A host that writes its own `IAuthEventRepository` passes `{ repository, reset? }` and runs the cases with any test runner; `reset` is needed only by the case that purges across every tenant, and `requireAll` turns that skip into a failure.
  **Apply to a derived backend:** nothing is required until the host runs the kit, and then its store has to keep every rule the port states. `append` stores each field as given (a null stays null, `''` is the platform tenant, an address keeps its case, a user agent is not cut) and copies the record; appends that overlap are all kept. A read is scoped by one tenant, by up to 50 tenant ids, by the platform plane or by none, and `email` and `ip` are compared exactly. `from` is inclusive, `to` is exclusive and an instant keeps its milliseconds. Pages come newest first, rows that share an instant keep one order, the cursor is opaque, never empty and at most 1,024 characters, it survives an `append` or a `purge` between pages, and the last page has none. `purge` deletes the rows strictly before `before` (all tenants when `tenantId` is absent, the platform's rows for `''`), at most `limit`, and answers how many it deleted; the counts then agree with the reads. `countByReason` has one row per type and reason (a null reason stays null) and `countByIp` one row per stored address, busiest first, cut at `topN`, with the accounts of that address counted once (an account is its plane, tenant and user id together, so one id in two tenants is two accounts) and an event with no account counted for none; both are exact beyond a page. The kit runs against a test database: it writes events dated 2001 to 2019, so a store that expires rows with a TTL, or that drops or refuses old partitions on `at`, loses them; its `purge.platform-scope` case deletes every platform event dated before its day, and `reset` empties the database.
- The wire contract gains an `authEvents` section: the event types of the authentication event log, the reasons each one may carry, whether a type only ever carries a null reason (`nullReason`), and the values of `via`. **Apply to a derived backend:** a backend that stores or filters the log accepts exactly these types and reasons; the library stores a reason outside the list of its type as null.
- The authentication event port, session revocations: the module now records `sessions_revoked`, one
  row for each revocation `onSessionsRevoked` is told of, on the dashboard and the platform plane, with the same
  options and `events.types` as the earlier types. The row carries the reason and the session family where the
  revocation knows it (a logout, a refresh-token reuse). A revocation the store refused is neither announced nor
  stored, and an account without an id stores no row. With `events.mode: 'required'` a refused row answers
  `503 auth.service_unavailable` after the sessions were ended; the caller's later writes still run and a later
  write's own error is the one it gets, with two exceptions: a reactivation sweeps before it writes the status, so a refused
  row leaves the account suspended and repeating the call completes it, and the refresh of a blocked or removed account
  answers `503` in place of its own error, after the sessions ended. The scheduling and the cancelling of an account deletion store
  their rows after the date is written or withdrawn. A login over the session limit stores its `login`
  row, ends the older sessions and, when the eviction row is refused, removes the session it opened and answers
  `503` with no token and without `onNewSession`; a removal that fails is logged and the session expires on its own. With `events.mode: 'required'`, a logout answers only after
  every row it started has settled, whether it succeeds or fails, and the error it already raises is not replaced by a
  refused row.
  **Apply to a derived backend:** nothing is required. A host that enabled `events` receives these rows, so the
  log grows by one row per revocation: the rows count revocations, not user actions, so a logout stores
  `sessions_revoked` rows beside its `logout` row. A host that wants fewer rows leaves `sessions_revoked` out of
  `events.types`.
- The authentication event port, account events: the module now records `email_verified`, `unlock`,
  `password_changed`, `password_reset` and `email_changed` on the dashboard plane, with the same options and
  `events.types` as the earlier types. `email_changed` carries the new address and every other type the
  account's own. The address and agent are those of the request, as `rateLimit.clientIpSource` resolves them;
  `unlock` is a service method with no route, so it stores the placeholder address and an empty agent, and it has
  no account id since the call names the account by its address. Each is stored after the change it describes and
  after its hook or notice. `PasswordResetService.changePassword` takes an optional trailing `client` (address and
  agent, typed `AccountEventClient`, now exported) that the route passes; a host that calls it directly without one stores the placeholder.
  With `events.mode: 'required'` a refused append answers `503 auth.service_unavailable` with the change already
  written. A record never delays a session sweep or a notice: it runs after them, so an append that hangs or is
  refused keeps neither from running, and when the sweep or the notice is refused too, the caller gets that
  error rather than the append's. `POST /email/change/confirm` now builds its hook context from the request (the
  `dashboard` plane, address, agent and sanitized headers, no user), so `onEmailChangeLifecycle` receives them for a
  confirmation too, where it used to receive an empty context.
  **Apply to a derived backend:** nothing is required; a host that enabled `events` receives these types. A host that
  constructs `PasswordResetService` by hand now has the event recorder as its last parameter, after the tenant gate.
- `TenantAdminService.createTenant(input, actor)` and `updateTenant(tenantId, expectedVersion, patch, actor)` in the admin subpath. Both take a platform-plane caller or a named system actor, validate their input before any I/O, record `auth.tenant.created` / `auth.tenant.updated` (`requested`, then `succeeded` or `failed`) and refuse to write when no audit hook is configured. A stale `expectedVersion` answers `409 auth.tenant_conflict` with `details.field: 'version'`; a taken id, host label or domain answers the same code naming the field. After the registry write the cached entries of the tenant are overwritten at once, owner row first and then the names it holds, so a lookup that follows is not held back by the cache TTL. The id entry is written only when the cache holds no newer version of the row, so two writers that cross end on the newer one, except that a create always replaces the entry (one whose cache step finishes after a later write of the same new tenant puts version 1 back for up to `cacheTtlSeconds`); a tenant the host re-created outside the library under an id whose higher version is still cached is seen after at most `cacheTtlSeconds`. A failure of that overwrite reaches the caller as `503` and the registry write stands: the audit trail then says `succeeded` with `cacheUpdated: false`, a repeated create answers a collision on `id`, and an update with the version the registry now holds rewrites the cache. The row the registry answers must be the one the port promises (a create at version 1 and `active`, an update at the expected version plus one, for the same id); any other answer, and a malformed row, is closed `failed` with `registryAnswered: true`, leaves the cache untouched and answers `503 auth.tenant_registry_unavailable` or `500 auth.internal`. A domain list with a hole is refused, and so is a domain that is the base domain or sits at any depth under it. Metadata keys and values are counted in characters. A registry call that rejects with anything but a collision closes the audit `failed` with `outcomeUnknown: true`; a collision, a missing tenant and a stale version stay plain `failed`. A host label may not start with `xn--` (a custom domain may be a punycode name), and a reserved label is refused in any case. A display name is counted in characters, as an id is. `describeConfig()` reports `canCreate` and `canUpdate`, the registry methods only: a write also needs an `onAdminAction` hook. `TenantGateService` is now exported from the package so the admin subpath can reach the cache. **Apply to a derived backend:** `create` and `update` on `ITenantRegistry` are optional. A registry that implements neither changes nothing: its writes answer `auth.feature_not_configured` and `describeConfig()` reports `canCreate` and `canUpdate` false. A registry that implements them meets the create and update cases of `runTenantRegistryPortConformance`, and the host configures `onAdminAction`, or a write is refused. The cache overwrite is the library's own and is not in `conformance/`: nothing to mirror.
- `TenantAdminService.suspendTenant`, `resumeTenant`, `scheduleTenantDeletion` and `cancelTenantDeletion`: the four status writes, with the same actor rule, validation, audit trail (`auth.tenant.suspended`, `resumed`, `deletion_scheduled`, `deletion_cancelled`) and cache overwrite as the first two. Each reads the row and decides on it: a request that changes nothing answers with the row and records no event, one the status forbids answers `409 auth.tenant_conflict` with `details.field: 'status'`, before any event, or after `requested` when the instant of a pending deletion passes while the write waits for the audit hook or, in a cancel, for Redis (the record is then closed `failed`), and a write that finds the row moved on re-reads and decides again, up to three attempts under its one `requested` event. Cancelling restores `suspended` when the tenant was suspended before the deletion was scheduled and `active` otherwise; resuming clears `suspendedAt`. **Apply to a derived backend:** the conformance kit (`runTenantRegistryPortConformance`) now updates `suspendedAt` and `deletionScheduledFor` with an instant that holds milliseconds. A store whose columns keep whole seconds (a `timestamp(0)`, a seconds-precision column) now fails the kit: keep milliseconds in both columns. The status writes compare those two instants by epoch milliseconds, so a store that cuts them answers `503 auth.tenant_registry_unavailable` on a suspend or a schedule and closes the record `failed`.
- `auth.tenant.deletion_due`: a lookup that reads a `pending_deletion` row whose instant has passed reports it once, at least once overall, through `onAdminAction` (actor `system`), after it reads the tenant again from the registry and finds it still pending at the same instant, so a deletion cancelled or moved while an old cache entry lives is not reported. The library still deletes nothing. The report comes from a lookup: a tenant nobody looks up is never reported, and nor is any while `tenants.mode` is `off`; a host that needs certainty lists the pending tenants itself. The host reads the tenant again right before it purges. **Apply to a derived backend:** nothing is bound by the contract: the action name is in no `conformance/` file. A host whose `onAdminAction` switches on `event.action` receives one more value, `auth.tenant.deletion_due` (actor `system`), and ignores it or purges after it reads the tenant again.
- **Tenant registry reads, in observe mode.** A host that binds `BYMAX_AUTH_TENANT_REGISTRY` and sets
  `tenants.mode: 'observe'` gets a gate that looks every resolved tenant up in the registry through a bounded cache
  (only the gate fields are cached; fills use `NX`) and reports an unregistered tenant instead of
  refusing it: the `AUTH_TENANT_UNREGISTERED` and `AUTH_TENANT_UNUSABLE` events (level `log`, once per window per tenant and reason) and the
  `bymax_auth_tenant_refusals_total{reason}` counter. Nothing is refused.
  An IP host is no tenant and never reaches the registry or the cache. **Apply to a derived backend:** nothing changes while `tenants.mode` is `off`, the default. To turn observe mode on, bind `BYMAX_AUTH_TENANT_REGISTRY` to an `ITenantRegistry` with `findById`, `findByHostLabel` and `findByDomain`; the module refuses to start when the provider is absent or lacks one. The two events and the counter are the library's own, not in `conformance/`.
- `registryTenantResolver(...)` resolves the tenant from the request host against the registry, and the optional
  `controllers.tenantProbe` route answers only whether a tenant exists for a host (it needs `registryTenantResolver`), and it has its own throttle row, `tenantProbe`, 20 requests per 60 seconds (`throttleConfigs`). **Apply to a derived backend:** nothing, for a host that writes its own `tenantIdResolver`: the resolver is an ordinary function and the probe route is off unless `controllers.tenantProbe` is set. A derived backend that serves the probe adds `GET /tenants/probe` (no authentication) and its throttle row (`conformance/openapi-operation-security.json` and `rateLimits.tenantProbe` in `wire-contract.json`).
- `TenantAdminService` on `@bymax-one/nest-auth/admin`: `listTenants`, `getTenant` and `countTenants`, for a
  platform administrator or a named system caller only, and `describeConfig()`, which takes no caller. A registry that does not
  implement `list` or `countByStatus` answers `auth.feature_not_configured`. **Apply to a derived backend:** nothing beyond what the bullet says: a registry without `list` or `countByStatus` answers `auth.feature_not_configured`; implement them to enable the reads.
- **`revokeUserSession` accepts `{ sessionId }`.** `AdminUserDetail.sessions[].id` is the first 8 characters of a
  session hash, and the method took only the 64-character `sessionHash`, which no admin result carries, so a back
  office could not end one session through `./admin` alone. The input is now exactly one of `{ sessionId }` or
  `{ sessionHash }` (both or neither is `auth.validation`), typed as the exported `SessionRevocationInput`: a call
  with neither key or with both no longer compiles, and a controller that forwards an untyped body still does. The
  id is resolved only among the sessions of that account in that tenant, after the actor checks and inside the
  audited run: no match is `auth.session_not_found`, two sessions sharing the id end neither and answer
  `auth.account_state_conflict`, and a store fault while listing is raised as itself. The hash appears in no result
  or audit event, and in no error the library builds (an error raised by the store itself can carry its key, which
  holds the hash). A `sessionId` needs `sessions.enabled`: without it nothing lists the sessions, so a live session
  answers `auth.session_not_found`; use `{ sessionHash }` there. The id is a prefix of the refresh-token hash, so it
  changes when the session refreshes: on `auth.session_not_found`, read the account again with `getUser` and use
  the new id. **Behavior change:** `{ sessionHash, sessionId: null }`, which was accepted with `sessionId` ignored,
  is now `auth.validation`, as is a `sessionHash` of `null` beside a `sessionId`; a key set to `undefined` still
  counts as absent.
  **Apply to a derived backend:** a caller that sends `{ sessionHash, sessionId: null }` (or the reverse) must omit
  the null key. Nothing else changes: `{ sessionHash }` keeps working and no wire contract moves.
- **`oauth.google` accepts `idTokenAudiences` alone.** A backend whose only client is a native app no longer has to
  configure the browser redirect flow to accept Google ID tokens: `oauth: { google: { idTokenAudiences: [...] } }`
  boots in every `tokenDelivery`, registers the ID-token verifier and no redirect plugin, so `GET oauth/google` and its
  callback answer `401 auth.oauth_failed` as for any provider that is not configured, and the discovery document lists
  Google under `idTokenProviders` and not under `redirectProviders`. The three credentials stay all-or-none: one or two
  of them, an empty one, one given as `undefined` or as a value that is not a string, or a Google group with neither
  the credentials nor audiences stops the boot naming the field, and the message never holds the value. The option type
  is now a union that keeps those forms out at compile time.
  **Apply to a derived backend:** a configuration with the three credentials behaves as before, except that a value
  that is not a string (a `URL`, a `Buffer`) is now refused at boot, where the redirect plugin was registered. To
  sign in by ID token alone, leave all three keys out of the block; a key passed as `undefined`, such as an
  unset environment variable read into it, is refused, not read as left out. A host that reads
  `options.oauth.google.clientId`, `clientSecret` or `callbackUrl` as a `string` now sees `string | undefined`
  and has to narrow it.
- **Scheduled account deletion (#580).** With `accountDeletion.graceDays` above `0`, `POST account/delete` schedules the
  deletion instead of carrying it out; with `0`, the default, it deletes at once, as before.
  What is added:
  - `accountDeletion: { graceDays }` (an integer from `0` to `90`, default `0`).
    A value above `0` is checked at boot: `controllers.accountDeletion: true`, together with `oauth` a mounted
    password reset, so an account that signed up through a provider can set a password to cancel with, and a
    user repository that implements `scheduleDeletion`, `cancelScheduledDeletion` and `beginDeletion`.
  - Three optional methods on `IUserRepository`, `scheduleDeletion`, `cancelScheduledDeletion` and
    `beginDeletion`, the optional columns `deletionScheduledAt` and `deletionStartedAt` on `AuthUser`, and the
    types `ScheduleUserDeletionParams`, `ScheduleUserDeletionOutcome`, `CancelScheduledDeletionOutcome`,
    `BeginUserDeletionParams` and `BeginUserDeletionOutcome`.
  - The error code `auth.account_pending_deletion` (`403`). An account with a recorded due date is refused
    on the dashboard sign-in, refresh, MFA, OAuth and e-mail change confirmation routes and on every route
    behind `UserStatusGuard`; a route behind `JwtAuthGuard` alone, such as `GET /me`, accepts the access
    token until it expires. Password reset (the public forgot and reset routes), e-mail verification and logout stay open; `password/change` and `password/set` are behind `UserStatusGuard` and refuse. An API key does not
    read the account state of the user who created it, as it does not for a blocked account today.
  - The event types `account_deletion_scheduled` and `account_deletion_cancelled` in the event vocabulary.
  - The e-mail kind `accountDeletionScheduled` (a notice with the due date, no credential), the optional
    `IEmailProvider.sendAccountDeletionScheduledNotification(tenantId, email, deleteAfter, locale?)`, and the
    catalogue entry of the default provider.
    **Apply to a derived backend:** code with an exhaustive `Record` over `AuthEmailKind`, or a full
    `AuthEmailCatalogue`, must add `accountDeletionScheduled`. `deletionScheduledAt` and `deletionStartedAt`
    become reserved names on the user row, typed `Date | null` and checked whatever `graceDays` is: a string
    in either column makes the account read fail, and a date in `deletionScheduledAt` refuses the account. A
    host that writes the date itself must call `AccountStatusService.invalidate({ userId, tenantId })` and
    revoke the account's sessions, since the status cache and the issued tokens do not learn of it otherwise.
    Nothing else is required.
  - With `graceDays` above `0`, `POST account/delete` answers `202` with `{ deleteAfter }` instead of `204`, after every
    session has ended, and the client's `deleteAccount` returns that date (`undefined` for a deletion at once). The
    generated document states both answers, and the route's `409 auth.account_state_conflict` (the account moved
    under the request) is declared with the others.
  - A scheduled deletion that names workspaces writes the date first and changes a workspace only after it. A
    refused or repeated schedule (`auth.account_state_conflict`, `auth.token_invalid`, or the stored date
    answered again) leaves every workspace as it was. The sole-owned workspaces are read once more after
    `beforeAccountDeletion`. When the account solely owns a workspace, an empty list, a workspace acquired
    meanwhile, or a workspace the body names but the first read did not list (it is never judged or applied)
    answers `auth.last_owner`, naming it, before any session ends. An entry that fails withdraws the date, drops
    the cached status and rethrows the entry's own error, with no e-mail, hook or event. The failing entry may
    itself be stored (a workspace write lands, then dropping the cached access throws), and every entry before
    it stays applied. A failed withdrawal is logged as `scheduled_deletion_withdrawal`: the account stays
    scheduled and the caller got an error, so cancel it, then ask again; a repeat finds the stored date and
    applies no entry. A repeat that arrives while the entries run answers `202` with the date, which is
    withdrawn if the first request's entry fails; a cancel that lands meanwhile does not stop the entries. An
    entry refused at write time leaves the account's sessions ended when `graceDays` is above 0; with
    `graceDays: 0` no session ends first.
  - `POST account/delete/cancel` now declares, in the generated OpenAPI document and in
    `conformance/openapi-operation-errors.json`, the four blocked-status answers it could already give: `403
auth.account_banned`, `auth.account_suspended`, `auth.pending_approval` and `auth.account_inactive`. They
    answer a recovery code given for an account whose status blocks sign-in and that has nothing scheduled; not
    every cancel of such an account. `auth.account_pending_deletion` is not listed: the route never answers it.
    **Apply to a derived backend:** nothing changes at runtime. A client generated from the document gains the
    four cases; regenerate it, and add a branch for them if it switches on the route's codes.
  - The public route `POST account/delete/cancel` (`AUTH_ACCOUNT_ROUTES.cancelDeletion`, client
    `cancelAccountDeletion`) withdraws a scheduled deletion on the account's own proof: e-mail, password and, for
    an account with a second factor, its code. A wrong password, an unknown address and an account without one answer alike and count toward
    the sign-in lockout; a wrong second-factor code counts toward the sign-in challenge's attempt limit. An
    account that signed up through a provider sets a password through password reset first. It has its own
    throttle row, `accountDeletionCancel`. Every accepted password leaves `AUTH_ACCOUNT_DELETION_CANCEL_PASSWORD_ACCEPTED`, whatever the second factor
    then answers, and a complete proof also leaves
    `AUTH_ACCOUNT_DELETION_CANCEL_PROVED`, whether or not a deletion was scheduled. Both carry the tenant and the
    account and never the address. The answer is the same `204` whether or not a deletion was scheduled, and `409
auth.account_state_conflict` once the final deletion has begun. With `events.mode: 'required'`, a cancel can
    clear the date and then answer `503`; the repeat answers `204` and records no event. An account removed in
    between answers `401 auth.token_invalid`, not `204`, and the transition lock can answer `409
auth.mfa_state_conflict`. A recovery code, or a secret held under a retired key, works on an account whose
    deletion is scheduled: the write that spends the code, or re-encrypts the secret, accepts an account pending
    deletion. The route is mounted with
    `controllers.accountDeletion` whatever `graceDays` is, so an account scheduled before a change to `0` can
    still cancel, and `beforeLogin` does not run on it.
  - `AccountDeletionService.cancel(ref, context?)`, which withdraws a deletion without a proof for a caller that
    already holds one, and `AccountDeletionService.finalizeDue(ref, context?)`, which a host job calls for each
    account whose date has passed. It answers `deleted`, `not_found`, `not_scheduled`, `not_due` or `blocked`.
  - The hooks `onAccountDeletionScheduled` and `onAccountDeletionCancelled`, with the types
    `ScheduledDeletionAccount` and `CancelledDeletionAccount`.
    **Apply to a derived backend:** a host that enables a grace period must have its client accept `202` as well as
    `204` and give a person without a password a way to reach password reset; lowering `graceDays` to `0` later leaves already
    scheduled accounts scheduled, and `cancel` and `finalizeDue` still need their repository methods.
  - A workspace ownership hand-over, including the one a deletion asks for, and a role change to the owner role
    refuse a receiver whose account is scheduled for deletion (`auth.validation`, naming `userId`).
    **Apply to a derived backend:** `transferOwnership`, a `transfer` entry of `deleteAccount` and a `changeRole`
    to the owner role that named such a receiver succeeded before and now answer `400 auth.validation`; a host that offers the receiver list should leave
    out accounts whose `deletionScheduledAt` is set. Roll a grace period out to every instance together. An instance still on the
    earlier version reads the new cached pending marker as not blocked, and a cached status written by the earlier
    version stays valid until its TTL (`userStatusCacheTtlSeconds`), so a scheduled account can pass the account
    check on such an instance for that long.
- **`oauth.centralCallback`: one provider redirect for many hosts.** With `enabled: true`, the provider returns to one
  central host, which stores a one-time `oh:{sha256(code)}` record (it names the account by id, with no token, address
  or profile; TTL `handoffTtlSeconds`, 10 to 120, default 60) and redirects the browser to `<originHost>/<routePrefix>/oauth/handoff?code=` (or to `oauth.centralCallback.handoffPath`, the whole public path of that route, when the app is not mounted at exactly `/<routePrefix>`: under `setGlobalPrefix('api')` alone it is `/api/oauth/handoff`). That route,
  `GET oauth/handoff` (`AUTH_OAUTH_ROUTES.handoff`, throttle row `oauthHandoff`, 10 a minute per address), spends the
  code, compares the host and the sha256 of the `oauth_state` cookie, and only then signs the account in. Options:
  `allowedHosts`, `isAllowedHost` (only a strict `true` allows a host), `handoffTtlSeconds` and `handoffPath`. An entry without a
  port allows only the default port of the scheme the server redirects to. Boot refuses the mode unless the redirect
  URLs are paths, `tokenDelivery` is `cookie` or `both`, every provider's `callbackUrl` shares one host, the
  `allowedHosts` entries parse (a wildcard over a single-label host is refused, except `*.localhost`) and one of the
  two host rules is set, `handoffPath` (when set) is a path with no `//` that ends in `/oauth/handoff`, and, with `handoffPath` unset, no provider `callbackUrl` path contains `//` (the router answers `404` to it) or ends in `/oauth/<provider>/callback` after a mount other than `/<routePrefix>` (one trailing slash on the `callbackUrl` is accepted, and a non-ASCII `routePrefix` is compared in the form a URL
  reports); a provider named `handoff` is refused in every mode. Capability `auth.oauth.centralCallback`.
  See the README section "Central OAuth callback".
  - **Wire contract.** New `oh:` record; `originHost` on the `os:` record; the code
    `auth.oauth_origin_not_allowed` (400, initiation only); the throttle row `oauthHandoff`; the log event
    `AUTH_OAUTH_HANDOFF_REFUSED`. A refused handoff answers `401 auth.oauth_failed` (or redirects to `errorRedirectUrl` when one is set); the cause is only in the log
    reason. `service_unavailable` and any code outside the account and invitation refusals pass through unchanged.
  - **Apply to a derived backend:** nothing changes while `centralCallback.enabled` is not `true`. A derived backend
    that implements the OAuth state record adds `originHost` to `os:`,
    the `oh:` record and the `GET oauth/handoff` route before it turns the mode on, and takes the new code and
    throttle row from `conformance/`.
  - **With the mode off, `GET oauth/handoff` answers `404`** for any query, a malformed or missing `code` included, and leaves
    the `oauth_state` cookie as it was.
  - **The client does not refresh after a `401` from the handoff route** (`oauth/handoff` joins the refresh skip list,
    under the consumer's `routePrefix`): a refresh would replay a code the first request already spent.
  - **A sign-in in flight during a deploy.** An `os:` record written before the upgrade has no `originHost`: with the
    mode on, the central callback refuses it (`401 auth.oauth_failed`) and the user starts the sign-in again; a record
    that has an `originHost` is refused with the mode off, so a rollback does the same.
  - Under `events.mode: 'required'`, an invitation is completed before the sign-in is recorded: a failing event store
    at the handoff answers `503`, leaves the membership written, opens no session and spends the code; a new sign-in
    works afterwards.
  - **Log context.** `AUTH_OAUTH_PROVIDER_ERROR` is logged under the Nest context `OAuthCallbackFlow`, not
    `OAuthController`; the event name and its fields do not change. A log filter on the context should match both.
- `WorkspaceAdminService` gains `suspendWorkspace`, `reactivateWorkspace` and `restoreWorkspace` (#578, stage 2), audited as `auth.workspace.suspended`, `auth.workspace.reactivated` and `auth.workspace.restored` before the write. Suspend and reactivate are for a platform actor; restore also takes a dashboard actor of the tenant. `WorkspaceService.changeStatusForOperator` and the `OperatorWorkspaceChange` type carry the write; the new error code `auth.workspace_status_conflict` (`409`) answers a workspace not in the status the action starts from. The three answer an `AdminWorkspaceChange` (new, exported from `/admin`): the workspace fields always, and `memberCount`, `owners`, `ownerCount` and `pendingInvitationCount` only when the repository has a `list`; without it the calls still work and those four are absent (`getWorkspace` still answers `501`). The `requested` event carries `details: { to }` and the closing event adds `from`, the status read before the write.
  **Apply to a derived backend:** `WorkspaceAuditEvent` gains `workspace.suspended` (with an optional `reason`) and `workspace.reactivated`, and every event may carry `actorPlane` and `actorId`. A host `IWorkspaceRepository.updateStatus` and `IWorkspaceAuditRepository.append` must store the two new types and the two new fields (an adapter with a closed type column rejects them), and the conformance kit has a new case, `ws.status.operator-round-trip`, which checks the status, the schedule and the compare-and-set through the repository but does not read the audit row back: the port has no way to, so the kit does not verify that your store keeps the types, `actorPlane`, `actorId` or `reason`. `WorkspaceAuditType` and `WORKSPACE_AUDIT_TYPES` list the two new types; a client that switches on the type needs a branch. A member's `scheduleDeletion` or `restore` that loses a race to a suspension now answers `409 auth.workspace_status_conflict` where it answered `404`. `suspendWorkspace`, `reactivateWorkspace` and `restoreWorkspace` return `AdminWorkspaceChange`, a type with the four directory fields optional; a host that read `memberCount` or `owners` from their answer checks for it. `POST /account/delete` can answer `409 auth.workspace_status_conflict` when a workspace it schedules for deletion is suspended after the check. A workspace whose owner's membership was removed (the owner scheduled the deletion, then deleted their account) can be restored by an operator during the grace period, and comes back `active` with **no owner**: `ownerCount` is `0` when the repository has a `list`, no member can become owner through the library, so the host assigns one in its own store, and the restore cancels the deletion that owner asked for. The `reason` of a suspension is also in the event `onWorkspaceEvent` receives: do not forward it to a member. The documentation now says that no member, rather than no one, can restore such a workspace. `AdminWorkspaceSummary` reads are unchanged. `WorkspaceAdminService` is now built with `WorkspaceService`, `WorkspaceAccessService` and `AdminAuditRunner`; a host that constructs it by hand passes them, and one that takes it from `BymaxAuthAdminModule` changes nothing.
- `runUserDeletionPortConformance`, `userDeletionPortConformanceCases`, `userDeletionConformanceCaseNames`, `createInMemoryUserDeletionStore` and the `UserDeletion*` types in `@bymax-one/nest-auth/testing`: the conformance kit for `scheduleDeletion`, `cancelScheduledDeletion` and `beginDeletion`, with a reference in-memory store. A pass on one run does not prove an adapter atomic.
  **Apply to a derived backend:** nothing is required; a host that writes the three methods runs the kit with `requireAll: true`.

### Changed

- A parameter an admin operation names is now either honoured or refused, never silently dropped. `PlatformAdminService.listAdministrators` (`query`, `statuses`, `cursor`, `limit`), `suspendAdministrator` (`reason`), `changeOwnPassword` (`sid`) and `AuthAdminService.createUser` (`password`, `role`, `emailVerified`) answer `auth.validation` for a parameter that is an own accessor or is inherited from a prototype, where they used to read it as absent; the getter never runs. An absent `query`, `statuses`, `cursor` or `limit` returned a wider or first page, an absent `reason` let the suspension through without the reason, an absent `sid` ended every session of the caller, the caller's own included, instead of sparing it, and an absent `password`, `role` or `emailVerified` created the account without it. `WorkspaceAdminService.listMembers` and `listPendingInvitations` answer `auth.validation` for an inherited `cursor` or `limit`, where they used to read it as absent and return the first page; an own accessor is still read. `AuthAccountAdminService.listUsers` and the workspace list filters keep accepting accessors and inherited values, and `listUsers` now reads `cursor` once, so the value that is validated is the value that is used. An own data property set to `undefined` is still absent. A name an operation does not know is still ignored by these reads. `AuthAccountAdminService.suspendUser` now answers `auth.validation` for an input (the third argument) that is neither absent, `null` nor an object that is not an array (`suspendUser(ref, actor, 'abuse')` and `suspendUser(ref, actor, ['abuse'])` used to suspend without the reason; `null` stays absent), and `requireEmailReverification` answers `auth.validation` for a `send` that is not a boolean or for options that are neither absent, `null` nor an object that is not an array, before it writes anything (`send: 'true'` used to send nothing and say nothing). `null` options used to throw a `TypeError` after the account was already marked unverified and now send nothing, as `false` still does. `countUsersAcrossTenants` answers `auth.validation` for params that are not an object: `countUsersAcrossTenants('alice', actor)` used to count every account, and `null` or `undefined` used to throw a `TypeError`. `WorkspaceAdminService.suspendWorkspace` and `TenantAdminService.listTenants` are new in this release and refuse from the start: `suspendWorkspace` an inherited `reason` (an own accessor is read) and an input that is neither absent, `null` nor an object that is not an array, `listTenants` an own accessor or an inherited parameter. **Apply to a derived backend:** pass these parameters as own data properties. A host that builds them from a class instance or an object with a prototype must copy the values onto a plain object before the call (`{ limit: dto.limit, reason: dto.reason }`): `{ ...dto }` turns an own getter into a value but does not copy a field that lives on the prototype. A plain object literal or a `JSON.parse` result needs no change.
- The operation error table and the generated OpenAPI document gain a `tenant` layer: the operations the gate guards list
  `auth.tenant_not_found` and `auth.tenant_suspended` under `enforce`. Under `observe`
  only `auth.tenant_not_found` is listed, and only on the routes that resolve the tenant from the request when
  `registryTenantResolver` is the resolver. With `mode: 'off'` nothing is added. **Apply to a derived backend:** a client generated
  from the OpenAPI document gains two members in the error unions of those operations; regenerate it, and handle or pass through
  the two codes.
- `createSilentRefreshHandler` and `createClientRefreshHandler` now keep the session when a refresh answers `403` or `404`
  with a library code that is not a terminal refresh code: it is treated like an outage, not as a refusal of the credential. A
  `403` or `404` without a code still ends the session as before. The body is read only for a `403` or a `404`, up to 4 KiB.
  **Apply to a derived backend:** a proxy in front of the API that answers `403` or `404` with a body of its own, or without the
  library's error envelope, still ends the session; one that forwards the library's envelope keeps it.
- The OAuth callbacks and the handoff now ask the tenant gate about the tenant of the stored flow. The ordinary callback asks after its state is consumed, the central callback after its state and its code are present, and the handoff after the code is spent and the browser, host and tenant proofs hold; the provider is asked for nothing before. In `enforce` the outcome is that a suspended or pending-deletion tenant answers `403 auth.tenant_suspended`, an unknown one `404 auth.tenant_not_found` and a registry that cannot answer `503 auth.tenant_registry_unavailable`, or the same code in `error=` at `errorRedirectUrl` when one is set; the code is spent, and a failed proof still answers `auth.oauth_failed` without asking the gate. In `observe` the same lookups are counted for each lookup and logged once per tenant, reason and cache window, and the sign-in goes on. A central-callback origin is also admitted when its host resolves to a registered tenant of any status, on the default port of the scheme only, for a gate bound to a `registryTenantResolver` and only when `isAllowedHost` is not given; at the central callback and the handoff a registry outage refuses the origin, logs `host_check_failed` and counts `registry_unavailable`, while a sign-in start answers `503 auth.tenant_registry_unavailable` from the resolver before the origin is checked. Boot now accepts an empty `allowedHosts` without `isAllowedHost` when `tenantIdResolver` is a `registryTenantResolver`, and still refuses it otherwise; the message names the third way. **Apply to a derived backend:** a domain a tenant lists in the registry is now admitted as an origin, so list it only while its DNS points to your deployment. Giving `isAllowedHost` keeps the decision with your function.
- The guards, the token verifier, the WebSocket ticket redeem and the service-key guard now ask the tenant gate about the tenant of the credential. `JwtAuthGuard` and `OptionalAuthGuard` with `enforceTenantBinding`, and `AuthTokenVerifierService` (so `WsJwtGuard`) when it is given the request, ask after the tenant the host resolves to has matched the token's; `WsTicketService.redeem` asks about the tenant of the ticket whether or not the binding is on, after the binding and before the session is read; `ApiKeyGuard` asks about the tenant that owns a key, with or without a `tenantIdResolver`, after the ownership check and before the scope check. In `enforce` the outcome is the answer `403 auth.tenant_suspended`, `404 auth.tenant_not_found` or `503 auth.tenant_registry_unavailable`, with a refused key audited `denied` with the new reason `tenant_unusable`, naming the key, and an outage of the registry or Redis as `store_error`, and a guard built without the gate answering `auth.feature_not_configured`. In `observe` the same lookups are counted and logged, and the request goes on. **Apply to a derived backend:** `ApiKeyAccessEvent.reason` gained `tenant_unusable`; an `onApiKeyRequest` hook that switches on it must handle it or let it fall through.
- Refresh, the MFA challenge, the invitation accept, the e-mail change confirm and the workspace invitation preview, accept and accept-signup now ask the tenant gate about the tenant of the record the request presents. Each service asks before it reads or writes the account row and before it spends the credential: refresh on the session the presented token or its grace pointer holds, before the rotation script runs, and not at all when only the consumed marker is left; the MFA challenge for a tenant dashboard temp token (the platform plane has no tenant), before the lockout counter is read; the invitation accept after a plain read of the invitation and before its single-use read, and not with `tenants.mode` `off`; the e-mail change confirm before the link is consumed; the workspace invitation routes after the record is read. A request whose credential is missing or invalid never reaches the gate and is answered as before. In `enforce` the outcome is that a suspended or pending-deletion tenant answers `403 auth.tenant_suspended`, an unknown one `404 auth.tenant_not_found` and a registry that cannot answer `503 auth.tenant_registry_unavailable`, with the invitation, the e-mail change link and the MFA temp token left unspent and a refresh that hit the grace window left a grace use. In `observe` the same lookups are counted and logged and the request goes on. **Apply to a derived backend:** `EmailChangeService`, `InvitationService` and `WorkspaceInvitationService`, which the package exports, gained an optional last constructor parameter, the `TenantGateService`; a subclass or a hand-built instance that leaves it out asks nothing with `tenants.mode` `off` or `observe`, and is refused with `auth.feature_not_configured` under `enforce`; one that wants the lookups passes the gate.
- `POST /email/change` accepts a missing `currentPassword` for an account with no password and asks its recent sign-in instead; an account with a password keeps the password proof and its attempt counter. `ChangeEmailDto` is not exported by any public path, and the route only accepts more than before. **Apply to a derived backend:** a backend that serves the route accepts the request without `currentPassword` for an account with no password (`ChangeEmailDto.required` is `["newEmail"]` in `conformance/openapi-request-schemas.json`).
- **Wire contract (version 18, from 17).** The version moves once for the release, and `conformance/wire-contract.json` changes as follows:
  - `errorCatalog` gains `auth.account_pending_deletion` (`403`), `auth.password_already_set` (`409`), `auth.oauth_origin_not_allowed` (`400`) and `auth.workspace_status_conflict` (`409`).
  - `rateLimits` gains `setPassword`, `accountDeletionCancel`, `oauthHandoff` and `tenantProbe`.
  - `recordEncodings` gains `oauthHandoff` (the `oh:` record), and `oauthState` gains the optional field `originHost`.
  - `requestEncoding.strict` gains `POST password/set` and `POST account/delete/cancel`.
  - `userStatusCache.statusValue` describes the marker an entry holds while an account has a recorded deletion due date, and `workspaceAccountRemoval.rules.pendingDeletion` gains text.
  - `apiKeys.auditEvent.reason` gains `tenant_unusable`.
  - The new `authEvents` section lists the event types of the authentication event log, their reasons and the values of `via`.
  - `responseBodies.capabilities` gains the `tenants` member, with its nested member `registry`.
  - The four OpenAPI files of `conformance/` change with it: `openapi-operation-security.json`, `openapi-request-schemas.json`, `openapi-request-descriptions.json` and `openapi-operation-errors.json`.
    **Apply to a derived backend:** a backend that mirrors the contract takes the new `conformance/wire-contract.json` and the four OpenAPI files byte for byte, and pins the new digest.

### Fixed

- `createSilentRefreshHandler` no longer signs the user out when the upstream cannot answer. A refresh that fails to connect, or is answered `429` or `5xx`, now keeps all three cookies: a destination that carries the proxy's retry counter is redirected to with the counter spent, so a public page renders and a protected one goes to `loginPath?reason=expired`, and the proxy does not return to the route; any other destination goes to `loginPath?reason=expired`; all with the cookies kept. A refusal (any other `4xx` without a library code that leaves the session intact, an opaque redirect, a `2xx` without cookies) still clears them; a `403` or `404` that carries such a code, a tenant refusal for example, keeps them like an outage. The proxy reads a spent counter as ending the chain whatever `maxRefreshAttempts` is set to. A URL left with the counter spent does not refresh when reloaded; the next navigation to a clean URL tries once. With `serializeTabRefresh` and a document navigation, one outage usually costs two upstream requests (the page's refresh, then the plain request); it costs one when the page's script does not run or the browser has no `navigator.locks`. If the server rotated the token and then answered `5xx`, the kept cookie is already consumed, so a refresh made after the grace window is reported as token reuse and ends the session. **Apply to a derived backend:** nothing moves; the server and the wire contract are unchanged, and a host that mounts the handler gets the behaviour with no change.
- The masked address of a compressed IPv6 address no longer shows a group that sits in its host half. The written position of a group after `::` is not its position in the address, but the mask dropped the empty group and took the next one for part of the network prefix: `2001::abcd:1` was shown as `2001:abcd:…:x` and `fe80::1:2` as `fe80:1:…:x`. Only the groups written before `::` can be shown now: an address with fewer than two of them is shown as that group and `::x` (`2001::abcd:1` becomes `2001::x`, `fe80::1:2` becomes `fe80::x`). An address with two or more groups before `::`, one with no `::`, one that starts with `::` and every IPv4 or IPv4-mapped address are masked as before. This applies to the `ipMasked` of the account administration session view and to the `ip` of an authentication event stored with `storeIp: 'masked'`. **Apply to a derived backend:** no migration is required: both forms are of the shapes `X:Y:…:x` and `X::x` that a masked address already had, and the reader of the event rows takes the old form as masked. A row that a host with `storeIp: 'masked'` wrote before the fix keeps the form it was stored with, so until the host rewrites or purges it: it still shows the group from the host half; a filter by the full address (`2001::abcd:1`, which is now masked to `2001::x`) no longer matches it, while a filter by its old masked text (`2001:abcd:…:x`) does; and the old and the new rows of one address get different `ipHandle` values, because the handle is taken over the stored text. A host that groups or filters sessions or events by the masked text sees a new value for these addresses. A host that wants the old rows to follow the new form can rewrite their `ip` with the new mask or purge them.
- A refresh that failed for a reason that decided nothing about the session no longer signs the user out of the cookie client. When the refresh answered a throttle (`429`), an outage (`5xx`), or did not answer at all, and, for a client that calls the API directly, a `403` or `404` without a terminal code, the cookie client's `getMe` threw a plain `401`, and `AuthProvider` took it for an expired session and cleared it, while the bearer client kept the session. `getMe` now throws the same non-terminal `AuthClientError` the bearer client throws (status `429` or the server's `5xx`; `0` for an unreachable or unavailable refresh), so `AuthProvider` stays signed in and the next check refreshes again. Only a refusal ends the session: a `401`, or a `403` whose code is terminal; through the Next.js route, any other `4xx` without a library code that leaves the session intact also counts as one, a `404` from a wrong `refreshPath` for example. `auth.email_not_verified` is now terminal for the cookie and the bearer client: the server spends the presented refresh token before it refuses, so a bearer client whose refresh is refused for an unverified email now clears its tokens and calls `onSessionExpired`, an explicit `refresh()` made while the access token is still valid included. A cookie client that calls the API directly and has its refresh refused for an unverified email now calls `onSessionExpired` and reports `rejected` to `onRefreshFailed` instead of `unavailable`; its explicit `refresh()` still calls neither, and throws the `403`. The refresh route of the Next.js subpath did the other half: `createClientRefreshHandler` turned every upstream failure into an empty `401`, so the client could not tell a refusal from an outage. It now passes an upstream `429` or `5xx` on with its status, an empty body and `Cache-Control: no-store, no-cache`, keeps the upstream `Retry-After` when there is one, and answers `502` when the request to the upstream fails or its status is above `599`; a `401`, a `403` or `404` without a library code or with a code that ends the session, any other `4xx`, an opaque redirect and a `2xx` without cookies stay an empty `401`; a `403` or `404` with a library code that does not end the session passes on with its status and `{ error: { code } }`. **Apply to a derived backend:** a proxy that calls `/api/auth/client-refresh` and treated every non-`200` as a refusal must now read `429`, `5xx` and `502` as "try again later" and keep the session, and read a `403` or `404` that carries `{ error: { code } }` as a refusal that keeps the session too; an empty `401` is the refusal that ends it.
- Pages of one browser no longer end each other's session when they renew it together. Every tab presents the same refresh cookie, and the server accepts a consumed token once inside its grace window, so a third page renewing at the same time was read as a replay and revoked the family. A page now takes a Web Lock named after the refresh endpoint before it refreshes, for both the automatic refresh of `createAuthFetch` and the explicit `refresh()` of `createAuthClient`. The lock waits for at most the client `timeout` (`0` waits without a bound); a wait that runs out is an unreachable refresh, so the session is kept. It applies to pages that have `navigator.locks`; workers, Node, insecure origins and bearer clients keep their behavior, and a navigation to `silent-refresh` is not ordered by the lock unless `serializeTabRefresh` is on. A 401 from the configured refresh route itself is returned as it came and never starts another refresh, in a page or outside one. **Apply to a derived backend:** none; the server and its grace window are unchanged.
- `resolveSafeDestination`, a public export of `./nextjs`, no longer returns a path that starts with `//`. A dot segment can leave one (`/.//evil.example` and `/a/..//evil.example/x` returned `//evil.example` and `//evil.example/x`), which a browser reads as a protocol-relative URL, so a host that redirected with the result itself could send the user off-site; both now return the login path. The `silent-refresh` route already reduced such a value to `/` and now goes to the login path. It applies with `serializeTabRefresh` off too. **Apply to a derived backend:** nothing to change; a host that redirects with the result of `resolveSafeDestination` itself should upgrade.
- A list with a hole is now refused where the administrative readers took it for a valid one. `map` skips a missing entry, so a sparse array passed the check that every entry meets. A host answer is refused with `auth.internal`: the `ownerUserIds` of a workspace row and the items of a platform administrator page. A caller's input is refused with `auth.validation`: the `statuses` and `roles` of a user list, the `tenantIds` of a cross-tenant read (users and workspaces) and the `statuses` of a platform administrator page. A page of users, or a listing of workspaces, was already refused. **Apply to a derived backend:** a repository that answers a sparse array for `ownerUserIds` or for the items of a platform administrator page now gets `500 auth.internal`; answer a dense array. A caller that passes a sparse list as a filter now gets `400 auth.validation`.
- The administrative workspace calls now refuse a row that names no tenant as the host's fault. `WorkspaceAdminService` took a workspace row whose `tenantId` was missing or not a string for one of the tenant's own when it read the workspace behind `listMembers`, `listPendingInvitations` and the actions, and when it read the user behind an owner of a listed workspace; a row of another tenant still answers `404 auth.workspace_not_found`, or an owner with the id only. A workspace row that names no tenant fails in the read, before a status change writes anything. An owner's user row that names no tenant is met after the write, when `suspendWorkspace`, `reactivateWorkspace` or `restoreWorkspace` reads the workspace back on a host whose repository has `list`: the status is stored and the closing event is `succeeded` before the call answers `500 auth.internal`, and a repeat of `suspendWorkspace` or `reactivateWorkspace` answers `500` too. The JSDoc of `successRedirectUrl` named `NODE_ENV` where the library reads `options.environment`. **Apply to a derived backend:** a repository whose `findById` for a workspace or a user can answer a row without a string `tenantId` now gets `500 auth.internal` where it used to get the row's data; return the row of the tenant asked for, or `null`. A status change that answers this `500` for an owner row may already be stored.
- `oauth.successRedirectUrl`, `oauth.mfaRedirectUrl` and `oauth.errorRedirectUrl` now refuse, at boot and in every environment, an address that starts with `/` but is not a plain path: `//host`, `/\host`, a control character or a space after the slash, and a dot segment that collapses to a second slash. As written, `//host`, `/\host` and a tab followed by a slash take the browser to another host, and a dot segment such as `/..//host` does so once the address has been resolved and sent again. In the path, `/a\b` is read as `/a/b` and a tab or a line break is dropped; the rule refuses a backslash or a control character anywhere in the value, a query included, even where the address would be read as written. Before, only a production boot refused an address that was neither a path nor `https://`, and `//host` passed that test. **Apply to a derived backend:** a host that configured one of these values with a leading `//` or `/\`, a backslash or a control character anywhere in it (an environment value with a trailing line break, `/search?q=a\b`) now fails at boot; remove the trailing line break, write `%5C` for a backslash in a query, write one leading `/` and the path, or an `https://` address.
- A non-object `events` (text, a boolean, a number or an array) is now refused at boot with an error that names the option and what it received; it used to boot with the defaults and drop the value without a word, so `events.mode: 'required'` written as text was lost. **Apply to a derived backend:** a host that passes anything but an object as `events` now fails at boot; pass the group as an object or leave it out.
- The service-key guard no longer turns an outage of the host's `tenantIdResolver` into `401 auth.api_key_invalid`. A resolver
  that throws `auth.service_unavailable` or `auth.tenant_registry_unavailable` now gets that 503, and the request ends as a
  `denied` `onApiKeyRequest` event with reason `store_error` that names the key and its tenant, and an `AUTH_STORE_FAILED` log line, with operation
  `api_key_tenant` for a host-written resolver and `tenant_host_lookup` for `registryTenantResolver`; an outage of the key lookup already ends as a `store_error` event, without a key. Any other resolver fault, and an unknown host, still answer
  `401 auth.api_key_invalid`. **Apply to a derived backend:** a client that retries only on 503 now retries a service call made
  during a resolver outage; an alert on `auth.api_key_invalid` stops counting those calls, and an audit consumer that counts
  `store_error` sees them.
- `WorkspaceAdminService.listMembers` and `listPendingInvitations` answer `404 auth.workspace_not_found` when the repository's `findById`
  returns a workspace of the same tenant whose `id` is not the one asked for. The existence check refused only an absent row and
  a row of another tenant, so that row passed it and the page was then read for the id that was asked for; the wrong row and an
  unknown workspace now answer alike. `suspendWorkspace`, `reactivateWorkspace` and `restoreWorkspace` make the same check.
  **Apply to a derived backend:** the id is compared exactly; nothing on the
  admin path normalises it. A repository over a case-insensitive
  column, such as a Postgres `uuid`, that finds a row for an upper-case id and returns it in lower case now answers 404:
  pass the id as the repository returns it.
- `POST /account/delete` declares `auth.workspace_suspended`, `auth.workspace_not_found`, `auth.workspace_pending_deletion`
  and `auth.insufficient_workspace_role` in the operation error table and in the OpenAPI document, which now has a `404`
  response for it next to the `403` and `409` ones. Only the declaration changes.
  **Apply to a derived backend:** a client generated from the document, or a test that pins its declared errors, sees the
  new `404` response and the four codes.
- The tenant gate's refusal counter and its binding path now tell an outage from a refusal. The metric `bymax_auth_tenant_refusals_total` gained the reasons `not_found`, `suspended` and `pending_deletion`, exported at `0`; the existing `*_observed` reasons are unchanged. When `enforceTenantBinding` is on and the host's `tenantIdResolver` throws `auth.tenant_registry_unavailable` or `auth.service_unavailable`, the access-token verifier and the WebSocket handshake now answer that `503` where they answered `401 auth.token_invalid`. A WebSocket ticket redeem that meets such an outage logs `AUTH_STORE_FAILED` instead of an `AUTH_WS_TICKET_REFUSED` line with reason `tenant_binding`; the access-token verifier, and so the handshake, writes that line where it wrote none. Its operation is `tenant_binding_lookup` when the resolver is host-written and `tenant_host_lookup` when it is `registryTenantResolver`, whose outage the tenant gate has already logged once; the service-key guard follows the same rule with `api_key_tenant`. **Apply to a derived backend:** a client that retried or alerted on `401` from the handshake during a registry or Redis outage now sees `503`; a dashboard that counts the refusal reasons gets three more series, and a log filter on the old line no longer matches an outage, which now writes an `AUTH_STORE_FAILED` error line, in the verifier and the handshake too. A registry row whose `status` is not `active`, `suspended` or `pending_deletion` is no longer taken as it stands in any mode but `off`: it counts as a registry that cannot answer, so in `observe` the lookup is counted as `registry_unavailable`, logged as `AUTH_STORE_DEGRADED` with the operation `tenant_registry_observe` and let through, and `registryTenantResolver` answers `503 auth.tenant_registry_unavailable` for a host whose tenant has such a row, by host label and by custom domain, where it resolved before; `GET tenants/probe` for such a host answers that `503` too, where it answered `{ exists: true }`. A WebSocket ticket is spent before the tenant binding is checked, so after the `503` of an outage the same ticket answers `401 auth.token_invalid`: the client requests a new ticket and reconnects. A tenant id that is not a string is refused the same way: with `tenants.mode` `observe` it is counted as `registry_unavailable` and the registry is not asked. **Apply to a derived backend:** a registry that stores its own status values must map them to `active`, `suspended` or `pending_deletion` before it returns a row, and a client of `tenants/probe` must treat that `503` as an outage, not as an unknown host; a client that reconnects a socket after a `503` must ask for a new ticket first; a `tenantIdResolver` that can return `undefined` shows up under the `registry_unavailable` reason.
- `registryTenantResolver` now counts and logs the refusals it raises itself. An unknown host is counted under `not_found` in `bymax_auth_tenant_refusals_total` on every lookup, in `observe` mode too, and written once per window as the new event `AUTH_TENANT_HOST_UNKNOWN`, which carries no host and no tenant id. A registry outage while resolving is counted once under `registry_unavailable` and written as `AUTH_STORE_FAILED` with the operation `tenant_host_lookup` on every failed lookup, and the same error is rethrown. **Apply to a derived backend:** an alert on `not_found` now also fires for hosts nobody owns, which that counter did not count before.
- The services of the auth module and the service-key guard now read the host's `BYMAX_AUTH_HOOKS` through an internal reference that looks the provider up in the auth module's own binding once the application has bootstrapped, instead of taking it as a constructor dependency. A hooks class that injects `AuthTokenVerifierService`, `WsTicketService`, `TokenManagerService` or any other service of the module no longer fails to boot with a circular dependency, and no longer leaves the tenant gate or another service without its hooks. A hooks provider with request or transient scope, or one that depends on such a provider, is refused at boot with one error that begins `[BymaxAuthModule] BYMAX_AUTH_HOOKS must be a singleton provider`, because a service that lives for the whole application cannot hold one instance per request; a host that declared its hooks that way and started before now fails to start, so this is a breaking change for that host. A read of the hooks while the providers are still being built, from a provider factory that calls a library service while an asynchronous hooks factory is still pending, now throws that the hooks are not ready, where it found no hooks and skipped every hook; once the providers are built, a hooks binding that is `null` on purpose still means no hooks, and a read in `onModuleInit` is unaffected. The constructors changed with it: every service that took the hooks, `IAuthHooks`, `IAuthHooks | null` or an optional hooks argument, now takes the internal reference in that position, and the hooks argument of `PlatformAuthService`, `AccountDeletionCancelService` and `ApiKeyService`, which could be left out, is now required. The reference is not exported, so a service built with `new` and a hooks argument no longer compiles. A guard mounted by `@ServiceKey()` now always reads the hooks bound in the auth module; before, a `BYMAX_AUTH_HOOKS` bound in the module that holds the controller took precedence for that guard. **Apply to a derived backend:** obtain the exported services and `ApiKeyGuard` from the container, and bind the hooks as `BYMAX_AUTH_HOOKS` in the `extraProviders` of the auth module; a hooks class that read per-request data from its own scope reads it from the `HookContext` argument, or from an `AsyncLocalStorage` that the host's middleware fills; a hooks provider bound only in a feature module for its `@ServiceKey()` routes must be bound in the auth module instead, and a hooks factory must not call a library service.

### Documentation

- Two README snippets now compile. `BymaxAuthModule.registerAsync` was shown with an empty object in the `BymaxAuthAdminModule` and `BymaxAuthRateLimitModule` examples, which the type rejects; both pass `{ useFactory: authOptions }`. The published-surface gate had stopped compiling the documentation snippets, and now does.

- The text of `IAuthEventRepository` states the rules a store has to keep, which the reference implementation already follows: `append` copies the record; rows that share an instant keep one order, so paging skips none and repeats none; the cursor is opaque, never empty, at most 1,024 characters, and keeps its place when events are appended or purged between pages; `''` is the platform plane's tenant, never an absent one, for `list`, the counts and `purge`; and `from` and `to` arrive as `Date#toISOString` strings. `email` and `ip` are compared exactly and case-sensitively.

## [1.12.1] - 2026-12-26

### Fixed

- The dashboard login and the platform login now settle the lockout verdict when the password is judged, not before. The check that refused a locked identifier ran ahead of the password comparison and the count after it, so attempts that arrived together were all judged against the same state and the limit bounded them less than `bruteForce.maxAttempts` says. The count and the verdict are now one step: at most `maxAttempts` attempts are answered as wrong credentials, each later one is answered as locked, and a correct password found at the limit is answered as locked as well, without changing the counter. Any application that exposes these two logins is affected, since the lockout is the bound on guessing.
  **Apply to a derived backend:** nothing is required. `BruteForceService` gains `settleFailure` and `settleSuccess`, with `FailureSettlement` and `SuccessSettlement`; `recordFailure` keeps its signature and meaning.
- The second-factor challenge, the removal and regeneration of the second factor, the e-mail change, the change of password and the re-authentication prompt now settle their lockout verdict when the proof is judged, as the two logins do. Attempts that arrived together were judged against one reading of the counter, so more than `bruteForce.maxAttempts` wrong proofs could be answered as wrong. At most `maxAttempts` are now answered as wrong, each later one is answered as locked, and a right proof found at the limit is answered as locked without changing the counter. A one-time code that was already spent is counted as a failure and never lowers the counter. Each flow keeps its own locked answer: the second-factor flows send no `retryAfterSeconds`.
  A right second-factor code clears the counter in a step of its own after the code is spent, so a right code accepted under the limit can also clear a lock that parallel wrong codes raise in that moment; the bound of `maxAttempts` holds per counter lifetime.
  **Apply to a derived backend:** nothing is required. No exported signature changes; a host that calls `ReauthenticationService` or the other exported services directly gets the same verdict rule.
- `onLockout` runs once per lockout, for the failure that reaches the threshold. Before, a failure that arrived together with it and found the lock already closed ran the hook too.
  **Apply to a derived backend:** a host that counted `onLockout` calls to measure refused attempts now sees one per lockout; count the `locked_out` reason of `login_failed` for the refused ones.
- A wrong password over the limit, on either login, now records the `login_failed` event with the reason `locked_out` and no user id, and logs `AUTH_LOGIN_LOCKED`. On the dashboard login, `onLoginFailed` gets the same reason, also without the user id. Before, it was recorded as `invalid_credentials` with the user id and logged `AUTH_LOGIN_INVALID_CREDENTIALS`.
  **Apply to a derived backend:** an alert or a count keyed on `invalid_credentials` to see refused guesses, in the `login_failed` event or in `onLoginFailed`, must also count `locked_out`.
- Reactivating a suspended account (`AuthAccountAdminService.reactivateUser`) now ends its sessions first, so sessions that outlived a suspension whose revocation had failed do not become usable again; `onSessionsRevoked` fires for that sweep, and the call fails with the account still suspended if the revocation fails. Reactivating an active account revokes nothing, and the sweep ends only the sessions that exist when it runs.
  **Apply to a derived backend:** a host that wrapped `reactivateUser` to end sessions itself can drop that step; one that relied on reactivation keeping sessions alive must now sign its users in again.
- The client's skip match ignores letter case, as the server's router does: `/auth/Platform/ws-ticket` is served as `/auth/platform/ws-ticket`, so a tenant wrapper no longer sends its token to it or refreshes on its 401.
- A relative input always stays on the host of `baseUrl`, in `createAuthFetch` and `createBearerAuthFetch`. The join is still a concatenation; it is refused with a `TypeError`, as a rejected promise before any request is made, when the joined URL lands on another protocol or host than `baseUrl` or does not parse.
  **Apply to a derived backend:** after a `baseUrl` with no path, an input such as `@other.test/x`, `.other.test/x` or `x` is refused, and so is a protocol-relative input after an empty `baseUrl` (`//other.test/x`) or `/` (`/other.test/x`); write the leading `/`. With an empty `baseUrl`, an input that names a scheme (`http:other.test`, `https:other.test`, `data:,x`) and an absolute URL with a leading space are refused too; they were sent before. `?q`, `#h` and an empty input after `https://api.example.com` stay on the host and are sent. A `baseUrl` with a path, an absolute `http(s)://` input, a `URL` and a `Request` are not affected, and `//other.test/x` after `https://api.example.com` stays on that host.
- The `createBearerAuthFetch` documentation now says which routes its skip list holds.
- An account's removal, `POST /account/delete` and `AuthAccountAdminService.deleteUser`, withdraws the tenant's pending invitation addressed to the account's e-mail, with the one-time codes it already dropped. Before, an invitation issued to the address survived the removal and stayed pending for it. The withdrawal runs only in a process that mounts `controllers.invitations`; without it that process withdraws nothing, and an invitation another instance or service holds on the same Redis index stays pending. `AccountDeletionService` takes the `InvitationService` as a new optional last constructor parameter, so a host that builds it by hand needs no change.
  **Apply to a derived backend:** nothing is required: `AccountRemoval` and its token are not exported from the server or the admin entry point, so no host provides its own. Only invitations of that tenant and address are withdrawn. A withdrawal that fails stops the removal before the row goes, as the other records do, and a retry finishes it.
- An account's removal, `POST /account/delete` and `AuthAccountAdminService.deleteUser`, ends every session again once the row is gone. A sign-in that finished between the first revocation and the removal otherwise kept a live access token and refresh session of an account that no longer exists. The second revocation is best effort and only logs, since the account is already deleted; `onSessionsRevoked` hears `account_deleted` once more.
  **Apply to a derived backend:** a host's `onSessionsRevoked` handler now runs twice with `account_deleted` for one removal, so it must accept a repeat. A sign-in that read the row before the removal and issues its session after the second pass is not ended by either pass; its refresh is refused with `auth.token_invalid` because the account is not found, and its access token is refused at the first status check that reads the account, normally right after the removal and at the latest when a cached status expires (`userStatusCacheTtlSeconds`).

### Added

- `HookContext.actor`, the `AdminAuditActor` that removed an account, on `beforeAccountDeletion` and `afterAccountDeletion` when `AuthAccountAdminService.deleteUser` made the removal, so a host's audit or legal-hold hook can say who acted. The same context reaches `onWorkspaceEvent` for the `member.removed` event of each membership the removal drops, so that hook also carries the actor. It is additive and optional; it is absent on the account's own deletion and on every hook outside a removal made by `deleteUser`.
  **Apply to a derived backend:** nothing is required; a hook that wants the actor reads `context.actor` and treats `undefined` as the account's own deletion.
- The authentication event port, third part (second-factor events): the module now records `mfa_enabled`,
  `mfa_disabled`, `mfa_reset` and `mfa_challenge_failed`, on the dashboard and the platform plane, with the same
  options and `events.types` as the earlier types. `mfa_challenge_failed` is stored for a wrong code at the MFA
  challenge, with the e-mail address of the account and no reason; a locked-out attempt records nothing. The other three
  are stored after the change, its notice and its hook, and `mfa_disabled` and `mfa_reset` only by the call that
  cleared the factor: a reset of an account with no factor records nothing. `mfa_reset` stores the client address
  `unknown` and an empty agent, since an administrator's call carries no request. With `events.mode: 'required'` a
  refused append answers `503 auth.service_unavailable` with the factor already changed; for `mfa_challenge_failed`
  it answers `503 auth.service_unavailable` instead of `auth.mfa_invalid_code`, with the failure already counted. A
  record never replaces or delays a hook, a notice or a session sweep: the closing sweep of a disable or reset runs
  whether or not the append is refused, and the event of an enable, a disable or a reset is stored whether or not
  the sweep beside it is refused (when both are refused the caller gets the sweep's error).
  **Apply to a derived backend:** nothing is required; a host that enabled `events` receives these types.

### Changed

- **The conformance kits in `@bymax-one/nest-auth/testing` are stricter; no production entry changes.** An adapter or store that passed the 1.12.0 kits can fail them now, and the failure is a defect in the adapter that the earlier cases did not see.
  **Apply to a derived backend:** run the kit against your adapter and fix what it names.
  - New tenant registry cases. `read.lookups-are-copies`: `findById`, `findByHostLabel` and `findByDomain` must return a copy, so that a caller who changes the returned row, its dates or its `domains` array does not change what the registry holds. `state.update.refused.stale-suspend`, `state.update.refused.stale-suspend-pair` and `state.update.refused.stale-schedule-pair`: an `update` that carries a version above the stored one must be refused as stale for every patch, including one that only moves the row to `suspended` with its `suspendedAt`, or to `pending_deletion` with its `deletionScheduledFor`, not only for a patch that sets every field.
  - Cases that check more. `list.filter.status-pages` walks one row per page for each of `active` and `suspended`, so a status filter that is lost after the first page, or applied to one status only, now fails. `read.list-safe-when-filtered` on the platform user kit reads with a limit of one and of two, with a two-status filter and with a query that matches blocked accounts, and requires the exact number of pages and rows. For the user directory, `listAcrossTenants` must return the newest account first across the tenants and across the pages, with and without `tenantIds`, `read.across-tenants-list` gives the older accounts the larger ids when the adapter has `seedWithId`, so a list that orders by id before the creation instant fails it, and `read.across-tenants-tie` seeds rows that share an instant and an id across tenants.
  - The platform user spelling cases (`blockedStatus` in another letter case) now pass on a blocked status that has no equivalent other spelling, such as `'straße'`, which upper-cases to `'STRASSE'`, because a correct store does not count that spelling as blocked.

### Documentation

- The 1.12.0 notes for the testing entry, completed. The kit case `read.across-tenants-tie` seeds accounts of two tenants that share one instant, with the same ids in both tenants, not two ids. `seedWithId(account, id)` is a new required member of the exported `InMemoryUserDirectoryStore`, so a host that builds that type by hand or types a test double against it must add it to keep compiling; the store `createInMemoryUserDirectoryStore` returns has it. The tenant registry kit exports `runTenantRegistryPortConformance`, `tenantRegistryPortConformanceCases`, `tenantRegistryConformanceCaseNames`, `TenantRegistryCaseSkipped` and the `TenantRegistryPortAdapter` and `InMemoryTenantRegistry` types. The optional methods `IPlatformUserRepository` gains are `create`, `list`, `count`, `updateRole` and `updateStatusGuarded`.

## [1.12.0] - 2026-12-25

### Breaking

- **Apply to a derived backend:** `BymaxAuthAdminModule` now resolves the platform plane's own statuses and protected
  role, so a host that enabled `platform` and changed nothing in its admin options can fail at boot in two ways.
  (a) `roles.platformHierarchy` has no single role that includes every other and `platform.protectedRole` is not
  given: name one with `BymaxAuthAdminModule.forRoot({ auth, platform: { protectedRole: 'SUPER' } })`, or give the
  hierarchy a top role. (b) `blockedStatuses` has no `'suspended'` in any letter case, for example a host with
  `statuses.suspended: 'held'` and `blockedStatuses: ['held']`, because `platform.statuses` does not inherit from
  `statuses`: add `'suspended'` to `blockedStatuses`, or set `platform: { statuses: { suspended: 'held' } }`. The
  check (b) applies only once a platform user repository is bound, and neither applies while `platform.enabled` is false.
  Another refusal follows the same rule: `platform.statuses.active` (default `'active'`) must not be in
  `blockedStatuses`, in any letter case, because an administrator created with it could never sign in; remove it from
  `blockedStatuses` or choose another active status.
- **Apply to a derived backend:** `UpdateEmailVerifiedGuardedParams` has a required `expectedRole`, and
  `UpdateEmailVerifiedGuardedResult` has `'role_changed'`. A host store compares `expectedRole` in the same write
  as the flag and answers `'role_changed'` on a mismatch (either answer is valid when both differ). A store that
  ignores it now fails the conformance kit (`write.email-verified.role-compare`), and a direct call in a host test
  must pass the field.
- **Apply to a derived backend:** `BymaxAuthAdminModule.forRoot` now refuses at registration what `forRootAsync`
  already refused for its factory's result, `forRootAsync` refuses its own unknown options, and both refuse a
  malformed `statuses`. The boot
  stops, with a `BymaxAuthAdminModule:` message that names the key and never prints a value, when `forRoot` is
  given an option other than `auth`, `isGlobal`, `statuses`, `protectedRole` and `platform` (a misspelled `protectedRoles`
  used to leave the default role in force without a word), or when `statuses` (in `forRoot` or in the factory's
  result) is `null`, a string, a number, an array or any other non-object (`statuses: null`, which a host may read from
  its configuration, used to boot with the defaults), or holds a key other than `active` and `suspended` (`{ suspend: 'held' }` used to boot
  with the default). `forRootAsync` stops the boot, with the same kind of message, for an option other than `auth`,
  `isGlobal`, `imports`, `inject` and `useFactory`: a `protectedRole` or `statuses` beside the factory used to be
  dropped, and now belongs in the factory's result. Fix it by correcting or removing the key. An explicit `undefined` for `isGlobal`,
  `statuses` or `protectedRole` still boots, as before; `statuses: { active: undefined }` still fails, as before,
  because the status is then not a string.
- **Apply to a derived backend:** `IUserDirectoryRepository.listAcrossTenants` must order by
  `(createdAt DESC, id DESC, tenantId DESC)` and carry the tenant in its cursor, because user ids may repeat across
  tenants and a cursor of instant and id alone drops one of two tied rows at a page boundary. A host that wrote the
  method against the earlier text, which named an order that is not total across tenants, adds the tenant to its
  sort key and to the keyset condition. The conformance kit checks this tie when the adapter has the optional `seedWithId` and the directory has
  `listAcrossTenants`; with `seedWithId` and without `listAcrossTenants` it is skipped, and fails under `requireAll`.
- **Apply to a derived backend:** on `updateStatusGuarded`, `updateRole` and `deleteGuarded`, a status is blocked when it equals an entry of `blockedStatuses` ignoring letter case: `updateStatusGuarded` compares the status it writes and the status of every other holder, `updateRole` the status of every other holder, and `deleteGuarded` the status the account holds and the status of every other holder. A store that compares exactly now fails the spelling cases of the conformance kit. The cases change the spelling of the list, never of the rows, so the rows never change spelling, but the kit sends the other spelling of the list, and a store that compares by exact value (an enum column queried with `IN`) errors on it: to pass, a store must compare as text ignoring letter case. A status with no letters passes them whatever the store does.
- **Apply to a derived backend:** the platform guard (`JwtPlatformGuard`) now reads the administrator's status on every request (`platform.checkStatus`, default `true`, no cache): a suspended or otherwise blocked administrator is refused at the next request instead of when the access token expires. A host that relied on the token's lifetime, or whose `IPlatformUserRepository.findById` is costly, sets `platform: { checkStatus: false }` to keep the old behaviour (the `checkStatus` option of `AuthTokenVerifierService.verifyAccessToken` stays a per-call choice and is not changed). The guard also refuses with `auth.mfa_required` an administrator who enrolled and whose session has not verified, under both `platform.mfa` policies, where an unverified session used to be left to the route. A host that called a platform route with such a session handles `auth.mfa_required`. The constructor of `JwtPlatformGuard` takes `AccountStatusService`: a host that extends the guard or builds it by hand passes it.

### Fixed

- `createInMemoryUserDirectoryStore` keys its rows by tenant and id together and lists the rows of two tenants that share an instant and an id by tenant id, the larger first, with the tenant in the cursor. A cursor minted before this change is malformed and restarts from the first page.
- The last-holder rule of the directory writes (`updateStatusGuarded`, `updateRole`, `deleteGuarded`) compares a status to `blockedStatuses` ignoring letter case, in `createInMemoryUserDirectoryStore` and in the admin module. When the row just read holds exactly `statuses.active` or `statuses.suspended`, the module hands the directory the configured `blockedStatuses` plus its own `statuses.suspended` spelling if the list does not hold that exact spelling, so an account the module suspended counts as blocked for a store that compares exactly. For any other row the list goes through unchanged, so a column that cannot hold that spelling (an upper-case enum under the default `statuses`) does not receive it, provided both `statuses` entries are spellings the column can hold: with `active: 'ACTIVE'` and the default `suspended`, the appended `'suspended'` is still sent and an enum rejects it. A row the host wrote in a spelling of its own is covered by the port rule, which the kit does not check: the kit changes the spelling of the list, never of a row. When the target's status is neither `statuses.active` nor `statuses.suspended` exactly (`'ACTIVE'` under the defaults counts), a store that compares exactly may count a holder this module suspended as active, so the last working holder can be demoted. For a removal, the module's own check, which ignores letter case, still refuses when every holder fits in the first page it reads.
- `createAuthValidationPipe()` no longer leaves Nest to import `class-validator` and `class-transformer`
  itself. The pipe hands both packages to `ValidationPipe`, so building it starts no package load; before,
  a pipe built ahead of the first load resolving started one, and a load still pending when a Jest suite
  tears down ended the process through Nest's `loadPackage`. A `validatorPackage` or `transformerPackage`
  a caller passes replaces the one this function passes. Nest keeps one pair of packages per process, so
  the last `ValidationPipe` built decides for every pipe. The pipe passes the `class-transformer` copy this
  package resolves: a host with a second physical copy (a linked checkout with its own `node_modules`, for
  example) can lose `@Type` metadata on its own DTOs passed through this pipe, because `class-transformer`
  keeps metadata per copy. A normal peer install has one copy, and `class-validator` keeps its metadata on
  the global object, so it is not affected.
- `AUTH_USER_REGISTERED` carries the registration's real `via`. An account an administrator creates through the
  `admin` subpath was logged with `via: 'password'` although its event is stored as `admin`; it now logs
  `admin`, so a log filter or alert on `via: 'password'` stops counting administrator-created accounts. An id_token
  sign-in that creates an account still logs `via: 'oauth'`, as an OAuth redirect does.
- The client's skip match ignores one trailing slash: `/auth/platform/ws-ticket/` is the route the server serves for `/auth/platform/ws-ticket`, so a tenant wrapper no longer sends its token to it or refreshes on its 401, and a platform wrapper skips `/auth/platform/login/` as it skips `/auth/platform/login`.

### Added

- `PlatformAdminService` gains `changeAdministratorRole({ id, role }, actor)`, `suspendAdministrator({ id, reason? }, actor)`, `reactivateAdministrator({ id }, actor)` and `revokeAdministratorSessions({ id }, actor)`, each answering the `PlatformAdministratorView`, audited (`platform.admin.role_changed`, `suspended`, `reactivated`, `sessions_revoked`) and answering `501 auth.feature_not_configured` with `details.missing` before any audit event when the deployment lacks a part. A platform administrator may act only on an administrator whose role its own role includes and not on itself, except to revoke its own sessions, and never past the last non-blocked holder of the protected role; a `SystemActor` is not bound by the first two. A role change ends the administrator's access tokens (the sessions stay, and the next refresh signs the role the row holds then); a suspension ends sessions and tokens, and a reactivation of a suspended administrator ends the sessions that exist at that moment before the status is restored. If a suspension fails while another status change of the same administrator is running, repeat it or call `revokeAdministratorSessions`. `PlatformAuthService.invalidatePlatformAccessTokens(userId)` advances only the platform token epoch. `describeConfig()` reports `canChangeRole`, `canSuspend`, `canReactivate` and `canRevokeSessions`. The `PlatformAdminService` constructor takes a `PlatformAdminActions` before its optional parts, which matters only to a host that constructs the service by hand.
- `PlatformAdminService` gains `resetAdministratorMfa({ id }, actor)` (answers the administrator's view), `setAdministratorPassword({ id, password }, actor)` (`SystemActor` only; ends every session; the login lockout counter is not cleared) and `changeOwnPassword({ currentPassword, newPassword, sid? }, actor)` (a platform administrator; proves the current password, then ends the other sessions). They are audited as `platform.admin.mfa_reset`, `platform.admin.password_set` and `platform.admin.password_changed`, answer `501` with `details.missing` before the audit event when a part is absent (`findById`, the write the call ends in (`updateMfa` or `updatePassword`), `mfa`, `platformAuth` or `reauthentication`), and `503` without the audit hook before any hash or write. The epoch bump that ends the other sessions' access tokens also ends the caller's current access token; its refresh session stays. `changeOwnPassword` reads the row again after hashing the new password and answers `409 auth.account_state_conflict` when another password replaced the proved one, `403` when the account was blocked meanwhile and `404` when it was removed; the port has no compare-and-set, so a write landing between that read and the update is not detected (suspend, set the password, then reactivate). `resetAdministratorMfa` on a blocked administrator is refused by the second-factor service and changes nothing, and checks the actor's reach once. After a failed `changeOwnPassword` the new password may already be current. `describeConfig()` reports `canResetMfa`, `canSetPassword`, `canChangeOwnPassword` and `isManagementConfigured` (the plane is enabled and `canList`, `canCount`, `canCreate`, `canChangeRole`, `canSuspend`, `canReactivate` and `canRevokeSessions` all hold; the second-factor and password flags stay out). The `PlatformAdminService` constructor takes a `PlatformAdminCredentials` after `PlatformAdminActions`, which matters only to a host that constructs the service by hand.
- `PlatformAuthService.revokeOtherPlatformSessions(userId, sid)` ends every refresh session of an administrator except the one named by `sid`, and announces `other_sessions_revoked`; without a matching `sid` it ends them all.
- `PlatformAdminService`, exported by `BymaxAuthAdminModule` (`@bymax-one/nest-auth/admin`): `describeConfig`, `listAdministrators`, `countAdministrators`, `getAdministrator` and `createAdministrator` for platform administrators, with their input and result types. No route is mounted. Rows are projected field by field, so a host's `passwordHash`, `mfaSecret` and `mfaRecoveryCodes` never leave the service; a missing repository method answers `501 auth.feature_not_configured` before any hash or audit event; `getAdministrator` takes `{ id }`. `createAdministrator` refuses what `PlatformLoginDto` would refuse, so a stored administrator can always sign in. It is audited as `platform.admin.create` (the `succeeded` event carries `created` and the administrator's `id`), answers `created: false` for a taken e-mail and fails closed (`503`) without an `onAdminAction` hook.
- `BymaxAuthAdminModule` takes `platform: { statuses?, protectedRole? }` (also from a `forRootAsync` factory), the platform plane's own status names (default `'active'` and `'suspended'`) and protected role (default: the one role of `roles.platformHierarchy` that includes every other; the module fails at boot when the plane is enabled and none does). `platform.statuses.suspended` must be in `blockedStatuses` once a platform user repository is bound and the platform plane is enabled. `PlatformAdministratorView` gains `isBlocked`, `mfaEnrollmentRequired` and `updatedAt`, and `describeConfig()` reports `protectedRole`; a host row without `updatedAt` now ends as `auth.internal`. `createAdministrator` stores `platform.statuses.active`.
- `guardPlatformUserRepository(repository)` and the `BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER` token with its `IPlatformPasswordPreparer` type, exported from the main entry. The main module now also exports `BYMAX_AUTH_PLATFORM_USER_REPOSITORY` when the host supplied it, so the admin module can read it.
- `platform.mfa: 'optional' | 'required'` (default `'optional'`). Under `'required'`, an administrator without MFA is refused everywhere except the routes that enrol, marked with the new `@AllowMfaEnrollment()` decorator with `403 auth.mfa_enrollment_required`, on the guard, `AuthTokenVerifierService.verifyAccessToken` on the platform plane (option `allowMfaEnrollment`, default `false`), and both the issue and the redeem of a platform WebSocket ticket. The option is read on every request and the rule travels in no token, so changing `platform.mfa` takes effect at once. The administrator's own `mfaEnabled` is read from the access token (and from the ticket's snapshot), so a change of the account reaches the guard with the next token: the refresh restamps it, or the sessions end. `GET platform/me` and the login answer read the stored account. `POST platform/mfa/disable` answers `403 auth.forbidden` while the policy is `'required'`.
- The platform login answer (bearer and cookie) and `GET platform/me` carry `mfaEnrollmentRequired`. `createPlatformAuthClient().getMe()` returns it (`PlatformMeClient`) and `usePlatformSession()` exposes it.
- New exports `AllowMfaEnrollment`, `ALLOW_MFA_ENROLLMENT_KEY`, `PlatformMeResult` and, from `./shared`, `PlatformMeClient`; the code `auth.mfa_enrollment_required` joins the wire contract (`conformance/wire-contract.json`).
- `AuthAuditExportService`, exported by `BymaxAuthAdminModule`, exports the workspace audit trail on the server:
  `exportWorkspaceAudit`, `exportTenantAudit` and `exportPlatformAudit` each return an `AsyncIterable` of the rows
  the read returns, newest first, walking the pages with one fixed window. The workspace method checks the
  caller against the workspace now and again before every page (an active member holding `viewAudit`,
  addresses masked by the role it returns), so a member removed or demoted midway gets no further page or only
  masked ones; the other two check the actor's plane and tenant and leave the decision of who may call to the host. Every
  parameter is read once, by name, and the same copies feed the read and the audit event; a name the call does
  not know, or a filter the object only inherits, is refused with `400 auth.validation` rather than widening
  the export. The window follows the read's own rules at the call, and the event and every page carry its
  canonical instants. The export is audited as
  `auth.workspace_audit.exported`: `requested` before the first row (without an `onAdminAction` hook it answers
  `503 auth.audit_unavailable` and reads no row of the trail), then `succeeded` or `failed`, each with the row count,
  `truncated` and `completed`, and never a filter value, an address or a name. An optional `signal` ends the export, and one
  page waits at most 30 seconds. The new option `workspaces.maxExportRows` (default `10000`, from 1 to
  1,000,000) caps the rows; the iterator's return value is `{ rows, truncated }`. No route is mounted.
  `WorkspaceAuditService` gains the public `resolveWindow({ from, to })`, which applies the read's own window
  rules and returns the canonical instants, and `reads()`, which says whether the repository offers
  `listForTenant` and `listAcrossTenants` without handing the repository out. Additive.
  **Apply to a derived backend:** nothing is required. A host that wants the export injects the service and
  reads the trail through a repository that already implements `list`, and for the tenant and platform methods
  `listForTenant` and `listAcrossTenants`; with none of them bound the service answers
  `501 auth.feature_not_configured`.
- `UserDirectoryPortAdapter.seedWithId?(account, id)` and the kit case `read.across-tenants-tie`, which seeds accounts of two tenants that share one instant and two ids, each id in both tenants, and checks that `listAcrossTenants` returns each exactly once, across pages, in the order the port names. An adapter without `seedWithId` does not get the case: `userDirectoryPortConformanceCases` leaves it out of its list, so the runner reports it neither as run nor as skipped, with or without `requireAll`, and a case registered with `it(c.name, c.run)` has nothing to reject. `userDirectoryConformanceCaseNames` still names the case.
- The tenant registry port (#585): `ITenantRegistry` with `AuthTenant`, `NewAuthTenant`, `TenantPatch`, the list types and the `BYMAX_AUTH_TENANT_REGISTRY` token; `RESERVED_TENANT_LABELS`; `TENANT_STATUSES`, `TenantStatus` and the wire type `AuthTenantClient` (shared); `tenantConflict`, `isTenantConflict` and `TENANT_CONFLICT_FIELDS`, the structural rejection a registry raises on a unique collision. The write and list operations are optional on the port, so a registry another system writes can be read-only. The testing entry gains `createInMemoryTenantRegistry` and a conformance kit for the port. These error codes join the wire contract: `auth.tenant_not_found` (404), `auth.tenant_suspended` (403), `auth.tenant_conflict` (409) and `auth.tenant_registry_unavailable` (503). This version ships the port, its token, the codes and the kit only: nothing at runtime reads a bound registry yet, so binding one changes no behaviour, and no route or guard answers those codes.
- **Platform user port, optional methods and a conformance kit (#574, part 2):** `IPlatformUserRepository` gains optional write, list and count methods, with their parameter and result types, and the repository guard reads each answer. A host that does not implement them boots as before. `@bymax-one/nest-auth/testing` gains `runPlatformUserPortConformance` and an in-memory reference store (`createInMemoryPlatformUserStore`) that the cases pass against. The store takes a required `emailTaken` function that builds the host's own `AuthException` for a taken address, so the testing entry needs no peer installed.
- `POST {prefix}/platform/ws-ticket` and `PlatformAuthClient.getWsTicket()`: single-use WebSocket tickets for platform admins (#588). The ticket record gains an explicit `plane` (`dashboard` or `platform`, pinned in `conformance/wire-contract.json`); redemption reads the session and account of the plane the record names, and `WsJwtGuard` refuses a platform ticket. A record without `plane` is a dashboard ticket when it names a tenant and is refused otherwise. The route is throttled like `ws-ticket` (20/60 s). `getWsTicket` is a new required member of the exported `PlatformAuthClient` interface, so a host with its own implementation or a typed test double must add it to keep compiling.
  **Behaviour change:** `WsTicketService.redeem` now serves one plane per call, `dashboard` unless `options.plane` says `platform`, and refuses a ticket of the other plane with `auth.token_invalid` (reason `plane`) before any session or account read. A record with no `plane` and no tenant, which `redeem` accepted before, is refused; it was always read as a platform ticket by the account check, which nothing minted. `assertPlatformAccountUsable` now returns the administrator's `role` and `status`. During a rolling upgrade, an instance still on the previous version redeems a platform ticket in a host's own `redeem(ticket)` call without `requireTenant`: a record with no tenant is checked as a platform account and returned. `WsJwtGuard` is not affected. A gateway that calls `redeem` itself for dashboard sockets therefore passes `{ requireTenant: true }` before the upgrade, or does not use the platform route until every instance runs this version.
  The route is on the refresh skip list the tenant wrappers use (`buildAuthRefreshSkipSuffixes`), like the rest of the platform surface: `createBearerAuthFetch` sends no token to it, and neither it nor `createAuthFetch` starts a refresh on its `auth.token_invalid` 401. `createPlatformAuthClient` is unchanged: it still sends its own token and rotates through `platform/refresh`.
- `BymaxAuthAdminModule.forRootAsync({ auth, imports, inject, useFactory })`, which reads the options `forRoot` takes beyond `auth` and `isGlobal` from a factory, under the same boot checks as `forRoot`, and the exports `BymaxAuthAdminModuleAsyncOptions` and `BymaxAuthAdminResolvedOptions`. `@bymax-one/nest-auth/admin` also re-exports `BYMAX_AUTH_USER_DIRECTORY_REPOSITORY`, `IUserDirectoryRepository` and the directory parameter and result types from the main entry, so the token keeps one identity. The factory must return an object; a key it does not read fails the boot with a `BymaxAuthAdminModule:` message that never prints a value, and an unknown key, a misspelled one included, is named in it.
- The authentication event port, second part: the module now records `login`, `login_failed`, `lockout`,
  `logout` and `refresh_token_reuse`, on the dashboard and the platform plane, and `register` and
  `account_deleted` on the dashboard plane, into the repository bound to `BYMAX_AUTH_EVENT_REPOSITORY` when `events.enabled` is
  `true` (`events.types` narrows them). `account_deleted` is recorded once per removal, by the account's own
  deletion and by `AuthAccountAdminService.deleteUser`. A replay of a refresh token whose owner cannot be read records no `refresh_token_reuse`; the family is still revoked and the answer is the same invalid-token one. A `login_failed` event carries the reason `onLoginFailed`
  reports, and no event holds a secret. With `events.mode: 'best-effort'` a failed append is logged and changes no
  answer. With `'required'` a login is refused with `503 auth.service_unavailable`, because its event is stored
  before the session opens; register, logout, refresh-token reuse and both deletions store the event last, so
  they answer `503` with the action already done. The audit of an administrator's removal that answers `503`
  closes `succeeded`, and its retry answers `404 auth.user_not_found`; after the account's own deletion the browser keeps
  cookies whose sessions are revoked, and a retry with the same access token answers `401 auth.token_invalid`.
  Every other failure of a deletion or a registration answers as it did. Every sign-in route the library owns is recorded: password, MFA
  (`login` through `mfa`, stored after the code is spent and before the session opens, so in `'required'` mode a
  refusal leaves no session and has spent the temp token and the code used, a recovery code only when one was
  used), OAuth (`oauth_login`, except a sign-in that ends in an MFA
  challenge, which stores `login` through `mfa` and never `oauth_login`), id_token and
  invitation (`login`), both the account invitation and the workspace invitation signup, and the registration of an
  OAuth, id_token or invitation account, stored as soon as the account exists and before the sign-in gates, so an
  account those refuse is still registered, and the `503` of either leaves the account created and no session (the
  `503` of a refused `oauth_login` that completes a workspace invitation also leaves the invitation spent and the
  membership written; a refused `register` never reaches that step, so the invitation stays unspent and no membership
  exists). On a workspace invitation signup the `register` is stored before the membership and the `login` after it:
  the `503` of the `register` leaves the account, the unspent invitation and no membership, and the `503` of the
  `login` leaves the membership written and the invitation spent. Either way the invitee has an account, so signing up
  again answers `409 auth.email_already_exists`; they sign in with the password they chose, and, when the invitation
  is still unspent, accept it from that session. A password registration stores `register` and no `login`, though it
  opens a session, and `AuthService.issueTokensForUserId`, which the consumer calls, stores no event. `types` accepts
  other names, which record nothing.
  A `register` record carries the address as login normalizes it. A logout answered `503` has already revoked the sessions; the cookies stay but no
  longer work, and a retry clears them without a second event. A dashboard session stored without a tenant records
  `tenantId: ''`. The `lockout` event is stored once, for the failure that reaches the threshold, while
  `onLockout` still fires for every failure that finds the account locked.
  `BruteForceService.recordFailure` resolves to a boolean, `true` for the one failure that reaches the threshold and `false`
  for every other, where it resolved to nothing; callers are unaffected, but a subclass or a typed mock declared
  `Promise<void>` must return that boolean.
- `WorkspaceAdminService` in `@bymax-one/nest-auth/admin` (#578, stage 1): read-only administrative reads of workspaces. `listWorkspaces`, `countWorkspaces`, `getWorkspace`, `listMembers` and `listPendingInvitations` read one tenant; `listWorkspacesAcrossTenants` and `countWorkspacesAcrossTenants` serve a platform actor; a system actor is refused with `auth.forbidden`. Every bound is refused, never clamped, and a row from the host that is malformed or from another tenant fails with `auth.internal`, with three answers otherwise: a workspace of another tenant is `404 auth.workspace_not_found` in `getWorkspace`, `listMembers` and `listPendingInvitations`, `listMembers` drops a foreign membership row before it counts the page against the limit, and an owner of another tenant keeps its id with an empty name and e-mail. `listMembers` rebuilds each membership field by field. The order of `listAcrossTenants` must be total, tenant included. The reads write nothing, except that `listPendingInvitations` prunes expired entries from the invitation index. These reads are not audited and return e-mail addresses in full, so the host's controller must not log the results. The admin entry also exports the `Admin*` result types, `ListWorkspacesInput`, `WorkspaceReference` and `RawWorkspaceListParams`. `@bymax-one/nest-auth` exports `guardWorkspaceRepository`, the directory types (`WorkspaceDirectoryRow`, `WorkspaceCounts` and the parameter types) and `InvitationPage`, and its module now exports `BYMAX_AUTH_WORKSPACE_REPOSITORY` when workspaces are on. `@bymax-one/nest-auth/testing` adds `runWorkspaceDirectoryConformance`, `workspaceDirectoryConformanceCases` and `workspaceDirectoryCaseNames`, and the in-memory store implements the directory methods.
  **Apply to a derived backend:** `IWorkspaceRepository` gains optional methods, `list`, `count`, `listAcrossTenants` and `countAcrossTenants`. Nothing breaks without them; a host that wants the workspace reads implements them and checks them with `runWorkspaceDirectoryConformance`.
- `platform.tokenDelivery: 'cookie'` (with `platform.trustedOrigins` and `platform.cookies`): a platform administrator's
  session can live in `HttpOnly`, `SameSite=Strict`, host-only cookies instead of a token pair in the body. Login,
  MFA challenge, refresh, logout, `DELETE /platform/sessions`, MFA enable and MFA disable set or clear the cookies;
  no token appears in a body (the dashboard `POST /mfa/challenge` refuses a platform temp token with
  `401 auth.mfa_temp_token_invalid` before anything is spent, and bearer delivery answers it as before), and the cookies are cleared only when the request succeeded, so a wrong MFA code or
  a store that cannot write leaves the session usable. `PlatformOriginGuard` (exported) refuses a state-changing cross-site request,
  and a same-site or header-less one whose `Origin` (or `Referer` origin) is not in `platform.trustedOrigins`,
  with `403 auth.untrusted_origin`, a body that is not JSON with `415` (documented in the OpenAPI document of cookie delivery only, refresh and logout included). `JwtPlatformGuard` applies the same origin check; the JSON requirement is `PlatformOriginGuard`'s alone.
  On the platform routes it replaces the dashboard's `TrustedOriginGuard`: in cookie delivery `cookies.trustedOrigins`
  is not asked for as well, and in bearer delivery the dashboard check applies as before.
  Boot fails when cookie delivery has no `trustedOrigins`, when a `trustedOrigins` entry is not a bare origin
  (scheme, host and non-default port only), when a platform cookie name collides with a dashboard
  one, when a cookie path does not start with `/` or has an empty segment (one trailing slash is allowed), when `tokenDelivery` is set without `platform.enabled`, or when `refreshCookiePath`, `mfaTempCookiePath` or
  `accessCookiePath` does not reach into its routes; under a Nest global prefix or a version
  segment write the whole path (`/api/auth/platform`), as the library cannot see the prefix. A path that is only
  the prefix (`/api`) is refused, because the library cannot tell it from a mistake. Cookie delivery logs one warning at boot about `cookie-parser`. New
  exports: `PlatformCookieAuthResponse`, `PlatformCookieMfaRequiredResponse`, and the default cookie names from
  `@bymax-one/nest-auth/shared`. The OpenAPI document gains two cookie security schemes in cookie delivery only.
  This is **wire contract version 17**: `platformLogin` names the cookie delivery and a new `platformCookies` block pins the cookie names, attributes and default paths, so a backend that pins the version can tell.
  **Apply to a consumer:** none. The default is `'bearer'`, and every platform response, and the OpenAPI document,
  is unchanged without the option.

### Changed

- `requireEmailReverification` no longer answers `501` while `emailVerification.required` is off: it writes the
  flag, drops the cached account status and answers `accessChanged: false`. With `required` off the flag still
  binds: an account marked unverified is refused when OAuth would link it by address and when it accepts a
  workspace invitation, until its address is verified. It takes `{ send?: boolean }` and, when
  `send` is true, sends a verification code after the access tokens are ended and the cached status is dropped. The result is
  `AdminUserSummary & { accessChanged: boolean; sent?: boolean }` (`ReverificationResult`,
  `RequireReverificationOptions`). A lookup or cooldown-store error during the send fails the call with the flag already written, and repeating is safe; a code that could not be stored answers `sent: false`, as does the built-in no-operation provider, which only logs; a rejection by the email provider happens after the answer, is only logged, and leaves `sent` true.
- `resendVerification` no longer answers `501` when a `tenantIdResolver` is configured: the code belongs to the
  tenant of the account it is given. It returns `AdminUserSummary & { sent: boolean }`, where `sent` is true only
  when the code was stored and its send started, which is not a delivery: the provider may not have been called, or have accepted it, yet, and shares the resend cooldown of the public route.
- The users of a page are read together, and their order is kept.

## [1.11.0] - 2026-12-22

### Breaking

- The module binds `BYMAX_RATE_LIMIT_EXTERNAL_LIMITER` of `@bymax-one/nest-core` and no longer writes the
  handler metadata `bymax-one:rate-limit:external` by default. The metadata is one value on a handler
  function, shared by every application built from the same controller classes in one process, so an
  application with `rateLimit.enabled: false` left its auth routes skipped by core's limiter and counted by
  nothing. The port is asked from the application that serves the request, so each answers for itself.
  **Apply to a derived backend:** raise the `@bymax-one/nest-core` peer from `^1.8.0` to `^1.9.1`, the first
  release that reads the port; do not bind your own provider under `BYMAX_RATE_LIMIT_EXTERNAL_LIMITER`,
  because core refuses to start with two. A limiter that is not core's and skips a route by reading the metadata must set
  `rateLimit.writeExternalMarker: true`, which writes it as before, with the caveat that it is shared by every
  application of the process and fails closed; applications that share a controller class must set it the
  same, and a mix is refused at startup. An application that runs no core limiter changes nothing.
- **Breaking:** the conformance kit of `@bymax-one/nest-auth/testing` now requires a store to honour
  `excludeStatuses` in `listSoleOwned`, so a host that runs the kit in CI fails until its store does.
  **Apply to a derived backend:** in your `listSoleOwned` query, leave out every workspace whose status
  is in `excludeStatuses` (and `deleted`, always) before you page; an absent or empty list leaves out
  only `deleted`.

### Added

- A startup warning, `AUTH_RATE_LIMIT_MARKER_UNREAD`, for an application that limits a route with `@AuthRateLimit`
  while `rateLimit.writeExternalMarker` is `false` and no `@bymax-one/nest-core` limiter is wired in it: a limiter
  that is not core's and skips a route by reading the handler metadata now finds it absent and counts the route a
  second time. It is written once per process, carries no field, and names the option to set. It stays silent when
  the marker is written, when the application limits no route, and when core's limiter runs.
- The module reports what it has on to `@bymax-one/nest-core`'s capability registry, with names
  under `auth` (`BYMAX_AUTH_CAPABILITIES`, type `BymaxAuthCapabilityName`, both from the server entry). It
  needs no option and does not depend on `controllers.capabilities`; a host that does not enable the core
  capabilities never reads it. Names that would advertise a missing security control are withheld from the
  core's public document and shown to an administrator only. No migration.
- `IUserDirectoryRepository` gains the optional `updateEmailVerifiedGuarded`, a compare-and-set on the verified flag
  (`expectedEmailVerified` against the flag the account holds now; a mismatch writes nothing and answers
  `'email_verified_changed'`), with the types `UpdateEmailVerifiedGuardedParams` and `UpdateEmailVerifiedGuardedResult`.
  `requireReverification` uses it, re-reads and retries, then answers `409 auth.account_state_conflict`,
  so it never writes on a flag it did not read; a verification that completes before a retry is followed by the
  unverified write it was asked for. The conformance kit and
  `createInMemoryUserDirectoryStore` cover it. **Apply to a derived backend:** implement it, in one statement that
  judges the flag and writes it, to close the race. A host without it keeps the unguarded
  `IUserRepository.updateEmailVerified`, and with it last write wins.
- `invitations.requiredRole`: the lowest role allowed to call `POST /invitations` and
  `POST /invitations/revoke`, judged by `roles.hierarchy`. A caller below it gets
  `403 auth.insufficient_role`; accepting stays public. Unset by default, which changes nothing, and a
  value outside `roles.hierarchy` fails at boot. Set it when registration is invitation-only.
  **Apply to a derived backend:** none unless you want the gate.
- `@bymax-one/nest-auth/testing` gains `runUserDirectoryPortConformance`, `userDirectoryPortConformanceCases`,
  `userDirectoryConformanceCaseNames`, `UserDirectoryCaseSkipped` and `createInMemoryUserDirectoryStore`: a
  conformance kit for `IUserDirectoryRepository` with a reference store. It covers tenant isolation, the safe
  projection, order, paging, filters, counts, the across-tenants list and count, and the guarded role and status
  writes, including two writes racing for the last administrator. **Apply to a derived backend:** the adapter's `seed`
  MUST store `passwordHash`, `mfaSecret` and `mfaRecoveryCodes` as given when the account has them (they are optional
  fields of `UserDirectorySeed`), because the projection check only proves something when the store holds secrets to
  hide. The kit also fails a listed row that carries a key outside the `SafeAuthUser` fields.
- `rateLimit.writeExternalMarker` (default `false`): writes the handler metadata for a limiter that is not
  core's. `AUTH_RATE_LIMIT_MARKER_MIXED` is logged only while it is set.
- The workspace conformance kit gains `m.listSoleOwned.cursor-bound-to-exclusion`: a `listSoleOwned` cursor read
  under another `excludeStatuses` must restart from the first page, and under the same one must resume. A store
  whose cursor scope leaves the exclusion out passed the kit before and now fails it. **Apply to a derived
  backend:** scope the cursor of `listSoleOwned` to the exclusion as well as to the member.
- `createWorkspaceClient` gains `listWorkspaceAudit(workspaceId, params?)`, the client call for
  `GET workspaces/:workspaceId/audit`, with the shared types `WorkspaceAuditPage`,
  `WorkspaceAuditEntryClient`, `WorkspaceAuditPersonClient`, `WorkspaceAuditParams` and
  `WorkspaceAuditType`. It pages like the member list (`cursor`, `limit`) and adds the window and the
  filters the route takes.

- The authentication event port, first part: `IAuthEventRepository`, its token `BYMAX_AUTH_EVENT_REPOSITORY`,
  the record and filter types, the closed vocabulary (`AUTH_EVENT_VOCABULARY`, `AUTH_EVENT_TYPES`,
  `AUTH_EVENT_VIAS`) and the `events` module option (`enabled`, `mode`, `types`, `storeEmail`, `storeIp`,
  `maxWindowMs`, `maxLimit`, `defaultLimit`, `maxExportRows`, `timeoutMs`, `retentionDays`). The log is off
  by default and nothing records into it yet: the option and the provider must agree at boot, so
  `events.enabled: true` without the provider, or the provider without `events.enabled: true`, refuses to
  start. `events.enabled`, `events.mode`, `events.storeEmail` and `events.storeIp` are refused at boot when
  mistyped, also while the log is off. A failed append is logged as `AUTH_EVENT_APPEND_FAILED` with the event
  type only.
- `AuthAccountAdminService.deleteUser(ref, actor)` removes another account of the tenant, audited as
  `auth.user.deleted`. It runs the steps of the account's own deletion without the re-proof only the account can
  give: the host's `beforeAccountDeletion`, the memberships, every session, the MFA enrolment and the one-time
  codes, the row, then `afterAccountDeletion`. It refuses a foreign tenant, the caller's own account and an
  account whose role includes the caller's own and is not its own, and refuses with `409 auth.last_admin` the
  last active holder of the protected role (a holder in a blocked status does not count). The account holder is not notified.
  `onSessionsRevoked` hears `account_deleted`, and `AUTH_ACCOUNT_DELETED` is
  logged once the row is gone, with or without an `afterAccountDeletion`. A `deleteGuarded` that throws is not
  final: the account is read again, and one the store no longer has counts as removed. An account still there,
  another row, a failed read or a lagging replica rethrow the directory's own error. That read cannot tell
  this call's commit from another removal of the same account, so `afterAccountDeletion` is at-least-once in
  that case and the host's handler must be idempotent. A step that fails before the row is removed can be
  repeated. When `deleteGuarded` committed and then threw, and the re-read failed or came from a lagging replica,
  the call fails and is audited as failed with the row gone: neither `AUTH_ACCOUNT_DELETED` nor
  `afterAccountDeletion` runs, a retry answers `404 auth.user_not_found`, and the host reconciles what it erases in
  that hook. A succeeded audit means the account is gone, not that this call removed it.
  **Apply to a derived backend:** the call exists only when the directory repository implements the new
  optional `deleteGuarded(params)` (types `DeleteUserGuardedParams` and `DeleteUserGuardedResult`), which removes
  the row and answers `'ok'`, `'not_found'`, `'role_changed'` or `'last_admin'`. The params carry a required
  `expectedRole`: an account holding any other role is not removed and the answer is `'role_changed'`, checked
  before the last-holder rule in the same transaction, as `updateRole` does for a role. `deleteUser` then reads
  and authorizes the account again, and answers `409 auth.account_state_conflict` when the role keeps changing. Without it `deleteUser` answers
  `501 auth.feature_not_configured` and `describeConfig().isAccountDeletionConfigured` is `false`, which now
  depends on `deleteGuarded` rather than on the directory alone. The conformance suite gains the delete cases, which a repository without
  `deleteGuarded` skips.

### Fixed

- The `limit` of `WorkspacePageParams` was documented as clamped by the server. The HTTP routes
  answer 400 for a value outside 1 to 100; the comment now says so. No behavior changes.
- Account deletion no longer fails with `409 auth.last_owner` and `details.more: true` for an account
  that solely owns thousands of workspaces already pending deletion. `listSoleOwned` takes an optional
  `excludeStatuses`, and the sole-owner read passes `['pending_deletion']`, so the store skips those
  rows before it pages and the read reaches the last page. The service stays correct on a store that
  ignores the filter (it drops those rows itself), but then keeps the old page limit. **Apply to a
  derived backend:** see the **Breaking** entry under Breaking.

## [1.10.0] - 2026-12-20

### Fixed

- `POST /platform/mfa/challenge` answers `auth.mfa_temp_token_invalid` to `{"mfaTempToken":null}`; it
  answered `500 auth.internal`. A spec now posts `null` into every optional field of every body DTO.
  **Apply to a derived backend:** none.

### Changed

- Suspend, reactivate and role change answer `409 auth.account_state_conflict` when three compare-and-set
  attempts in a row lose to a concurrent write; they answered `500 auth.internal`. **Apply to a derived
  backend:** none, unless a client treats that 500 as a retry signal.
- The masked form of an address no longer treats an IPv4 octet above 255, or one with a leading zero, as an
  address: `256.1.1.1` is masked as an unknown address. **Apply to a derived backend:** none.
- The masked form of an address in `AuthAccountAdminService` rows and audit events shows less of an address that
  leaked a host group. `fe80::1` is now `fe80::x` (it was `fe80:1:…:x`), an address that begins with `::`
  (`::1`, `::c000:201`) is `::x`, one with fewer than three explicit groups keeps only its first group, and a
  mapped address written in hex (`::ffff:cb00:7105`) is masked as the IPv4 address it carries
  (`::ffff:203.0.113.x`). **Apply to a derived backend:** none, unless a log or audit consumer matches the old
  masked text.

### Added

- `POST account/delete` takes an optional `workspaces` array, `[{ workspaceId, action: 'transfer' | 'delete',
toUserId? }]` (at most 100), that settles the workspaces the caller solely owns in the same request: `transfer`
  hands one to `toUserId` (an active member of that workspace, which keeps the caller as co-owner), `delete`
  schedules its deletion. Every sole-owned workspace must be named: if one is not, the answer is `409
auth.last_owner` with `details.workspaces` and nothing is written. The target and the caller's right to delete are
  judged for every entry before any is applied, and an entry naming a workspace that no longer blocks is skipped.
  A request with a non-empty `workspaces` array from an account that solely owns more than 100 workspaces is refused with `409 auth.last_owner` and `details.more: true`
  before anything is written, because the request cannot name them all: settle the rest first, then send it again.
  A transfer keeps both users as owners, so if a later step fails the caller stays co-owner and a retry completes.
  The sole-owned read stops after `MAX_SOLE_OWNED_PAGES` pages and answers `auth.internal` for a cursor the
  store repeats. A read that stops with a page still to come cannot say that every blocking workspace is
  named, so a request with a non-empty `workspaces` array is refused the same way, with `details.more: true`. `WorkspaceResolution`, `AccountClient.deleteAccount({ workspaces })` and the OpenAPI request
  schema (which now describes arrays, `maxItems` and string enumerations) ship with it. **Apply to a derived
  backend:** additive; not in the wire contract (`CONTRACT_SHA256` is unchanged).
- `GET account/deletion` (`controllers.accountDeletion: true`) reads what a deletion would meet:
  `{ status, deleteAfter, graceDays, blockingWorkspaces }`, with `blockingWorkspaces` the workspaces the account
  solely owns (`{ id, name, status }`, at most 100, the same list `POST account/delete` refuses with
  `auth.last_owner`), so a screen can show what blocks a deletion before the user tries. No scheduled state exists
  yet, so the answer is always `status: 'none'`, `deleteAfter: null` and `graceDays: 0`. `AUTH_ACCOUNT_ROUTES.status`,
  `AccountDeletionStatus`, `BlockingWorkspace`, `AccountClient.getAccountDeletion`, the OpenAPI operation and the
  throttle `accountDeletionStatus` (30 per minute) ship with it. **Apply to a derived backend:** additive; the
  conformance wire contract gains the `accountDeletionStatus` throttle row.
- `auth.last_admin` (409), raised when an administrative write would leave a tenant without an active holder of
  its protected role. `IUserDirectoryRepository` gains the optional guarded writes `updateRole` and
  `updateStatusGuarded`, with the types `UpdateUserRoleParams`, `UpdateUserRoleResult`,
  `UpdateUserStatusGuardedParams` and `UpdateUserStatusGuardedResult`; the conformance wire contract gains the code,
  and `auth.account_state_conflict` (409), raised when a suspension or a reactivation finds a status the host owns.
  Each write is a compare-and-set on the role and the status together (`expectedRole` with `expectedStatus`), so
  an account promoted or changed between the read and the write is left untouched and the action re-reads.
  **Apply to a derived backend:** additive; a repository that implements neither method is unchanged.
- `AccountStatusService.invalidateAccessTokens({ userId, tenantId })` kills the access tokens already issued for one
  dashboard account and leaves its refresh sessions in place, so the next refresh stamps the account's current
  role. `revokeAllSessions` is unchanged and still ends the sessions too.
  **Apply to a derived backend:** additive.
- `AuthAccountAdminService.suspendUser`, `reactivateUser` and `changeUserRole`, each audited as
  `auth.user.suspended`, `auth.user.reactivated` and `auth.user.role_changed`, taking `ref` and `actor`
  first, as the reads do. `BymaxAuthAdminModule` gains the optional `protectedRole` option; without
  it the role that includes every other is used, and a hierarchy with no such role refuses to boot.
  A status the host set is never overwritten: only an active or suspended account is suspended or
  reactivated, otherwise `409 auth.account_state_conflict`, re-checked after every re-read.
  **Apply to a derived backend:** additive; the three actions answer `501` until the directory repository
  implements `updateRole` and `updateStatusGuarded`.
- `AuthAccountAdminService.unlockUser`, `revokeUserSessions`, `revokeUserSession`, `resetUserMfa`,
  `requireEmailReverification` and `resendVerification`, audited as `auth.user.unlocked`,
  `auth.user.sessions_revoked`, `auth.user.session_revoked`, `auth.user.mfa_reset`,
  `auth.user.email_reverification_required` and `auth.user.verification_resent`. `resetUserMfa` ends the
  account's sessions and access tokens. `requireEmailReverification` is refused with `501` unless `emailVerification.required` is on, and writes
  `emailVerified: false` through `updateEmailVerified`, which has no compare-and-set. `resendVerification`
  answers `409 auth.account_state_conflict` for an address that is already verified, and `501` when a
  `tenantIdResolver` is configured, since the tenant is then read from a request an administrative call does not
  have. **Apply to a derived backend:** additive.
- The library now calls `IWorkspaceAuditRepository.append` for `member.invited`, `invitation.resent` and `invitation.revoked`.
  The call follows the hook and is not awaited, so a slow or failing port never changes
  the answer; a failure is logged as the new `AUTH_WORKSPACE_AUDIT_APPEND_FAILED` (`type`, `code`). `access.denied` and `workspace.switched` stay hook-only.
  **Apply to a derived backend:** none; a host that binds the audit port starts receiving the calls.
- Workspace audit-log reads. `GET workspaces/:workspaceId/audit` pages the events of one workspace newest
  first, mounted only when the host provides `BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY`; a non-member
  gets `404`, a member without the new `viewAudit` permission (owners by default) gets `403`. The server entry
  exports `IWorkspaceAuditRepository`, `WorkspaceAuditService` (`list`, and the routeless `listForTenant`
  and `listAcrossTenants`, which take no actor so the application must authorize the caller) and their types.
  The throttle key `workspaceAudit` (30/60) joins the wire contract.
  **Apply to a derived backend:** none; providing the token is the opt-in. The token without
  `controllers.workspaces` and `workspaces.enabled` refuses to boot.
- `AuthAccountAdminService` on `@bymax-one/nest-auth/admin`: `listUsers`, `countUsers`, `getUser`, `listUsersAcrossTenants`, `countUsersAcrossTenants` and `describeConfig`,
  with the types `AdminUserSummary`, `AdminUserDetail`, `AdminUserPage`, `AdminSessionView`, `AdminMembershipView`, `AdminOwnedWorkspaceView`, `AdminAccountConfig` and `AdminStatuses`.
  `BymaxAuthAdminModule.forRoot` takes `statuses?: { active?, suspended? }`; `suspended` must be one of `blockedStatuses` or, once a user directory repository is bound, the module fails at boot.
  The main entry exports `BYMAX_AUTH_USER_DIRECTORY_REPOSITORY` and the types `IUserDirectoryRepository`, `ListUsersParams`, `ListUsersAcrossTenantsParams`,
  `CountUsersParams`, `UserDirectoryPage` and `UserDirectoryCounts`, and the error code `auth.user_not_found` (404). `getUser` is audited as `auth.user.viewed`.
  **Apply to a derived backend:** additive. A host that wants the directory binds `BYMAX_AUTH_USER_DIRECTORY_REPOSITORY`; the conformance wire contract gains `auth.user_not_found`.
- `AuthRateLimitIdentity`, `AUTH_RATE_LIMIT_API_KEY_TENANT` (`'~apikey'`), `AUTH_RATE_LIMIT_PLATFORM_TENANT` (`'~platform'`),
  `readAuthenticatedRateLimitSubject`, `BYMAX_AUTH_RATE_LIMIT_PLANES` and the types `AuthRateLimitPlane` and `AuthRateLimitSubject`.
  `BymaxAuthRateLimitModule.forRoot({ auth, planes?, isGlobal? })` refuses at registration a `planes` that is not a list of `'api-key'`,
  `'dashboard'` and `'platform'`, naming the option and the three values and never the value it refused, and provides and exports the identity, which satisfies the
  `IRateLimitIdentity` port of `@bymax-one/nest-core` 1.9.0. It names a service key, a dashboard user or a platform operator for the
  host's own limiter, never throws, and answers `undefined` for anything it cannot name, so that the limiter counts the client
  address. `ApiKeyVerifierService.identityOf(header)` returns `{ tenantId, keyId }` for a key that authenticates and `null` otherwise, by
  the steps `verify` takes, and records no use. `AUTH_RATE_LIMIT_IDENTITY_UNAVAILABLE` is logged at most once per 30 seconds per reason.
  **Apply to a derived backend:** nothing breaks. To use it, bind `{ provide: BYMAX_RATE_LIMIT_IDENTITY, useExisting: AuthRateLimitIdentity }`
  in the host. The identity runs before `ApiKeyGuard`, so a service-key request costs two store reads and two digests. A global
  (`APP_GUARD`) or subclassed `AuthRateLimitGuard` is not recognised by the startup check; bind `AuthRateLimitGuard` with `@UseGuards`.

- The `@bymax-one/nest-auth/rate-limit` subpath. `BymaxAuthRateLimitModule.forRoot({ auth, isGlobal? })` provides
  `AuthRateLimitDescriptionService.describe()`, a description of the limiter with one row per limited handler. At startup the library now sets the `bymax-one:rate-limit:external` metadata on every handler
  it limits itself, only when `rateLimit.enabled` is true and `AuthRateLimitGuard` is bound, so a global limiter skips them. A handler that declares `@AuthRateLimit` with the guard bound on neither the handler nor
  its controller now fails the application at startup, naming both. The marker is shared by every application of a process that is built from the same controller classes, so
  it fails closed: it is `true` only while every such application enforces the limit, and a process that mixes enabled and disabled
  applications counts the enabled application's routes twice, never none, and logs `AUTH_RATE_LIMIT_MARKER_MIXED` once per handler. The server entry exports `AUTH_RATE_LIMIT_METADATA`,
  `BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA`, `isLimitedByAuthRateLimit`, `AuthRateLimitMarkerService` and `AuthRateLimitRoute`.
  **Apply to a derived backend:** an application controller that uses `@AuthRateLimit` without binding `AuthRateLimitGuard`
  must bind it (`@UseGuards(AuthRateLimitGuard)`) or drop the decorator, or the application no longer starts.
- Member identity and head count on the workspace reads. `GET workspaces/:workspaceId/members` now carries each member's `name`
  and `email`; `email` is `null` unless the caller manages members, or is that member, or `workspaces.memberEmailVisibility` is
  `'members'` (default `'managers'`). `GET workspaces/:workspaceId/access` carries `memberCount`, and `GET workspaces` adds it
  to each workspace with `?include=memberCount`. Both come from two optional repository methods,
  `IUserRepository.findManyByIds` (at most 100 ids, scoped by tenant; the library falls back to `findById`) and `IMembershipRepository.countForWorkspace` (active members). The testing kit gains the
  `m.countForWorkspace.active-only` case and the in-memory store implements it. (#579)
- The `@bymax-one/nest-auth/admin` subpath, the base for audited administrative writes. `BymaxAuthAdminModule.forRoot({ auth })`
  registers the audit runner beside the host's `BymaxAuthModule`; the main entry never imports it. Every write runs between
  the events of the new optional hook `IAuthHooks.onAdminAction` (`AdminAuditEvent`: action, actor, target, outcome, time and
  details that never carry an email, a password or a raw IP address). `requested` is recorded and awaited first, for at most 5 s: a host
  with no hook answers `503 auth.audit_unavailable`, and a hook that throws or does not answer answers `503 auth.audit_failed`;
  in both cases the write never runs. `succeeded` or `failed` follows, best effort. The caller is an `AdminActor` (dashboard or
  platform) or a `SystemActor` (`{ system: true, name }`); a malformed one answers `400 auth.validation`, one outside the plane
  or tenant of the call `403 auth.forbidden`. The server entry exports the `AdminAudit*` types,
  and `BYMAX_AUTH_HOOKS` is now provided and exported by `BymaxAuthModule` in every configuration, because the runner reads
  the host's own hooks object.
- `AuthAdminService.createUser(input, actor, tenantId)` on the `admin` subpath creates an account with no request, session or
  token. It runs the registration's checks, password policy and `beforeRegister`/`afterRegister` hooks, takes an optional
  `role` (a key of `roles.hierarchy`, otherwise `400 auth.validation`) and `emailVerified` (`true` skips the first code), and
  accepts no password (the account then has no hash and cannot sign in with one). It is audited as `auth.user.created`
  with details `{ role, emailVerified, hasPassword }`, and no account is made when the event cannot be recorded.
  `registration: 'invitation-only'` does not close it. The narrow door behind it is exported
  from the main entry as `BYMAX_AUTH_ACCOUNT_PROVISIONER` with the types `IAccountProvisioner`, `ProvisionAccountInput` and
  `ProvisionedAccount`; `PasswordService` stays internal. The token is for
  `@bymax-one/nest-auth/admin`: calling it directly creates an account without the admin audit trail.
- `usePendingEmailChange` documents that `refresh()` is called after `requestEmailChange`.

- API keys can be owned. `AuthApiKey` gains optional `tenantId` and `workspaceId`, `IApiKeyRepository.create`
  accepts them and `list` gains `level`, `tenantId` and `workspaceId` filters. A key without a `tenantId`
  is installation-level. `ApiKeyService.list` takes the same filters, and `ApiKeyService.forTenant(tenantId)`
  returns a surface confined to one tenant: a key of another tenant, an
  installation-level key and an unknown id answer the same `404 auth.api_key_not_found`. The service
  re-applies the owner filters to what a repository returns and keeps at most `limit` rows, so an
  adapter that ignores a filter cannot widen a view. `workspaceId` is informational inside the tenant.
  `@bymax-one/nest-auth/testing` gains `runApiKeyPortConformance` and `apiKeyPortConformanceCases`.
  **Apply to a derived backend:** add two nullable text columns (`tenantId`, `workspaceId`) to the key
  table, with no backfill, and deploy them before the first tenant-owned key is issued: existing rows read as
  installation-level. Return the two fields from every
  read and store them in `create`. A repository that ignores the new `list` filters stays correct for
  `forTenant`, because the service filters again, but pages may then hold fewer rows than `limit`.
- `@bymax-one/nest-auth/react`: `usePendingEmailChange(client)` returns `{ pending, status, refresh, cancel,
resend }` over `getPendingEmailChange`, `cancelEmailChange` and `resendEmailChange`. A cancel leaves
  `pending` `null` without reading again, a resend shows the change as the server now holds it, and a
  read still in flight when either lands is dropped so an older answer never replaces a newer one.
  Nothing is shown from a previous account. The read is aborted when the hook unmounts or the account
  changes, and `getPendingEmailChange` takes an optional `{ signal }` for it.
- The OpenAPI fragment declares an optional `Retry-After` response header (`integer`, whole seconds) on
  every `429` that lists `auth.too_many_requests`. It is optional because a refusal at that status that
  names no wait does not send it.
- A tenant can issue, revoke and rotate its own keys. `ApiKeyService.forTenant(tenantId)` gains `issue`,
  `revoke` and `rotate`, each confined to that tenant: a key of another tenant, an installation-level key
  and an unknown id answer `404 auth.api_key_not_found`, and a key issued through it is stored with the
  tenant (and optional `workspaceId`) and read back, so a repository that dropped the owner revokes the
  new key and answers `500` rather than leaving an installation-level key behind. An `actor` is required
  for any tenant-owned key at issue, revoke and rotate, on the operator surface too. New options:
  `apiKeys.installationScopes` lists scopes only an installation-level key can hold (a tenant key cannot
  be issued with one, and one stored on a tenant row does not count at the guard), and
  `apiKeys.maxActivePerTenant` caps a tenant's active keys, refused with `409 auth.api_key_limit_reached`
  (a soft limit under concurrent issues; a count the repository never finishes
  answers `500 auth.internal`). `ApiKeyGuard` refuses a tenant-owned key whose request the
  configured `tenantIdResolver` places in another tenant, or cannot place, as `401 auth.api_key_invalid`
  with audit reason `tenant_mismatch`; installation-level keys are never compared. The new log event is
  `AUTH_API_KEY_OWNER_NOT_STORED`.
  **Apply to a derived backend:** `ApiKeyPrincipal` now requires `tenantId`, `workspaceId` and `level`;
  `ApiKeyAccessEvent` requires `tenantId` and `ApiKeyLifecycleEvent` requires `tenantId` and
  `workspaceId`; `ApiKeyDenyReason` gains `tenant_mismatch`; the error-code catalog gains
  `auth.api_key_limit_reached` (409), so an exhaustive map over codes or reasons needs the new entry. The
  repository port is unchanged, and a repository that stores `tenantId` and `workspaceId` from the
  previous entry needs nothing else. An operator `revoke` called without an actor now reads the key first,
  to know whether it is tenant-owned. `conformance/wire-contract.json` changes with it.
- `ApiKeyService.issue`, `rotate` and `revoke(id, actor?)` take an optional `actor`, recorded as
  `createdBy` / `revokedBy`, and the new `IAuthHooks.onApiKeyLifecycle` is told after each write,
  without being awaited: `issued`, `rotated` (the new key) and `revoked`, one event per state change
  written. A rotation with an overlap of 0 emits `rotated` and `revoked`; with an overlap above 0 the
  old key only expires later and emits nothing.
- `@ServiceKeyAny(...scopes)` and `@ApiKeyAnyScope(...scopes)` require a key to hold at least one of
  the scopes, and combine with `@ServiceKey` (all of the first set and one of the second). The startup
  scope audit checks the new metadata against `apiKeys.scopes`; an empty decorator call throws.
- `createAccountClient().getPendingEmailChange()` reads the address change the signed-in account has
  asked for and not confirmed (`GET email/change`). It resolves the `PendingEmailChange`, or `null` when
  none is held.
- `ApiKeyService.list(params)` and `get(id)` read service keys, and every `AuthApiKeySummary` now
  carries a derived `state` (`active`, `expired`, `revoked`, judged at the service clock). `list`
  takes `state` (default `active`), `label`, `scope`, `cursor` and `limit` (1 to 100, default 25,
  refused above), pages newest first and never returns a digest. It needs the new optional
  `IApiKeyRepository.list`; without it the call answers `501 auth.feature_not_configured`, a new
  error code. The types a host needs to write that
  repository method and to call `list` are exported from the server entry. A rotation now
  stores the id of the key it replaced as `rotatedFromId`, and `AuthApiKey` gained the optional
  `createdBy`, `revokedBy` and `rotatedFromId`. `conformance/wire-contract.json` gained the new
  code, so its pinned hash changed: **rust-auth must carry identical bytes.** **Apply to a derived
  backend:** `rotate` now hands `create` a row carrying `rotatedFromId`, so a `create` that forwards
  the row wholesale to its store (an ORM `data: row`, an INSERT built from the row's keys) must accept
  that column before you upgrade, or a rotation fails when the store rejects the unknown field.
  Implement `list` (and persist `rotatedFromId` from `create`) to offer the listing, and read
  `AuthApiKeySummary.state` where you compared `revokedAt` and `expiresAt` yourself.
- `GET /email/change` reads the address change the signed-in account has pending, behind
  `controllers.emailChange`: `{ pending: null }` when there is none, otherwise
  `{ pending: { newEmail, requestedAt, expiresAt, resendAvailableAt } }`. It never carries the
  token or its digest, answers `Cache-Control: no-store`, and has its own throttle
  (`emailChangePending`, 30 per 60 s). `PendingEmailChange` is exported from `./shared` and
  `EmailChangeService.getPending` is the same read for host code.
- An account now holds **one** pending address change. A second `POST /email/change` replaces the
  first in one atomic step: the earlier link stops working, and a failed replacement (for example a
  Redis that refuses the write) leaves the earlier one intact. Confirming removes the per-account
  index only while it still names the token being confirmed, so a replacement that lands during a
  confirmation keeps its own. The index lives under a new `ecu:` Redis key (value
  `{tokenHash}\n{json}`), listed in `conformance/wire-contract.json` with the new throttle row.
  A new log event, `AUTH_EMAIL_CHANGE_REPLACED`, marks a replacement. Tokens issued before this
  release have no index: they stay confirmable until they expire, but the read does not show them
  and a replacement cannot remove them.

- `DELETE /email/change` withdraws the pending address change and `POST /email/change/resend` mails
  it again, both behind `controllers.emailChange` and both for the signed-in account. Cancelling
  answers `204` whether or not anything was pending (the route is no oracle), is throttled by the new
  `emailChangeCancel` limit, and, when it withdrew one, tells the account's current
  address through the optional `IEmailProvider.sendEmailChangeCancelledNotification` (default
  provider: the new `emailChangeCancelled` message). A resend answers `{ pending }`, mints a new
  token that replaces the old one (the earlier link stops working), never moves the expiry, and is
  held back for 60 s after each mail and once the last permitted mail is sent: `429` with `Retry-After`, from the same
  instant `resendAvailableAt` shows. With nothing pending it answers `404`
  `auth.email_change_not_pending`; with the address taken meanwhile, `409`, and the change is dropped.
  The new log events are `AUTH_EMAIL_CHANGE_RESENT` and `AUTH_EMAIL_CHANGE_CANCELLED`.
- Optional hook `onEmailChangeLifecycle(event, context)` reports an address change moving:
  `requested`, `replaced`, `resent`, `cancelled` (with `reason` `user` or `address_taken`) or
  `confirmed`. It runs after the work is stored, is not awaited, and a failure is logged and never
  changes the answer. `NoOpAuthHooks` is unchanged. `conformance/wire-contract.json` gained the
  `auth.email_change_not_pending` code (404), the `emailChangeCancel` limit and the `when-body`
  encoding of `POST email/change/resend`, so its pinned hash changed: **rust-auth must carry
  identical bytes and the same two routes, with the same compare-and-swap on the index.**
- **Known limits.** A request, or a replacement, is stored before its mail is sent; when delivery
  fails the change stays pending and visible, and a resend is the remedy. Two resends that race can
  both mail, and one of the two links is then dead; the loser answers `429`. A token issued before
  the per-account index existed stays confirmable until `tokenTtlSeconds` but is not shown by the
  read.
- `PATCH me` changes the signed-in user's display name, behind `controllers.profile` (default
  `false`). The body is `{ name }`; sending the name the account already has succeeds and writes
  nothing, calls no hook and spends no write. It needs the new optional
  `IUserRepository.updateProfile` (the module refuses to boot with the flag on and the method
  missing), fires the new `afterProfileUpdated(user, previous, context)` hook, and is throttled by
  the new `profileUpdate` limit (10 per 60 s). `GET /capabilities` reports it as `profile`.
  `conformance/wire-contract.json` gained the `profileUpdate` limit and the `PATCH me` strict
  encoding, so its pinned hash changed: **rust-auth must carry identical bytes.**
- `createAuthClient` and `createBearerAuthClient` gain `updateProfile(name)`, which sends `PATCH me`
  and answers the updated account. `routeCoverage.spec.ts` now keys the routes the clients reach by
  verb as well as template, read from the controllers' own route metadata, so a verb added under an
  existing template without a client method fails it.
- Optional `IUserRepository.getLocale(ref)`. When the repository has it, every `IEmailProvider`
  call about that account (verification code, reset code and link, the password-changed notice,
  the email-change link and its old-address notice, the MFA notices) gets the result as a trailing
  `locale` argument. A read that fails, or a value that is not a well-formed BCP 47 tag of at most
  35 characters, sends the mail with no locale. **Apply to a derived backend:** nothing moves; a
  provider that ignores the extra argument keeps working.
- A workspace the host suspended refuses `403 auth.workspace_suspended` even to its owner on a
  route marked `@AllowPendingWorkspace()`; only a workspace pending deletion admits its owner there.
- `@bymax-one/nest-auth/client`: `createPlatformAuthClient` (`login`, `mfaChallenge`, `refresh`,
  `logout`, `getMe`, `revokeAllSessions`, `setupMfa`, `verifyEnableMfa`, `disableMfa`,
  `regenerateMfaRecoveryCodes`, `authFetch`), the bearer client for a platform administrator console. It
  reuses the bearer transport, rotates through `platform/refresh`, and lets its own token reach the
  platform routes a tenant wrapper never authorizes. A `login` that answers with an MFA challenge
  returns it unchanged and stores nothing: the `mfaTempToken` is the caller's to pass to
  `mfaChallenge`. `AuthTokenStorePlaneError` (`code: 'token_store_plane_mismatch'`) is thrown when a
  token store already claimed by a tenant client is given to a platform one, and the other way
  round, from `createBearerAuthClient` and `createBearerAuthFetch`: give each plane its own store.
  **Apply to a derived backend:** nothing moves for a backend. **A host that shared one token store
  between a tenant bearer client and a platform one must split it.**
- `@bymax-one/nest-auth/react`: `PlatformAuthProvider`, `usePlatformSession` and `usePlatformAuth`,
  over their own context so a console and a dashboard can share a tree. The provider holds the
  administrator and a status, never a token or the MFA challenge token, probes the session on mount,
  ignores an answer that a newer action overtook, and ends the local session on `logout` even when
  the server fails to answer (it still rejects). There is no revalidation timer: call `refresh()`,
  and use `onSessionExpired` to route to sign-in.

- `@bymax-one/nest-auth/client`: `createAccountClient` (`requestEmailChange`, `confirmEmailChange`,
  `deleteAccount`) and `createInvitationClient` (`invite`, `revoke`, `accept`), separate factories
  over the same configuration as `createAuthClient`, so a frontend ships only those it imports. The
  void calls resolve `undefined` on `204`; `accept` resolves the `AuthResult` the server delivers.
  No call adds a field the caller did not pass. `deleteAccount()` sends `{}` when no
  password is given. `pnpm size` now fails when an import of `createAuthClient` alone, or with one of
  these two, also carries another client factory. **Apply to a derived backend:** nothing moves
  for a backend.

- `@bymax-one/nest-auth/client`: `getCapabilities()` and `getCapabilitiesIfChanged(etag)` on
  `createAuthClient` and `createBearerAuthClient`, reading the public `GET /capabilities` route of a
  server that mounts it (`controllers.capabilities: true`). `getCapabilities()` resolves the
  `AuthCapabilities` value, now also exported as a type. `getCapabilitiesIfChanged(etag)` sends the
  `etag` member of a value already held as `If-None-Match` and resolves `null` on `304`, so a
  caller keeps its copy. Both take an optional `signal`. A tag that is not 64 lowercase
  hexadecimal characters is refused with a `TypeError` before anything is sent; a `304` nobody asked
  for, and a `schemaVersion` other than `1`, are refused as a 502 `AuthClientError`.
  **Apply to a derived backend:** nothing moves for a backend. A hand-written `AuthClient` fake or
  mock must add both methods to still satisfy the type.

- `@bymax-one/nest-auth/client`: `createMfaClient` (`setup`, `verifyEnable`, `disable`,
  `regenerateRecoveryCodes`) and `createSessionsClient` (`list`, `revoke(sessionHash)`,
  `revokeOthers`), each a separate factory so an application that does not use one ships none of it.
  `createAuthClient` and `createBearerAuthClient` gain `verifyEmail`, `changePassword`,
  `verifyResetOtp`, `getWsTicket` and `oauthUrl`.
- `@bymax-one/nest-auth/react`: `useMfa` and `useSessions`. `useMfa` clears the session after
  `verifyEnable` and `disable`, because the server ends every session on both, and only while no
  sign-in, sign-up or sign-out has replaced the session that asked. It aborts `setup` and
  `regenerateRecoveryCodes` in flight when the component unmounts or the client changes, and
  `MfaClient.setup` and `regenerateRecoveryCodes` take an optional `{ signal }`.
  `AuthContextValue` gains `beginEndSession`, which `useSession` does not expose.
  `useSessions` never returns the list of another account, the same user id in another tenant
  included, aborts the load in flight when the account changes, a newer load starts or the
  component unmounts, and `revoke` rejects with a `TypeError`, before any request, anything but a
  `sessionHash`. `SessionsClient.list` takes an optional `{ signal }`.
  `useSessions` reports `idle` while nobody is signed in, instead of `loading`.
- `@bymax-one/nest-auth/client`: `register`, `forgotPassword`, `resendResetOtp` and
  `resendVerification` reject with an `AuthClientError` (502) when a code delivery they receive
  does not carry `expiresInSeconds` and `resendAvailableInSeconds` as finite numbers of at least
  zero, instead of handing a screen a countdown that is not a number.
- `./shared` exports the bodies of account routes as types: `SessionClient` (an entry of
  `GET /sessions`; `sessionHash`, the full 64 hex characters, is the key a revoke takes, and `id`
  is for display), `MfaSetupClient`, `WsTicketClient` and `VerifiedResetToken`. Types only; no
  runtime or wire change.
- The routes that mail a code say how long it lasts and when another may be asked for, as
  `CodeDelivery { expiresInSeconds, resendAvailableInSeconds }`: `POST /register` (201, as
  `emailVerification`, when a verified address is required), `POST /password/forgot-password`,
  `POST /password/resend-otp` and `POST /resend-verification`. `POST /password/verify-otp` adds
  `expiresInSeconds`. The values are the same for an address with an account and one without. The
  cooldown told is the nominal one in every answer of `resend-verification`, `forgot-password` and
  `resend-otp`; the server enforces the time left on a running one silently, so the answer never
  tells an address that registered a moment ago from one that did not.
- `CodeDeliveryService.describe(flow, { tenantId, email })`, and `CodeDelivery`,
  `CodeDeliveryFlow`, `RegisterResult` and `AUTH_CODE_RESEND_COOLDOWN_SECONDS` in `./shared`.
- `resendResetOtp` and `resendVerification` on the client.
- `@bymax-one/nest-auth/client`: `getMe` takes an optional `{ signal }`, and `@bymax-one/nest-auth/client`
  re-exports `SessionClient`, `MfaSetupClient`, `WsTicketClient` and `VerifiedResetToken`, the same
  types `./shared` declares, so one name has one definition.
- `@bymax-one/nest-auth/react`: `AuthProvider` aborts the revalidation request in flight when it
  unmounts or a newer one starts, and an aborted request neither sets an error nor signals
  `onSessionExpired`. A revalidation that answers for another account, the same user id in another
  tenant included, ends the follow-ups begun for the previous one: a `useMfa` `verifyEnable` or
  `disable` already in flight no longer clears the new account's session.
- `AuthCapabilitiesService.describeCapabilities()` tells a client what the deployment offers
  before anyone signs in: registration mode, code lengths and lifetimes, password length bounds,
  which flows are mounted, the OAuth providers that can sign a user in, and the workspace roles.
  The value is computed once at boot, frozen and the same for every caller; `AuthCapabilities` is
  exported from `./shared`. The service is registered whatever is mounted.
- `controllers.capabilities: true` mounts `GET /capabilities`: public, `Cache-Control: public,
max-age=300`, an `ETag`, `304` to a matching `If-None-Match`, 60 requests a minute per IP. It is
  the one dashboard route without `no-store`. Withheld on purpose, and listed in the README:
  cookie settings, trusted origins, rate-limit and lockout numbers, lifetimes of sessions and
  access tokens, the API-key header and prefix, OAuth client ids and callback URLs, tenant
  resolution, the platform role hierarchy, whether API keys or the platform plane are
  configured, and every secret. `registration` and `emailVerification` follow the auth controller,
  as the other flags follow theirs.
- Apply to a derived backend: `conformance/wire-contract.json` carries the `capabilities` body
  and `rateLimits.capabilities: "60/60"`.

### Changed

- **Breaking:** a tenant id with a C0 or C1 control character or DEL is refused at entry with `TOKEN_INVALID`,
  where it was admitted. The cursor codec already refused such a tie-break, so a tenant the guard
  admitted could never be paged in a cross-tenant read. The tenant bound of a cursor tie-break is now
  256 code points (`WORKSPACE_CURSOR_TENANT_MAX_LENGTH`, exported), the length the guard enforces in UTF-16 code units, where
  it was 128: a tenant of 129 to 256 units made a non-final page throw `RangeError`. The cursor cap stays 4096.
  **Apply to a derived backend:** a host that issues a tenant id with a control character must stop;
  it reaches the guard as `TOKEN_INVALID`. Ships in the next `1.x` minor.

- **Breaking:** a token `sub` with a C0 or C1 control character or DEL is refused with `TOKEN_INVALID`, by the
  same predicate as a tenant id, and the library refuses to mint such a token: `issueAccess`, the platform
  access token and the MFA challenge token answer `auth.internal` before signing when the user id or the
  tenant id the host returned would fail the guards.
  **Apply to a derived backend:** a host whose user ids hold a control character must stop issuing them;
  a sign-in for such a user answers `auth.internal` where it used to succeed and fail on the first request.
  Existing sessions whose user or tenant id has a control character end at their next refresh: the refresh
  token is consumed, the answer is `auth.internal`, and such users sign in again.
  Ships in the next `1.x` minor.

- Issuing a service key, directly or through `forTenant`, with a `tenantId` that starts with `~` now answers `400 auth.validation`: the
  library keeps that prefix for the rate-limit subjects of keys without a tenant and of platform operators. A key already stored
  under such a tenant keeps working, is still listed and revoked, and is not named by `AuthRateLimitIdentity`, which answers
  `undefined` and logs `AUTH_RATE_LIMIT_IDENTITY_UNAVAILABLE` with `reason: 'reserved_tenant'`.
  **Apply to a derived backend:** a tenant id that starts with `~` must be renamed before a key is issued for it.
- Rotating a key stored under a tenant that starts with `~`, directly or through `forTenant`, now answers `400 auth.validation`,
  creates no key and leaves the old one as it was; it used to copy the reserved tenant onto the new key. Nothing else about such a key changes.
  **Apply to a derived backend:** re-issue the key under a tenant that does not start with `~`, then revoke the old one.
- `AuthAdminService.createUser` checks the role name for every caller. A platform administrator or the system
  caller naming a role that `roles.hierarchy` does not hold is now refused `400 auth.validation` before the audit
  trail and the provisioner; only the ceiling check is skipped for them.
- `ApiKeyService.list` drops any row whose state, label or scope differs from the request and returns
  no more than `limit` rows, whatever the repository handed back.
- **Apply to a derived backend:** `ApiKeyAccessEvent` gains `anyOfScopes` (empty unless the route
  declares an any-of set); `IApiKeyRepository.markRevoked` gains an optional third argument `by` and the
  `create` row an optional `createdBy`. An adapter that ignores them compiles unchanged and stores no
  actor. `onApiKeyLifecycle` is optional, so no hook implementation needs a change.
- **A bearer client reports a refresh that decided nothing about the session with status `0`, `429` or
  `5xx`, never `403` or `404`.** `getMe()` and `refresh()` on `createBearerAuthClient` and
  `createPlatformAuthClient` used to rethrow the refresh response's own status, so a `403` without a
  terminal code or a `404` (a wrong `routePrefix`, a proxy, a firewall) read as the session being refused
  while the pair stayed in the store. Only a rejected rotation keeps its status. **Apply to a derived
  backend:** nothing moves for a backend. **A host that branched on a `403` or `404` from a bearer
  client's `getMe()` or `refresh()` to detect a failed rotation** reads `error.message`
  (`Refresh failed: unavailable`) or `status === 0` instead; a `401` still means the session is gone.
- `useWorkspaces().handleWorkspaceError` and `onWorkspaceAccessLost` now treat `auth.workspace_suspended`
  (`403`) as a refusal of the active workspace, as they already do `auth.workspace_pending_deletion`
  (`409`): the list reloads and the callback receives the code. `WorkspaceRefusalCode` gains the
  member. A `409` carries `error.body.details.deletionScheduledFor` for the host to render.
- The `502` that `getCapabilities()` and `getCapabilitiesIfChanged()` throw for an unreadable body no
  longer prints a `schemaVersion` that is not a number, so a server cannot put its own text in the message.

- **BREAKING: an active member of a workspace in another state is told which state.** A member of a
  suspended workspace gets `403 auth.workspace_suspended` (a new code, in wire contract v16) and a
  member of a workspace pending deletion gets `409 auth.workspace_pending_deletion` with
  `error.details.deletionScheduledFor`, the ISO-8601 instant it is scheduled for, or `null`. Both
  used to get `404 auth.workspace_not_found`, and only the owner of a pending workspace was told. The
  route guard, the stream's access verifier and a socket message answer the same. A stranger, a
  removed member and a pending invitee still get the `404`, with the same body as before. The
  owner's `409` body changes too: it gains `error.details.deletionScheduledFor`, and its code and
  message are as before.
  `access.denied` reports `reason: 'suspended'` and the new code. The library never sets `suspended`, so a
  host that sets it, or any status, outside the library must call `invalidateWorkspace`: until it does, a
  warm membership cache keeps admitting members for up to `membershipCacheTtlSeconds`.

  **Apply to a derived backend:** answer the same two codes for an active member, from one decision,
  and keep the `404` for everyone else. A client that treated every non-owner `404` as "gone" should
  read the two codes.

- **BREAKING: `POST /resend-verification` answers `200` with a body** instead of `204`.
- **BREAKING: the client's `forgotPassword` resolves a `CodeDelivery`** instead of `void`, and
  rejects a `2xx` with no body.
- **BREAKING (types only): `VerifiedResetToken`, as `@bymax-one/nest-auth/client` exports it, now
  carries a required `expiresInSeconds: number`** beside `verifiedToken`, because it is the type
  `./shared` declares and the server sends both. Nothing changes at runtime.

  **Apply to a derived backend:** a host that builds or mocks a `VerifiedResetToken`, in a test
  double of `verifyResetOtp` for one, adds `expiresInSeconds` to the value, or no longer
  type-checks. A host that only reads `verifiedToken` is unaffected.

- A registration that requires a verified address starts the resend cooldown with its first code, so
  a resend asked for at once is throttled.
- In `forgot-password` and `resend-otp`, when a code or token cannot be issued for an account that
  was found, the resend cooldown is kept, so that address is throttled as an unknown one is. A
  failure that is the same for every address still releases it.

  **Apply to a derived backend:** accept `200` with a body from `resend-verification`, and expect no
  second code within the cooldown after a registration.

  **Upgrade the server before the client.** An older server answers a code route without the new
  fields, so `forgotPassword` and `resendResetOtp` resolve with `expiresInSeconds` and
  `resendAvailableInSeconds` undefined, though the type says number, and `resendVerification`
  rejects the old `204`.

- **BREAKING: a lone UTF-16 surrogate is refused in a request.** The request pipe every auth
  controller mounts answers `auth.validation` (400) for a string, or a property name, that holds
  one, in the body, the query or a route parameter. That is every string, a password or a display
  name included. It also refuses a body or query nested more than 32 levels. An address with one
  used to end as a `500`, because `isEmail` throws on it.

  **Apply to a derived backend:** nothing changes for a well-formed value. A client that sent a
  lone surrogate now gets a 400.

### Security

- `HibpBreachChecker` and `createWorkspaceAccessReader` refuse a `timeoutMs` that is not a whole number
  of milliseconds from 1 to 2147483647, with a `TypeError` when they are created. A timer takes at most
  a signed 32-bit delay: a larger value up to 2^32 (`3e9`) gave a 1 ms deadline, and `NaN`, `Infinity` or a
  value from 2^32 up threw a `RangeError` on the first call. For `HibpBreachChecker` the 1 ms deadline made
  every range request abort, and the checker fails open on an abort, so a breached password was approved. A value in range, `2147483647`
  included, is accepted as before; `0`, a negative number and a fraction are refused as well.
  **Apply to a derived backend:** a caller that passes one of those values must pass a value in range.
- An identifier that feeds a hash or a Redis key is refused when it holds a lone surrogate. UTF-8
  has no form for one, so it was keyed as U+FFFD and two identifiers shared a key.

### Fixed

- An MFA temp token whose `sub` or tenant id the access-token guards would refuse is now refused by
  `verifyMfaTempToken` with `auth.mfa_temp_token_invalid`, before the Redis entry is read. It used to be
  accepted if the signature held. A host that issued such a token has its users redo the login step.
  **Apply to a derived backend:** `verifyMfaTempToken` applies the same `sub` and tenant id checks as the
  access-token guards, answering with the temp token's own code.

- `@bymax-one/nest-auth/react`: a host retrying after `onWorkspaceAccessLost` must not pass the same
  refusal to `handleWorkspaceError` twice, since each call for the active workspace calls the callback
  and reloads the list again.

- `createBearerAuthClient().getMe()`: a session no longer ends when the access token expired and
  the refresh failed without a refusal. A 5xx, a 429 or an unreachable server used to leave the
  wrapper's original 401 as the answer, which reads as an expired session while the refresh token
  was still in the store. `getMe()` now rejects with the status of the failed refresh when that
  status is a 429 or a 5xx, and with `0` when there was no answer or the answer was any other status,
  a 403 or a 404 from a proxy or a wrong route prefix included. A refresh token the server refuses still clears the store and still
  rejects with 401.
- `AuthProvider`: a `logout()` that settles after another account signed in no longer clears the
  local session of that account.
- `AuthExceptionFilter` keeps the status of a client error a middleware passes to `next`, such as a
  CSRF 403 or an authentication 401, instead of answering 500. The body is the library envelope
  with the status's own text, or `Request refused` for a status with no name; the middleware's
  message and fields are not in it. An error that is not exposed, an error outside the
  `http-errors` shape and one whose status is not an integer of 400 or more are still answered 500.

- `AuthClientError` keeps `code`, `message` and `details` when the application answers with the
  flat error envelope of `@bymax-one/nest-core`, `{ statusCode, code, message, … }`; it now also
  carries `correlationId`. The `AuthClientError` thrown by the Next.js workspace reader now has the
  body of the failed answer. **BREAKING:** in the types, `AuthErrorResponse.details` can also be a
  list, and it is read-only.

  **Apply to a derived backend:** nothing on the server. In TypeScript client code, test for a key
  (`details && 'retryAfterSeconds' in details`) before you read it, and copy `details` before you
  write to it.

- `AuthClientError.correlationId` is kept only when it is 1 to 128 characters of
  `A-Z a-z 0-9 . _ : -`. The id comes from the response body and reaches `toJSON` and the
  application's logs; a longer or other value, such as one with a line break, is now `undefined`.
- A shutdown no longer waits without limit for the API key `lastUsedAt` flush: it gives the store
  five seconds, then logs `AUTH_STORE_DEGRADED` and goes on. It also waits for a write the timer
  had already started, and tries once more what that write failed to save.
- `./nextjs`: `createWorkspaceAccessReader` sends the request's own cookies from a route handler too.
  It forwarded the cookie store's text, which in a route handler carries extra `Path=/` pairs.
- The server entry loads without `@nestjs/throttler`, the optional peer it declares. The route
  limits are written as the metadata the host's `ThrottlerGuard` reads.

## [1.9.0] - 2026-12-11

### Changed

- **BREAKING: Node.js 26 is the minimum.** `engines.node` is `>=26.0.0`, and CI runs Node 26 only.
- **BREAKING: NestJS 12.** `@nestjs/common`, `@nestjs/core`, `@nestjs/microservices` and
  `@nestjs/websockets` are peers at `^12.6.0`, `@nestjs/jwt` at `^12.0.1` (12.0.0 does not load as
  an ES module) and `@nestjs/throttler` at `^6.7.1` (earlier releases do not accept NestJS 12, or their types do not
  resolve against it).
  NestJS 11 is no longer accepted.
- **BREAKING: the package ships ES modules only.** There is no CommonJS build and no `.cjs` or
  `.d.cts` file. Each subpath is exported under `types` and `default`, so `import` works, and so does
  `require()` through Node's own loading of ES modules.
- **BREAKING: other peer floors.** `ioredis` is `^6.1.1`, `class-validator` is `^0.15.1`,
  `@opentelemetry/api` is `^1.10.0` and `@bymax-one/nest-core` is `^1.8.0`.
- **BREAKING: `./observability` takes `@prometheus-io/client` `^0.16.1`** in place of `prom-client`,
  which is deprecated on npm. Metric names, help texts, labels and the exposition are unchanged.
- `CurrentUser` is declared with `ParameterDecoratorOptions` among its argument types, which comes from
  `createParamDecorator` in NestJS 12.

  **Apply to a derived backend:** run Node 26, move the application to NestJS 12, and install
  `ioredis` 6.1.1 or later and, for each of these you use, `class-validator` 0.15.1,
  `@opentelemetry/api` 1.10.0 and `@bymax-one/nest-core` 1.8.0. A CommonJS build that loads the
  package with `require()` keeps working on Node 26; a tool that cannot load ES modules (a Jest setup
  without `--experimental-vm-modules`, for example) needs that support. In TypeScript,
  `moduleResolution` `node10` no longer resolves the package (TS2307), and a CommonJS file under
  `module` `node16` or `node18` is refused (TS1479): use `nodenext` (TypeScript 5.8 or later),
  `node20` (5.9 or later) or `moduleResolution` `bundler`. If you use `./observability`, replace
  `prom-client` with `@prometheus-io/client` in the application, so that the registry the contributor
  receives and the collectors it registers come from the same package.

### Fixed

- With `AuthExceptionFilter` registered and the body parser mounted by a `MiddlewareConsumer`, a body
  that is not valid JSON is answered `auth.validation` with a fixed message. It was answered with the
  parser's own text, which quotes the start of the request body.
- `./nextjs` loads with `import` in plain Node, under the `react-server` condition `server-only` asks
  for. It imports `next/server.js` and `next/headers.js` with their extension, which Node needs because
  `next` has no `exports` map. Inside a Next.js build nothing changes.

## [1.8.4] - 2026-12-07

### Changed

- **BREAKING: outside HTTP and WebSocket, the guards and parameter decorators read only the identity
  a guard of this library established for that call.** Over HTTP and WebSocket nothing changes.
  Under any other context type a `user`, `workspace` or `apiKey` set by anything else is not read,
  `UserStatusGuard` and `MfaRequiredGuard` answer `auth.token_invalid` for a `user` they cannot
  confirm, and `WsWorkspaceGuard` refuses a context that is not a WebSocket one.

  **Apply to a derived backend:** only if you use these guards or decorators outside HTTP and
  WebSocket (a microservice message handler, for example). Authenticate the call with the library's
  own guard (`JwtAuthGuard`, `JwtPlatformGuard`, `OptionalAuthGuard` or `ApiKeyGuard`), listed
  before the guard that decides. Do not pass identity in `data.user`.

- The server entry's Brotli size budget is 207,704 B, 30 B above the measured 207,674 B.

### Fixed

- A code-first GraphQL application that imports `BymaxAuthModule` starts again. Since 1.5.15 the
  resolved options had no `constructor`, which the GraphQL module reads from every provider, and
  initialization failed with a `TypeError`.
- `AuthExceptionFilter` no longer fails with a `TypeError` outside HTTP. In a GraphQL resolver an
  `HttpException` is thrown on unchanged and anything else is logged and replaced with
  `auth.internal`. On a message transport the exception goes to the transport's own default filter,
  so the caller gets the reply, and the server writes the log, it would with no filter registered.
  That log is Nest's and holds the error as thrown. Before, the caller got no reply: over TCP the
  call timed out.
- `@nestjs/microservices` (`^11.2.5`) is a new optional peer dependency. `AuthExceptionFilter`
  loads it only for a message-transport call, to reach that default filter. The range starts at
  11.2.5 because earlier releases carry GHSA-hpwf-8g29-85qm, GHSA-m8vh-jmq9-5rjg or
  GHSA-96h4-vgxj-gvm2.
- A `jwt.accessExpiresIn` whose unit is a name every object inherits (`15constructor`) is
  refused at startup, like any other unreadable time span.
- With `apiKeys.header` set to `constructor`, a request without that header is audited as `missing`
  instead of `malformed`. It was refused either way.

## [1.8.3] - 2026-12-07

### Fixed

- Grace recovery is hardened against concurrent revocation of the account's sessions, on both identity
  planes. No exported name, configuration or Redis key changes.
  This is **wire contract version 13**: `graceRecoveryWrite` names the token epoch among the witnesses
  of the write.

  **Apply to a derived backend:** nothing changes in a host application. A second implementation of
  the contract takes `graceRecoveryWrite` and the version from `conformance/wire-contract.json`. In the
  built declarations, `writeRecoveredSession` of the internal Redis service takes `expectedEpoch`.

### Changed

- The server entry's Brotli size budget is 206,780 B, 30 B above the measured 206,750 B, which holds the
  epoch gate of grace recovery.
- The development tooling resolves `minimatch` 11.0.10 (GHSA-3924-r96c-gp9w). Nothing a consumer installs
  changes.

## [1.8.2] - 2026-12-04

### Added

- A new subpath, `@bymax-one/nest-auth/testing`, runs the workspace port's rules against any adapter a host
  writes: `runWorkspacePortConformance(adapter, { requireAll? })` and `workspacePortConformanceCases(adapter)`.
  A skipped case is counted, and `requireAll` turns a skip into a failure. It also ships `createInMemoryWorkspaceStore()`, a reference
  store that is **not for production**. It does not check audit rows. Additive only: nothing existing
  changes.

### Documentation

- A host that changes a platform administrator's status now reads that it must also call
  `PlatformAuthService.revokeAllPlatformSessions(id)`. Refresh and a new login are refused at once for a
  blocked status, but an access token already issued keeps working until it expires (15 minutes by
  default). The `updateStatus` documentation, the README and the technical specification say so. No code
  changes.

### Fixed

- `forgot-password` and `resend-otp` now answer 503 `auth.service_unavailable`, not 500, when the account lookup fails because the host's repository reports its database as down. The cooldown store already answered 503 in that case; the lookup catch always raised `auth.internal`. The failure comes before the account is known, so the answer is the same for every address and the 200 acknowledgement for an unknown address is unchanged. The cooldown is still released and the anti-enumeration floor still held before the error is thrown. Any other lookup failure still answers 500.
  This is **wire contract version 12**: the clause on a failure before the account is known now says the 503 also covers the account lookup.
  **Apply to a derived backend:** answer 503 `auth.service_unavailable` when the account lookup of a reset request reports its database as down, and 500 for any other lookup failure; take the clause and the version from `conformance/wire-contract.json`.
- A service-key request now answers 503 `auth.service_unavailable`, not 500, when the host's `IApiKeyRepository` reports its database as down while the key is looked up. The failure is logged and the denied audit row written first, as before; any other lookup failure still answers 500, and a failed audit write in `required` mode still answers 500.
- Every sign-in now reads the token epoch before it loads the record its checks run on, and writes
  its session under the epoch it read; the write is refused when the stored epoch
  has moved past it. A password login reads the epoch after the password is proved and loads the
  account again with `findById`, comparing the password with the current hash when a rehash
  replaced it, so a rehash still signs in. The MFA temp token carries the epoch it was issued
  under and the challenge uses it. A refused sign-in answers with a code its route already declares
  and is not counted as a failed attempt. Revoke-all, a password change and "sign out other
  devices" update the sessions and the epoch in one script. If the store cannot write the epoch,
  the sessions are still removed and the caller gets the error. Public signatures are unchanged
  apart from the extra epoch argument of the internal `issueTokens`, `issuePlatformTokens` and
  `issueMfaTempToken`; `issueTokensForUserId` keeps its signature. The server bundle grows for the epoch read and the single revoke script,
  which sit on every sign-in path.

  **Apply to a derived backend:** check your `findById`. A password login now calls it after the
  password is proved, and it must return the same record `findByEmail` returns: the current
  `passwordHash` included, read from the primary store and not from a lagging replica or a cache.
  A result that is `null`, belongs to another tenant, or has no `passwordHash` (`undefined`, `null`
  or an empty string) is refused with `invalid_credentials` and is not counted as a failed attempt,
  so a `findById` that leaves the hash out cannot sign anyone in. The same holds for a test that
  stubs `findById`. Nothing else changes in your calls: the declarations that differ belong to
  `TokenManagerService` and `AuthRedisService`, which the server entry does not export, and to
  private members of the services it does export; `AuthService.issueTokensForUserId`,
  `SessionService.revokeAllExceptCurrent` and every controller keep their signatures. A sign-in
  that a reset or a revocation overtook is refused with a code its route already declares, and
  `onSessionsRevoked` for a password change lists every other session that existed when the change
  ran, including one a sign-in stored while it was running.

- Every client built from `AuthClientConfig` (`createAuthClient`, `createWorkspaceClient` and `createIdTokenClient`) now forwards `onRefreshFailed` to the fetch wrapper it builds. The option was accepted by `AuthClientConfig` but never reached `createAuthFetch`, so the callback was never called when a refresh failed.
- A `disable` or `resetMfa` that Redis refused part-way no longer loses the notice and
  `afterMfaDisabled` on the retry. The sessions now end before the factor is cleared, so a call
  refused before the clear leaves the factor in place, and repeating it (with a fresh code for
  `disable`) ends the sessions, clears the factor, and sends the notice and fires the hook exactly
  once. Before, the factor was gone after the first call: a repeated `disable` answered
  `MFA_NOT_ENABLED`, and a repeated `resetMfa` ended the sessions without telling the owner. The
  sessions end a second time after the clear, so a sign-in that completed between the two steps
  does not outlive the factor, and `onSessionsRevoked` is told of both sweeps. If that second sweep
  is the call Redis refuses, the factor is already off and the owner told: a repeated `resetMfa`
  ends the sessions, but a repeated `disable` answers `MFA_NOT_ENABLED` and a sign-in made in
  between survives. Two removals of one account that overlap now send one notice and fire the hook
  once. A removal refused at the record (`MFA_STATE_CONFLICT`, or a refused write) has by then
  already signed the user out everywhere, so over HTTP they sign in again before repeating
  `disable`.

**Apply to a derived backend:** nothing changes unless a class of yours extends `MfaManagementService`
and declares a member named `removeFactor`, which now collides with the service's private member of that
name (formerly `clearFactor`). No public member, option or default changes.

## [1.8.1] - 2026-12-04

### Fixed

- Removing a member of a workspace ends the member's cached access when the Redis store is at its memory
  limit. The script that bumps a version counter began with `INCR`, which a server over `maxmemory` with
  `noeviction` refuses, so the cache entry stayed. It now begins with `EXPIRE`, as the epoch bump does. A
  counter that never existed is created with its retention instead of being refused.
- An audit event reaches the log with its user when the host logger is `@bymax-one/nest-logger`. That logger owns
  the payload key `userId` and drops it, so each event that carries `userId` now carries the same value as
  `subjectUserId`. `userId` stays for any other logger. A refusal or a failure still names no user.
- With the Redis store at its memory limit, the per-route rate limiter no longer fails the request before its
  handler runs. Its counter script began with `INCR`, which a server over `maxmemory` with `noeviction`
  refuses, so a logout, a refresh, a revoke-all or a password reset failed before any revoking write ran
  (the limiter is on by default). The counter now begins with a `PEXPIRE` on its own key, which takes no
  memory, and keeps the lifetime the counter already has. The counter of the failures that lock a sign-in out
  is the same script. The script that verifies a one-time code now removes a field its record never has
  before it counts a wrong guess, so a wrong code is counted at the limit instead of being refused and left
  at zero attempts.
- A refresh token presented again inside its grace window is served when the Redis store is at its memory
  limit. The rotation had already consumed the grace pointer, and the recovery began with a plain `SET`,
  which a server over `maxmemory` with `noeviction` refuses, so the retry got an error and a second retry
  was read as a replay of the token. The recovery now touches the existing session index first, which takes
  no memory, and a platform rotation replaces its `psd:` detail record with the script the dashboard plane
  already uses, instead of a plain `SET`.

## [1.8.0] - 2026-12-03

### Fixed

- A request the host's deadline had already cut no longer writes a session, rotates one or goes on
  to evict one. With `@bymax-one/nest-core` 1.6.22 or later, which answers `504` and aborts a signal it
  leaves on the request, the library reads that signal and refuses the scripts that make or replace a
  session, and the session-limit eviction before it starts and before each session it removes, with the
  reason the host gave. A nest-core older than 1.6.22 leaves no signal and gets no protection. Before, a
  login the client had been told failed could still create its session and, at the session limit, evict
  a live one. The library controllers carry the new `RequestDeadlineInterceptor`, which makes the signal
  visible to the services without changing any public signature. Some cases remain by design: an abort
  that lands inside a single script call cannot undo that call, and an abort after the session write but
  before the response leaves a session the client was told did not happen.
- The address a provider returns is now trimmed and lowercased where it enters the OAuth flow, through
  the redirect callback and through an ID token alike, as login, registration, password reset and email
  change already did. Before, a repository that compares addresses exactly did not find the account a
  sign-up had stored in lowercase when the provider answered `A@x.com`, so a second account was created,
  and that account kept the capital letter, so a password reset never found it. The same address now
  reaches `onOAuthLogin`, the invitation check and `createWithOAuth` in lowercase. An empty address stays
  empty, and a claim of only whitespace is refused, not taken for an absent claim. The default
  `onOAuthLogin` compares the stored address and the provider's through the same normalization, so an
  account an earlier sign-in stored with a capital letter keeps signing in by its subject.
  **Upgrade note:** a repository that compares addresses exactly no longer finds a row stored with a
  capital letter, because the lookup now asks for the lowercase address, and a second provider can then
  create a duplicate account. Before upgrading, look for addresses that differ from their lowercase form
  or that collide once lowercased, and lowercase them.
- Closing the application can no longer reject, and a closed `RedisReadinessService` starts nothing.
  `onModuleDestroy` runs every cancel even when one throws, and a PING or a wait for `ready` asked for
  after closing refuses at once instead of registering a cancel that would never run.
- An application closed while the startup check of Redis is still retrying now stops that check.
  `RedisReadinessService` implements `OnModuleDestroy`: closing the application ends the pause between
  two attempts, the wait for a connecting client (its listeners and its timer) and a PING in flight, and
  the check refuses with `The application closed before Redis answered PING at startup`. Before, the
  pause could not be cancelled, so unless the client was closed the retrying kept the process alive until
  the startup budget ran out.
- The cookie client's refresh request now sends the configured `defaultHeaders` too, as every other request of
  `createAuthFetch` already did. `Content-Type: application/json` is applied last, so a default cannot replace it.
- The cookie client's refresh is now bounded by the `timeout` option.
  Behaviour change: a refresh that does not answer, or whose error body stalls, used to hold every request
  waiting on it for as long as the connection stayed open. It now resolves as `'unreachable'` after `timeout`
  ms (default 30000; `0` still means no bound). Each waiting request keeps its own 401, `onRefreshFailed`
  receives `{ ok: false, reason: 'unreachable', status: null }` once per waiter, and `onSessionExpired` does
  not fire, since the session was not refused. The next 401 starts a new refresh. The refresh runs on a
  signal of its own, so a consumer's `AbortSignal` is neither aborted nor affected by it.
  With a `timeout` below 2 s, a 403 whose body arrives after the timeout is reported `unreachable`, not
  `rejected`; the next 401 retries.
- An OAuth sign-in that links a provider to an existing account now refuses a blocked account (by default `BANNED`,
  `INACTIVE` and `SUSPENDED`, as `blockedStatuses` lists them) before the link is written. Before,
  `onOAuthLogin` answering `link` for such an account stored the provider identity first and refused the
  sign-in afterwards, so the link stayed on an account the host had shut out. It now answers the code of
  the status and `linkOAuth` is never called. This covers the redirect callback and the native ID-token
  sign-in alike.
- The module now refuses to boot when `controllers.emailChange` or `controllers.workspaceInvitations` is on
  and the email provider's `sendEmailChangeVerification` or `sendWorkspaceInvitation` is present but not a
  function. A class or factory provider is not inspected before the application is built, and the check
  only asked whether the member existed, so such a provider passed the boot and failed inside the first request.
- A logout whose refresh record names no user or no tenant now also deletes the session's `sd:{hash}` detail
  record. It was left behind until it expired, because only the removal that names an owner
  deleted it. If the store refuses that delete, the logout fails and can be retried.

### Added

- From 1.8.0, a bearer client for native apps (React Native, Expo), exported from
  `@bymax-one/nest-auth/client` and separate from `createAuthFetch` and `createAuthClient`, so a
  cookie-mode app bundles none of it: `createBearerAuthClient`, `createBearerAuthFetch`, the
  `AuthTokenStore` port with `createMemoryTokenStore`, `persistAuthResult` (which hands a session
  obtained another way, such as an ID-token sign-in, to the store), `AuthTokenStoreTimeoutError`, and
  the `AuthTokens`, `BearerAuthClient`, `BearerAuthClientConfig` and `BearerAuthFetchConfig` types.
  `BearerAuthResult` and `BearerLoginResult` are exported from `@bymax-one/nest-auth/shared`, and
  `<AuthProvider client={auth}>` from `@bymax-one/nest-auth/react` takes the client unchanged. The server
  runs with `tokenDelivery: 'bearer'` or `'both'`. **The host provides the token store**, and it has
  to be a secure one (the platform keychain), never plain storage. The client sends the token only to
  `baseUrl`, to an origin and path it has checked, and sends a request that
  carries it with `redirect: 'manual'`, which React Native's `fetch` may not honour; rotation is single-flight per store; each store call gives up after `storeTimeout`.
  See [Native apps](README.md#-native-apps-react-native--expo) in the README.
- From 1.8.0, a server-issued nonce for the native sign-in: `POST /oauth/:provider/nonce` (body `{ tenantId? }`)
  answers `{ nonce, expiresIn: 600 }`. The nonce is random, stored as `oin:{sha256(nonce)}` with the
  value `provider:tenant` in one `SET ... EX`, and spent with `GETDEL` once the token has verified, so
  it signs in once, for the provider and tenant it was issued for; a nonce presented for another binding
  is spent too. A Redis failure refuses the sign-in and never falls back to a client-chosen nonce. Option
  `oauth.idTokenNonce` (`'server'`, the default, or `'client'`), throttle `oauthIdTokenNonce`, `AUTH_ROUTES.oauth.nonce`, the shared type `IdTokenNonce` and `getNonce(provider, tenantId?)`
  on the client from `createIdTokenClient`, and the wire contract's `oin` namespace.
- From 1.8.0, every operation the OpenAPI fragment contributes lists its client-error responses (4xx),
  grouped by status. Each response has a `description` naming its codes, an `x-bymax-error-codes`
  array, and, by default, an `application/json` body: the `{ error: { code, message, details } }`
  envelope, with `code` limited to that status's codes. The throttle guard's
  `429 auth.too_many_requests` is listed on a throttled operation only when `rateLimit.enabled`. Server errors (5xx) are not listed per
  operation. The table is generated into `conformance/openapi-operation-errors.json`. On a full run,
  the end-to-end suite fails on a code an operation answered without declaring it, and on a declared
  code no suite produced.
- From 1.8.0, `openapi.errorBodies` (`'nested' | 'none'`, default `'nested'`) chooses the body those error
  responses declare. `'nested'` declares the envelope above. `'none'` declares no `content` key,
  only the `description` and `x-bymax-error-codes`. Any other value is refused at startup.
- Account deletion, opt-in with `controllers.accountDeletion: true`: `POST /account/delete` deletes
  the caller's own account. The caller re-proves who they are (the password, or a recent sign-in for
  an account without one); then `beforeAccountDeletion` may refuse, every workspace membership is
  removed (`409 auth.last_owner` for the only owner of a workspace), every session is revoked with
  the reason `account_deleted`, the library's own records of the account are dropped, and
  `IUserRepository.delete` removes or anonymises the row. `afterAccountDeletion` is told afterwards.
  A deletion that fails part-way completes on a retry. `AccountDeletionService` and the types
  `BeforeAccountDeletionResult` and `DeletedAccount` are exported from the server entry, and
  `AUTH_ACCOUNT_ROUTES` from `@bymax-one/nest-auth/shared`.

**Apply to a derived backend:** a status your own `@ApiResponse` already describes with a body keeps
your description, and the codes listed here for it are dropped. If your backend registers an
exception filter that writes a different error body, set `openapi: { errorBodies: 'none' }` and
document that body where the filter is defined.

**Apply to a derived backend:** nothing changes unless you enable the route. To enable it, implement
`IUserRepository.delete`, which the module requires at boot when the route is on; the decision about
the last owner of a workspace belongs inside the write of `IMembershipRepository.removeAllForUser`,
which a real repository must make atomically.

### Behaviour change

- The records keyed on a tenant and an address no longer share a preimage across different pairs. The
  one-time-code records (and the resend cooldown keyed with them) and the dashboard login-failure
  counter joined the two with a bare `:`, so tenant `a` with address `b:c@x` and tenant `a:b` with
  address `c@x` named the same record. Both now prefix the tenant with its length in UTF-8 bytes, the
  encoding the other derived keys already use: `{utf8ByteLength(tenantId)}:{tenantId}:{email}` for the
  code record, `dashboard:{utf8ByteLength(tenantId)}:{tenantId}:{email}` for the counter. Account
  deletion drops the codes under the same preimage. A code issued before the upgrade is refused once and
  must be requested again (the codes are short-lived, so the effect ends with their expiry), and a login
  failure counter starts from zero once.
  This is **wire contract version 11**, so a backend that pins the version can tell
  the two preimages apart.
  **Apply to a derived backend:** derive both preimages as above, and take the new `otpRecord` and
  `dashboard` templates and the known-answer vector from the wire contract.

- The native sign-in by ID token requires, from 1.8.0, a nonce this server issued, by default, for Google as well as
  Apple: a request without one answers `401 auth.oauth_failed` before the provider's keys are fetched.
  **Apply to a derived backend:** have the app call `POST /oauth/:provider/nonce` and send the result
  with the token (Apple hashes it into the token request as before), or set `oauth.idTokenNonce: 'client'`
  to keep the nonce the app chooses. Add the `oin` namespace and the `oauthIdTokenNonce` limit to your
  copy of the wire contract.

### Known limits

- Account deletion does not revoke the API keys the account created. They stay valid until they are
  revoked or expire.
- The request-deadline protection (a request the host cut with `504` no longer writes a session or
  evicts one) needs `@bymax-one/nest-core` 1.6.22 or later, the version that introduced the deadline
  and its signal. The peer range stays `^1.6.15`; with an older nest-core there is no signal and no
  protection.

## [1.7.0] - 2026-12-02

### Added

- Native sign-in with Apple and Google ID tokens: `POST /oauth/:provider/token` (under
  `controllers.oauth`) takes the ID token a native app's provider SDK hands it and answers as a login
  does, or with the MFA challenge. The token is verified on `node:crypto`: keys only from the
  provider's fixed JWKS URL (timeout, size bound, bounded cache, one rate-limited refetch on an unknown
  `kid`), `RS256` with RSA keys of 2048 bits or more, exact `iss`, `aud` from an allow-list, `exp`/`nbf`/`iat`
  with 60 s of skew, a maximum token age, Apple's hashed nonce, and Google's `email_verified`. A
  refused token answers `401 auth.oauth_failed`. The one exception is an Apple token whose address
  the provider has not verified and that already belongs to an account: it would create over an
  existing address, so it answers `409 auth.oauth_email_mismatch` (Google refuses an unverified
  address at verification, with the `401`). A JWKS failure answers
  `503 auth.service_unavailable`.
- Options `oauth.google.idTokenAudiences`, `oauth.apple.audiences` and `oauth.idTokenMaxAgeSeconds`
  (60–3600, default 600), validated at boot.
- Throttle `oauthIdToken`, 5 requests a minute per IP, and its row in the wire contract's `rateLimits`.
- Route constant `AUTH_ROUTES.oauth.token`, the shared types `IdTokenProvider`,
  `IdTokenSignInRequest` and `IdTokenSignInResult`, and the client factory `createIdTokenClient` with `signInWithIdToken(provider, input)`.
- Log events `AUTH_OAUTH_ID_TOKEN_REFUSED` and `AUTH_OAUTH_JWKS_UNAVAILABLE`.
- `WsTicketService.redeem` takes the upgrade request as `request` in its third argument. Under
  `enforceTenantBinding` a ticket that names a tenant is then refused with `auth.token_invalid`
  unless the configured `tenantIdResolver` resolves the request to that tenant, with
  `X-Forwarded-Host` read only from a peer `isTrustedProxy` approves. The refusal consumes the ticket
  and logs `AUTH_WS_TICKET_REFUSED` with the new reason `tenant_binding`. Without `request` the
  binding is not applied and one warning says so, unless the caller passed an expected tenant; a caller that does not pass it behaves as before.
  `HandshakeLike`, the type of `request`, is exported.

### Behaviour change

- The default `NoOpAuthHooks.onOAuthLogin` keeps the account linked to a provider subject when the
  native ID token carries no `email` claim at all (Apple after the first sign-in), and refuses a
  token without an `email` claim and without a subject link instead of creating an account. It reads
  the new `HookContext.oauthLogin` (`OAuthLoginContext`: `linkedBySubject`, `emailClaimed`), which the
  library sets on every hook context of an OAuth sign-in, redirect and native. A present address that
  differs, is empty or is unverified is refused exactly as before, and the redirect flow always
  reports `emailClaimed: true`. Apple tokens whose `email` claim is present but empty or `null` are
  now refused.
- The default `NoOpAuthHooks.onOAuthLogin` never links by address: an account it is offered with
  `context.oauthLogin.linkedBySubject` `false` is rejected.
- A `link` over an account that already holds another provider identity (another subject, or
  another provider) is refused with `401 auth.oauth_failed`, whatever the hook answers, and the old
  link is kept.
- A native sign-in never offers an account that has not verified its own address: a token with a
  verified address answers `401 auth.oauth_failed` with no session and no cookie before the hook
  runs, and the account is left untouched.

**Apply to a derived backend:** nothing moves for a host that does not set the new options. A host
taking native sign-ins sets the audience lists; the library keeps no replay store, so a token can be
replayed until it reaches `idTokenMaxAgeSeconds`. **From 1.8.0 the native sign-in requires a
server-issued nonce unless the host opts out:** plan the native app's change now, because a token
without that nonce will then be refused.
A host with its own `onOAuthLogin` that takes native sign-ins sees more than the new context field:
on that route its `existingUser` can be an account found by a verified address, not by the subject.
Read `context.oauthLogin.linkedBySubject` before answering `link`: `false` means the account was
found by its address. One that delegates to `NoOpAuthHooks` gets the rules above.

### Changed

- `WsJwtGuard` hands its handshake to `redeem` instead of binding the tenant after it, so on the
  ticket path the binding now runs before the session is read: a ticket on another tenant's host
  costs no revocation lookup, and its refusal also logs `AUTH_WS_TICKET_REFUSED` (reason
  `tenant_binding`). The client still receives `auth.token_invalid`.

- **Behaviour change:** a password-reset record (`pw_reset:`, `pw_vtok:`) or an email-change record
  (`ec:`) without `passwordFingerprint`, or with a value that is not a string, is refused like an
  unknown token: `auth.password_reset_token_invalid` or `auth.email_change_token_invalid`. An absent
  field was read as "no binding" and accepted, and a non-string one on a reset record was too. The
  empty string, written for a reset token minted for an account that had no password, is a value
  like any other: accepted while the account still has no password, and refused once it has one,
  as a token whose password changed. It used to be accepted whatever the account held.

  **Apply to a derived backend:** nothing to change in code. Every release since 1.1.0 (2026-08-03)
  writes the field on both records. A record without it exists only if a 1.0.x deploy configured a
  reset TTL longer than the time since 1.1.0 and upgrades straight to this release. Its user gets the
  invalid-link answer and requests a new link.

- The `class-transformer` peer range is `^0.5.1`, up from `^0.5.0`. `0.5.0` does not export
  `classToPlain`, which the `ValidationPipe` of `@nestjs/common` calls: with it, validating a request
  can throw `classTransformer.classToPlain is not a function`.
- The `class-validator` peer range is `^0.14.2 || ^0.15.0`, up from `^0.14.0 || ^0.15.0`. Before
  `0.14.2`, `IsOptional` registers its metadata without a name, and the test suite does not pass.
- The `@types/react` peer range is `^19.0.0`, instead of `*`, the line of the `react` peer.
- The `@bymax-one/nest-core` peer range is `^1.6.15`, instead of `>=1.6.15`, so a future major is not
  declared supported before it is tested.
- A logout refused both the session entry and the retry marker (`lp:`, `plp:`) now keeps the sign-in:
  it refreshes until a repeated logout succeeds, which ends it, access tokens included. 1.6.0 listed
  that case as refresh refused, with the other access tokens accepted until they expire.

**Apply to a derived backend:** install `class-transformer` `0.5.1` or later and, on the `0.14` line,
`class-validator` `0.14.2` or later. A TypeScript project on the `./react` or `./nextjs` subpath
needs `@types/react` 19.

### Fixed

- **An email-change token with an empty `passwordFingerprint` is refused once the account has a
  password.** The reader took the empty string as "no binding" whatever the account held, so a
  token minted for an account with no password (by an older writer, or by another implementation)
  survived the account's first password change. It is now accepted only while the account still has
  no password, and refused as a stale token once it has one, as the password-reset reader already
  does. `conformance/wire-contract.json` states the rule, so its SHA-256 pin moves with it.
  **Apply to a derived backend:** nothing to change in code; a derived reader of the `ec:` record
  should refuse an empty fingerprint once the account has a password.

- A Redis call that `ioredis` 6.1.0 fails with `CommandTimeoutDuringMaintenanceError`, or refuses during a
  connection handoff with `enableOfflineQueue: false`, answers `503 auth.service_unavailable` instead of
  `500 auth.internal`.
- A Redis that reached `maxmemory` under `noeviction` now takes the writes that revoke. A logout, an
  eviction past the session limit and a revocation of every session could delete sessions and be
  refused the entry or token epoch that ends their access tokens. Each such write is now a script
  whose first write takes no memory, so the server runs it
  ([script atomicity](https://redis.io/docs/latest/develop/programmability/eval-intro/),
  [low-memory conditions](https://redis.io/docs/latest/develop/programmability/eval-intro/#execution-under-low-memory-conditions)).
- A logout writes its retry marker before it removes anything. When the marker is refused, the
  sign-in is removed only together with its access entry, in one script, so a repeated logout still
  ends it.
- A logout presenting a refresh token that was already exchanged ends the sign-in it belonged to, on
  both planes, when the session has a family id and the exchange is within one refresh lifetime. It
  answered success and left the session the exchange produced live. It is not reported as reuse. When
  a read that names the account fails, the call errors and the sign-in is left for a repeated logout;
  the access tokens already issued to it are refused when its family id was read.
- A logout or an eviction refused the removal of a sign-in's sessions still writes its access entry.
- A revocation of every session advances the token epoch also when the session sweep fails.
- The shared wire contract, now version 10, states when the entry of a session and the retry marker
  of a logout are written.
- `createAuthFetch` keeps a `Request` input: its headers and its signal were dropped, so an abort
  of the `Request` did not cancel the call under the default timeout, and the retry after a refresh
  failed when the `Request` had a body. Headers are now merged as `defaultHeaders`, then the
  `Request`'s, then `init.headers`.
- `createAuthFetch` no longer labels every body as JSON. `Content-Type: application/json` is added
  only when `init.body` is a string or there is no body; a `FormData` upload was sent as
  `application/json` instead of as multipart.
- A `ReadableStream` given as `init.body` is not sent a second time after a refresh: the caller
  receives the original 401.
- The documentation of `auth.too_many_requests` no longer says every such answer carries
  `Retry-After`: only the per-route limit sets it. The README lists both limits on the workspace
  invitation routes, the route limit per client address and the hourly cap per inviter, and warns
  that `clientIpSource: 'peer'` behind a proxy puts every client in one bucket.
- Hardening of built-in reads. The call sites pinned by `src/server/utils/live-builtin-reads.spec.ts`
  call the copies in `src/server/utils/captured-builtins.ts`, taken when the module loads, instead of
  reading the global again after the root guard ran. A built-in called by name and not taken at load
  is at most compared when a decision is made (see `SECURITY.md`).

**Apply to a derived backend:** nothing to change.

**Apply to a derived frontend:** a call that passes a `Request` with a body, or an `init.body`
that is not a string, and relied on the JSON content type, must now set it in `init.headers`.

### Known limits

These replace the ones listed under 1.6.0. Each refusal below is stated for a Redis
[ACL that refuses a key](https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/#key-permissions)
the library writes: the server rejects the command before it runs, so no ordering or script writes
that key. Give the application's user write access to every key under its namespace.

- Logout, session entry (`rvs:`, `prvs:`) refused: the call errors, and until a repeated logout
  succeeds the other access tokens of the sign-in are accepted. Refresh is refused.
- Logout, session entry and retry marker (`lp:`, `plp:`) both refused: the call errors, nothing of
  the sign-in is removed, and until a repeated logout succeeds it refreshes and its other access
  tokens are accepted.
- Logout, blacklist entry (`rv:`) refused: the call errors. A repeat that presents no access token,
  or another one, succeeds without blacklisting the first token, which only that token names. The
  session entry still refuses it when the session record names a family.
- Logout, family (`fam:`, `pfam:`) refused: the call errors and the access tokens are refused. Until
  a repeated logout succeeds the sign-in's current refresh token is kept, and refreshes once the key
  can be written again. The access tokens it mints are refused only while the session entry lasts, the access
  lifetime plus 60 seconds; after that the sign-in mints accepted ones until a repeated logout
  succeeds, presenting that token or a later one. A repeat presenting a token exchanged more than a
  refresh lifetime ago ends nothing: nothing traces it to its sign-in any more.
- Eviction past the session limit, session entry refused: the login succeeds and the evicted sign-in
  cannot refresh, but its access tokens are accepted until they expire.
- Eviction past the session limit, family refused: the login succeeds and the access tokens already
  issued to the evicted sign-in are refused, but its other sessions stay live until they are
  revoked or a later eviction removes them.
- MFA enable, MFA disable and password reset, session removal refused: the call errors, repeating it
  is refused, and the sessions stay live until they are revoked. The access tokens issued before
  the call are refused.
- MFA enable, MFA disable, password reset and change to another password, token epoch refused: the
  call errors, repeating it is refused, and access tokens are accepted until they expire. Refresh of
  the ended sessions is refused.
- A session record written without a family id, by a release before 1.1.0, keeps none through
  rotation, whatever the store accepts: a logout presenting a token it already exchanged succeeds and
  ends nothing. A logout with its current token ends it, and revoking every session of the
  account ends it whichever token the client holds (`revokeAllSessions`, or
  `revokeAllPlatformSessions` on the platform plane).

Apart from Redis: a `429` raised by an invitation service carries no `Retry-After`. That covers
the hourly cap per inviter, the resend cooldown and count, the pending cap of a workspace, and an
invitation write or revoke that lost to a concurrent change. Only the per-route limit sets it.

## [1.6.0] - 2026-11-28

### Changed

- Ending one session now also ends the access tokens of that session: a logout and a replayed
  refresh token on both identity planes, and eviction past the session limit and
  `SessionService.revokeSession` on the dashboard. An access token issued earlier in the session,
  and a WebSocket ticket minted from one, is refused at once instead of working until it expires.
  `onSessionsRevoked` now names the revoked sessions for `refresh_reuse`.
- Ending one session now ends its whole sign-in. Several refresh sessions can descend from one login
  when a refresh token is replayed inside the grace window; a logout, an eviction past the session
  limit or the revocation of any of them now ends them all, so none is left able to refresh into a
  refused access token. `onSessionsRevoked` can name more than one session; a logout names the
  others in a second event. The sessions of the account's other sign-ins are not affected. Past
  the session limit, no further sign-in is ended once the account is within the limit.

  **Apply to a derived backend:** nothing to change. A user who revokes another entry of their own
  current sign-in is signed out and signs in again.

- Revoking one session on the dashboard (`DELETE /sessions/:id`, `SessionService.revokeSession`
  and `revokeOtherSession`) removes the whole sign-in in one script when the stored session names a
  family, so a call refused for the family or the access entry can be repeated and then ends every
  session of the sign-in. A call whose script is refused does not fire `onSessionsRevoked`; the
  repeated call that succeeds names every session of the sign-in in it. When the record names no
  family, `revokeOtherSession` advances the account's token epoch before it removes the session.

  **Apply to a derived backend:** nothing to change.

- `MfaService.resetMfa` on an account with no second factor ends every session of the account and
  advances its token epoch, so that repeating a reset that cleared the factor and could not end the
  sessions completes it. It sends no notification and fires no `afterMfaDisabled`;
  `onSessionsRevoked` fires.

  **Apply to a derived backend:** a reset on an account without MFA now signs it out. A job that
  calls `resetMfa` on accounts it has not checked must check `mfaEnabled` first.

- A logout on either plane that is refused the removal of the sign-in's sessions keeps the stored
  refresh session: repeating the logout before that token is refreshed ends it. The call errors.

  **Apply to a derived backend:** nothing to change.

- `DELETE /sessions/:id` and `SessionService.revokeOtherSession` end the sign-in of the named
  session only. They
  advanced the account's token epoch, so every access token of the account, the caller's included,
  was refused until its client refreshed. The epoch is still advanced when the stored session names
  no family.

  **Apply to a derived backend:**
  - Nothing to change in code that goes through the mounted guards or `AuthTokenVerifierService`.
  - A client or test that expects its own access token to be refused after revoking a session
    of another sign-in must stop expecting it. To cut every access token of an account, use
    `AuthService.revokeAllSessions` or `SessionService.revokeAllExceptCurrent`.
  - Another backend on the same Redis that does not read the session entry accepts the access
    tokens of a session ended here until they expire, including one ended by
    `DELETE /sessions/:id`, which the epoch used to cut for it too.
  - Code that calls `AuthRevocationService.isAccessTokenRevoked` with a payload it rebuilt must
    include `sid`, or the session check is skipped.
  - Redis holds a new key per ended sign-in, `rvs:{sid}` or `prvs:{sid}`, for the access-token
    lifetime plus 60 seconds, and a revocation check of a token that carries `sid` reads one key
    more. Backends that share one Redis must configure the same access-token lifetime.
  - The shared wire contract moves to version 9: the two key prefixes, the entry, and the optional
    `sid` of a WebSocket ticket and `familyId` of a pending-logout record.
  - Sessions whose record names no family behave as before.
  - While nodes of 1.5.24 and of this version share one Redis: a 1.5.24 node does not read the
    session entry, so it accepts access tokens of a session ended on a newer node until they expire
    (`jwt.accessExpiresIn`). That covers the revoked session's token after `DELETE /sessions/:id`,
    and the earlier tokens of a session after a logout; the token presented at logout is refused by
    both. Refresh of the ended session is refused by both. A session revoked through
    `DELETE /sessions/:id` on a 1.5.24 node is refused by both.

### Known limits

When the store accepts some writes of an operation and refuses others:

- Logout, session entry refused: the call errors, and until a repeated logout succeeds the other
  access tokens of the sign-in are accepted. Refresh is refused.
- Logout, family removal refused: the call errors, and until a repeated logout succeeds the
  presented refresh token still refreshes.
- Logout, session entry and retry marker both refused: the call errors and a repeated logout
  succeeds without writing the entry, so the other access tokens of the sign-in are accepted until
  they expire. Refresh is refused.
- Eviction past the session limit, session entry or family removal refused: the login that caused
  the eviction succeeds, and the evicted session cannot refresh, but its access tokens are accepted
  until they expire.
- Eviction of a sign-in that holds two sessions, session entry refused: neither session can
  refresh, and their access tokens are accepted until they expire.
- Eviction of a sign-in that holds two sessions, family removal refused: the second session keeps
  refreshing until it is revoked or a later eviction removes it.
- MFA enable, MFA disable and password reset, session removal refused: the call errors, repeating
  it is refused, and the sessions keep refreshing until every session of the account is revoked.
- MFA enable, MFA disable, password reset and change to another password, token epoch refused:
  the call errors, repeating it is refused, and access tokens are accepted until they expire.
  Refresh of the ended sessions is refused.

### Fixed

- A replayed refresh token answered while the same sign-in is rotating now reads the family again
  a bounded number of times while no session it read names the owner, and once one does, prunes
  the account's session index and fires `onSessionsRevoked`.

## [1.5.24] - 2026-11-28

A patch release. It adds one hook for session revocations and changes when
`afterInvitationAccepted` runs on an invitation completed by an OAuth sign-in.

### Added

- `IAuthHooks.onSessionsRevoked`, one hook fired by every revocation of refresh sessions whose account is
  known, on both identity planes: logout, revoking one or every other session, `revokeAllSessions`,
  `revokeAllPlatformSessions`, a refresh that finds the account missing or blocked, password change
  and reset, MFA enable and disable, session eviction and refresh token reuse. Several of these had
  no hook before. The event carries `userId`, `plane`, `reason` and, when known, `tenantId` and
  `sessionIds`; the types `SessionsRevokedEvent` and `SessionRevocationReason` are exported.
  `SessionService.revokeAllExceptCurrent` accepts an optional `reason`, which the event carries.
  This addition does not change when the existing hooks fire. **Apply:** nothing is required. A host
  that keeps state per session can implement the hook instead of watching routes.

### Fixed

- On a workspace invitation completed by an OAuth sign-in that creates the account,
  `afterInvitationAccepted` runs after the session is issued, as it does on a password signup. It
  ran before, so it also ran for a sign-in that then failed to issue its session.

  **Apply to a derived backend:** nothing to change in code. A hook that must run for every account
  an OAuth invitation creates, including one whose session then fails to open, no longer gets that
  call: the account, the membership and the spent token remain.

## [1.5.23] - 2026-11-27

A patch release. It closes gaps in the host hooks, one of which changes when
`beforeWorkspaceCreate` is called, and cleans up the error the readiness probe forwards.

### Changed

- On an invitation signup that creates a workspace, by password or through an OAuth provider, `beforeWorkspaceCreate` is
  called before the account is created, so a refusal leaves no account behind. The hook receives a
  provisional user with an empty `id`, `role` and `status`, and `context.accountPending: true`, a
  new optional field of `HookContext`.

  **Apply to a derived backend:** on such a signup the hook now runs before the account exists;
  check `context.accountPending` instead of looking the user up by id. A hook that looks up the
  empty id and refuses when it finds nothing now refuses every such signup. That call also has no
  `context.userId`, so a hook that reads the caller's id from the context must handle its absence.

- A platform password login that needs no MFA now calls `afterLogin`, with `plane: 'platform'`.

  **Apply to a derived backend:** an `afterLogin` that assumes a dashboard user must read
  `context.plane`.

- `NoOpAuthHooks.beforeRegister` and `onOAuthLogin` are typed to return a value or a promise, so a
  subclass can override them with `async` methods.

  **Apply to a derived backend:** code that calls one of these two methods on a `NoOpAuthHooks`
  and reads the result at once, `super.beforeRegister(...)` included, must `await` it.

- Documentation. The README has a table of every `IAuthHooks` method,
  when it is called and what a throw does. It no longer says OAuth is extensible through a plugin
  interface, and the `OAuthProviderPlugin` documentation says that registering a provider is not
  supported. Several hook comments that did not match the code are corrected: the `reason` of
  `beforeRegister` and of a rejected `onOAuthLogin` is not returned to the caller, `onNewSession`
  fires for every recorded session, the retry of a failed logout does fire `afterLogout`, the
  hooks object is registered under `BYMAX_AUTH_HOOKS`, and several `onWorkspaceEvent` events have no
  audit row in the repository. **Apply:** a host that reads its audit rows as the full history of a
  workspace can get those events only from the hook, which is best-effort.

### Fixed

- A workspace created by accepting a bootstrap invitation reports `workspace.created` to
  `onWorkspaceEvent`, as well as `invitation.accepted`.
- A membership or workspace change that committed is reported to `onWorkspaceEvent` even when
  dropping the cached access afterwards fails. The call still fails.
- `onNewSession` is called on the hooks object, so a method that reads `this` works.
- `afterEmailVerified` receives the user with `emailVerified: true`.
- Error cause hygiene in the readiness probe (`AuthHealthProbe.ping`, and
  `AuthRedisHealthIndicator.check` through it): Redis client errors are now reduced to the reply code
  with a fixed message; the client's message, cause and command are no longer forwarded. Without a
  reply code, the message names the kind of outage when there is one.

  **Apply to a derived backend:** a check, an alert or a log search that reads the class, the message
  or a property of the rejection (`ReplyError`, `Connection is closed.`, `command`) must match
  `The authentication store failed the PING` instead. The probe's own timeout and abort rejection is
  unchanged.

## [1.5.22] - 2026-11-27

A patch release. The `cause` of the 503 an outage answers also names the kind of the outage.

### Changed

- The `cause` of the 503 an outage answers is named after the class of the client's error and the
  kind of the outage: `Error (timeout)`, `Error (closed)`,
  `MaxRetriesPerRequestError (unreachable)`, `ReplyError (unavailable)`. The class alone did not tell
  a timeout from a closed connection.

  **Apply to a derived backend:** a log search, an alert or a host filter that compares
  `cause.name` with a class name alone (`Error`, `ReplyError`, `MaxRetriesPerRequestError`) must match
  the start of the name instead. Printed by Node, the cause reads `[ReplyError (unavailable): redis:rl]`
  where it read `[Error [ReplyError]: redis:rl]`.

## [1.5.21] - 2026-11-27

A patch release. The error of a failed `AuthRedisService` call, with the command it names, no longer
leaves the library.

### Fixed

- A Redis reply error that is not an outage (a key of the wrong type, a counter holding a value
  Redis cannot increment, a script the server rejects) reached the application as the ioredis error,
  which names the command it failed, keys and arguments included. In an application without
  `AuthExceptionFilter`, the request answered Nest's own 500 body and Nest's log printed that
  command; the rate-limit counter, the login lockout counter and the token epoch were measured. Any
  rejection of an `AuthRedisService` call that is not an outage, an `AbortError` or an error class the
  library does not know included, is now an `AuthException` with `auth.internal` (HTTP 500) and no
  `cause`, logged as `AUTH_STORE_FAILED` with `operation: 'redis:<family>'`
  (`redis` when the key has no family) and `detail` the class of the error.

  **Apply to a derived backend:** code that caught an error of the ioredis client from a call of the
  library, or read its message, now receives an `AuthException` with no `cause`. Raised inside the
  OAuth callback handler, past its rate limit, it now redirects to a set `errorRedirectUrl` with
  `error=internal`. A step that goes on without Redis still does, and now has this error line.

- The 503 of a Redis outage kept the ioredis error as its `cause`. A reply such as `READONLY` names
  the command it failed, and Nest's logger prints a `cause` with it, so a host that logged the
  exception printed keys and arguments. The `cause` is now a new `Error` whose `name` is the class of
  the client's error and whose `message` is `redis:<family>` or `redis`.

  **Apply to a derived backend:** code that read the client's `message`, `code` or `command` from the
  `cause` of the 503 no longer finds them. `isServiceUnavailable` and the response are unchanged.

## [1.5.20] - 2026-11-27

A patch release. An OTP record whose attempt counter is unreadable is now refused.

### Fixed

- The OTP verify script read an `attempts` field that is not a number as 0, and let `nan` or a
  negative value pass the ceiling. An absent field still counts as 0. A present one must spell a
  non-negative integer of at most 18 digits, with no sign, space or leading zero; anything else
  consumes the record and answers `auth.otp_invalid`.

  **Apply to a derived backend:** nothing to change. The library writes the counter as `0` and
  bumps it with `HINCRBY`. The script is shared with rust-auth, so a deployment where both read
  the same records gets this rule on the rust-auth side only from a version carrying the same
  script.

## [1.5.19] - 2026-11-27

A patch release. A Redis reply that should be an integer and is not now fails the call.

### Fixed

- **A reply that spells no integer is no longer read as `0`.** A `nil`, an `OK`, a fraction or a missing reply to an integer command or script counted as zero: the rate limiter stayed under its limit, and a lockout reported no time left. Such a reply now fails the call with `auth.internal` (HTTP 500). A safe integer, and the decimal string a client built with `stringNumbers: true` answers, read as before.
- **A stored counter that holds no integer is no longer read as "nothing counted".** `BruteForceService.isLockedOut` could answer not locked for it, and `AuthRedisService.getUserTokenEpoch` answered `0`, under which no token of that user is bulk-revoked. Both now fail with `auth.internal`; an absent key reads as before. A suppressed count of `access.denied` that holds no integer is reported as `0`, with a warning.
- **A tenantless WebSocket ticket is refused before the platform account is read.** `WsJwtGuard` admits dashboard sockets only, and read the platform account of such a ticket before refusing it. `WsTicketService.redeem` takes an optional third argument, `{ requireTenant: true }`, which the guard passes.

### Apply to a derived backend

- Nothing to change against Redis. A test double or a proxy in front of Redis has to answer an integer to `DEL`, `INCR`, `TTL`, `SADD`, `SREM`, `SISMEMBER`, `EXISTS` and to the scripts that return one; one that answered nothing used to pass.
- A lockout counter or token epoch that was corrupted or written by another writer now fails the requests that read it until the key is repaired or expires.
- At the guard, a tenantless ticket of a blocked platform account now answers `auth.token_invalid` instead of the code of the status. A direct call of `redeem` without the argument behaves as before.

## [1.5.18] - 2026-11-26

A patch release. An auth Redis client with a string `keyPrefix` starts again.

### Added

- **A redeemed WebSocket ticket carries `exp`, and `WsTicketService.redeem` takes an expected tenant.** `WsTicketSnapshot.exp` is the expiry of the minting access token in seconds; it is optional, and a record without it is accepted. `redeem(ticket, expectedTenantId)` refuses a ticket of another tenant with `auth.token_invalid`; the argument is optional, and a host that calls `redeem` itself has to pass it, because without it a ticket of any tenant is accepted. `WsJwtGuard` binds the tenant as before. **Apply to a derived backend:** a backend that shares the keyspace may add `exp` to its `wst:` record (see `conformance/wire-contract.json`).

### Fixed

- **`GET /sessions` marks the caller's session when no refresh token reaches it.** A bearer client that sends none, and a refresh cookie whose path does not cover the route, got `isCurrent: false` on every session. The `sid` of the access token now names it. A refresh token that is sent still decides alone, and revoke-all is unchanged. Cost: one more read per listed session, only when no refresh token reaches the route and the token carries a `sid`; the listing has no cap of its own. A refresh token presented again inside its grace window leaves two live sessions of one login, and both are marked. `SessionService.listSessions` takes the optional `currentSessionId`, and a failed read of a refresh record rejects the listing and is logged with the operation `session_record_read`.

- **A ticket is no longer redeemed for an account that was blocked or removed after the mint.** Redemption reads the account from the repository: a blocked one is refused with the code of its status and a missing one with `auth.token_invalid`. A ticket whose `exp` has passed is refused too. Each redemption of a ticket that is still good costs one repository read. A record with no `tenantId` is checked as a platform account, and is refused with `auth.token_invalid` (`401`) where no platform repository is configured; 1.5.17 redeemed it. This library writes no such record: the mint takes the tenant from the repository's answer, and answers `500` `auth.internal` when that answer has none. **Apply to a derived backend:** a `wst:` record for a tenant account has to carry its `tenantId`.

- **An ioredis client with a string `keyPrefix` is supported, and the 1.5.17 refusal is lifted.** The names the Lua scripts build now carry the prefix, so a revoke of all sessions, the revocation of a token family, the grace window and the session listing reach the keys the client wrote. No existing script changed for this. Keys are stored under `keyPrefix`, then `redisNamespace`, then `:`, so an application that moved its prefix into `redisNamespace` for 1.5.17 reads the same keys and can stay that way, and a backend that shares the keyspace sets its namespace to the two together. A `Buffer` prefix is still refused at startup. A cluster was not measured. **If the application ran 1.5.16 or earlier with a prefix:** a refresh token that survived a revoke of all sessions there still refreshes, and a later revoke of all sessions ends it only once it has been rotated. To end such tokens, delete the `rt:` and `rp:` keys under the prefix and namespace (`prt:` and `prp:` on the platform plane), which ends every other refresh token of that plane too.
- **A tenant revoke removes the invitation and its index in one step.** One script deletes both, and only while they still are what the revoke read and judged; otherwise it reads the address again. This ends known limits of 1.5.17: a revoke whose delete failed after it had released the address could leave an invitation acceptable and out of reach of every later revoke; a revoke that found no record could delete one stored a moment later, even above the revoker's role; and a revoke could answer `429` after it had removed a record.
- **A tenant invite stores the invitation and its index in one step, and removes the one it supersedes in the same step.** A failed command no longer leaves a record that no index names, which was redeemable and out of reach of every revoke, or an address that names no record, and a re-invite that fails to store leaves the pending invitation as it was. A revoke that runs while an invite is being stored no longer makes the invite fail with `403`: it answers for what is stored when it runs, and the invite then stores its own. If the reply to the write is lost, the invite errors with the invitation possibly stored; its token is not emailed, and a revoke or a new invite removes it. The `invitation_withdraw` value of `operation` in `AUTH_STORE_DEGRADED` is no longer emitted and left the type.
- **An ioredis client built with `stringNumbers: true` is read correctly.** Every integer Redis answers is now read from a number or its string. This ends the effects listed as a known limit of 1.5.17: the per-IP rate limiter, the cap on `access.denied` events and the hourly cap per inviter limit again; a refresh token presented again inside its grace window is served; a workspace invite or resend no longer answers `429` for a stored invitation; `retryAfterSeconds` of a lockout is a number; the lockout counter metric counts; and `DELETE /sessions/:id` answers success and cuts the access tokens.

### Apply to a derived backend

In the public declarations, `WsTicketSnapshot` gains the optional `exp`, `WsTicketService.redeem` takes an optional `expectedTenantId`, the constructor of `WsTicketService` takes `AccountStatusService`, and `ListSessionsParams` gains the optional `currentSessionId`. A host that calls `redeem` itself passes the tenant it expects. For a backend that shares the keyspace, see the notes in the entries above on the `wst:` record, and set its namespace to `keyPrefix` followed by `redisNamespace` where this one uses a prefix.

## [1.5.17] - 2026-11-26

A patch release. An application whose auth Redis client sets `keyPrefix` no longer starts.

### Fixed

- **An ioredis client with `keyPrefix` is refused at startup, standalone or cluster.** ioredis does not apply the prefix to the keys a Lua script builds. With one, `AuthService.revokeAllSessions` resolved and the account's refresh tokens kept working (password reset and the MFA changes end sessions through the same script), reusing a rotated refresh token did not revoke its family, and a refresh retried inside its grace window was refused. Remove `keyPrefix` from the client; `redisNamespace` is the option that namespaces the keys.
- **An invitation that replaces another during a revoke or an acceptance stays revocable.** `revokeInvitation` and `acceptInvitation` dropped the invitee index whatever it named. An invite landing in between left a redeemable invitation that no revoke could reach, a further invite added a second one, and the revoke answered `204`. Both now drop the index only while it names the invitation they act on. A revoke that finds the record also deletes it before it drops the index, so a store failure between the two leaves an index that names nothing and no redeemable record out of reach.
- **A revoke follows a replacement.** A tenant or workspace revoke whose invitation is replaced while it is read or before it is removed reads the address again and applies the role ceiling to the record it finds. A workspace revoke overtaken while it read answered success with the replacement still live; one overtaken before its removal reported `invitation.revoked` for the invitation it had read. It now reports one only when the address still named the invitation it removed. A tenant revoke logs `AUTH_INVITATION_REVOKED` only for a record it removed. When the invitation is replaced during each attempt to remove it, a revoke answers `429` `auth.too_many_requests`.
- **`@types/react` is declared as an optional peer, in any version.** The declarations of `./react` import React's types, which nothing declared. A TypeScript project that uses the subpath installs them.
- With an ioredis client built with `stringNumbers: true`, the count of a `DEL` is read from its string too. A completed second-factor challenge was refused with such a client, because the removal of its temporary token read as none. Other integer replies are not covered; see Known limits.

### Changed

- The comparison of the recorded built-ins that the root guard runs at each decision does less work, with the same verdicts. Where only `Reflect.ownKeys` was replaced before the module loaded, with one that lists no symbol, an added or replaced protocol symbol is now still counted. A `getOwnPropertySymbols` replaced before the module loaded is used only if at load it lists, on each protocol holder, the symbols `Reflect.ownKeys` does. Measured on Node 24.21.0 on an Apple M4 Max, plain node over the built package, with `ioredis-mock` in place of Redis and the HTTP client in the same process sending one request at a time, in six rounds with 1.5.15, 1.5.16 and this version alternated in separate processes, under a one-minute load average of about 9 to 10, CPU per request taken over 300 requests and requests per second over 3000: against 1.5.16, `me` costs 0.16 to 0.29 ms less CPU per request, a refresh 0.35 to 1.05 ms less, and the process completes 1.3 to 1.6 times more `me` requests per second. Against 1.5.15, a refresh still costs 0.13 to 0.65 ms more CPU, and it completes 1.4 to 2.3 times fewer `me` requests per second.
- The documentation now says that revoking a session, or all the others, cuts every access token of the account, the caller's included, until the next refresh; and that `create`, `createWithOAuth` and `updateEmail` of a user repository should throw `AuthException` `EMAIL_ALREADY_EXISTS` when the write finds the address taken.

### Known limits

- These guarantees cover the requests this library serves. Another backend sharing the Redis keyspace that drops an invitee index without comparing it can still leave an invitation the index does not name, and one that consumes a workspace invitation without releasing its index can make a revoke report an invitation that was already gone.
- A workspace revoke that overlaps the acceptance of the same invitation can still report `invitation.revoked` while the membership stands; the `invitation.accepted` event then carries `lostConsumeRace`.
- The workspace removal is not atomic: a workspace revoke that overlaps another write of the same address can remove a record and report nothing.
- The role ceiling is applied to what the record holds. A tenant revoke that reads the address between an invite's claim of it and the write of its record finds none, whatever the revoker's role, also on a later attempt after a replacement: it releases the address and deletes the record if it has been stored by then, even one above the revoker's role, logging that removal as `AUTH_INVITATION_REVOKED`. An invite that had not yet confirmed its claim then fails with `403` `auth.insufficient_role` and removes its own record; one that had already confirmed it has succeeded, and its emailed token no longer works. Either way no invitation is left.
- A tenant revoke now deletes the record before it releases the address, so the stretch between reading the record and releasing the address is longer. A replacement that claims the address inside it makes the revoke try again, and that later attempt can take it as above.
- In that case the revoke deletes after it has released the address. If the deletion fails, the revoke errors. Where the invite had confirmed its claim, a revoke that errored this way leaves the invitation acceptable: its emailed token still works until it expires, and retrying the revoke does not remove it. Where it had not, no token is emailed, and the record stays only if the invite's removal of its own record fails too.
- A tenant revoke whose last attempt removes a record and then finds the address naming another invitation answers `429`, although that removal happened and was logged. Trying again is safe: it acts on what the address then names.
- With `stringNumbers: true` the per-IP rate limiter and the cap on `access.denied` events do not limit, a refresh token presented again inside its grace window is refused, a workspace invite or resend answers `429` although its invitation is stored, the `retryAfterSeconds` of a lockout is a string, the lockout counter metric stays at zero, the hourly cap per inviter never refuses, and `DELETE /sessions/:id` removes the session, answers that it was not found and leaves the access token of the account valid. Do not set the option.

### Apply to a derived backend

`InvitationService.revokeInvitation` and the workspace revokes can now refuse with `TOO_MANY_REQUESTS`. A backend that shares the keyspace drops an invitee index only while it still names the invitation it acted on.

An auth Redis client with `keyPrefix` is refused at startup. Its keys are stored under `keyPrefix`, then `redisNamespace`, then `:`. To keep their names, remove `keyPrefix` and set `redisNamespace` to the prefix followed by the namespace it had (`auth` when it was not set): a live session then still refreshes and a logged-out access token stays refused. Removing the prefix alone refused the session and accepted the logged-out access token again. A refresh token that outlived a revoke-all made under the prefix also outlives the move, and a later revoke-all does not end it. Deleting the `rt:` and `rp:` keys of the new namespace (`prt:` and `prp:` on the platform plane) ends such tokens, along with every other refresh token of that plane.

## [1.5.16] - 2026-11-25

A patch release.

### Fixed

- **A key planted on `Object.prototype` after the module started is not an OAuth option.** The group of the OAuth providers and each provider were rebuilt after the resolved options had been copied without a prototype, so they inherited the root object again: a planted `errorRedirectUrl` sent the browser of a failed callback to an address the host never wrote. The resolved options are copied once more at the end, and the OAuth start and callback refuse with `auth.internal` while the root object holds a planted entry.
- **A planted key does not decide whether an expiry is ignored, or which attributes a cookie carries.** The flag that lets a verification ignore the expiry is read by own key, after the guard; the cookie options carry an own `httpOnly`, `secure`, `sameSite`, `path` and `maxAge`, so a cookie the library writes with none of them (the access cookie is cleared with none) does not pick one up. Two limits remain: `express` removes `maxAge` from its copy in `clearCookie`, and the sign options `keyid` and `notBefore` have no neutral value (the schema of `jsonwebtoken` refuses an own `undefined`), so for those two the guard is what refuses.
- **A polluted process answers 500, not 401.** The refusal of the guard passes through the access guards, the token verifier and the temporary token of the second factor as `auth.internal`, so an operator sees the fault and a client does not read every session as invalid.
- **The root guard and the verify and sign paths do not call a live built-in.** A flaw that can plant a key can also replace a built-in after the module loaded, and a check that called the live one was blinded. `Object.hasOwn`, `Object.getPrototypeOf`, `Object.getOwnPropertyDescriptor`, `Object.create`, `Object.assign`, `Reflect.ownKeys`, `Reflect.get` and `Error` are taken when the module loads, and the guard no longer uses the array iterator, `Map`, `Set` or the array methods. The refusal is recognised by a mark of its own and not by `instanceof`. The refusal itself is built once when the module loads, so an accessor planted under a name an exception assigns (`response`, `status`, `options`, `message`, `name`, `cause`) cannot turn building it into a `TypeError`. When the root already held such an accessor at load, the refusal is made without running the constructor, so the import still never throws. The `node:crypto` primitives the library compares, hashes and generates with (`timingSafeEqual`, `createHmac`, `createHash`, `randomBytes`, `randomInt`, `randomUUID`, the ciphers and `scrypt`) are taken once, in one module, and a method of `node:crypto` replaced afterwards changes nothing they compute. `jwa` reads `crypto.timingSafeEqual` and `crypto.createHmac` at each call inside `verify`, so a replaced one verified a forged administrator token; the functions the JWT libraries read from `node:crypto` (found by a spec that reads the installed `jsonwebtoken`, `jws` and `jwa`), `JwtService.prototype.sign` and `verify`, `Reflect.getMetadata`, the methods of `Reflector` and the `update`, `digest`, `sign` and `verify` methods of the `Hash`, `Hmac`, `Sign`, `Verify`, `Cipheriv` and `Decipheriv` objects (the library's own digests and ciphers and the ones `jwa` calls), and every built-in the JWT chain reads (`JSON.parse`, which `jws` uses to decode a payload after the signature was checked, `JSON.stringify`, `Buffer`, `Object`, `Math`), are now recorded and compared by a set that a test derives from the installed packages, together with the protocol the language dispatches through without a source naming it (the symbol-keyed functions of `RegExp.prototype`, the iterators, `Symbol.toPrimitive`, the flag accessors of a regular expression, a symbol key added to one of those prototypes, a symbol key planted on `Object.prototype`, and the `Symbol.species` accessor and the `constructor` of the prototypes of the `Array`, `ArrayBuffer`, `Map`, `RegExp`, `Set`, typed-array, `Buffer` and `Uint8Array` classes, which every `map`, `filter` and `slice` reads); the exports of `jsonwebtoken`, `jws` and `jwa` are third-party code and are not. The guards that decide (`RolesGuard`, `PlatformRolesGuard`, `MfaRequiredGuard`, `SelfOrAdminGuard`, `JwtAuthGuard`, `JwtPlatformGuard`, `ApiKeyGuard`, `UserStatusGuard`, `WorkspaceGuard`, `WsWorkspaceGuard`), the services that decide a revocation, an account status, a membership and an API key, and the helpers that hash, compare or derive from a secret check the runtime at the decision, and again after each lookup they wait for, so a replacement made while a guard waits is refused. The `isIP` and `isIPv6` of `node:net`, which key the rate limit and the client address, are taken once at load too (a replaced `isIPv6` split one IPv6 /64 into separate buckets and a replaced `isIP` let an arbitrary value key a counter), and the workspace decision of `verifyAccessToken` checks the runtime right before it decides, after the membership lookup it waits for. Each refusal is its own object, built from references taken at load, and a `catch` that turned the failure of a verification into "nothing to blacklist" (the logout of both planes) now lets the refusal through. The built-ins the services and guards make their decisions with (`Array.prototype.some` and `includes`, `Set.prototype.has`, `Map.prototype.get`, the string and regular-expression methods, `Object.keys` and the rest of the namespaces the sources call, the global bindings the sources name) are recorded when the module loads and compared by identity whenever the root guard runs, so a role check, a tenant match or a revocation lookup made with a replaced built-in is refused with `auth.internal` and a count, with a reason distinct from a planted key. Only what the sources call or read is recorded (the methods and accessors of arrays, strings, maps, sets, regular expressions, URLs, `URLSearchParams`, buffers and the rest of the types the sources use, found by a spec that reads them as syntax and fails both for a function used and not listed and for one listed and not used), so a polyfill or a monitor that patches a function nothing calls never makes the guard refuse. `JSON` is not compared but captured: what the library parses and serialises goes through the `JSON.parse` and `JSON.stringify` taken at load. The methods of dates (`getTime`, `toISOString`), which key expiry and cursors are decided with, are compared; the clock source (the `Date` binding, `Date.now`, `Date.parse`), `Promise` and `Intl` are exempt, because the test doubles of a host replace them. A function that a library of the host patches after the module loaded and that a source calls is refused while it is not the function that was recorded. A sweep replaces every function of the globals in turn with a spy and shows that the root guard, the judgement of whose a key is, the options handed to the dependencies and the verification call none of them live; it found the `for...of` over the retired secrets, now an indexed loop. A row replaces each built-in a check could call and expects the guard to count a planted key and to accept a standard root.
- **No decision waits through a static of `Promise`.** A flaw that can run code in the process could replace `Promise.all` or `Promise.race` after the library loaded and answer for a read of a repository or a plugin: a membership the repository never returned (a non-member read as an owner), a profile the plugin never fetched. Decisions now wait with `await` alone (`utils/settle`), and a spec fails on a static of `Promise` in the sources under `src`. The helpers do not trust the global `Promise`, `Function.prototype.call` or `apply`: they use the language's own, taken at load, and the helpers of `utils/settle` check the root of the promise machinery immediately before each `await` they make, because `await` and the engine's handling of a returned object read `constructor` and `then`. The services pin each promise they await, so the wait never reads `Promise.prototype.constructor`, `then` or the species, and check the root immediately before they return an object. A constructor replaced and put back, or a `then` planted before a decision, is refused with `auth.internal`. A refusal over a read that failed does not end the process with an unhandled rejection, and a combined wait settles on the first failure, as `Promise.all` did. The promise a decision hands to its caller is pinned the same way, so the last hop is covered too. The pin is a constructor that cannot be replaced or redefined afterwards. A descriptor is read for its own fields only, so a `value` planted on `Object.prototype` answers for no accessor; detached work is an async function that awaits the pinned promise inside a `try`, so it never asks a promise for its `then`. `checked` looks through the whole chain of prototypes of an answer for a `then`, so a DTO made by `plainToInstance` cannot carry one in. A promise that cannot be pinned (a frozen one) is refused with `auth.internal`, and the wait that found the root not standard no longer leaves the rejection of the promise it had already started unhandled. A constructor of `Promise` already replaced before the module loads stops it from loading. Specs run real decisions in a child process under a replaced constructor and a planted `then`, and expect them refused with `auth.internal`.
- **A repository that finds nothing is copied for the same work per field as one that finds a row.** Since 1.5.12 the guarded view copied a row that was found and returned a missing one uncopied, so a lookup that missed (a login for an address that does not exist, a workspace or a membership that is not there) did less work than one that hit. A miss now copies a decoy record built once per contract, which holds every field with a value each reader accepts, and answers `null` or `undefined` as the repository did. This is the same work, not the same time: how long a host's database takes for each row is outside the library, and a spec counts the calls of the copy, never a clock.
- **The peer range of `next` starts at `^16.4.5`.** The floor `^16.4.1` admitted versions with seven published advisories, all moderate, and `16.4.5` carries the fixes. A host on `16.4.1` to `16.4.4` upgrades `next`.

### Known limits

- A miss copies the fields its contract names and nothing else: the work a found row adds for its own fields outside the contract, and for the length of a list it carries, is not repeated, so that part of the cost still depends on the row's size. The guarantee is the same work per field the contract names, not the same time.
- Code that runs in the same process is trusted, as in Node itself: the guards in this release that refuse a replaced built-in, a planted `then` or a polluted prototype are best-effort hardening, not a security boundary (see `SECURITY.md`, "Threat model: same-process code"). Every "cannot" and "never" in the entries above holds against the cases the specs run, not against arbitrary code in the process.
- A host that replaces exports of `jsonwebtoken`, `jws` or `jwa` after load is outside what the library checks: that is code targeting a dependency. The set is exact for the versions the library is tested with.
- A monitor, polyfill or test double that replaces a recorded function after the library loaded makes the library refuse until it is put back, including a spy on `JSON.parse` or `JSON.stringify`. The README says how to load such a patch before the library.
- A frozen promise together with a species that throws: the library refuses the frozen promise with `auth.internal` and does not wait for it where a decision depends on it. The handler that marks a rejection as heard is attached by a native `await` while `Promise.prototype.constructor` is still the language's own data property (that `await` reads neither `then` nor the species), and by the language's `then` otherwise, so that combination leaves no rejection unhandled; the engine still reads a species accessor a host planted on its own resolution paths, outside what the library can pin, and that is refused or answered by the host's own code, never by a value the library forged.
- The statics of `Promise` and `Promise.prototype.then` are not compared, because the monitors and the test doubles of a host wrap them; the library waits with a native `await` on promises it pinned, which attaches its handler without reading `then`. A host that replaces them is not refused, so the answers of a promise the library did not pin are the host's to keep honest. `Promise.prototype.constructor` is compared. A promise a dependency or the host hands to the library is not left alone: just before the library awaits it, the library gives it an own `constructor` that is the language's, permanent, and refuses the wait when the promise cannot take one (a frozen promise, or one whose own constructor the host made permanent). A host that had put an own constructor on its promise loses it there. Not covered: a `then` planted and erased again between the check and the resolution by code that runs in that gap, and the dependencies (`jsonwebtoken` and the like) that read statics inside their own code.
- A runtime whose `Promise` was replaced, or whose `Promise.prototype` was polluted, before the module loaded is outside what it can detect beyond the constructor check at load: the intrinsics are taken from the first async function the module runs, so code that ran earlier decides what they are.
- What Nest and Express do with the value a route handler returns is not the library's: they read `then` of the plain object after the controller returns, with no check of the library in between, so a `then` planted on `Object.prototype` after the last check of the library is read there. The same holds for what a dependency does inside the call of a service the library awaits.
- The browser-side code (`./client`, `./react`) and the `./nextjs` helpers cannot import the pin from the server entry, so they await promises without it; a host that forges the root in the browser or in the Next.js runtime decides what those promises yield, as it does for every other call it can intercept.
- `express`'s `clearCookie` deletes `maxAge` from its own copy; the guard stays the closer for `keyid` and `notBefore`.
- The root guard compares the recorded built-ins in full at each decision, and a request decides more than once: about 960 calls of `Object` and `Reflect` per comparison, 13 comparisons for `me` and 45 for a refresh. Measured on Node 24.21.0 on an Apple M4 Max, plain node over the built package, in six rounds of 300 requests with the two versions alternated in separate processes, under a one-minute load average of about 3 to 8: `me` costs 0.164 to 0.315 ms of CPU more per request than 1.5.15 (p50 1.8 to 2.4 times), a refresh 0.48 to 0.92 ms more, and a failed login nothing measurable (scrypt takes 160 to 175 ms). One process serves 2.2 to 2.8 times fewer `me` requests per second. What it buys is that a built-in replaced between two awaits is refused at the next decision and not read by it. A later release may make the comparison cheaper without making it see less.

### Apply to a derived backend

A decision no longer waits through a static of `Promise`, nor through a
derived promise of `then` or `catch`; a repository, a hook or a plugin that returns a promise that is frozen, or whose
own `constructor` is not the language's, is refused with `auth.internal` where its answer is waited for, which it was
not before. A host that reads the descriptor of a property of the library's options sees its own fields only.

## [1.5.15] - 2026-11-22

A patch release.

### Fixed

- **A key planted on `Object.prototype` is not an option.** The options a host did not write were read by property from objects that inherit from `Object.prototype`, so a key planted there by a library with a prototype-pollution flaw (`sessions`, `invitations`, `emailChange`, `workspaces`, `apiKeys`, `mfa`, `blockedStatuses`, `environment`, `tokenDelivery`, `redisNamespace` and the rest) reached every option the host left unwritten: it switched a feature on, turned `emailVerification.required` off or emptied the blocked statuses. The options are read from the object itself or from the class it is an instance of, never from the runtime's root object, and the resolved options and their groups hold no prototype to fall through to.
- **A key planted on `Object.prototype` is not a field of a record a repository answers.** A field the record lacks was read from the root object of the runtime, so with a strict field removed from the row and its name planted, `mfaEnabled` false, `emailVerified` true, `status`, `role`, `tenantId` and `id` were accepted instead of refused as absent, and a planted `mfaSecret` or `mfaRecoveryCodes` appeared on the copy of a record that never held one. A field is read from the record itself or from the class it is an instance of, and the copy holds no prototype. The copies handed to host hooks hold no prototype either, so `toString` and `hasOwnProperty` are absent on them (use `Object.hasOwn` and `String(…)`). A record whose fields are served by an ancestor with no prototype of its own is not read from that ancestor, because it cannot be told from the root object of a realm; a strict field held only there is refused as absent.
- **A child in a role hierarchy is a role name.** A child of `roles.hierarchy` or `roles.platformHierarchy` that is not a string is refused naming its position and what it is (`must name roles as strings (received … at position N)`), and the value is no longer printed, so a `toString` the host wrote does not run and a symbol does not throw from the message.
- **The tenant of a record is not blank.** A `tenantId` that is empty or only whitespace is refused as `auth.internal`, with the other tenants that are no string. **Apply to a derived backend:** a host that stores an empty string as the tenant of its single-tenant rows must serve a real tenant id, because that record is now refused.
- **A lookalike of an error, a date, a regular expression, a view of bytes, a link or a locale is no id.** A Proxy of one, an object made from the prototype of one and an instance of a subclass are refused as an id, as the real ones already were.
- **A key planted on `Object.prototype` is not read by the libraries the options are handed to.** `@nestjs/jwt`, `jsonwebtoken` and `express` copy the options they are given into a new object and read names the library never set, so a key planted on the root object was read as one. A planted `secretOrPrivateKey` made a token forged under any secret verify; a planted `clockTolerance`, `clockTimestamp` or `verifyOptions` made an expired token verify; `noTimestamp`, `header` and `keyid` changed what the backend signed; a planted `cost`, `blockSize` or `parallelization` made every login and password change throw; a planted `domain` scoped the auth cookies. Every call now carries an own key with a neutral value for each option the dependency reads and the library does not choose, and the module options of `@nestjs/jwt` shadow the options that pick another key. The names that have no neutral value (`keyid`, `notBefore`, `jwtid`, `subject`, `issuer`, `audience`) refuse the signature with `auth.internal` while the process carries one of them on `Object.prototype`. A test reads the sources of the pinned dependencies and fails when one reads an option name the library neither sets nor shadows. Beside the own keys, the library refuses while `Object.prototype` holds an entry that is not the runtime's own: it does not start, and it refuses every signature, verification, password hash and verification and cookie write with `auth.internal`. The standard entries are listed by name and compared, by value, accessors and enumerability, with what they were at load, so an overwritten `hasOwnProperty`, `toString` or `constructor` counts like a new key, and the error reports a count and no name. A runtime started with `--disable-proto=delete`, which has no `__proto__`, has a standard root. One limit remains: `express` removes `maxAge` from its copy in `clearCookie`, so a planted `maxAge` lengthens the life of the empty cookie that ends a session.

## [1.5.14] - 2026-11-22

A patch release.

### Fixed

- **The lists a host keeps in its options are read once and what is checked is what is kept.** The permissions of the
  workspaces (`manageWorkspace`, `deleteWorkspace`, `manageMembers`, `viewMembers`) were validated through their own
  entries and then read again by property and kept as the host's arrays: a typed configuration class that served them on
  its prototype was never validated, and a change by the host after start reached the authorization table. They are read
  by property like the other groups and kept as copies, and so are `jwt.previousSecrets`,
  `mfa.previousEncryptionKeys` and `apiKeys.scopes`, whose strength and format checks ran once at start.
  `jwt`, `mfa`, `apiKeys` and `workspaces.permissions` must be objects: a function, an array or a primitive given for
  one is refused with `[BymaxAuthModule] <option> must be an object (received …)`.
- **The id of a row is required.** The ids of a user, a platform user, an API key, a workspace and of a membership (its
  workspace and its user) were accepted when absent or `null`, so a row without an id logged in with a token whose
  subject was nothing. Each is refused as `auth.internal` when it is absent, `undefined` or `null`; an id that
  is optional by design, such as the user that invited a member, is still accepted when absent.
- **A resend of the verification code gives the cooldown back when the code cannot be stored.** The write of the code
  to the store was the one failure on the path that the response had not left yet and that kept the cooldown. A request
  that finds no account, or an account that is already verified, still keeps it, so the throttle never tells the two
  apart. A mail provider that fails after the response left does not release it: a delete by key from there could remove
  the cooldown of a later request, so the user retries after the minute.
- **The hierarchy of the platform is judged as the others are.** When the platform is enabled, `roles.platformHierarchy`
  must be an object that names at least one role, whose children are lists of roles it declares (a string, a number, a
  child that is no list or a child nobody declares ends the boot with the option and the role named).
- **An id is never blank, the text of a missing value, an error or a buffer.** A string or a printed text that is empty
  or only whitespace, `undefined` or `null`, and an `Error`, a `Buffer` or any other view of bytes, are refused as an id
  with `auth.internal`.
- **The ids of the rows the workspace access reads are compared with the ones asked about.** The id of the workspace, the
  workspace of the membership and the user of the membership are compared exactly, as the tenant already was; a
  repository that answers another row is denied access and nothing is cached. **Apply to a derived backend:** the ids
  are compared as the exact strings the library keeps, so a store that normalises an id when it reads it (a column that
  lowercases a uuid) has to be asked for the id in the form it returns, or it answers a row that is denied.

## [1.5.13] - 2026-11-21

A patch release.

### Fixed

- **A tenant is read as a string and as nothing else.** The `tenantId` of a user, a workspace and a membership was
  accepted as a string or as any instance of a class of the host: a `Date`, a `Map`, an object that inherits from a
  plain object, a class that only has `toString`. Comparisons with the tenant of a request already failed closed, but
  the value is written into the claims of a token, where two tenants whose ids are objects both serialize to `{}`. Any
  value that is not a string now ends as `auth.internal`. **Apply to a derived backend:** a repository that serves the
  tenant as an object (an id type of a driver) has to serve it as a string.
- **The time of a real date is the time it holds.** A subclass of `Date` that overrides `getTime` was asked for its
  time, so a host could name a deadline other than the one the date carries. A real date is read through
  `Date.prototype.getTime`; a Proxy of a date, which has no slot, is still read through its own `getTime`.
- **A read follows a bounded number of nodes in all.** The cap of 100 000 elements or keys applied to each array and
  each object, so a list of records that each stayed under it could still make a copy walk as many nodes as the host
  served. A read now follows at most 1 000 000 nodes (the elements of lists, the own keys of records and the strings of
  lists of strings); an answer that holds more ends as `auth.internal`.
- **Access to a workspace is refused when the repository answers with a row of another tenant.** The workspace and the
  membership read for a tenant, a workspace and a user are now checked to carry the tenant that was asked about; the
  key given to a repository is not a proof of the row it returned.
- **An id names one row, and the library keeps it as a string.** The ids of users, workspaces and memberships were
  accepted as a string, a finite number or any instance of a class of the host, so a `Map` or a `Date` was an id, and
  two of them printed the same in a claim, a key or the scope of a query. An id is now a non-empty string, a safe
  integer, or an object of the host that prints as a non-empty text of its own, and what the library keeps is the text
  it prints as, read once. A `Date`, a `RegExp`, a `Map`, a `Set`, a `Promise`, an array, a plain object, a function, a
  boolean, a fraction, an integer past the safe range and an object that prints as nothing or as `[object ...]` end as
  `auth.internal`. An account whose id is a number now works after the login: the token's subject was the number, which
  the verifier refuses, so `/me`, a refresh and a password change answered 401 for an account that had just logged in.
  **Apply to a derived backend:** the library hands the repository the id as a string (it always did, from the token),
  so a repository keyed by a number has to accept the string; a repository that serves a numeric id as a fraction or
  past 2^53 has to serve it as a string. A hook that receives a user now sees the id as its string form (a host
  callback that receives the host's own entity, such as `maxSessionsResolver`, still gets the object as it was).
- **The secret that signs is the secret that was checked, and the role hierarchies are read once.** The signer is
  configured by a second call of the host's options factory, and what that call answered was the secret that signed
  and verified: a factory that answered a weak secret the second time passed the strength check on the first answer and
  signed with the weak one. Every sign and every verify now names the secret the options resolved to. The role
  hierarchies (`roles.hierarchy`, `roles.platformHierarchy` and `workspaces.roles.hierarchy`) were kept as the host's
  own objects and read through its getters at every check; each is read once, as plain data, so a getter that answers
  differently later cannot grant a role that was never validated. `roles`, `workspaces` and `workspaces.roles` must be objects: a
  function, an array or a primitive given for one is refused with `[BymaxAuthModule] <option> must be an object
(received …)`, as the other option groups already were.
- **A resend of the verification code that fails gives the cooldown back.** The request took the one-minute cooldown
  before it looked the account up, so a request that failed there (a repository that throws, or answers with a record the
  copy refuses) left the retry it invites refused for the rest of the minute. A request that took the cooldown and failed
  releases it, as the password reset request already did; a request that sent, or found the cooldown taken, keeps it.

## [1.5.12] - 2026-11-21

A patch release.

### Fixed

- **A host getter, Proxy or factory that throws no longer leaves the library as the host's own error.** The options a
  host returns are read inside one boundary: a failure ends as `[BymaxAuthModule] the options could not be read…` with
  the host's error as its `cause` and none of its text. Each repository the host provides is read through a guarded
  view that the library's own services use: an answer is read for the fields its method promises and for nothing
  else (a contract for each repository method, checked by the compiler), so an entity whose relation throws until it
  is loaded still answers, a field the contract names that throws ends as `auth.internal` with the cause, and a failure
  of the repository itself is the same error. A typed `HttpException` the repository throws goes out as it is. Any
  other own data field of the host's record is passed on by reference without being read, host callbacks
  (`maxSessionsResolver`) still receive the host's own entity, the token the module exports is still the host's own
  instance, and `OAuthModule.register` used on its own provides its own guarded view.
- **A field that decides an admission is read as the kind its contract gives it.** The contract of each repository
  method names, for every field, the kind of the type the interface declares, and the compiler checks it. The fields
  a service reads to allow or to deny (`mfaEnabled`, `emailVerified`, `status`, `role`, the credentials, an
  API key's `digest`, `scopes`, `expiresAt` and `revokedAt`, a workspace's `deletionScheduledAt`) are strict: a boolean
  is a boolean and not a wrapper of one (`new Boolean(false)` is truthy), a string is a string, a date is a date with a
  real time, a list of strings holds strings, and a field the interface requires is refused when a record lacks it. A
  function, a symbol, a bigint or a wrapper there ends as `auth.internal` instead of being dropped as absent or
  coerced: read as absent, `mfaEnabled` served as a function would have issued tokens where a second factor is due, and
  a wrapper in `emailVerified` would have passed an unverified account. A field the interface allows to be absent may
  be absent or `null`. The fields that only inform (an id, a name, the dates the library returns or displays) are
  lenient: an id may be a string, a finite number or an instance of a class of the host (the id type of a driver, kept
  as the host's own object), a date may be a date, a string, a number or an instance of another class (a date
  library's), and absence is accepted; a function, a symbol, a bigint and the other values no reader lists are still
  refused there. A method that owes a record, a page or a list and answers nothing ends as `auth.internal`; only a
  lookup that may find nothing passes the nothing on.
- **A date a host wraps in a Proxy is read as a date.** A valid API key whose `expiresAt` was a Proxy of a `Date` was
  refused, and a workspace whose `deletionScheduledAt` was one could be neither restored nor finalized, because the copy
  of the record turned the Proxy into a plain object with no `getTime`. A Proxy whose prototype chain holds
  `Date.prototype` is now copied as the date it answers as, and an object that only has methods named like a date's is
  not taken for one. An answer with more elements or keys than a copy follows, or an array where a record is promised, is
  refused as `auth.internal`.

### Changed

- **A date that is not a time is refused.** A record a repository returns with a date in a field that decides an
  admission that compares false with every instant (an Invalid Date, or a Proxy whose `getTime` answers something that
  is not a time, a string and an empty value among it) ends as `auth.internal`. Before, and in 1.5.11 and earlier, it was copied as it was, and a workspace
  pending deletion whose deadline was such a date was finalized, because `due.getTime() > now` is false for it, and
  could be restored past its grace period.
- **The fields of the contract are visible to a spread of the copy.** An entity that serves its fields through its
  prototype (a Sequelize or Mongoose one) used to log in and then fail every later request with a 401, because the copy
  kept those fields out of the token payload. They are now enumerable, except the credentials (`passwordHash`,
  `mfaSecret`, `mfaRecoveryCodes`, `digest`), which are as visible as the host's record made them, so no spread of the
  copy can carry them out.
- **Apply to a derived backend:** a repository has to serve every field a service decides on, as the type the
  interface declares. A record that does not now ends as `auth.internal` (HTTP 500, no token) where 1.5.11 and earlier
  accepted it: a field a service decides on that is absent (`mfaEnabled`, `emailVerified`, `status`, `role` or
  `tenantId` missing from the row, which used to read as the default of its type, so an absent `mfaEnabled` was a user
  without a second factor); a number where a string is declared (a numeric `tenantId`); a wrapper where a boolean is
  declared (`new Boolean(false)` is truthy); a date of another class, or an Invalid Date, where a deadline is declared;
  and a function, a symbol or a bigint in any field the contract names. A real `false` for `mfaEnabled` still logs in,
  and a real `true` still gets the second-factor challenge. A column that holds nothing may be `null` or absent where
  the interface marks the field optional.

## [1.5.11] - 2026-11-20

A patch release.

### Added

- **An optional `@bymax-one/nest-auth/observability` subpath**, with a metrics contributor (`AuthMetrics`) and a readiness
  indicator (`AuthRedisHealthIndicator`, name `auth-redis`, which gives up after 4 seconds or when the aggregator's signal aborts). Four counters, all with closed labels and none carrying an
  id, tenant, user or address: `bymax_auth_logins_total`, `bymax_auth_refresh_total` and
  `bymax_auth_mfa_verifications_total` by `plane` (`dashboard` or `platform`) and `outcome`, and
  `bymax_auth_bruteforce_lockouts_total`. `POST /mfa/challenge` serves both planes, so its `plane` comes from the
  session it ends with or the token it verified, and a token that does not verify counts as `dashboard`. The server entry exports `AuthMetricsTally`, the closed sets
  (`AUTH_PLANES`, `LOGIN_OUTCOMES`, `REFRESH_OUTCOMES`, `MFA_OUTCOMES`) and `AuthHealthProbe`. Routes run inside the
  spans `auth.login`, `auth.refresh`, `auth.mfa.verify` and `auth.password_reset` when `@opentelemetry/api` is
  installed and an SDK is registered; without them nothing is created. The subpath needs `prom-client`, which is an
  optional peer, and imports no other Bymax library.
- **Log events.** The flows write their events as one object through the Nest `Logger`
  (`{ ...fields, event, message }`), listed in the README "Log events" table. The line
  a host log filter used to match is gone: the text of these lines changed. A refusal or failure names no user and no
  tenant; a success or audit event may carry `userId` and `tenantId` (and `actorUserId` for an invitation) as declared
  fields; no event carries an email address, a provider name, a token or text a host or a store wrote. The no-op email provider logs which method was called and no address. A host logger
  that is asynchronous and rejects is the host's own unhandled rejection and ends the process unless the application
  handles it.
  Every other line the library wrote is an event too, bar the operator guidance sentences: a failed hook or fire-and-forget step (`AUTH_HOOK_FAILED`), a
  store or repository operation that failed (`AUTH_STORE_FAILED`, `AUTH_STORE_DEGRADED`), a stored record that does not
  parse, a missing email provider, an unavailable breach check, a refused API-key route, an unhandled exception. They
  carry the name of the hook or the operation from a closed set, and the library's description of the failure, never
  the text of the error. An account an
  OAuth login creates now writes `AUTH_USER_REGISTERED` with `via: oauth`.
- **README names everything the server exports.** Every export of the server entry, every module option (among them `secureCookies`, `enforceTenantBinding`, `isTrustedProxy` and the OAuth redirect URLs) and every
  closed value of the log discriminators is in the README, and a spec keeps the README and the code in step both ways.
- `rxjs` is declared as a peer dependency of the server entry. It is already required by `@nestjs/common`, and the
  interceptor that counts the observed routes imports it.

### Fixed

- A verification code the store refuses no longer fails the registration that created the account. `POST /register` and
  `POST /resend-verification` answer as they do when the code is stored, no email is sent for a code that was not stored,
  and one event, `AUTH_OTP_STORE_FAILED`, records the refusal without the address or the user id. Before, the refusal reached the caller as an error for an account that existed.
- **A text option, a list of text and a group of settings given a value of the wrong type are refused at startup, naming the
  option and the type received.** `jwt.accessExpiresIn` given a number, a boolean, an object, a symbol or a bigint failed
  with `value.trim is not a function`; it now gets the same refusal as an unreadable string. `jwt.issuer`, `jwt.audience`,
  the three cookie names, `cookies.refreshCookiePath`, `cookies.mfaTempCookiePath`, `mfa.issuer`, `apiKeys.pepper`,
  `redisNamespace` and `routePrefix` must be strings. `blockedStatuses`, `cookies.trustedOrigins` and `password.blocklist`
  must be arrays of strings: `blockedStatuses: 'evil'` was accepted and read as no list. The groups `password`, `cookies`,
  `sessions`, `bruteForce`, `passwordReset`, `emailVerification`, `platform`, `invitations`, `emailChange` and `oauth`
  must be objects, where a string was read as an empty group. The `controllers` argument of `registerAsync` must be an
  object. A refusal prints a number as it is and names any other value by its type, never its content.
- Three refusals no longer print what the host typed: a `cookies.trustedOrigins` entry that is not an absolute origin is
  named by its position, a `workspaces.permissions.<action>` entry that is not a workspace role is named by its position,
  and the `routePrefix` refusal says "followed by the routePrefix" instead of repeating it. A log filter that matched the
  old text must change.
- A nested `oauth.google` given as a class with getters, an accessor pair or a Proxy is read through its properties, so
  the provider block carries its values; it resolved as an empty object, and the provider was never built.
- The `controllers` flags are read once, by `registerAsync`, and that one reading is what the registration uses; a flag that
  is a getter was evaluated twice, once to check it and once to apply it.

### Apply to a derived backend

Nothing is removed from the public declarations. The `@bymax-one/nest-auth/observability` subpath is new and needs no
change until you use it: its counters need `prom-client`, its spans need `@opentelemetry/api`, and `@bymax-one/nest-core`
`>=1.6.15` is a new optional peer whose metrics-contributor and readiness contracts the subpath meets without importing it;
all three are optional. `rxjs` is now declared as a peer of the server entry; `@nestjs/common` already requires it. The server entry adds
`AuthMetricsTally`, `AuthHealthProbe`, `AUTH_PLANES`, `LOGIN_OUTCOMES`, `REFRESH_OUTCOMES`, `MFA_OUTCOMES` and the
matching outcome types. `BruteForceService` takes an optional third constructor argument, the tally, and the methods of
`NoOpEmailProvider` name their address parameter `_email` instead of `email` (the types are the same).

What changes at run time is the log. Every line the library writes, bar the operator guidance sentences, is an object, `{ ...fields, event, message }`, with
the code and the message of the README "Log events" table, and the text of the old lines is gone. A log filter, an
alert or a test that matches the old text must match the event code instead, and a host logger now receives an object
where it used to receive a string. A refusal or failure carries no user, tenant, address or provider; a success or
audit event carries `userId` and `tenantId`. A configuration that booted before is refused at startup when a text
option, a list of text or a group of settings has the wrong type. A registration whose verification code the store
refuses now succeeds as it does when the code is stored.

## [1.5.10] - 2026-11-18

A patch release.

### Fixed

- **A flag that is not `true` or `false`, and an option that is not one of its documented values, are refused at startup.**
  A flag is read as `if (x)` in some places and `=== false` in others, so a value that is neither was decided by whichever
  reader saw it: `rateLimit.enabled: ''` (an unset environment variable) switched the rate-limit guard off while the boot
  check still read it as enabled, `emailVerification.required: ''` let login skip the verification, and `'false'` was
  truthy. An option compared with `===` fell through to its default branch on a typo: `environment: 'prodution'` was read
  as not production and dropped `Secure` from every cookie with no error, a misspelled `tokenDelivery` issued cookies, and a
  misspelled `passwordReset.method` silently used the token flow. Every flag (a `controllers` flag passed to
  `registerAsync` included; `workspaces.allowCreate` may also be a function) must be exactly `true` or `false`, and an
  option with a documented set of values must be one of them, with no case folding. The refusal
  names the type of a string and never prints it. A spec reads the option interfaces and fails when a new flag or
  documented-set option is declared and not listed in the validator.
- `registerAsync` inspects the hooks and the email provider when they are ready-made `useValue` objects: a hook that is
  present and not a function, and an email provider without a method the library calls unguarded, are refused when it is
  called instead of at the first event that fires them. A class, a factory or an alias is not inspected.

- `oauth` and `roles` are read by property access too, so a typed configuration class whose `hierarchy`, `platformHierarchy`
  or provider block is a getter on its prototype takes effect. 1.5.9 read the fixed-key groups that way and left these two
  as given, so a class with such a getter reached the validators with no hierarchy or no provider block: startup failed
  or OAuth stayed unconfigured, never a looser setting. A `null` in either is still refused by name.
- `jwt.accessExpiresIn`'s refusals no longer quote the value: the unreadable case names the type received and the
  too-long case states the lifetime in seconds.

### Apply to a derived backend

A configuration that booted before is refused at startup when it sets a flag or an option with a documented set of values to
anything else. `undefined` and `null` still mean the default. An environment variable must be converted before it is passed
(`process.env.X === 'true'`), and `environment` must be spelled exactly as documented. A
`BYMAX_AUTH_EMAIL_PROVIDER` registered as an object needs the email methods the library calls without a guard; the
other methods stay optional, and one that is present must be a function.

Also refused at `registerAsync`: a `BYMAX_AUTH_EMAIL_PROVIDER` `useValue`, or a `BYMAX_AUTH_HOOKS` one that is not nullish, that is not an object, and a
hook (any of the hooks the library calls by name) that is present and not a function. A `null` hook counts as absent.
A `controllers` flag passed to `registerAsync` is checked like every other flag, and a `null` flag is unset.
`workspaces.allowCreate` may be `true`, `false` or a function. A refusal of `jwt.accessExpiresIn` has new wording; a test
or a log filter that matches the old text must change.

## [1.5.9] - 2026-11-17

A patch release.

### Fixed

- **A numeric option that is `NaN`, a fraction, a negative or a string is refused at startup, where two of them switched
  a security bound off.** A bound written as `x < min || x > max` accepts `NaN`, because a comparison with `NaN` is false
  both ways. `sessions.defaultMaxSessions: NaN` evicted no session (`length <= NaN` is false and `slice(0, NaN)` is empty),
  so the concurrent-session cap did not exist, and `jwt.absoluteSessionLifetimeDays: NaN` skipped the 30-day
  reauthentication cap that only `0` may switch off. The bounds on `passwordReset.otpLength`, `mfa.totpWindow`,
  `mfa.recoveryCodeCount` and `jwt.refreshGraceWindowSeconds` accepted `NaN` and a fraction too, and failed at runtime
  instead of at boot; other numeric options had no check at all. One module, `config/numeric-options.ts`, now tests each
  value as a whole number (for the lifetime in days, a finite one) before it applies a range with a ceiling, because
  `Number.isInteger(1e300)` is true and a value that large overflows the expiry Redis accepts or the lifetime the cap compares to.
- **An option that has a default and holds `undefined` or `null` is unset, so its default applies, never "no bound".** The defaults were
  spread under the host's group, so an own key holding `undefined` replaced the default: `Number(process.env.X) || undefined`
  switched the session cap (`sessions.defaultMaxSessions`) and the absolute lifetime cap off, which is the `NaN` bug reached
  through a different value. The options are read once, by property access, into a plain object without the unset keys, at the top level and in
  each option group with fixed keys, so a group that is a typed configuration class is read like an object literal and every default and
  every validator sees the same thing. `null` follows the same rule: some options refused it and some took it through
  `??`. The options that hold a host-defined map or a required value are the exception, and refuse `null` by name:
  `oauth.successRedirectUrl`, `oauth.mfaRedirectUrl`, `oauth.errorRedirectUrl`, `oauth.<provider>`, each
  `roles.hierarchy.<role>` and each `workspaces.permissions.<action>`. `oauth.<provider>` and
  `roles.hierarchy.<role>` refuse `undefined` as well. `jwt.secret` and `roles.hierarchy` have no default, so a
  `null` or `undefined` there is refused as required.
- `jwt.accessCookieMaxAgeMs` has a floor of 1000: the cookie `Max-Age` is sent in whole seconds, so 1 to 999 became
  `Max-Age=0`, which deletes the cookie.
- A refusal that receives a value that is not a number, `null` or `undefined` names its type (`received a string`) and does not print it, so a secret
  passed to the wrong option does not reach a log; a number is printed, because `NaN` or `1e300` is what an operator needs to see.
  `jwt.accessExpiresIn`'s refusal still quotes its value; it is fixed in 1.5.10. A message that said `Got: 1.1` for `jwt.refreshExpiresInDays` states the rule:
  days × 86400 must be a whole number of seconds when computed in floating point; 1.5 and 0.25 are, 1.1 and 0.7 are not.
- A message override of `DefaultAuthEmailProvider` that holds `undefined` keeps the default copy; it threw a `TypeError`
  (`is not a function`) when the message was built.
- `userStatusCacheTtlSeconds` has a ceiling of 3600 seconds. It is the window in which a suspended account still passes
  the dashboard guards, so it is a security bound and not a tuning knob.

### Apply to a derived backend

A configuration that booted before is refused at startup when it sets any of these. The message names the option, and
each line says what was accepted until now:

- `sessions.defaultMaxSessions`: anything but a whole number from 1 to 1000. Any number booted, including `NaN` (no
  session was ever evicted), `0` and a negative.
- `jwt.absoluteSessionLifetimeDays`: anything but `0` (which switches the cap off) or a number of days from one hour
  (`0.0417`) to 3650. Any number booted, including `NaN`, a negative, `Infinity` and `1e306`, whose length in
  milliseconds overflows, so the cap was skipped.
- `jwt.refreshExpiresInDays`: more than 3650, or a value whose length in seconds is not a whole number. `1.1` days booted
  and then every login failed, because Redis refuses `95040.00000000001` seconds; `1e300` booted too.
- `passwordReset.tokenTtlSeconds`, `passwordReset.otpTtlSeconds`, `emailVerification.otpTtlSeconds`,
  `emailChange.tokenTtlSeconds`, `invitations.tokenTtlSeconds`: anything but a whole number from 1 to 315360000 (ten
  years). Any number booted, and Redis refused the expiry on every request.
- `jwt.accessCookieMaxAgeMs`: from 1000 to ten years in milliseconds. Any number booted, and 1 to 999 sent `Max-Age=0`.
- `bruteForce.windowSeconds`: anything but a whole number from 1 to 604800 (one week). A window of months or years
  booted and locked an account out for that long.
- `userStatusCacheTtlSeconds`: anything but a whole number from 1 to 3600. Any number booted.
- `password.parallelization`: more than 16. Any integer from 1 booted, and Node refuses scrypt parameters it cannot run
  on the first derivation, which is the first login after deploy; each unit of `p` is a linear cost an unauthenticated
  request pays.
- `passwordReset.otpLength` (4 to 8), `mfa.totpWindow`, `mfa.recoveryCodeCount` (1 to 50) and
  `jwt.refreshGraceWindowSeconds` (0 to 300): `NaN`, a fraction, and a numeric string, which the range checks let
  through. `Infinity` was already refused by the range.

`null` and `undefined` mean "unset" for every option that has a default: a host that passed `null` to an option that used to refuse it
boots with the default, and one that relied on an own key holding `undefined` to remove a cap gets the default cap. In
`jwt.absoluteSessionLifetimeDays` a numeric string such as `'30'` is newly refused; a string was already refused for
`jwt.refreshExpiresInDays`, which now also refuses more than 3650 days and a length that is not whole seconds.

Also refused or changed:

- `jwt.accessCookieMaxAgeMs` must be a whole number: `1500.5` booted before.
- `password.parallelization` has a ceiling of 16, and `sessions.defaultMaxSessions` one of 1000.
- A group or the options given as a class instance now take effect through their getters and prototype; those values
  were ignored before, so a configuration that relied on the defaults for them now applies the values it declares.
- Refusal messages read `(received …)` where they read `(current: …)` or `(got: …)`, and a string is no longer quoted
  (the OAuth `callbackUrl`, `rateLimit.clientIpSource` and the redirect URLs); a test or a log filter that matches
  the old text must change.

A value read from an environment variable must be converted with `Number(...)` before it is passed, and checked for `NaN`.

## [1.5.8] - 2026-11-17

A patch release.

### Fixed

- **`refresh()` no longer resolves over a revalidation the server did not answer.** `AuthProvider` caught every failure of
  its `GET /me` check, so an explicit `await refresh()` resolved on a 5xx, a 429, a network failure or an abort while the
  state kept the user it had not re-checked. A caller that refreshes after an action that may have changed the account (a
  role change) then read a stale user as fresh. `refresh()` now rejects with the error `getMe` raised in those cases and
  leaves the state as it was. A 401 or another final answer is a state change and still resolves, and so does a refresh
  that fails while no session was established. The background interval and the first probe are unchanged: they never
  reject.
- Two comments say what the code does without a count that can drift (the keys `CREATE_SESSION_LUA` writes for every
  session, and the status-cache fill spec's note on the best-effort write).

### Apply to a derived backend

- **A frontend that awaits `refresh()` without a `catch` now has an unhandled rejection on an outage.** Wrap it where the
  result matters, and where it does not, say so:

  ```ts
  try {
    await refresh()
  } catch {
    // The server could not confirm the session: `user` is what it was, not a fresh read. Offer a retry.
  }
  ```

  A handler that fires it as `void refresh()` needs `.catch(() => undefined)`. The library's own cross-tab workspace reload
  already does.

## [1.5.7] - 2026-11-17

A patch release.

### Added

- **`isServiceUnavailable(error)` is exported from the package.** It is a type guard for the `503 auth.service_unavailable`
  the library answers during a Redis outage: it returns `true` for an `AuthException` carrying that code and narrows the
  value to `AuthException`. A host filter or interceptor can now tell the outage apart from every other `AuthException`
  without comparing codes by hand.

### Fixed

- **A login no longer leaves a live session behind when a later write fails.** The recent-authentication mark and
  the session detail (`sd:` on the dashboard plane, `psd:` on the platform plane) used to be written after the session
  itself, so a failure between the two answered an error while a refresh session nobody held stayed live. They are now
  written in the same Redis script as the session, each keeping its own lifetime (the mark five minutes, the detail the
  refresh lifetime). The script runs the commands that can fail on a wrong-typed key before it writes the refresh
  record, so a failed login leaves no live session. The records and their bytes are unchanged.
- **A failed release of the MFA transition lock no longer changes what the transition answers.** The lock is released in a
  `finally`; when the store could not answer the release after the repository write had committed, the rejection replaced
  the result, so the caller was told an MFA change had failed that was in fact written, and a transition's own error was
  hidden. The release failure is now logged and swallowed. The lock's ten-second TTL ends it on its own; a second
  transition on the account is refused with `MFA_STATE_CONFLICT` until then.
- **A failed write to the account-status cache no longer decides the check.** On a cache miss the account is read from the
  repository and the cache is filled; a store that could not take the write rejected a check the repository had already
  decided, answering an outage for an active account and the store's error instead of its own refusal for a blocked one.
  The write is now best effort: the decision is taken from the record just read, and the next request reads the repository
  again. A failing cache read is still an outage.

- **A tiny `revalidateInterval` is no longer honoured.** `AuthProvider` polled `GET /me` at whatever positive period it was
  given, so a value such as `1.5` (or `5` written as seconds) issued a request every few milliseconds from every open tab.
  A positive value below 5000 milliseconds is now read as 5000. `0` still disables the loop, and a value that is not a
  number from 0 to 2147483647 is still read as the default (five minutes).

### Apply to a derived backend

- **`SessionService.createSession` no longer writes `sd:{hash}`.** With `sessions.enabled`, `TokenManagerService.issueTokens`
  writes it with the session; `createSession` keeps the session-limit enforcement and the `onNewSession` hook. A host that
  calls `createSession` for a session it did not create through `issueTokens` gets no detail record from it.
- **Redis Cluster is not supported**, as it never was: the session scripts touch keys in different slots. The README now
  says so.
- **Nothing is required for `isServiceUnavailable`.** The export is new; import it from `@bymax-one/nest-auth` where a
  handler needs it.
- **A positive `revalidateInterval` below 5000 runs at 5000.** A test that gives `AuthProvider` a small interval to exercise
  the loop must advance 5 seconds, or pass `0` to turn the loop off.

## [1.5.6] - 2026-11-15

A patch release. The wire contract is at version 8.

### Changed

- **The recent-authentication mark belongs to the session that earned it.** Access tokens carry a new signed `sid`
  claim, the refresh family id of the session, kept through every rotation. The mark is written under
  `ra:{hmac_sha256(hmacKey, userSubject)}:{sid}` and read under the caller's own `sid`, so another session of the same
  account cannot use a mark it did not earn. The TTL is unchanged (300 seconds). The mark expires with its TTL and is not deleted by
  logout or session revocation; only a token carrying its `sid` can read it.
- **Mixed deployments fail closed.** A mark written under the older account-wide key is not honoured after the upgrade, a
  token minted before `sid` existed earns no proof, and a reader that does not know `sid` never finds the new key.
  In each case the answer is a request to re-authenticate, never a pass.

### Apply to a derived backend

- **A user with no local password is asked to re-authenticate once** for a sensitive action (enrolling MFA, and the
  workspace actions that re-prove the account) after the upgrade: until the session's next sign-in or refresh the token
  has no `sid`, and a mark written before the upgrade is not read.
- **A host that signs its own access tokens must add `sid`.** Set it to the refresh family id of the session, 36
  characters of lowercase hexadecimal and hyphens in 8-4-4-4-12; a token without a usable `sid` never satisfies the
  re-authentication gate. A host that calls `TokenManagerService.issueTokens` needs no change, because the token it
  returns carries `sid`. `MfaService.setup` takes the caller's `sid` as a trailing argument, and
  `ReauthenticationService.assertReauthenticated` takes it after `tenantId`.

## [1.5.5] - 2026-11-14

A patch release.

### Fixed

- `issueTokensForUserId` no longer marks the session it issues as recently authenticated, matching rust-auth.
- Security advisory: [GHSA-93hv-9p5j-f5xp](https://github.com/bymaxone/nest-auth/security/advisories/GHSA-93hv-9p5j-f5xp).

### Apply to a derived backend

- **`TokenManagerService.issueTokens` takes an optional `credentialProved` override.** A host that calls it directly
  and wants the session to count as a recent authentication passes `{ credentialProved: true }`; without it no
  recent-authentication mark is written. `AuthService.issueTokensForUserId` no longer writes one.

## [1.5.4] - 2026-11-14

A patch release for outages and browsers: a Redis outage answers `503 auth.service_unavailable` instead of
`500`, a background revalidation no longer signs a signed-in user out on a failure that says nothing about the
session, an option-fed timer cannot be given a delay it cannot honor, and the wire contract is at version 7.

### Fixed

- **A Redis outage answers `503 auth.service_unavailable`, not `500 auth.internal`.** With Redis paused or
  stopped, login, refresh, logout, `GET /me`, every guarded route, MFA, registration and the rate-limited
  routes answered `500` with a raw ioredis error in the log. Every Redis call of the library now goes through
  one wrapper: a command that times out, a closed or refused connection, a client that gave up its retries, and
  a server that replies it cannot serve (`READONLY`, `LOADING`, `MASTERDOWN`, `CLUSTERDOWN`, `TRYAGAIN`) raise
  an `AuthException` with the new code, the ioredis error as its `cause` and nothing of it in the body. Any
  other Redis reply error (`NOSCRIPT`, `WRONGTYPE`) stays a `500`. No `Retry-After` is sent.
- **A background revalidation no longer signs a signed-in user out on a failure that says nothing about the
  session.** `AuthProvider` kept `SET_ERROR` for every non-401 failure, so a `503`, a `500`, a `429` or a
  network error dropped the user to `unauthenticated`. Now only a final answer (a 4xx other than 429) does;
  the user and the state stay through the rest and the next tick tries again. The first check of a page load
  is unchanged.
- **An option-fed timer can no longer be given a delay a timer cannot honor.** `createAuthFetch({ timeout })`
  throws a `TypeError` at creation for a value that is not a number from `0` to `2147483647`
  (`NaN` and `Infinity` armed every request's abort timer at 1 ms), and `AuthProvider` reads a
  `revalidateInterval` outside that range as the 5-minute default (it was a revalidation request every
  millisecond).

### Changed

- **Wire contract version 7.** It adds `auth.service_unavailable` (503), pins that a password-reset request
  whose cooldown store cannot answer answers `503` after the timing floor, the same for every address, and
  pins that a `beforeWorkspaceCreate` hook that fails without refusing creates nothing and answers `500
auth.internal`. A new `serviceUnavailable` section lists where the 503 is answered, the rule for what the library
  absorbs, and which store failures count as an outage; the classifier's spec reads the outage part.
- `AuthException` takes an optional third argument `{ cause }`, kept on the exception and never serialized.
- `supertest` devDependency floor is `^7.3.1`, and the e2e suite binds its port-only listeners to
  `127.0.0.1`.
- The release workflow builds, verifies and packs once without a publish credential, and the publish job
  checks the tarball's digest and publishes exactly that file with provenance.

### Apply to a derived backend

- **A client that switched on `500` to detect an outage must read `503` and `error.code`
  `auth.service_unavailable`.** The status table in the README gains the `503` row. A host filter that renders
  `HttpException`s answers it with its own envelope; one that logs 5xx now logs the real reason through `cause`.
  `AuthExceptionFilter` writes no log line for it, so keep a Redis health check next to your readiness probe.
- **A password-reset request or resend whose cooldown store cannot answer answers `503` instead of `500`.** A failure
  after the account is known (storing the code) still answers `200`.
- **The OAuth callback redirects with `error=auth.service_unavailable`** when `oauth.errorRedirectUrl` is set and
  Redis is down, as it does for any other `AuthException`.
- **`createAuthFetch` throws at creation for an out-of-range `timeout`.** Pass a number of milliseconds from `0`
  (no timeout) to `2147483647`, or omit it.

## [1.5.3] - 2026-11-14

A patch release for workspaces, MFA and the proxy: the paging cursor is a codec the library now exports and
bounds, the owner role is bounded by length instead of a charset, the websocket guard holds a header credential
to the chain a request is held to, MFA state and its failure counters are keyed by the tenant only, the module
probes Redis at startup, a provider plugin's calls have a deadline, the Next.js proxy checks the backend's issuer,
audience and retired secrets, and the wire contract is at version 6.

### Apply to a derived backend

- **`workspaces.roles.ownerRole` is checked at startup.** It must be 1 to 32 code points of well-formed
  text with no control character, the rule an id follows, and its characters are free: `owner`,
  `org:admin`, `team lead` and `proprietário` all pass. The owner role is part of the key a
  `listSoleOwned` cursor is bound to, and only an empty name, one of more than 32 code points, or one with a control
  character or an unpaired surrogate, is refused, naming the option and the rule. Only the owner role is
  checked: the other roles of the hierarchy keep any name.
- **A workspace page cursor may now be up to 4096 characters, not 512.** The wire contract is at version 6:
  `requestFieldBounds.pageLimit.cursor` and the published `WorkspacePageQueryDto` schema say 4096, and the
  contract states the owner-role rule as a new `workspaceOwnerRole` section. During a rolling deploy an
  instance still on 1.5.2 or earlier answers `400` to a cursor longer than 512 characters that this
  release issued, which needs ids of about 105 characters or more (see Fixed), and only until every
  instance has been replaced.
- **A host adapter can drop its own cursor codec.** A cursor in the format the template's hand-written
  codec writes (base64url of the JSON of the query key and the position) keeps reading, which the spec
  pins with cursors that codec issued. Replace `keyOf`, `positionOf`, `encodeCursor`, `decodeCursor` and
  `readPosition` with `workspaceQueryKey`, `workspacePositionOf`, `encodeWorkspaceCursor`,
  `decodeWorkspaceCursor` and `readWorkspacePosition`, and delete the local copy and its spec.
  `workspaceQueryKey` is
  `JSON.stringify` of its parts, byte for byte, so a lock or map key built from it does not move.
  `encodeWorkspaceCursor` throws a `RangeError` for a position the decoder would read as none and for a
  cursor over 4096 characters (a key part over 128 code points), instead of issuing a cursor the next
  request could never follow. Every id you issue must be 1 to 128 code points of well-formed text with no
  control character.
- **`verifyAccessToken` with a `workspaceId` while workspaces are off now throws `AuthException` (validation),
  not a `TypeError`, and only after the token is verified: an invalid, expired or revoked token still gets
  `TOKEN_INVALID`.** The refusal names the field `workspaceId`, so a handler maps it to a `400` like any
  other refused input. A platform-plane token still throws a `TypeError`, which is a programming error.
- **The wire contract is at version 6: the two password re-proof counters are pinned.** `userSubjectDerivedKeys`
  gains `changePasswordFailureCounter` and `emailChangeFailureCounter` (`lf:` over `reauth:change-password:` or
  `reauth:email-change:` and the tenant-scoped user subject), and the new `reproofCounterVectors` section gives
  known answers for them, including an accented tenant, a tenant containing `:` and the pair a bare delimiter would
  merge, so a library that derived the counter from the bare user id would fail its own test instead of splitting a
  budget unnoticed. This library already derived both counters this way, so nothing changes at runtime here; the
  derivation moved into one function, `reproofCounterId`, that the two flows call. A backend that reads the contract
  must adopt version 6 and derive the same bytes.
- **MFA state and its failure counters are keyed by the tenant on the dashboard plane, and the tenant-less
  duplicates are gone.** Five keys also took a second, tenant-less form that two tenants' user `1` shared:
  the MFA transition lock (`mfalock:`), the TOTP replay marker (`tu:`), and the failure counters of the
  `challenge`, `disable` and `reauth` flows. With them, failures counted against user `1` of one tenant
  locked user `1` of another out of those flows with no credential, a success in one cleared the
  other's count, a transition in one answered `MFA_STATE_CONFLICT` in the other, and one tenant's TOTP
  code burnt the other's. A host whose user ids are unique across tenants (UUIDs) was never affected.
  Only the length-prefixed forms (`userSubject`) are read and written now, the ones the shared keyspace
  contract names. The tenant-less keys were the compatibility arm of a rolling deploy that the code
  already said could not be made safe, so drain old instances before new ones serve, as the keyspace
  contract requires; a lockout counted under a tenant-less key before the upgrade does not carry over.
- **A provider plugin's code exchange and profile fetch are bounded to 10 seconds together.** The
  callback awaited the plugin with no deadline, so a token or profile endpoint that accepted the
  connection and went silent held the request open with its state already consumed. Past the deadline
  the callback is answered `OAUTH_FAILED` and the plugin's pending request is abandoned, not cancelled,
  so a plugin should bound its own requests too. A plugin may set `timeoutMs` (a whole number from 1
  to 120000; anything else is read as 10000). The bundled Google plugin sets 20000, the sum of the 10
  seconds its two requests are each bounded at.
- **The Next.js proxy can hold a token to the backend's issuer, audience and retired secrets.** Set
  `jwtIssuer`, `jwtAudience` and `jwtPreviousSecrets` on `createAuthProxy` to the backend's
  `jwt.issuer`, `jwt.audience` and `jwt.previousSecrets`. With an issuer or audience set, a token
  without exactly that `iss`, or whose `aud` is not or does not contain that value, is not
  authenticated; with retired secrets set, a token signed under one is verified, as the backend still
  accepts it while a rotation drains. Unset, the proxy checks the signature and the expiry only, as
  before, so a backend that sets an issuer or audience today has a proxy that admits a token the
  backend refuses: set the three to match. `verifyJwtToken` takes the same values as an optional third
  argument, `VerifyJwtOptions`. The README and the JSDoc now say what the proxy is: a routing hint that
  cannot see revocation, an account's current status, the MFA state or a workspace membership, never the
  access decision for data or an action.

- **The module sends `PING` to your Redis client at bootstrap and refuses to start when it never answers.** It
  retries every 250 ms for up to 5 seconds, so a Redis still starting during a rolling deploy, or a client
  built with `lazyConnect` or `enableOfflineQueue: false` whose first command is rejected, passes once
  the connection is up. A refused connection, a wrong password or a silent Redis for the whole budget
  stops the application with `[BymaxAuthModule] Redis at <host>:<port> did not answer PING within 5000 ms`,
  naming only the host and port the client was built with, never a password, a URL or the error ioredis
  raised; a client that has ended fails at once. Before, a mis-pointed address started fine and failed
  on the first request. A host whose tests build the module with a client that has no `ping` fails with
  `BYMAX_AUTH_REDIS_CLIENT must be an ioredis client`; `ioredis-mock` answers it. A client with no
  `commandTimeout` is warned about at startup, and the README's Configuration section says what to set:
  with ioredis defaults an unreachable Redis holds each request until the client gives up, which reads
  as a hang, though every decision still fails closed.
- **`WsJwtGuard` holds a handshake `Authorization` header to the chain a request is held to.** It now
  verifies through `AuthTokenVerifierService`, so a token with a `jti` that is not a UUID, or with no
  `tenantId`, is refused at the guard, and two gates that were absent are on by default: the account's
  **current** status (a blocked or suspended account answers its `ACCOUNT_*` code) and the MFA policy (a
  token with `mfaEnabled` and no `mfaVerified` answers `MFA_REQUIRED`). A socket stayed open for as long
  as its client wished, and a token issued before MFA was enabled mid-session opened it without the second
  factor. `@SkipMfa()` on a gateway handler or class lifts the MFA gate, as it does on HTTP, for the
  handler that has to work while a factor is being set up; the status gate has no opt-out. The ticket path
  is unchanged: a ticket is minted from a session that already passed both. The constructor takes
  `AuthTokenVerifierService` and `Reflector` in place of `JwtService` and `AuthRevocationService`, so a
  host that subclasses or constructs the guard by hand must update the call; a host that applies it with
  `@UseGuards(WsJwtGuard)` needs nothing, because the module already exports the verifier.

### Added

- **`AUTH_SECRET_MIN_LENGTH`** (32), the floor the boot check applies to every secret option,
  exported so a host that generates secrets can size them from the same constant.
- **`assertWorkspaceId` and `WORKSPACE_ID_MAX_LENGTH`** (128 code points), the refusal the request edge
  applies to a workspace id, exported for a host that reads the id itself. It matches the cursor's rule for
  an id except that it does not refuse an unpaired surrogate.
- **Workspace cursor codec**, exported next to the membership port: `workspaceQueryKey`,
  `workspacePositionOf`, `readWorkspacePosition`, `encodeWorkspaceCursor`, `decodeWorkspaceCursor` and the
  constants `WORKSPACE_CURSOR_MAX_LENGTH`, `WORKSPACE_CURSOR_PART_MAX_LENGTH`,
  `WORKSPACE_OWNER_ROLE_MAX_LENGTH`, with `isWorkspaceOwnerRole` for the owner-role rule. Decoding implements the rule the
  port states of every cursor: one that is malformed, longer than the bound, not exactly the bytes the
  encoder writes, not a pair of two strings, issued for another query, or whose position is not an
  instant followed by a well-formed id of 1 to 128 code points without control characters reads as the
  first page and never widens the scope. A value that is not a string reads the same way. The scope always
  comes from the query the store builds, never from the cursor, and a cursor is a bookmark, not a
  signature: a well-formed position another instant names moves within the same scope and nowhere else.
  The cursor is readable by the client, so its key holds only what the caller already knows.

### Fixed

- **The library answered `400` to its own `nextCursor` on page 2** when the tenant, the member and the row
  id were each about 105 to 109 characters or more (the first length at which a cursor passes 512 is 109
  for `listForUser`, 108 for `listForWorkspace` and 105 for `listSoleOwned` with the role `owner`): the
  workspace page query refused a cursor over 512 characters, and a cursor for such ids is longer. The
  bound is now 4096, sized from the longest cursor that ids and tenants of 128 code points and an owner role of 32
  can produce (2306 characters), and the page query and the decoder share one constant.
- **A weak retired signing secret is reported under its own name.** A `jwt.previousSecrets` entry that is
  empty, shorter than 32 characters or too repetitive was refused with an error that named `jwt.secret`,
  so an operator fixed the current secret while the retired one stayed broken. The error now names
  `jwt.previousSecrets[<index>]`. The rules are unchanged.

## [1.5.2] - 2026-11-12

A patch release for workspaces: the bundled email provider can deliver a workspace invitation, and a
registration mode that could never create an account is refused at startup.

### Apply to a derived backend

- **`WorkspaceInviteData` gains a required field, `kind: 'member' | 'bootstrap'`.** The service sets it
  from the stored invitation: `'member'` joins a workspace that exists, `'bootstrap'` is a platform
  invitation to set up and own one that is created when the invitee accepts (its `workspaceName` names a
  workspace that does not exist yet, and its `inviterName` is a display name the platform chose, which may
  be empty). An implementer of `sendWorkspaceInvitation` that reads the object is unaffected; a test double
  or a caller that builds one must add the field.
- **`registration: 'invitation-only'` is refused at startup unless an invitation controller is mounted.**
  The workspace layer being on was taken for a way in, but with no invitation controller mounted no account
  could ever be created, and OAuth acceptance rides on the workspace invitation controller, so it is no way
  in on its own. The mode now needs `controllers.workspaceInvitations` with `workspaces.enabled`, or
  `controllers.invitations` with `invitations.enabled`, and the error names what each path lacks. A host
  that runs `invitation-only` with its own invitation flow and none of these controllers must mount one.

### Fixed

- **The bundled `DefaultAuthEmailProvider` implements `sendWorkspaceInvitation`.** The module refuses to
  boot with `controllers.workspaceInvitations` on unless the provider implements it, and the default
  provider did not, so a host that took the default could not enable workspace invitations at all. It
  renders the invitation like the tenant one: the inviter, the workspace, a token and its expiry,
  with sign-in or sign-up wording, the text the sender chose escaped, and the same credential flag and
  delivery-error policy as every other message; a bootstrap invitation is worded as an invitation to set up
  the workspace as its owner. Like the tenant invitation, it renders a **token**, not a link, because the
  provider has no base URL: override `messages.workspaceInvitation` to send a link. A test now derives, from
  the source, the methods a feature refuses to boot without and the optional methods of `IEmailProvider`,
  and checks the default provider implements each.

### Maintenance

Repository tooling; nothing changes for a host. The weekly cold mutation job now fails when a unit test did not run in the mutation run
(`inventory: enforce`), and the exempt list gains the one spec that executes no source and was missing,
`src/server/conformance-well-formed.spec.ts`. The sharded run of the 1.5.1 release commit finished Stryker
on all four shards with no surviving and no uncovered mutant in any shard's own report, over a plan that
puts each of the 272 files in exactly one shard. Its aggregate job stopped on a test id that carries an
unformatted `it.each` placeholder, a defect of the shared workflow that was reported there, and an
inventory of its four reports named the missing exempt entry.

## [1.5.1] - 2026-11-11

A patch release for workspaces: it adds the way to remove an account's memberships before the host deletes
the account, fixes a wrong-account list in a tab that hears a broadcast, makes the shared contract valid for
a strict parser, and measures the frontend bundle. **One required port method is added: read the first
note below.**

### Apply to a derived backend

- **`IMembershipRepository` gains a REQUIRED method, `removeAllForUser`: every implementer must add
  it.** It removes every membership of an account, in every membership status (active or suspended)
  and in every workspace status, in one transaction, persisting one `member.removed` audit row per
  removal, and answers the removed `{ workspaceId, role }` list. In the same transaction it applies the
  last-owner rule: when the account is the only active owner of a workspace that is not
  `pending_deletion` or `deleted`, it removes nothing, writes no audit row and answers `{ result:
'last_owner', workspaceIds }`. It is required, not optional, because `listForUser` lists only the
  active memberships of active workspaces, so a fallback built on it would silently leave the suspended
  memberships and the memberships in other workspaces behind. A host that does not enable workspaces
  implements nothing.
- **Call `MembershipService.removeAllForUser(tenantId, userId, actorUserId, context)` before you
  delete or anonymise a user.** The library never deletes a user, and until now the membership rows of
  a deleted user stayed behind: they still showed in `listForWorkspace`, a deleted owner still counted,
  and a workspace whose only owner was deleted was never seen as orphaned. The call refuses with `409 auth.last_owner` and
  `details.workspaces` (`{ id, name, status }`, at most 100; `{ id }` alone for one the repository found
  during the write) while the account is the only owner of an active or suspended workspace, so you can
  transfer ownership or schedule the workspace's deletion first. A workspace pending deletion does not block, because no one can finalize
  it before its grace period ends: the owner's membership there is removed, the workspace can no longer
  be restored, and your finalize job deletes it when the grace period ends. If a cache bump fails after
  the commit it throws `MembershipBumpFailedError` with `removed` and `failed`; repeating the call
  removes nothing, so drop the access of each `failed` entry with
  `WorkspaceAccessService.invalidateMembership`.
- **The shared wire contract is at version 4, and its bytes changed.** The new section
  `workspaceAccountRemoval` holds the rules and the blocking vectors, and the `workspaceScopedName`
  refusal vector for an unpaired surrogate now carries `unpairedSurrogateCodeUnits: [55296]` (one more
  final part, built from those UTF-16 code units) instead of a lone surrogate escape, which a parser
  that builds well-formed strings, `serde_json` among them, rejects, so the sibling library lost the
  whole file. Every string in `conformance/` is now held to well-formed Unicode by a test. The
  contract's sha256 is `1e4c38e1741c21e639e4099cd33ece9b04518cf69699fb39fd9d5b9d37352edd`; a copy kept
  by another library is refreshed from `conformance/wire-contract.json`, and a library that reads the
  vector builds the lone surrogate itself.
- **`AUTH_WORKSPACE_ROUTES` is exported from `./shared`,** as the README and the specification already
  said it was; before, it was reachable only as `AUTH_ROUTES.workspaces`.
- **A frontend that uses no workspace ships less.** `createAuthClient` imports its own route groups
  instead of the aggregate `AUTH_ROUTES`, which kept every route family, the 16 workspace routes among
  them, in the bundle. Measured with the same minified, tree-shaken minimal import: `createAuthClient`
  is **3.12 KiB** brotli, against 3.45 KiB in 1.5.0 and **3.57 KiB in 1.4.22**. The 1.5.0 note that
  said "from 3.82 to 3.45" was wrong about the starting point: 1.4.22 measures 3.57, so the 1.4.22 to
  1.5.0 change is 3.57 to 3.45, and `AuthProvider` plus `useSession` 1.26 to 1.13 KiB stands.

### Added

- **`MembershipService.removeAllForUser` and `MembershipBumpFailedError`,** described above, with the
  port method `IMembershipRepository.removeAllForUser` and its types (`RemoveAllMembershipsParams`,
  `RemoveAllMembershipsResult`, `RemovedMembership`, `AccountRemovalAudit`).
- **A "Deleting an account" section in the README** and §22.3a in the technical specification.

### Fixed

- **A tab whose session still named the previous account no longer shows the new account's workspaces
  after a broadcast.** After another tab changed the signed-in account, the tab reloaded the list with
  the browser's cookie, which already belonged to the new account, and showed it under the old
  identity until the session revalidated. A broadcast now revalidates the session first and reloads the
  list only when the account is unchanged; when it changed, the account change loads the new account's
  list. A signed-out tab still makes no request. A revalidation that fails with an error other than an
  expired session ends the tab's session view, as every revalidation of the auth provider already does.
- **The shared contract can be read by a strict parser:** see the contract note above.
- **The README states where a workspace invitation token travels:** in a POST body on the API routes;
  the one use of a query string is the OAuth sign-in start, `GET /oauth/:provider?workspaceInvitation=`,
  which stores only the token's sha256 and answers with `Referrer-Policy: no-referrer`.

### Maintenance

Repository tooling; nothing changes for a host. The weekly cold mutation job runs as four shards of two
workers each on the shared sharded workflow, after a run at four workers lost its runner twice; the
size budgets of the two auth surfaces are tightened to the measured size plus about 5% (client 3.3 KiB,
react 1.2 KiB) and the react workspace surface and entry are 2.5 and 3.6 KiB.

## [1.5.0] - 2026-11-11

**Workspaces.** One identity can now hold a role in each of many workspaces inside a tenant,
and switch between them without signing in again. The feature is **off by default**: a host that
does not set `workspaces.enabled` registers nothing new and is asked for nothing. This is a minor
release that carries a large additive surface and a few behaviour changes, each listed below with
what to do about it.

### Apply to a derived backend

- **Workspaces are opt-in; nothing changes until you enable them.** To use them, set
  `workspaces: { enabled: true, roles: { hierarchy, ownerRole } }`, provide the two repositories
  (`BYMAX_AUTH_WORKSPACE_REPOSITORY` and `BYMAX_AUTH_MEMBERSHIP_REPOSITORY`, implementing
  `IWorkspaceRepository` and `IMembershipRepository`), and turn on `controllers.workspaces`
  (and `controllers.workspaceInvitations`, which also needs an email provider that implements the new
  optional `sendWorkspaceInvitation`). The module refuses to start with a flag on and a piece
  missing. The README has a Workspaces section and the technical specification has §5.6 and §22.
- **The shared Redis contract is now at version 3.** The new key prefixes are `wsv`, `wmv`, `wm`
  (membership cache and its version counters), `winv`, `winvidx`, `winvset`, `winvrl` (invitations,
  their per-address index, the pending set and the per-inviter rate) and `wad`, `wads` (the
  `access.denied` window and its suppressed count), each specified in
  `conformance/wire-contract.json`. The contract's sha256 changes with it, so a copy
  kept by another library is refreshed from that file.
- **`access.denied` now fires, only when workspaces are enabled.** A refused workspace access on a
  route, in stream verification or on a socket message reaches `onWorkspaceEvent`, bounded per account
  by `workspaces.accessDeniedEvents` (default 10 events per 60 s; the denials past the bound are
  counted and the count is carried on the next event as `suppressedCount`). The event carries the
  public `code`, a host-only `reason` (`not_member`, `pending_deletion` or `insufficient_role`) and
  the `surface`. The access decision is never affected by the bound.
- **A host hook that throws synchronously no longer fails a completed flow.** `afterRegister`,
  `afterLogin`, `afterEmailVerified`, `afterMfaEnabled`, `afterMfaDisabled`,
  `afterMfaRecoveryCodesRegenerated`, `afterPasswordReset`, `onNewSession` and `onSessionEvicted`
  now run detached, so a hook that throws after `register`, `login`, the password-less token path,
  `verifyEmail`, an MFA enable or disable, a recovery-code regeneration or a password reset leaves the
  flow's result alone. A throwing `onSessionEvicted` no longer fails `createSession`, and a throwing
  `onNewSession` is logged as `onNewSession hook threw` rather than as a failed `findById`. The three
  MFA hooks now log a failure, a rejection included, where they used to swallow it with no trace. A host that relied on a throwing one of these hooks to abort a flow can no longer do so.
- **Accepting a workspace invitation through OAuth does not complete it for an account with a second
  factor.** The callback answers the MFA challenge as for any OAuth sign-in, the invitation stays
  pending and unspent, and it is not resumed after the challenge. The signed-in caller accepts it with
  `POST /workspaces/invitations/accept` and the same token, so a host whose members use MFA should
  send the token again from its accept page after sign-in. Binding the invitation to the MFA temp
  token is not part of this release.
- **`registration: 'invitation-only'` is enforced.** It was refused at startup; it now closes
  `POST /register` with `403 auth.registration_closed`, and does the same to the OAuth `create` action
  unless the flow carries a vetted invitation. Startup refuses the mode only when workspaces and tenant
  invitations are both disabled.
- **The frontend entries are tree-shakeable, and the workspace pieces are separate.** A bundler now
  drops what a frontend does not import from `./shared`, `./client`, `./react` and `./nextjs`
  (previously every import shipped the whole entry). Measured with a minified, tree-shaken minimal
  import: `createAuthClient` went from 3.82 to 3.45 KiB brotli and `AuthProvider` plus `useSession`
  from 1.26 to 1.13 KiB. `createWorkspaceClient`, `<WorkspaceProvider>` and `useWorkspaces()` add to a
  bundle only when imported (+0.64 and +1.24 KiB over those two). No API change to what existed.
- **Length bounds on user text now count Unicode code points everywhere, as the validation pipe
  already did.** The service-side checks counted UTF-16 units, so an emoji counted twice. Four
  checks changed: the workspace name, the workspace id, the API key label, and the password floor
  (`password.minLength`, default 15). Only the password floor can newly refuse an existing
  caller: a password made of characters outside the Basic Multilingual Plane that met the floor by
  units can now be refused, **when it is set or changed** (registration, reset, change, invitation
  acceptance). Existing hashes and logins are unaffected, because the floor is never applied at
  login. A workspace name of exactly its bound in emoji, which the pipe accepted and the service
  refused, is now accepted. Tokens, one-time codes and the other checks that never hold user text
  keep counting units.

### Added

- **The workspace layer.** The ports a host implements, `IWorkspaceRepository` and
  `IMembershipRepository`, name the whole key (tenant, workspace and member) on every method, and every
  mutating method persists its audit event in the same transaction as the change. `createWithOwner`
  receives the effective `workspaces.maxWorkspacesPerUser` and answers `limit_reached` (a host that
  needs an exact cap enforces it inside the create transaction), and the membership port has
  `countOwned` and `listSoleOwned`. The `workspaces` option group (`enabled`, `roles`, `permissions`,
  `allowCreate`, `maxWorkspacesPerUser`, `invitationTtlSeconds`, `maxPendingInvitationsPerWorkspace`,
  `membershipCacheTtlSeconds`, `deletionGraceDays`, `accessDeniedEvents`, `resolveRequestWorkspace`,
  `resolveWsWorkspace`) is validated at startup, and so is the `registration` mode.
- **Workspace error codes and the membership cache.** Nine codes (`auth.workspace_required`,
  `workspace_not_found`, `insufficient_workspace_role`, `last_owner`, `already_member`,
  `invitation_email_mismatch`, `registration_closed`, `workspace_limit_reached`,
  `workspace_pending_deletion`) in the server and shared catalogs. `WorkspaceAccessService` resolves an
  active membership of an active workspace through a versioned Redis cache backed by the repositories;
  a failed or unreachable Redis falls back to the repositories and never fails a request.
- **`WorkspaceGuard`, `@WorkspaceRoles(...)`, `@WorkspacePermission(...)`, `@AllowPendingWorkspace()`
  and `@CurrentWorkspace()`.** A route authorizes in the workspace it names (a path parameter or the
  host's resolver, never a body, query or header). A missing workspace, a non-member and an inactive
  workspace answer an identical `404 auth.workspace_not_found`; a route that declares no roles is refused
  `403`. A workspace pending deletion is reported to its owner only (`409
auth.workspace_pending_deletion`); everyone else gets the not-found. Mount the guard after
  `JwtAuthGuard` and `UserStatusGuard`.
- **Workspace and membership services, and two hooks.** `WorkspaceService` (create, rename, schedule
  deletion, restore, finalize deletion, switch), `MembershipService` (list, change role, remove,
  leave, transfer ownership) and `WorkspaceEventsService`; `IAuthHooks.beforeWorkspaceCreate` (a refusal
  is `403 auth.forbidden` with the reason) and `onWorkspaceEvent` (detached and best-effort; a throwing
  hook never fails an operation, and the event is never logged). `finalizeDeletion` is for the host's
  own job: the library does not schedule it.
- **The workspace routes, behind `controllers.workspaces: true`.** `GET /workspaces` and `POST
/workspaces`, `GET /workspaces/:workspaceId/access`, `POST .../switch`, `GET .../members`
  (cursor-paginated where listing), `PATCH /workspaces/:workspaceId`, `POST .../schedule-deletion`
  (the password is re-proved), `POST .../restore`, `PATCH` and `DELETE .../members/:userId`, `POST
.../leave` and `POST .../transfer-ownership` (the owner, re-proved). A caller who may not act is
  refused before a password is checked or a lockout attempt is spent. The last owner cannot leave, be
  removed or demote themselves (`409 auth.last_owner`). A switch records the caller's last active
  workspace and changes no token.
- **Workspace invitations.** With `controllers.workspaceInvitations: true` the library serves `POST /workspaces/:workspaceId/invitations` (invite), `GET` on the same path (list), `.../invitations/resend`, `.../invitations/revoke` and the public `POST /workspaces/invitations/preview`. The flag requires `workspaces.enabled`, both workspace repositories and an email provider that implements the new optional `sendWorkspaceInvitation`; the module refuses to start without the method. A token is 32 random bytes and only its digest is stored, so a resend mints a new one and retires the old. A member who is not the owner invites only to a role strictly below their own. An address has one live invitation per workspace; inviting it again is a resend, held to a 60-second cooldown and five resends. One member issues at most 20 invitations an hour, and a workspace holds at most `workspaces.maxPendingInvitationsPerWorkspace` pending ones. The preview answers every token it cannot honour with the same `auth.invalid_invitation_token`. The Redis keyspace gains the prefixes `winv`, `winvidx`, `winvset` and `winvrl`, specified in the wire contract with test vectors.

- **Accepting a workspace invitation.** `POST /workspaces/invitations/accept` takes the signed-in account the invitation names, and `POST /workspaces/invitations/accept-signup` creates the account it was addressed to and signs it in. Both answer `workspaceId` and the `role` the caller actually holds. Everything that can be decided without spending the token is decided first, the membership is written next, and the token is spent only after that; an address that is not the invited one answers `auth.invitation_email_mismatch` and an unverified one `auth.email_not_verified`, each leaving the token usable. The stored record is now a union with a required `kind`: `member`, or `bootstrap` for an invitation the platform issues, through the new `WorkspaceInvitationService.inviteAsPlatform`, for the invitee to own a workspace that is created when they accept (`revokeAsPlatform` withdraws it). The preview answer is a union on the same `kind`, and a bootstrap one has no `inviterName`.

- **Accepting a workspace invitation through Google.** `GET /oauth/google?workspaceInvitation=<token>`
  vets the invitation against the verified provider profile before the host's `onOAuthLogin` hook runs
  (an account with a second factor gets the MFA challenge; see the note above).
- **Workspaces on sockets, streams and queued jobs.** `workspaceScopedName` and
  `decodeWorkspaceScopedName` are an injective encoding for rooms, cache keys and storage prefixes (a
  C0 control, DEL or an unpaired surrogate in a part is a `TypeError`).
  `AuthTokenVerifierService.verifyAccessToken(token, { plane: 'dashboard', workspace: { workspaceId,
roles, allowPending } })` returns the caller's membership; `WsWorkspaceGuard` (with
  `workspaces.resolveWsWorkspace`) guards a gateway handler per message; and
  `WorkspaceAccessService.assertStillAuthorized`, `stampJobContext` and `WorkspaceJobContext` serve
  queued jobs, whose check reads the account, the workspace and the membership live and costs three
  repository reads. The server size budget is 169 KiB.
- **The browser half of workspaces.** `./shared`: the workspace types, which mirror the views the
  server answers with key for key and type for type, and `fillRoute` / `pathSegment`, which build
  request paths from caller-supplied values and refuse `.`, `..` and empty values (use them for
  `sessions/:id` and `oauth/:provider` as well). `./client`: `createWorkspaceClient`, 19 typed workspace
  calls (workspaces, members, ownership, invitations), separate from `createAuthClient`. `./react`:
  `<WorkspaceProvider>` and `useWorkspaces()` with `onWorkspaceChanged`, `onWorkspaceAccessLost`, a role
  hint and a cross-tab list sync; the provider stores the list, the chosen workspace and the last
  active one with the account they were read for, and reads them only for that account.
  `./nextjs`: `createWorkspaceAccessReader` for server components; `createAuthProxy` accepts
  `lastWorkspaceCookie` and passes `getDefaultDashboard(role, { lastActiveWorkspaceId })`, and an inbound
  `x-workspace-id` is stripped.
- **`conformance/openapi-operation-security.json`**, the per-operation security table, generated by
  `pnpm gen:openapi-security` and checked on every test run. It is data for the sibling library's own
  check, not behaviour; the wire contract and the OpenAPI request schemas cover the new routes.
- **Documentation:** the README and the technical specification describe workspaces, including the
  decided limitation above.

### Changed

- **A validation error no longer repeats an unknown request property it cannot safely name, on every route.** The pipe every controller mounts answered a body with an unknown key by naming the key in `details[].field` and in the message, so a 1000-character key made the answer as long as the key, and a key holding a control character put that character in the answer. An unknown key over 128 code points, holding a control character, or empty is now reported once under the field `body`, however many there are; a short key is still named, and every other failure is still reported by its own name. The status, the code (`auth.validation`) and the top-level message are unchanged. **Apply to a derived backend:** a client that read the name of such a key from `details[].field` now reads `body`; the contract's `errorEnvelope` row states the rule.

- **The `shared` subpath bundle budget goes from 4.75 KiB to 5 KiB brotli.** The two accept routes' names no longer fit under the old limit. It is checked in `scripts/check-size.mjs` and affects no consumer.

- **A password reset with no usable proof is refused as an invalid token before its password is judged.** `POST password/reset-password` now classifies the proof first, without spending it: more than one proof, none, or one the configured `passwordReset.method` does not accept answers `auth.password_reset_token_invalid` whatever the new password is. Before, such a request with a password under the policy floor answered `auth.validation`. The password is then judged, and the proof is spent last, as before, so a refused password still does not burn a single-use proof. A caller who holds no usable proof can no longer reach the password policy, and with it the breach screen, which is an outbound query when the host wires the bundled HIBP provider.

- **The server bundle budget is 169 KiB brotli.** It is checked in `scripts/check-size.mjs` and
  affects no consumer; the frontend entries and the consumer surfaces have budgets of their own there.

### Fixed

- **A refresh cookie over 2048 characters is refused with `400 auth.validation`.** The body value
  already was; the cookie is now held to the same bound on the routes that read the refresh token,
  in `cookie` and `both` delivery. The error names the field `refreshToken` and nothing is looked
  up. Logout is the exception: it reads such a cookie as no token, answers 204 and clears the auth
  cookies, so a browser holding one can sign out of it. No token this library mints is longer than
  the bound, so only a forged or corrupted cookie is affected. An empty cookie is still treated as
  no token.

- **A synchronous throw from `afterInvitationAccepted` no longer turns a completed signup into a server
  error.**

### Maintenance

Repository tooling and dependencies; nothing changes for a host. The 50-line limit on functions and
test bodies is gated against a shrink-only baseline (`pnpm check:function-length`), whose keys are
structured values; new double assertions through `unknown` are gated against a baseline; the API-key
option group moved out of the two largest option files; the contract-parity workflow compares the
request schemas and the operation security table with rust-auth, each under its own tracking issue;
`minimatch` (GHSA-g3hv-75wg-m249) is resolved for the development tooling, with `glob` 10 mapped to 13; a platform-MFA e2e no longer depends on the wall-clock TOTP
window; a snapshot pins every `description` and `summary` the OpenAPI fragment publishes (the invite and preview descriptions were the only unpinned ones); the mutation inventory has an exempt list of the specs that execute no source; development and CI dependency bumps.

## [1.4.22] - 2026-11-08

### Apply to a derived backend

- **`MfaService` is built from different collaborators.** Its constructor now takes
  `MfaRecordService`, `MfaChallengeService`, `MfaManagementService`, `MfaFlowLockoutService` and
  `ReauthenticationService`, and no longer takes `BruteForceService` or `PasswordService`.
  `BymaxAuthModule` registers the new providers, and a class listed in `extraProviders` is resolved inside that module, so a host that
  wires `MfaService` through the module changes nothing. Only code that calls `new MfaService(...)`
  itself, such as a hand-built test double, must pass the new arguments.

### Fixed

- **MFA log lines read `[MfaService]` again.** 1.4.21 moved the re-authentication and record-transition
  code out of `MfaService`, and the log lines of those services began to carry their
  own class names as the logger context, so a log filter or alert keyed on the `MfaService`
  context stopped matching them. They log under `MfaService` again, as they did before 1.4.21. The
  1.4.21 note that log output was unchanged held for the message text and level only. No message
  text or level has changed in either release.

### Changed

- **`MfaService` moves its challenge and its enrolment-management code to internal services.**
  `challenge` and `challengePlatformOnly`, and `disable`, `resetMfa` and
  `regenerateRecoveryCodes`, now run in internal services that `MfaService` calls. The public
  methods keep their signatures and defaults, and behaviour, error codes, Redis keys and log text
  are unchanged. None of the moved code was part of the public API.

## [1.4.21] - 2026-11-08

### Apply to a derived backend

- **Add `limitExpiry` to your `IApiKeyRepository` (optional, recommended).** Rotating a key with an
  overlap read its expiry and then wrote the earlier of that and the end of the overlap with
  `setExpiry`. Two rotations of one key could interleave, so that a delayed one with a longer
  overlap overwrote the shorter deadline another had just set, and the old key kept verifying past
  the shortest overlap anyone asked for. Implement
  `limitExpiry(id, at): Promise<boolean>` as one atomic minimum, for example
  `UPDATE api_keys SET expires_at = LEAST(COALESCE(expires_at, :at), :at) WHERE id = :id`, and
  return `false` only when the key does not exist. Rotation then calls it and no longer computes the
  minimum itself. A repository without it keeps the old read-then-write behaviour, which has the gap:
  serialize rotation per key there.

### Fixed

- **Concurrent rotations of one API key no longer lengthen the old key's life.** With a repository
  that implements the new optional `limitExpiry`, rotation lowers the old key's expiry atomically
  instead of overwriting it with a value computed from an earlier read. See the note above.

### Added

- **`ReauthenticationService` is exported.** It re-proves the account password before a sensitive
  change, counted against the same `reauth` lockout `MfaService` uses, or for an account with no
  password requires a recent real sign-in. A host can guard its own destructive routes with it. It
  is provided by `BymaxAuthModule` whether or not MFA is configured.

### Changed

- **`MfaService` moves its re-authentication, flow lockout, record-transition and plane-tenant
  code to internal modules.** Behaviour, error codes, Redis keys and log text are unchanged, and
  none of the moved members was part of the public API.

## [1.4.20] - 2026-11-07

### Apply to a derived backend

- **`SelfOrAdminGuard` no longer admits a request addressed to another tenant.** It decided by the
  caller's id and role alone, so a token for tenant `t1` and user `u1` was admitted on
  `/tenants/t2/users/u1`, and the `admin` role, which is held inside one tenant, was admitted on any
  tenant's users; the guard's documentation left the tenant check to the controller. When the route
  captures the tenant as `tenantId`, `tenant_id` or `tenant`, every capture present must now equal
  the token's `tenantId`, otherwise the guard answers `INSUFFICIENT_ROLE` (`403`) before it looks at
  the id or the role. Captures that disagree with one another, are empty, or are arrays are refused,
  and so is a token with no tenant. A route that captures no tenant is not tenant-checked, and
  the controller or service must still enforce the tenant there. A host that relied on the guard
  to admit an admin across tenants on such a route now gets a `403`. The `userId` or `id` capture
  must now be one non-empty path segment: an empty value or one carrying a slash (a decoded `%2F`)
  is refused with `INSUFFICIENT_ROLE` for an admin as well, and so is an owner whose own id contains a
  slash, who could reach their own resource through a `%2F` before. A route that names the tenant any
  other way, or sits on a router mounted without `mergeParams`, is not tenant-checked either.

### Fixed

- **A cross-tenant request is no longer admitted by `SelfOrAdminGuard`.** See the note above.

### Changed

- **`MfaService` moves private methods to internal modules.** They moved out of the class as plain
  functions; behaviour, error codes and log text are unchanged, and none of them was part of the
  public API.

### Documentation

- **The shared contract states when the password-reset cooldown is released.**
  `responseBodies.passwordResetRequest.failures.cooldown` said "released on any failure"; it now says
  the cooldown is released when the request itself observes the failure (the account lookup, the
  code or token store, or a send awaited inside the request), and that a send which fails after the
  response has left never releases it. No behaviour changes. The contract's sha256 changes with it, so a copy kept elsewhere is refreshed
  from `conformance/wire-contract.json`.
- **Correction to the 1.4.19 notes on the resend cooldown.** The 1.4.19 entry for the password-reset
  `500` split says the cooldown a request took "is released on any failure". That is wrong for a
  send that fails after the response has left (a detached send): it keeps the cooldown, as the code
  and its documentation state. The cooldown is released only for a failure the request
  itself observes. The 1.4.19 text stands as published; this line supersedes it.

## [1.4.19] - 2026-11-07

### Apply to a derived backend

- **A logout whose retry marker cannot be removed no longer announces itself twice or never.** When
  the owner comes from the stored session and the store refuses to remove a leftover `lp:` or
  `plp:` marker, the logout reads the marker again. With no marker left it completes and announces;
  with the marker still there it answers `500` `auth.internal` and announces nothing, because the
  session is already gone and the retry claims the marker and announces once; when that read is
  refused too, the owner is recorded again, best effort, and the logout answers `500`. When the
  owner comes from the marker and the store refuses the claim, the logout answers `500` and
  announces nothing: answering success would keep the client from retrying, so nothing would ever
  announce it. A client that retries a `5xx` logout needs no change; a monitor can see these `500`s
  during a Redis fault. The delivery guarantee in the shared contract is unchanged.
  `settlePendingLogout` takes the owner and the marker lifetime as two more parameters; it is not
  exported from the package.
- **A password-reset request that cannot be served answers `500` instead of a silent `200` when
  the failure is the same for every address.** `POST /password/forgot-password` and
  `POST /password/resend-otp` used to acknowledge `200` whatever failed. A failure before the
  account is known, the resend-cooldown store or the account lookup, now answers `500`
  `auth.internal` after the usual floor, because it tells the caller nothing about the
  address. A failure after the account is known, issuing or storing the code, is logged and still
  answers `200`, because it happens only for a registered address. The resend cooldown a request
  took is released on any failure, so the retry a `500` invites is not refused for the rest of the cooldown window. A
  cooldown hit takes the same floor as every other exit. A client or monitor that treated these
  routes as always `200` sees `500` during a Redis or repository outage. The contract's
  `responseBodies.passwordResetRequest` gains a `failures` note stating the rule. Private `answerResetRequest` appears in the `PasswordResetService` declarations.
- **The Next.js logout handler keeps the cookies when the upstream logout did not complete.**
  `createLogoutHandler` clears the three auth cookies only once the upstream has given a final
  answer below `500` other than `429` (a `2xx`, or a `4xx` such as an expired or already-revoked
  session). When the upstream answers `5xx`, the handler answers that status and touches no cookie; a `429` from the
  throttled logout route, answered before anything is revoked, is handled the same way and passes
  on the upstream `Retry-After`; when the upstream is unreachable or the request fails, it answers
  `502` and touches no cookie. In `'redirect'` mode none of these redirects. The cookies are the client's only handle for retrying the same logout, and the
  upstream endpoint is idempotent, so the retry completes it. A caller that treated the handler's
  answer as always successful sees a `5xx`, `502` or `429` it did not see before; `AuthClient.logout()`
  rejects on it, as it does for any non-2xx. Cross-site and non-`POST` requests are answered as
  before.
- **The React `logout()` keeps the authenticated state when the server logout did not
  complete.** `AuthProvider` clears the session state after a successful logout and after a final
  answer, an `AuthClientError` with a status below `500` and not `429`, and rethrows in the second
  case. After a `5xx` (`502` included), a `429` or a failure with no answer at all, such as a
  network failure, the state stays `authenticated` with the same user and the error is rethrown, because the session may be
  alive and the UI must not read signed-out. A consumer that relied on the state being cleared
  whenever `logout()` rejected now finds it still `authenticated` after such a rejection and
  should offer a retry; repeating the call is safe because the server logout is idempotent. A
  session probe already in flight is applied after a failed logout, not discarded. The rule is
  written in the `logout` documentation on `AuthContextValue`, which also says which statuses the
  hook can see behind the proxy route. The error is recognized by its `name` and an integer `status` of at least 100,
  not by `instanceof`, so a second copy of the error class decides the same way; the check that
  fires `onSessionExpired` on a `401` uses the same recognition, so an application that loads the
  client and the provider through different module formats of the package no longer misses it.
  No contract change.

### Fixed

- **A password-reset request no longer hides an outage behind `200`.** See the note above.
- **A logout no longer announces itself twice, or never, when its marker cannot be removed.** See
  the note above.
- **A failed logout through the Next.js proxy no longer looks successful.** See the note above.
- **A failed logout no longer shows the UI as signed out while the session is alive.** See the
  note above.

### Documentation

- **A password-reset lookup slower than the resend cooldown can remove a later request's
  cooldown.** The flows release the cooldown by key when the lookup throws, so a lookup that
  fails after more than the cooldown (60 seconds) releases a key that may by then belong to a
  later request. Keep `findByEmail` well under the cooldown; the library does not guard against it.
- **A host `updateMfa` that outlasts the MFA transition lock can reorder MFA writes.** The lock
  expires on its own after `MFA_TRANSITION_LOCK_TTL_SECONDS` (10 seconds), a write still running then is
  overtaken and lands after the next change, and the interface has no compare-and-set for the
  library to use. Keep `updateMfa` well under the lock's lifetime; a guard of your own inside it narrows the window only for a stall after its own read, because the library passes the new values and not the ones it read.

## [1.4.18] - 2026-11-07

### Apply to a derived backend

- **A request body declared compressed is now refused with `415 auth.validation`, whatever the
  host's body parser does.** Express's default parser decompresses `gzip`, `deflate` and `br`
  before a handler runs, so these requests used to be accepted; rust-auth refuses them. The
  library now answers `415` "Unsupported media type" in the library envelope for any
  `Content-Encoding` other than `identity` on its JSON-body routes, before the handler. Refresh,
  logout, revoke-all and the WebSocket ticket request are unchecked; the MFA setup routes, which
  accept an empty body, refuse it only when a body is present; `GET`, `HEAD`, `OPTIONS` and
  `DELETE` requests are never checked. The route-by-route scope is the new `requestEncoding`
  section of `conformance/wire-contract.json`, and a test fails when a controller route is added
  without a decision. A client that compresses its request bodies must send them uncompressed;
  browsers and `fetch` do not compress them. A host that also sets `inflate: false` on its JSON
  parser refuses earlier, with the same `415` through `AuthExceptionFilter`.
- **A body that claims to be compressed and is not now answers `400 auth.validation`
  `Malformed request`, not `500`.** The body parser raises that failure as a plain 400 with no
  `type`, so `AuthExceptionFilter` now answers a 400 error of that shape that arrived before any
  route matched with the fixed message. The `transportErrors` section lists the row.
- **New public API:** `RequestEncodingGuard`, applied at class level to every library controller
  and available for a host's own controllers; the `@RequestEncoding('unchecked' | 'when-body')`
  decorator and its `RequestEncodingPolicy` type, which set a route's policy (a route with none is
  strict). `content-encoding`, `content-length` and `transfer-encoding` join the headers the library reads,
  so `apiKeys.header` can no longer name them.
- **A logout that needed a retry now fires `afterLogout` (and `afterPlatformLogout`) once, on the
  retry that completes it.** A logout attempts every revocation write and answers `5xx` when one
  failed, and the attempt had already deleted the refresh session, so the retry found no record to
  say whose logout it was and the hook never fired for it. An attempt that fails a write while it
  still has the session's owner now leaves a short-lived marker, `lp:{sha256(refreshToken)}` on the
  dashboard plane and `plp:{...}` on the platform plane, holding the owner and tenant from the
  session record; it lives for the access-token lifetime and never less than 300 seconds. A retry
  that finds no session reads the owner from the marker, and when it completes with no failure it
  removes the marker and fires the hook only if that removal removed it, so sequential retries
  announce once and a repeat announces nothing; attempts of one logout that run concurrently are
  at-least-once. The owner is never taken from an access
  token's claims. A marker that cannot be written leaves the retry silent, as before, and a marker
  that cannot be removed never fails a completed logout. HTTP statuses, bodies and cookies are
  unchanged. The shared contract gains the two key prefixes and a `logoutPending` record row. A
  consumer whose hook assumed a logout is announced only by the call that found the session now
  also receives it from the completing retry. Private `blacklistWrites` (both services) and
  `revokeSessionMetadata` (`AuthService`) appear in the declarations.
- **A late MFA re-encryption can no longer overwrite a `disable` or a re-enrolment.** This applies
  only to a deployment that has configured `mfa.previousEncryptionKeys` and still holds secrets
  stored under a retired key: the first successful challenge on such an account re-encrypts the
  secret under the current key, and that write replaces the whole MFA record. If the user disabled
  MFA, or re-enrolled with a new secret and recovery codes, while that write was in flight, it could
  restore the removed factor or the replaced secret and recovery digests. The re-encryption is now
  one of the serialized MFA transitions and writes only when the stored secret still decrypts to
  the secret the challenge opened, and the recovery-code challenge makes the same check before it
  writes back the list without the used code. A sibling challenge that only re-encrypted the same secret does not count as a
  change. Accounts already past the migration, and deployments with no retired key, are not
  affected; draining the retired keys closes the exposure. When another transition holds the lock
  the migration is skipped and retried by the next challenge. No contract change. Private
  `holdsSecret` appears in the `MfaService` declarations, and the private `reencryptSecret` loses
  its recovery-codes parameter.

### Fixed

- **Compressed request bodies are refused the way rust-auth refuses them, and a corrupt one no
  longer answers `500`.** See the note above.
- **A logout completed by a retry no longer goes unannounced.** See the note above.
- **The MFA re-encryption under the current key no longer overwrites a concurrent `disable` or
  re-enrolment.** See the note above.

## [1.4.17] - 2026-11-07

### Apply to a derived backend

- **`AuthExceptionFilter` now answers a request the HTTP layer refused with a client-error
  envelope, not `auth.internal`.** Applies only where the filter is registered, and only on
  Express (the filter writes through Express's `Response`; nothing here is defined for Fastify).
  A malformed JSON body, a bare JSON string or number, a form body nested past the parser's
  depth limit, and a path that cannot be decoded now answer `400 auth.validation` with the fixed
  message `Malformed request`; the parser's own text, which could quote the start of the body, is
  no longer in the response. An oversized body answers `413` and an unsupported charset or
  content-encoding `415`, both `auth.validation`, where they answered `500 auth.internal`. A client that branched on `auth.internal` for these must branch on
  `auth.validation` and the status. The 400 is recognised by having been raised before any route
  matched (`req.route` unset), so a `BadRequestException` thrown by the application's own
  middleware that runs before routing is answered the same generic way; one thrown from a
  handler, guard, pipe or service keeps its message and `auth.internal`. The new `transportErrors`
  section of `conformance/wire-contract.json` lists the rows; `errorCatalog.statuses` still holds
  one status per code. No public member is added or changed.
- **A production deployment can no longer start with `secureCookies: false`.** `environment` is
  `'production'` when unset, so a configuration that sets `secureCookies: false` without declaring
  `environment: 'development'` or `'test'` now throws at startup, after the `SameSite=None` check,
  with a message that contains "secureCookies is false but environment is 'production' (the default
  when unset)." Remove the option, set it to `true`, or declare the environment. A session cookie
  without `Secure` travels over plain HTTP, and a TLS-terminating proxy still serves HTTPS to the
  browser. Omitting `secureCookies` and setting it to `true` are unchanged. No public member is
  added or changed.
- **A refresh token that rotated a moment ago now stands for the session that replaced it, on
  `POST /password/change` and `POST /sessions/revoke-all`.** A refresh of the caller's own session
  that landed while the request was being handled turned the token it carried into a rotation
  predecessor, and both routes answered `404 auth.session_not_found`; a password change left the
  password unchanged. A presented token now counts when it is a live session or when its grace
  pointer (`rp:{hash}`) names a live successor, and that successor is the session kept. It is one
  hop, the pointer is read and never consumed or extended, and a token past the grace window is
  still refused with `404`. The current password still gates the change. When the session to keep
  cannot be resolved after the new password is written, every session still ends, as before; a
  session that rotated while the new password was being hashed is no longer among them, since it
  is the caller's device and now survives. `SessionService` gains a public
  `resolveLiveSession(params)` returning the hash to keep, `assertLiveSession` takes
  `params: LiveSessionParams`, and private `isLiveMember`, `resolveLiveMember` and `graceSuccessor`
  replace the private `requireLiveMember`. In `PasswordResetService` the private `requireLiveCurrentSession` becomes
  `resolveCurrentSession`, and `endOtherSessions` now takes the hash to keep.
- **A login no longer evicts a session when the store fails to read a session record.** The
  session limit ranks sessions by the creation time in each one's detail record; a read the store
  failed was ranked as the oldest, so a transient Redis fault could end a live, newest device. Now
  no session is evicted by that login, one error is logged without any key or hash, and the limit
  is checked again by the next login. An absent or unparseable detail record is not a fault and
  still ranks as the oldest. While such reads fail no login evicts, so the limit is unenforced.
  A private `readCreatedAt` appears in the `SessionService` declarations.

### Fixed

- **Requests refused by the body parser no longer answer `500` or echo the body.** See the note
  above.
- **A password change or revoke-all no longer fails when the caller refreshes the session
  concurrently.** See the note above.
- **A store fault while ranking sessions no longer evicts a live session.** See the note above.
- **`secureCookies: false` in a production deployment is refused at startup.** See the note above.

## [1.4.16] - 2026-11-06

### Apply to a derived backend

- **`GET /sessions` now fails when the store cannot read one of the caller's session records.** A
  listing that used to answer `200` with the unreadable session left out during a Redis fault
  now answers `500` (`auth.internal` when `AuthExceptionFilter` is registered), as a failed
  logout write does. A client that treated every `200` from this route as the complete list must
  now handle the error. A session record that is absent or malformed is still left out of the
  list, as before. A private method, `readSession`, appears in the `SessionService` declarations;
  this change adds no public member.
- **`registerAsync` now accepts a factory with typed parameters, without a cast.** The options
  factory is declared `(...args: never[])` instead of `(...args: unknown[])`, so
  `useFactory: (config: ConfigService) => ...` type-checks under `strict`. A factory written with
  `...args: unknown[]` keeps compiling, and the options it returns are checked as before: a secret
  typed `string | undefined` is still refused.
- **A request whose `refreshToken` is present but malformed now answers `400 auth.validation`.** On
  `POST /refresh`, `/logout`, `/sessions/revoke-all`, `GET /sessions` and the platform `refresh` and
  `logout`, a body `refreshToken` that is not a string of 1 to 2048 characters used to be read as a
  missing token: refresh answered `401`, logout answered `204`, revoke-all answered `404`, and the
  listing ignored it. It is now refused with `400`, naming the field, before anything is done. An
  omitted field and JSON `null` still mean no token. A client that sends `refreshToken: ''` when it
  holds no token, the `?? ''` pattern, now gets the `400`; it should omit the field or send
  `null`. The field is read only where the delivery mode reads the body, so in `cookie` mode a
  value there is ignored.
- **`POST /sessions/revoke-all` and `POST /password/change` refuse a refresh token that names no
  live session of the caller, with `404 auth.session_not_found`, before anything changes.** Both
  keep the caller's own session and end the rest when given a token, so they need to know which
  one it is. A well-formed token that named none kept nothing: revoke-all answered `204` and ended
  every session the account had, the caller's own included, and a password change wrote the new
  password and then did the same. A password change checks the current password first, so a wrong
  one still answers `401`, then the session, then writes. `SessionService` gains a public method,
  `assertLiveSession`, which the password change uses, and a private one, `requireLiveMember`;
  `LiveSessionParams`, the type of its parameter, is exported from the package entry point.
  `PasswordResetService` gains three private methods, `requireLiveCurrentSession`,
  `endOtherSessions` and `endAllSessions`.

### Fixed

- **A session listing no longer hides a session it could not read.** The list is the caller's
  only view of their sessions, and a session left out of it is one they cannot revoke, so a read
  fault on one record answered a list that looked complete. The index cleanup that ran after
  every listing still runs, with the same candidates and the same guard that removes only members
  whose refresh key is gone, so the fault costs the caller the list and the index nothing.
- **Logout no longer answers success while leaving the refresh session alive.** With a refresh
  token that was present but malformed it blacklisted the access token, answered `204`, and left the
  refresh session usable, so the client believed it had signed out. The request is now refused
  before either happens.
- **"Sign out my other devices" no longer signs out every device when the token is stale.** A
  refresh token that was well formed but no longer a live session was treated as having no session
  to keep, so the whole account was revoked and the call answered success. It is refused instead,
  and nothing is revoked.

### Changed

- **The package is built with tsup 9.** The JavaScript bundles are byte-for-byte what tsup 8
  produced. The declaration files spell each entry point's export list as `export { … }` followed
  by `export type { … }` where they wrote inline `type` modifiers; the exported names and which of
  them are types are unchanged.

### Documentation

- **The Quick Start module block compiles under `strict`.** It reads the secret with
  `config.getOrThrow('JWT_SECRET')`, since `config.get` answers `string | undefined`, and it now
  imports the repository and email provider classes it uses, which the previous steps define. A
  test type-checks the Quick Start blocks with every name they use declared.

## [1.4.15] - 2026-11-01

### Apply to a derived backend

- **`POST /password/forgot-password` and `POST /password/resend-otp` now answer `200` with an
  empty JSON object, `{}`, where they answered `200` with no body.** The status and the
  anti-enumeration behaviour are unchanged, and the body is the same for a known and an unknown
  account. The wire contract now pins it. A client that asserted an empty body must accept JSON;
  the bundled client discards the body and is unaffected.

### Fixed

- **`POST /password/change` refuses an empty `refreshToken` and accepts a long one.** The field is
  the caller's own refresh token, sent in the body under bearer delivery. It was capped at 512
  characters and an empty string passed validation, so a present-but-empty value was read as "no
  token" and the request silently degraded. It is now held to the wire contract's opaque-token
  bound: 1 to 2048 characters, answered `400 auth.validation` outside it. An absent field is
  unchanged.
- **`registerAsync` with `imports` and `inject` from a non-global module failed at boot.** The
  options factory was run a second time to configure the internal JWT registration, and that
  registration was given `inject` but not `imports`, so Nest could not resolve the injected
  provider. It worked only
  when the module providing the injected token, typically `ConfigModule`, was global. The internal
  registration now receives the same `imports`.

### Documentation

- **The Quick Start now runs as written.** A test executes its repository, email provider,
  module, `main.ts` and controller blocks in a real application. Three gaps it found are closed:
  the module block did not bind the email provider the previous step told the reader to bind, so a
  verification code never reached the reader's mailer; it did not say which of the modules it
  uses are the reader's own; and `tokenDelivery: 'cookie'` needs `cookie-parser` mounted, without
  which a signed-in user is answered `401 auth.token_invalid` on every protected route.

## [1.4.14] - 2026-11-01

### Apply to a derived backend

- **A dashboard MFA temp token presented at `POST /platform/mfa/challenge` is refused before
  anything is spent.** The route answered `401 auth.platform_auth_required` as documented, but only
  after the challenge had run: it consumed the token, burned the TOTP code, stored a dashboard
  session whose refresh token nobody received, stamped the last login and fired the login hooks.
  That orphan session counted against the per-user session limit and could evict a real one, the
  hooks reported a login that never answered, and the user had to start over because the token was
  spent. The plane is now read from the token first, so the refusal spends nothing, and the same
  token and code still complete at the dashboard challenge route. A refused attempt does not count toward the
  brute-force counter either. The error code is unchanged, and the dashboard route keeps serving
  both planes. A handler that relied on `afterLogin` or `onNewSession` firing for such a request
  no longer sees it.
- **`MfaService` has a new public member, `challengePlatformOnly(mfaTempToken, code, ip,
userAgent)`.** It is the challenge for an entry point that serves the platform plane only: it
  refuses a non-platform plane with `PLATFORM_AUTH_REQUIRED` before any side effect, then runs the
  challenge and returns a `PlatformAuthResult`. A host that mounts its own platform challenge route
  can call it to get the same refusal. `challenge()` is unchanged.
- **Logout fails when it cannot revoke.** `POST /auth/logout` and `POST /platform/logout` used to
  answer success even when the store refused one of the writes that revoke the caller's
  credentials. Every credential write is now attempted, whatever the earlier ones did, and the first
  failure is raised once the rest have run. The route answers a 5xx instead of `204` and does not
  clear the caller's cookies, so the client can retry. On the platform route, a session's index entry
  is removed only after the credential it names is deleted, so a later sign-out-everywhere can still
  find a session that logout could not end. A token that cannot be verified (absent, expired, forged) still logs out as
  before, and a store that cannot answer the initial read still fails closed. A host that treated a
  `204` from logout as proof of revocation now sees a 5xx during a store outage. The logout hook
  (`afterLogout`, `afterPlatformLogout`) is fired by the call that finds the session record: when an
  earlier attempt deleted the record and failed another write, it answered a 5xx without the hook,
  and the retry that completes the logout finds no record and does not fire it.

### Fixed

- **A refused cross-plane MFA challenge left an orphan session behind.** See the Apply note above.
- **Logout reported success when a revocation write was refused.** See the Apply note above.

## [1.4.13] - 2026-11-01

### Apply to a derived backend

- **A client address that is not an address is no longer a rate-limit key, and no longer reaches a
  hook, a session or an audit event.** With `rateLimit.clientIpSource: 'trusted-proxy'` the limiter
  keyed on `req.ip`, and behind a hop that forwards the client's own `X-Forwarded-For` unchanged
  Express returns the first entry its `trust proxy` setting does not trust, which is an arbitrary
  string when that entry is not an address. A client that varied it on every request got a fresh
  budget each time. One function now resolves
  the address for the limiter and for every place that records it: `req.ip`, then the rest of
  `req.ips` (the trusted hops, nearest the client first), then the socket peer, taking the first
  that is an address. A header entry that carries an IPv6 zone index is not one, while the socket peer's zone,
  which a link-local peer reports, is cut. An unparsable client entry is therefore
  charged to the nearest trusted hop, so every caller that sends one shares that hop's bucket; a
  chain with no address in it at all falls back to the shared unknown bucket, as before.
  **What consumers see differently:** `HookContext.ip`, which every hook receives, and the `ip` of
  the `onApiKeyRequest` audit event used to carry the raw `req.ip`; they now carry an address, or an empty string when none can be read. The `ip`
  stored on a session and shown by the sessions list and the new-session email follows the same
  value. In `clientIpSource: 'peer'` the limiter still keys on the socket; the recorded address
  still comes from `req.ip` when the application sets `trust proxy`, and is validated the same
  way.
  **Not changed:**
  `'trusted-proxy'` is only as honest as the hops in front of the app. Behind such a proxy each hop
  appends the address it saw, so the client is the rightmost entry that is not itself a trusted
  proxy. A hop that forwards the client's own `X-Forwarded-For` unchanged lets the client choose
  its address even when every entry is a valid one, and a client that varies a valid address still
  gets a fresh budget each time. Behind
  such a hop use `'peer'`, or make the hop append or overwrite the header.

### Fixed

- **The per-address rate limit could be bypassed behind a proxy that forwards `X-Forwarded-For`
  unchanged.** See the Apply note above.
- **A client-written non-address string could reach hook payloads and API-key audit events.** See the Apply note above.

## [1.4.12] - 2026-11-01

### Apply to a derived backend

- **The refresh cookie is `SameSite=Strict` unless you configure `cookies.sameSite: 'none'`.**
  Until now it followed `cookies.sameSite`, so under the default (`lax`) it was issued `Lax`. It is
  now `Strict` under `lax` and `strict`, and `None` only when `none` is configured, which is
  unchanged. Only the attribute changes: the access and session-signal cookies still follow
  `cookies.sameSite`, so the OAuth return trip is unaffected, and the cookie that ends a session
  is cleared with the same attribute it was issued with. Nothing a user could do stops working:
  the silent-refresh route already refused every caller stating a `Sec-Fetch-Site` other
  than `same-origin` or `none`. Measured in Chromium 140 with the real proxy and route handler, a
  `Lax` refresh cookie does reach that route on a cross-site link, and the route answers before
  reading it, so a `Strict` cookie changes the outcome of no navigation. A deployment that
  proxies the refresh call from a frontend on another site must already be on `none`.
- **A cross-site entry to the silent-refresh route now redirects to the login page.** A user
  who follows a link into the app from another site (or from another origin on the same site)
  after the access token expired used to land on a bare `403`. The route now answers `307` to
  `loginPath?reason=expired`, the same target a failed refresh uses, so the login page can show
  its expired-session message. The refusal keeps its property: no refresh is attempted and no
  `Set-Cookie` is written, so a cross-site caller still causes nothing. The logout and
  client-refresh routes are unchanged and still answer `403`. A page that treated a `403` from
  the silent-refresh route as a signal sees a redirect instead.

### Fixed

- **The refresh cookie was issued `Lax` under the default configuration.** See the Apply note
  above.
- **A cross-site entry to the silent-refresh route showed a bare `403`.** See the Apply note
  above.

## [1.4.11] - 2026-11-01

### Apply to a derived backend

- **New opt-in `isTrustedProxy`, for the tenant binding behind a proxy that rewrites `Host`.** With
  `enforceTenantBinding` on, the hostname a `tenantIdResolver` sees on a WebSocket upgrade or a
  verified stream was always the `Host` header, while Express resolves `req.hostname` from
  `X-Forwarded-Host` when its `trust proxy` setting trusts the peer. Behind a proxy such as nginx
  with its default `Host $proxy_host`, every stream was therefore refused. Set
  `isTrustedProxy: (peer) => expressApp.get('trust proxy fn')(peer, 0)`, where `expressApp` is
  `app.getHttpAdapter().getInstance()` (not `app.get()`, which resolves providers), and the first element of a single
  `X-Forwarded-Host` is used when the TCP peer is trusted. The predicate receives the peer exactly
  as the transport reported it (including `::ffff:` mapped forms). `AuthTokenVerifierService`
  callers pass the peer as `request.remoteAddress`; `WsJwtGuard` reads Socket.IO's
  `handshake.address` itself. **Nothing changes unless you set it**: unset, `X-Forwarded-Host` is
  never read, and every uncertain case (no peer, a header handed over as separate values, an empty first element, a predicate that throws
  or does not answer `true`) falls back to `Host`, so those cases can only refuse a stream, never
  admit a tenant the client chose.
- **`afterMfaEnabled` and `afterMfaDisabled` now receive the account as the transition left it.**
  Both hooks ran after the second factor was written, but the account they were handed was the
  record read before the write, so "after MFA enabled" reported `mfaEnabled: false` and "after MFA
  disabled" reported `true`, on both planes and for the administrative `resetMfa` as well. They now
  report `true` and `false` respectively. A handler that branched on the old, inverted value (for
  example to decide whether to send an alert) now sees the real one. The credential fields
  (`passwordHash`, `mfaSecret`, `mfaRecoveryCodes`) are still absent from the payload, and nothing
  else about it changes.

### Fixed

- **The MFA hooks reported the state from before the transition.** See the Apply note above.

## [1.4.10] - 2026-11-01

### Apply to a derived backend

- **The account-status cache keys no longer carry the tenant and user id.** The `us:` (status) and
  `uev:` (email-verified) entries were keyed by the percent-encoded tenant and user id; they are now
  keyed by `HMAC-SHA-256(hmacKey, userSubject)` of the tenant-scoped dashboard subject, like the
  session index, the token epoch and every other key that names an account. Both entries are
  TTL'd cache values, so nothing needs migrating: the first read after the change misses and
  refills. **Do not name these keys yourself**; `AccountStatusService.invalidate` is the supported
  way to drop them and it already derives the new shape. A deployment that runs the old and the new
  release side by side (a rolling deploy, or another backend on the old shape sharing the store)
  can serve a changed status stale for **up to `userStatusCacheTtlSeconds`** (60 s by default),
  because an invalidation issued by one side deletes a key the other does not read, and pays one
  extra repository read per account. Drain the old release before the new one serves to avoid even
  that.

### Security

- The status cache no longer writes account identifiers into Redis keys in the clear.

### Documentation

- **The account-status cache is part of the shared wire contract.** `conformance/wire-contract.json`
  declares the `us` and `uev` prefixes and a `userStatusCache` section: the key derivation, the
  value forms, the TTL source and the invalidation order (verified entry first), with vectors for
  delimiter-bearing and multi-byte ids. A conformance test pins the library's behaviour to it.

## [1.4.9] - 2026-11-01

### Apply to a derived backend

- **`invite` can now answer `auth.insufficient_role` when the invitee index moved under it.** The
  index is claimed before the record is written, and a revoke or a later invite landing in that gap
  used to leave a redeemable record that nothing named, with the email already sent. `invite` now
  repeats the claim after the write; if the index no longer names the invitation, it withdraws its
  own record, sends no email and answers `auth.insufficient_role`, the code a lost supersede race
  already used. A store failure on that repeat withdraws the record too and surfaces unchanged.
  Nothing changes for an invite that is not racing a revoke.

### Fixed

- **A revoke landing between the index claim and the record write left an orphan invitation.** The
  invitation was redeemable for its whole TTL, the email was sent, and no later revoke could reach
  it. The index TTL also started at the claim and the record's at the write, so the record outlived
  the entry that names it; the repeated claim renews the index TTL after the write.

## [1.4.8] - 2026-10-31

### Apply to a derived backend

What a backend built on this library does about the changes below. The first item is a
compile-time change to the resolver's parameter type; the rest change behaviour or add opt-in
surface.

- **`tenantIdResolver` is now typed `(req: TenantResolverRequest) => ...`, not `(req: Request) => ...`.**
  `TenantResolverRequest` is a new exported type with `headers`, `url` and `hostname`. A resolver
  annotated `(req: Request)` must be re-annotated to `TenantResolverRequest` or left to infer; one
  that reads `cookies`, `ip` or `ips` no longer compiles, so move that data into a header or the
  hostname. An Express request still satisfies the type, so HTTP behaviour is unchanged.
- **`enforceTenantBinding` now holds on WebSockets.** `WsJwtGuard` previously never consulted it, so
  a ticket or token minted for tenant A opened a socket resolved to tenant B even though the HTTP
  guard refused the same credential. It now calls your `tenantIdResolver` on both credential
  channels and answers `auth.token_invalid` on a mismatch. No option changes. **Read your
  resolver:** an upgrade has no Express request, so it receives a request-like object with only
  `headers` (lowercased), `url` and `hostname` (from `Host`, port cut). `cookies`, `ip`, `ips` and
  trust-proxy behaviour are absent, and a resolver that throws on their absence, or returns another
  tenant, **refuses** the connection rather than binding it wrongly. A resolver that
  reads a cookie or `req.ip` and still compiles (an untyped one) will refuse every socket until it
  resolves from `headers` or `hostname`. Nothing changes when `enforceTenantBinding` is off.
- **`AuthTokenVerifierService.verifyAccessToken` takes an optional `request`.** Pass the
  handshake (or any object with `headers` and `url`, an Express request included) and, with
  `enforceTenantBinding` on, the dashboard plane applies the same resolver check as `WsJwtGuard`,
  with the same limited request and the same refusal (`auth.token_invalid`). Existing callers are
  not broken: without `request` the token verifies as before, and with the binding on one warning
  per service instance says it was not applied. To close the gap, pass `request: socket.handshake`.
- **Service API keys (new, opt-in).** To authenticate a machine caller, set `apiKeys` in the
  factory (`enabled`, `pepper`, `scopes`) and provide `BYMAX_AUTH_API_KEY_REPOSITORY` in
  `extraProviders`; either one alone fails at startup. Implement `IApiKeyRepository`, protect a
  route with `@ServiceKey('read')`, and read the caller with `@CurrentApiKey()`. A backend that
  keeps its own interim guard can delete it once its keys are re-issued (digests are not
  portable across peppers) and its route-gate tests pass against `ApiKeyGuard`.
- **Three new error codes** in the catalog and in `AUTH_ERROR_CODES` of both subpaths:
  `auth.api_key_invalid` (401), `auth.api_key_scope_insufficient` (403) and
  `auth.api_key_not_found` (404). A client that switches on `error.code` need not handle them
  unless it calls routes behind `@ServiceKey`.
- **`rust-auth` is to mirror the key format, the digest, the scope rules, the audit event and the
  three codes.** They are pinned in the new `apiKeys` section of `conformance/wire-contract.json`,
  with a digest vector, so the two libraries cannot drift unnoticed.
- **An OAuth sign-in now records the last login and runs `afterLogin`.** Until now only a password
  login did. If your `afterLogin` hook sends a notification or writes an audit row, OAuth sign-ins
  will now reach it; if you read `lastLoginAt`, OAuth sign-ins now move it. An account with MFA
  gets both when the challenge completes, for password and OAuth sign-ins alike, on the dashboard
  and the platform plane: before, an MFA account's last login never changed.
- **The default `onOAuthLogin` no longer keeps a link when the provider has not verified the
  address.** It answers `reject` (`Email not verified`) instead of `link`. Nothing changes if you
  supply your own `onOAuthLogin`. The `existingUser` it receives was always the user already
  linked to the provider identity, found by provider id, not by email; the documentation said the
  latter and is corrected.

### Security

- `WsJwtGuard` enforces `enforceTenantBinding` on the bearer-header and ticket paths, and `verifyAccessToken` can now enforce it when given the request.

### Fixed

- **An MFA account's last login was never recorded.** The password step stopped at the challenge
  and the challenge completion did not write it, so `lastLoginAt` never moved for a password
  account with MFA, on the dashboard or the platform plane. Completing the challenge now records
  it and runs `afterLogin`, for password and OAuth sign-ins alike.
- **A host `afterLogin` hook that threw synchronously could fail an MFA sign-in that had already
  passed.** Completing the challenge now runs the hook detached, so neither a throw nor a
  rejection changes the outcome, and the log line carries a label and the error's shape only.

### Added

- **Scoped service API keys for machine callers.** `ApiKeyGuard` and the `@ServiceKey(...scopes)`
  decorator (scopes, the user-JWT bypass and the guard in one), `@ApiKeyScopes`, `@CurrentApiKey`,
  `ApiKeyService` (`issue`, `revoke`, `rotate`), `IApiKeyRepository` and the
  `onApiKeyRequest` audit hook.
  - Keys are stored only as `HMAC-SHA-256(pepper, secret)`; the plaintext is returned once.
  - Every key takes the same verification steps (a dummy row and digest stand in for a missing
    one) and every bad credential answers the same `401`.
  - Scopes are route metadata; a bound route with no declaration is refused. A key must hold all
    declared scopes, with no hierarchy and no wildcard.
  - Several active keys may share a label, which is what an overlapping rotation uses.
  - Last-used tracking is coalesced in memory and flushed in batches, so a verified request costs
    no store write. With N instances a key is written up to N times per window.
  - The hook receives the label, the route pattern and the outcome of every guarded request,
    refusals included. `apiKeys.auditMode: 'required'` awaits it and denies the request if it
    throws.
  - A scope that is not in `apiKeys.scopes` stops the application at startup.
  - `issue`, `revoke` and `rotate` emit no hook: they run inside the host's own admin route.
  - Rate limiting is not built in; the README shows `@nestjs/throttler` keyed on the verified key
    id, and an end-to-end test exercises that example.

## [1.4.6] - 2026-10-31

### Apply to a derived backend

What a backend built on this library does about the changes below. Nothing here is a breaking
change to the public API; the items that change behaviour are the ones to read.

- **`identifierKey` (new, optional).** Nothing to do unless you rotate `jwt.secret`. Set
  `identifierKey` to the current secret before a rotation to keep sessions, token epochs and MFA
  state where they are. Choosing a new value keeps today's behaviour, and recovery codes then stop
  verifying unless the old secret stays in `jwt.previousSecrets`.
- **`AuthTokenVerifierService` (new, exported by `BymaxAuthModule`).** Inject it where a long-lived
  transport must establish the same facts a guarded route does:
  `verifyAccessToken(token, { plane, requireMfa?, checkStatus? })` resolves `{ plane, payload }` and
  rejects with an `AuthException`. It checks the account status before the MFA policy.
- **`AuthEmailContext` (new, exported).** A catalogue that implements the renderers keeps
  compiling; read `tenantId` and `email` from the new argument where a URL needs them.
- **Refresh keeps the second factor.** A session that completed the MFA challenge now stays
  `mfaVerified` across rotations. Refresh sessions stored before the deploy carry no field and stay
  unverified until the user next completes the challenge. A backend that stores the record itself
  must carry `mfaVerified` forward, written only as `true` and read strictly.
- **WebSocket tickets.** A ticket is refused after its minting token is revoked, and it expires no
  later than that token. The stored `wst:` record needs `jti` and `epoch`, so a ticket minted before
  the deploy is refused at redemption; it lives at most 30 seconds, and a client that holds one asks
  for a new one. Read `expiresIn` from `POST {prefix}/ws-ticket` rather than assuming 30 seconds.
- **`next` peer floor `^16.4.1`.** Applies only to a deployment that uses the `./nextjs` subpath:
  upgrade `next` to 16.4.1 or later.
- **A request without a body to `POST …/mfa/setup`.** It now answers exactly as it does for `{}`
  instead of 500; a client needs no change.
- **`onLockout` when the store cannot answer.** Nothing to do beyond upgrading. If the reads that
  decide whether the hook fires fail, the login still answers `auth.invalid_credentials`; the hook is
  skipped when the lock cannot be confirmed. If only the remaining time cannot be read after the lock
  was confirmed, the hook fires with `retryAfterSeconds` set to `bruteForce.windowSeconds`, an upper
  bound. A handler that treats the value as exact should read it as at most that long.

### Added

- **`identifierKey` — rotate `jwt.secret` without moving the Redis identifiers.** Every name that
  identifies an account (the session index, the token epoch, the MFA keys, the recent-authentication
  marker, the OTP and rate-limit identifiers) derives from one key, which was always derived from
  `jwt.secret`; rotating the secret therefore renamed all of them. The new optional top-level
  `identifierKey` is the secret those names derive from instead, validated like `jwt.secret`, never
  used to sign or verify a token, and defaulting to `jwt.secret`, so a deployment that does not set
  it derives exactly the keys it derives today. Setting it to the current `jwt.secret` before a
  rotation keeps sessions, token epochs and MFA state where they are; choosing a new value keeps
  today's behaviour for a rotation that must cut the link. `jwt.previousSecrets` and the keys derived
  from it are unchanged. Choosing a new `identifierKey` has two consequences: the stored MFA
  recovery-code digests are an HMAC under the same derived key, so recovery codes stop verifying
  unless the old secret stays in `jwt.previousSecrets`, and sessions leave the session list until
  their next refresh (opaque refresh tokens keep working). The README gains a rotation guide with both paths, and
  `conformance/wire-contract.json` states where the identifier secret comes from.

- **`AccountStatusService.invalidate({ userId, tenantId })` — a supported way to drop an account's
  cached status.** Status is read through a Redis cache with a `userStatusCacheTtlSeconds`
  lifetime, and nothing invalidated it on a change made outside this library. A host suspending a
  user through its own admin surface therefore had two options, and both were bad: accept up to a
  full TTL of continued access for a suspended account, or reach into
  `<namespace>:us:{tenantId}:{userId}` and delete the key itself.

  The canonical consumer chose the second, correctly — the first is worse — and documented it as a
  workaround. **The format it depends on was never a contract**, and the failure when a format
  moves is silent: the delete stops matching, nothing raises, and a security control quietly
  degrades to "takes effect within a TTL". The format has moved once already, in 1.3.2, which added
  the tenant segment.

  `us` and `uev` were also absent from the key table in `AGENTS.md` and from
  `conformance/wire-contract.json`, so the prefix a consumer actually reached for was the one
  nothing had ever stated. `src/server/AGENTS.md` now lists both, with the rule that the format is not the
  interface. **The wire contract deliberately still does not**: it is the parity artefact shared
  with `rust-auth`, and adding a prefix there asserts a cross-implementation claim this change has
  not verified. Whether these caches are part of that contract at all is a question for the two
  libraries, not something to settle by editing one side's file.

  The method drops both cached facts rather than only the one a caller has in mind — they are
  written together, and the extra delete costs one repository read against an API where the caller
  must know which of two entries their change invalidated. It is idempotent.

  **What it does not promise, stated rather than left to be discovered.** The read path fills the
  cache in two steps — resolve from the repository, then write — so a request that resolved the old
  value just before your update lands will write it back afterwards with a full TTL, however
  promptly you invalidate. The window shrinks from one TTL to one repository read; it does not
  reach zero. Persist the status change **before** invalidating, so only genuinely concurrent
  requests can lose the race. Closing it entirely needs the fill to be conditional on nothing
  having invalidated in between — a per-account generation — which is a mechanism this service does
  not have and which is tracked rather than implied here.

  It refuses an empty or blank id with a `TypeError` rather than attempting the delete. An empty
  tenant builds `us::{userId}`, a key no read ever wrote, so the delete would remove nothing and
  resolve normally — the caller's admin surface reporting a suspension that never took effect,
  which is the precise failure this method exists to eliminate. An unset resolver value, or an
  `undefined` coerced by a JavaScript host, is how it arrives.

- **`AuthTokenVerifierService` — the whole identity chain for an access token, in one call.** A
  guarded HTTP route establishes a chain of facts before a handler runs. A long-lived transport has no
  guard in front of it and must establish the same ones itself, on a cadence, for as long as the
  connection lives. Until now this library exported the parts and not the chain, and the parts do
  not compose into it by inspection: `AuthRevocationService` answers two revocation channels and
  says so, but a bridge calling it alone has checked a signature and a blacklist while checking
  neither the token's **type**, nor its **`exp`**, nor whether the **account** behind it still
  exists. `verifyWithRotation`, `assertValidJti`, `assertValidSub`, `assertValidTenantId` and
  `assertTokenType` — the pieces that close those — were all internal.

  `verifyAccessToken(token, { plane })` performs, in the order the refusals fire: the signature
  under the pinned algorithm, the configured `issuer`/`audience` and any secret retired by a
  rotation; `exp`; the claim shapes that become Redis keys downstream; the token type; both revocation
  channels; the MFA claim shape; the account's **current** status;
  and last the MFA policy (`MFA_REQUIRED`). The last two checks are opt-out (`checkStatus`,
  `requireMfa`), defaulting to on.

  **The plane is the caller's to declare and is never inferred from the token's own `type` claim.**
  Inferring it would make the plane attacker-chosen — a platform token would open a dashboard
  stream by saying it is one. It is returned on the result for the reason `HookContext.plane`
  exists: a tenant cannot answer the question, because a platform token carries no tenant claim.

  Two of them are worth naming for what they catch that a signature does not. A refresh mints
  `mfaEnabled: true, mfaVerified: false`, so a token that is otherwise entirely valid can represent
  a session that never completed its second factor — the type does not imply it. And the `status`
  claim a token carries is a snapshot taken at issuance, so a suspension landing between two
  reconnects is invisible to anything that reads the token alone; this asks the account.

  **What it still does not do is stated rather than implied**, in the JSDoc and in the README:
  route authorization is the consumer's and belongs on every message a stream carries rather than
  on the handshake alone; `enforceTenantBinding` needs the request its resolver reads, which a
  redeemed ticket no longer has; and the call holds no subscription, so a stream that asks once at
  connect is authorized for the lifetime of the token rather than of the session.

  **Two limits are stated rather than left to be discovered.** On the dashboard plane the status
  check reads the `us:`/`uev:` cache. Email verification drops it, but a status change made by the
  host's own code is seen only after `userStatusCacheTtlSeconds` (default 60 s) unless the host
  calls `AccountStatusService.invalidate({ userId, tenantId })` after persisting the change. So its
  freshness is bounded by that TTL and not by how often you call: a stream re-verifying every five
  seconds still serves a banned account for up to a minute without the invalidation. The platform plane is uncached and genuinely current.
  And a `plane` that is neither value throws a `TypeError` instead of falling through — the
  fall-through arm would be the cross-tenant platform one, so a `'Dashboard'` from an unnarrowed
  config value would verify a real platform token for a connection meant to be tenant-scoped.

  Refusals mirror the code the equivalent guard already answers, so a consumer moving a surface
  onto this service keeps branching on what it branched on before. That includes the asymmetry:
  a wrong token type is `PLATFORM_AUTH_REQUIRED` on the platform plane, as `JwtPlatformGuard`
  answers, and `TOKEN_INVALID` on the dashboard one, as `JwtAuthGuard` does.

  The server entry exports the service together with the types `AuthPlane`, `VerifiedAccessToken`
  and `VerifyAccessTokenOptions`, and `BymaxAuthModule` exports `AuthTokenVerifierService` and
  `AccountStatusService`.

  Closes the first candidate change in [#172](https://github.com/bymaxone/nest-auth/issues/172),
  the one that removes the most from a consumer's plate.

- **`AccountStatusService`**, exported alongside it. It is the account lifecycle gate
  `UserStatusGuard` already applied, lifted out of that guard so the verifier could share it rather
  than carry a second copy of the cache key shape, the miss path and the order of the two refusals
  — a guarded route and a long-lived transport have to reach the same verdict about the same
  account, and one rule with two implementations is how that stops being true. Exported for the
  narrower case too: a consumer already holding a verified payload can re-ask the one question
  whose answer changes while a stream is open.

  It also answers on the **platform** plane, which nothing did before: there is no
  `PlatformUserStatusGuard`, and #172 recorded the absence as "no platform equivalent exists". That
  is true of the guard and not of the capability — `IPlatformUserRepository.findById` and
  `AuthPlatformUser.status` were already in the contract, so a platform administrator's suspension
  was checkable and simply never checked. The platform read is uncached, unlike the dashboard one:
  there is no tenant to scope a cache key by, and the population is small enough that a read per
  call beats a keyspace no flow invalidates. It has no email-verification arm —
  `emailVerification.required` gates tenant registration, and an administrator is provisioned.

  **It fails closed when the platform repository is absent.** A deployment without
  `controllers.platform` registers no repository and also mints no platform token, so that branch
  answers a token which cannot have been issued there — which is exactly the case that must not be
  waved through. Skipping a gate because its collaborator is missing is how a gate stops gating.

  **Apply to a derived backend.** Nothing to do in the ordinary case: `UserStatusGuard` behaves
  identically, `BymaxAuthModule` exports the new service, and `@UseGuards(UserStatusGuard)`
  resolves exactly as before. **One narrow break:** the guard's constructor now takes a single
  `AccountStatusService`, in place of the Redis service, the repository token and the options
  token. If you register `UserStatusGuard` in your OWN module's `providers` rather than relying on
  the auth module's export — or construct it directly in a test — list `AccountStatusService`
  there and drop the three. A `useValue` double now needs one method,
  `assertDashboardAccountUsable({ userId, tenantId })`, instead of a fake Redis and a fake
  repository.

- **`afterPlatformLogout`, the first hook `PlatformAuthService` emits.** That service fired none at
  all — it did not even receive the hooks provider — so a consumer holding a live platform stream
  had no way to learn that the administrator behind it had signed out: the access token stayed
  presentable until it expired and nothing observed the session's removal.

  The platform **plane** was not silent, which is a narrower and more useful thing to know: it
  already emits `afterLogin` from the platform branch of `MfaService.challenge`, and
  `onRefreshTokenReuseDetected` from `TokenManagerService.reissuePlatformTokens`. What had no
  signal was the logout, and only from this service.

  Separate from `afterLogout` rather than sharing it, deliberately: an existing `afterLogout`
  handler was written for dashboard users and may resolve a tenant, so routing platform events into
  it would change what that handler receives without the handler asking. A new optional member is
  additive and unambiguous.

- **`HookContext.plane`** — `'dashboard'` or `'platform'`, set on every context this library
  builds. It exists because the tenant cannot answer that question: `MfaService` renders a platform
  administrator as a `SafeAuthUser` carrying the sentinel `tenantId: ''` because the type demands
  the field, while a platform access token has no tenant claim and reads `undefined`. A consumer
  correlating a hook against a live connection by comparing those two matched nothing on the
  platform plane and silently skipped every platform admin after an MFA enable, disable or
  administrative reset. Branch on `plane` instead of on the shape of `tenantId`.
  Every `HookContext` literal built under `src/server` carries it, including the one
  `TokenManagerService.emitReuseDetected` hands to `onRefreshTokenReuseDetected`.

### Changed

- **Every `AuthEmailCatalogue` renderer now receives the tenant and the recipient.** The provider's
  methods hold both (`tenantId`, and the address the message goes to), but the renderer that builds
  the body was handed only its own fields, so a link built inside it could not carry `tenantId`: a
  recipient opening it in a browser with no tenant cookie was refused by a `tenantIdResolver`. The
  two workarounds are both bad, a field stashed on the singleton provider races across concurrent
  requests and can put one tenant's link in another's mail, and re-implementing a renderer
  re-implements its HTML escaping. All ten renderers now take an `AuthEmailContext`
  (`{ tenantId, email, locale? }`, exported) together with their own fields, so any message that
  builds a URL has the tenant and the recipient available. `email` is always
  the address the message is delivered to: the new address for `emailChangeVerification`, the
  previous one for `emailChanged`, which still receives `oldEmail` and `newEmail`. **Apply to a
  derived backend:** a catalogue that implements these renderers keeps compiling, since a function
  that reads fewer fields is assignable; read `tenantId` and `email` from the input where a URL
  needs them.

- **`AuthTokenVerifierService` checks the account status before the MFA policy.** Both planes now
  consult `assertDashboardAccountUsable` / `assertPlatformAccountUsable` first and only then
  `requireMfa`. Only an account the status gate refuses, holding a token that predates its MFA
  challenge, changes its error code, in two ways: a blocked account now receives the matching
  `ACCOUNT_*` / `EMAIL_NOT_VERIFIED` code instead of `MFA_REQUIRED`, and a deleted account now
  receives `TOKEN_INVALID` instead of `MFA_REQUIRED`. A usable account with a pending challenge
  still receives `MFA_REQUIRED`, a missing or non-boolean `mfaEnabled` claim still answers
  `TOKEN_INVALID` ahead of the lookup, and `checkStatus: false` still skips the lookup.

  **Apply to a derived backend:** a client that branched on `MFA_REQUIRED` for a
  blocked account must handle the `ACCOUNT_*` code there.

### Fixed

- **A store fault while deciding whether to fire `onLockout` no longer replaces the login
  answer.** The two reads that exist only to feed the hook ran unguarded after the failure was
  recorded, so a Redis error answered the request in place of `auth.invalid_credentials`. They are
  now best-effort: an unreadable lock state skips the hook and logs one warning (the error class,
  a masked address); an unreadable remaining time after a confirmed lock fires the hook with
  `bruteForce.windowSeconds`. Recording the failure and the lockout pre-check still fail closed.
- **A request without a body to `POST …/mfa/setup` now behaves like an empty object instead of
  answering 500.** The validation pipe returned a missing body as `undefined` to a handler that reads
  `dto.password`; it now hands the handler an empty DTO, so the route answers exactly as it does for
  `{}` (`auth.invalid_credentials` for an account with a password, success for an OAuth-only one).
  The platform route and any DTO whose fields are all optional are covered by the same pipe.

- **A served OpenAPI document described every request body as `{}`.** This package is built without
  the `@nestjs/swagger` CLI plugin, so `@nestjs/swagger` registered each of its DTOs as
  `{"type":"object","properties":{}}` — valid, resolvable, and invisible to a dangling-`$ref`
  sweep — and a client generated from the document typed `login(body: {})`. The contributor that
  already describes the security posture now also offers the request-body schema of every DTO the
  mounted controllers take, taken from `conformance/openapi-request-schemas.json` (compiled into the
  bundle as a generated module, since `conformance/` is not published, with a gate that fails when
  it differs from what the decorators produce). Only the controllers a deployment mounted
  contribute, so a deployment without MFA, platform or invitations gets no unreferenced component. Measured in a scratch application
  (outside this repository's suite) with `@bymax-one/nest-core` 1.6.1 and 1.6.3 over the package's
  16 exported request DTOs: all 16 were empty before and carried their properties after, with
  nothing reported as discarded. **Request schemas appear with `@bymax-one/nest-core` ≥ 1.6.1; older versions ignore the
  contribution without a signal** — through 1.6.0 the empty placeholder wins and nothing reports it.
  The two OAuth query DTOs are not request bodies and get no schema. No public export, option or
  dependency is added; the server bundle grows by about 0.6 KiB brotli, and its size budget moves
  from 122 to 129 KiB.

- **A refresh rotation dropped the second factor, locking every MFA user out of `MfaRequiredGuard`
  routes at the first rotation.** The guard refuses a token whose claims say
  `mfaEnabled && !mfaVerified`. A session that completed the MFA challenge carries
  `mfaVerified: true`, but the refresh-session record stored only `mfaEnabled`, so every rotation
  minted `mfaVerified: false`, and no route lets an authenticated session re-acquire the claim.
  After `jwt.accessExpiresIn` the user was refused everywhere behind the guard until they signed in
  again. The record now carries `mfaVerified`, written only as `true` and read back strictly (a
  record without the field, or with any value other than the boolean `true`, reads as not
  verified), and every rotation and grace-window recovery copies it forward on both planes. A
  session opened without the challenge gains nothing, so no rotation can turn into a way around the
  guard. This follows NIST SP 800-63B-4 §5: "A session SHOULD inherit the AAL properties of the
  authentication event that triggered its creation"
  (<https://pages.nist.gov/800-63-4/sp800-63b/session/>). Sessions already stored carry no field
  and stay unverified until the user next completes the challenge. `conformance/wire-contract.json`
  states the field under `refreshSession` (`optionalFields`), so `rust-auth` must carry the same.

- **The `uev:` key format was stated twice inside this library, and no test could see them
  disagree.** `AccountStatusService` derived it; `AuthService.verifyEmail` hand-built the same
  string inline to drop the flag after a verification. They agreed, and nothing kept them
  agreeing — the consumer-facing risk this release fixes already existed one level in, between two
  files in this package.

  **The suites would have stayed green through the drift**, which is the part worth recording.
  Each side was pinned by its own literal — `'uev:tenant-1:user-1'` in one spec,
  `` `uev:tenant-1:${USER.id}` `` in the other — so changing the derivation would have been
  absorbed by updating the spec that owns it, while the other stayed green against its unchanged
  inline copy. Both passing, the two keys naming different entries, and a just-verified account
  keeping a stale `0` until the TTL expired. Nothing fails; a user is simply locked out of the
  routes they just earned.

  `verifyEmail` now calls `invalidate` and the derivation lives in one place
  (a module-private helper, deliberately not exported). The specs assert the delegation rather than
  a key literal, which removes the second statement instead of pinning it, and a new test reads both
  the write and the delete path and asserts they name the same keys.

  **What that test guards, precisely.** With one derivation the two paths cannot disagree, so it
  cannot fail on a format change — single-sourcing is what makes that unreachable, not the test.
  What it catches is the reintroduction of a second statement: inline a key in either path, as
  `verifyEmail` did, and it goes red. Verified that way rather than assumed — restoring an inline
  derivation on one side turns it red, including on the delimiter and unicode cases.

  The comment that stood where the inline key was had described this exact hazard — "the key must
  be byte-identical to the guard's… or the delete misses" — and prevented none of it. It had also
  gone stale within hours: it named the guard, which stopped building that key when
  `AccountStatusService` was extracted.

  **Apply to a derived backend.** Nothing changes for a consumer that uses `BymaxAuthModule` — the
  service is registered and exported unconditionally, and every shipped flow resolves it through
  the container.

  **One narrow break:** `AuthService`'s constructor takes an additional `AccountStatusService` as
  its last parameter, because `verifyEmail` now invalidates through it instead of naming the cache
  key itself. That reaches you only if you construct `AuthService` yourself or provide it through a
  custom factory rather than letting the module register it — add `AccountStatusService` to that
  argument list, or to the `inject` array of your factory. A `useValue` double needs one method,
  `invalidate({ userId, tenantId })`.

  If you delete these cache keys yourself, replace that with
  `AccountStatusService.invalidate({ userId, tenantId })`. Your delete works today and is not
  guaranteed to keep working, and the day it stops there will be no error to notice.

- **Two hooks discarded the account scope they were holding.** `afterLogout` received an empty
  `HookContext` and `onSessionEvicted` a context naming neither the user nor the tenant — in both
  cases while the emitting method had both values in hand. `logout` reads `{ userId, tenantId }`
  from `readSessionOwner` and keys its own session revoke on them; `enforceSessionLimit` takes
  `userId` and `tenantId` as parameters. Neither value was ever unavailable.

  **This is the same defect 1.4.4 fixed on `onRefreshTokenReuseDetected`**, whose entry noted that
  the emit "built `createEmptyHookContext()` anyway". Two more sites had it and were missed then.

  It costs more than tidiness, because of what these hooks are for. A consumer wiring them to
  disconnect a user's live connections must match the **tenant as well as the id**: a repository id
  is unique only within a tenant — `findById` takes one precisely because ids may collide — so
  acting on a bare id drops another tenant's user, and repeated logouts in one tenant become a
  denial of service against another. A hook that names only the id cannot be acted on safely, which
  left the only correct response to it being to ignore it.

  `ip` and `userAgent` stay empty on `afterLogout` deliberately: `logout` receives two tokens and no
  request, so there is nothing to report and an invented value would be worse than an empty string
  a consumer can see is empty. `tenantId` is omitted rather than set to `undefined` when the session
  record predates the tenant-scoped write, so its absence reads as "the record did not say" rather
  than as a tenant literally named `undefined`.

  **Both specs asserted the context loosely, which is why this shipped.** One used
  `expect.anything()` and the other `expect.objectContaining({ ip, userAgent })` — neither can
  distinguish a populated context from an empty one, the exact weakness the 1.4.4 entry called out
  on the hook it fixed. Both now pin the context exactly.

  **The rest of the family was checked, and two sites are deliberately left alone.**
  `afterEmailVerified` and `afterPasswordReset` pass a context carrying only `plane: 'dashboard'`;
  their first argument is a `SafeAuthUser` carrying `id` and `tenantId`, so a consumer can already scope them and there
  is no defect to fix. `onRefreshTokenReuseDetected` is the one real remainder: it names the account
  in its `details` object but the tenant is genuinely not in scope at the emit — `emitReuseDetected`
  receives no tenant — so scoping it means threading the
  tenant down from its callers. That is a larger change than this one and is tracked separately
  rather than smuggled in here.

  **Apply to a derived backend.** Nothing breaks: the fields are additions to a context whose type
  already declared them as optional. If you consume either hook, you can now scope its effect —
  and if you disconnect sockets or invalidate caches on them, you should, because doing it on the
  bare `userId` reaches other tenants' accounts.

- **`AuthProvider` invented a tenant, so `useAuth().login` and `useAuth().forgotPassword` could not
  reach a multi-tenant deployment at all.** Both applied the literal fallback `'default'` when the
  caller omitted `tenantId`, and there was no way to suppress it — passing `undefined` produced the
  fallback too. Since 1.4.2 the server refuses **any** body naming a tenant when the deployment
  configures `tenantIdResolver`, so every login through the hook answered `400 auth.validation`
  with `details[0].field === 'tenantId'` before the credentials were read.

  The refusal is correct and stays: it is what stops a caller from choosing the tenant its own
  request is scoped to. The defect was one layer up — this library naming a tenant on the caller's
  behalf, then sending the invented name to a server that had already been told not to accept one.

  **A cross-layer regression inside a single package.** The server changed in 1.4.2 and `/client`
  followed in 1.4.3, where `LoginInput.tenantId` became optional and `forgotPassword` learned to
  spread the field so an absent tenant is an absent KEY rather than a present-but-undefined one.
  `/react` was the layer that never followed, and it sat directly on top of the one that had. The
  lesson generalises past this fix: a change to what the server accepts is not finished at the
  transport client while a higher layer still constructs the body.

  Both call sites now forward the caller's value exactly — omitted stays omitted, given is given —
  using the spread `/client` already documents. That form is not a style preference here:
  `exactOptionalPropertyTypes` is on, so assigning `tenantId: options?.tenantId` against an
  optional property does not compile, and only an absent key survives `JSON.stringify` as an absent
  wire field.

  **The specs pinned the defect rather than the contract.** Both asserted the outgoing `'default'`,
  so they passed for as long as the bug existed and would have failed had it been fixed. They now
  pin the absence of the key itself — `'tenantId' in input` — because `toEqual` treats an
  undefined-valued key as absent and therefore cannot tell a pass-through from a reintroduced
  assignment.

  `register` and `resetPassword` were checked and are untouched: both forward the caller's input
  object unchanged, so a consumer can already omit the field.

  **Apply to a derived backend.** No server change, and nothing to do if your deployment configures
  `tenantIdResolver` — that is the case this repairs. **The change is breaking for the other
  cohort:** a resolver-**less** single-tenant frontend that relied on the implicit `'default'` now
  sends no tenant at all, so it receives the other arm of the same validation error — the one
  reading `tenantId is required`. Two ways out, both one line: pass `{ tenantId: 'default' }` at
  the `login` call sites and `forgotPassword(email, 'default')`, or configure
  `tenantIdResolver: () => 'default'` on the module and delete the argument everywhere. Prefer the
  resolver — it puts the answer in the deployment that owns it instead of in every component that
  asks.

  The alternative fix — special-casing `'default'` server-side — was rejected. It would accept a
  client-supplied tenant under a resolver, which is precisely the hole 1.4.2 closed.

### Security

- **A WebSocket ticket expires no later than the access token that minted it.** A logout blacklists
  the token's `jti` only for the token's remaining life, because nothing later can present that
  token. A ticket minted from a token with a few seconds left still received the full 30, so the
  blacklist entry expired with the token while the ticket stayed redeemable: the user's epoch is
  unchanged, and the ticket redeemed although its session had ended. The lifetime is now the smaller
  of 30 seconds and the token's remaining seconds less a one-second margin that covers the write
  reaching Redis, and a token with no life left mints nothing (`auth.token_invalid`). The `expiresIn` that
  `POST {prefix}/ws-ticket` returns is that capped value, in seconds. `conformance/wire-contract.json`
  states the lifetime as "at most 30 s and never beyond the minting access token's own expiry".
  **Apply to a derived backend:** cap the ticket's Redis TTL the same way when you mint, and report
  the capped value as `expiresIn`; a client that assumed 30 seconds must read `expiresIn`.

- **A WebSocket ticket no longer outlives the session that minted it.** A ticket carried only
  identity and account state, so one minted before a logout, a sign-out-everywhere, a password
  change or an MFA reset still opened a socket for the rest of its 30 seconds, and a socket admitted
  from it is authenticated once and never revalidated. The ticket now carries the `jti` and `epoch`
  of the access token that minted it, and `WsTicketService.redeem` refuses it, with the same
  `auth.token_invalid` as every other refusal, when that token is blacklisted or stamped below the
  user's current epoch. This is the same two-channel check a bearer token gets at the handshake.
  OWASP's WebSocket Security Cheat Sheet asks for exactly this: "Maintain a mapping of sessions to
  active connections so you can invalidate WebSocket access the moment logout occurs"
  (<https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html>).
  **Apply to a derived backend:** the stored `wst:` record gains two required fields, `jti` (a
  non-empty string) and `epoch` (a non-negative integer, `0` when the token carried none); a record
  missing either is no longer a ticket, so a ticket minted before the deploy, or by a backend that
  does not yet write them, is refused at redemption. A ticket lives 30 seconds, so the effect is a
  brief window in which a client that already holds one asks for a new one. `WsTicketSnapshot` gains the same two fields, and
  `conformance/wire-contract.json` declares them. A logout
  blacklists only the access token it was given and does not move the epoch, so a ticket minted
  from an access token that a refresh had already replaced is not refused after that logout, as a
  bearer token of that kind is not; it is refused only after a later epoch bump (a password reset or
  change, an MFA enable, disable or reset, or revoking another session or all of them).

- **The `next` peer dependency floor is `^16.4.1`.** The previous floor, `^16.2.11`, admitted `next`
  releases with published advisories: GHSA-673q-mjm6-r5xr and GHSA-2464-fhr4-w9xw (both critical,
  unauthenticated remote code execution, fixed in 16.4.1 for the 16 line). A consumer of the
  `./nextjs` subpath on `next` below 16.4.1 should upgrade `next`; `next` stays an optional peer,
  so a deployment that does not use `./nextjs` is unaffected. A test holds the floor.

- **Rotating `jwt.secret` no longer has to reset the token epoch.** Without `identifierKey`, a
  rotation renamed the epoch key, every epoch read zero, and an access token that a password reset
  or a revoke-all had refused was accepted again until it expired. With `identifierKey` pinned
  before the rotation the epoch survives it. Deployments that rotate should set it first; the
  README guide says how, and what a rotation after a compromise should do instead.

- **`fast-uri` and `qs` floored above the 2026-09-02 advisories.** Resolved versions were
  `fast-uri@3.1.5` and `qs@6.15.3`. Now `fast-uri@3.1.9` and `qs@6.17.0` (floors `^3.1.9` and `^6.16.1`). Severities and summaries
  read per advisory rather than carried across as a group, because they are not one wave:

  | advisory            | severity   | what it is                                                                            |
  | ------------------- | ---------- | ------------------------------------------------------------------------------------- |
  | GHSA-5jgf-p345-68v8 | 7.5 high   | `fast-uri` host confusion, skipped IDN canonicalization on scheme-relative references |
  | GHSA-jqff-g426-hqxp | 7.5 high   | `fast-uri` host confusion, percent-encoded scheme normalization                       |
  | GHSA-f65p-4m7j-42xc | 7.5 high   | `fast-uri` **SSRF**, malformed IPv6 normalization                                     |
  | GHSA-fph4-wmhf-6fwf | 7.5 high   | `fast-uri` **SSRF**, repeated hostname percent-decoding                               |
  | GHSA-4mjr-xmp4-gh2g | 5.3 medium | `qs` denial of service via attacker-controlled `isBuffer`                             |
  | GHSA-x5fp-wj9c-mxmx | 3.7 low    | `qs` array-limit bypass via bracket-key comma parsing                                 |

  Two of the four `fast-uri` advisories are SSRF rather than host confusion, and the `qs` pair is
  5.3 and 3.7 rather than a single higher figure — both distinctions are lost by summarising a
  batch, and a reader deciding urgency needs the per-ID numbers.

  **How they reach this tree**, read from the lockfile rather than assumed: `qs` through `express`,
  `body-parser`, `superagent` and `typed-rest-client`; `fast-uri` through `ajv`. Neither arrives via
  `@stryker-mutator/core`.

  `package.json` declares **no runtime dependencies at all**, so nothing this package publishes
  carries either one. The floor is on this repository's own tree.

  **It does not cover a consumer, and the reason matters.** `express` is a _peer_ dependency here,
  so a consumer installs its own and resolves its own `qs` through it. An override is not published
  — it applies to this lockfile and no other. A consumer wanting the same floor sets it in their
  own workspace; reading this entry as protection they inherit would be the same mistake the entry
  below documents.

  **The `qs` entry is the finding worth keeping.** An override already existed —
  `'qs@>=6.11.1 <=6.15.1': '>=6.15.2'` — and had stopped protecting anything. It fired once, the
  resolved version moved to `6.15.3`, that left the selector's window, and the override silently
  ceased to match. It still read in the config as coverage. **A selector-based override protects
  against the advisory it was written for and nothing after it**, and nothing announces the moment
  it stops applying. `fast-uri` had no override at all, so its appearance of coverage came from
  nowhere in particular.

  The only check that catches this is reading the **resolved** version in `pnpm-lock.yaml`. A
  config range is a statement of intent, not of outcome.

  **Swept the rest of the family rather than fixing only the two reported.** The remaining selector
  overrides — `esbuild`, `postcss`, `tmp`, `ws` — resolve above their bounds today and are inert:
  harmless now, and the same shape that made `qs` dangerous, since each will read as protection and
  provide none the moment an advisory names a range above its bound. `brace-expansion` (major 5) and
  `sharp` were re-floored by the later OSV sweep below and are active.

  **Apply to a derived backend.** Check your own resolved versions. This package publishes no
  runtime dependencies, so nothing here reaches you through it — but `express` is a peer, and your
  own `express` brings its own `qs`. Floor it in your workspace if your resolution is below
  `6.16.1`; our override cannot do it for you.

- **OSV advisories in the dev tree cleared.** Advisories in the
  `pnpm-lock.yaml` transitive dev tree. Overrides now floor `fast-uri@3` at `^3.1.9`, `qs` at
  `^6.16.1`, `sharp` at `>=0.35.5` and `brace-expansion@5` at `^5.0.12` (scoped to major 5, because
  forcing every line onto 5.x broke `minimatch.braceExpand`), and add `body-parser@2`, `engine.io@6`,
  `handlebars@4`, `js-yaml@3`/`4`, `multer@2`, `proxy-addr@2`, `source-map-js@1` and `zod@4`.
  Dev-only `next` is raised to `^16.4.3`. `GHSA-gcqx-w48m-w2h4` (`deepmerge`, no patched release,
  reached only through `jest-config`) is ignored in `osv-scanner.toml` until 2027-01-27. No
  `peerDependencies` change and nothing under `src/`; the published package has no runtime
  dependencies.

### Documentation

- **The proxy route lists say how an entry matches, and two examples no longer mislead.** An entry
  matches the path equal to it and anything under it, takes no wildcards, and a `'/'` entry is a
  plain prefix that matches every path. In `publicRoutes` that never opens a protected route
  (protected patterns are tried first); in `publicRoutesRedirectIfAuthenticated` it redirects a
  signed-in user away from every unprotected page. The specification's `'/auth/*'` public route
  (which matches nothing) is now `'/auth'`, and the redirect examples in the guide and the
  specification no longer list `'/'`. Text and tests only: the matcher is unchanged.

- **`conformance/wire-contract.json` names the key the token epoch is stored under.**
  `accessTokenClaims.epoch.storedUnder` now reads `{ep|pep}:{hmac_sha256(hmacKey, userSubject)}`,
  the derived key the epoch is written to, instead of the bare `{ep|pep}:{userId}`. Text only: the
  key the library derives is unchanged.

## [1.4.5] - 2026-08-29

### Added

- **`AuthRevocationService` now warns when it refuses a dashboard token for carrying no tenant.**
  1.4.4 made that case fail closed, which was the right call and is unchanged. What it did not do
  is say so: the refusal answers the same `true` a genuinely revoked token answers, reads nothing,
  throws nothing and emits no event, so it is indistinguishable from a revocation that worked.

  Measured on the caller the 1.4.4 entry names. A consumer's realtime bridge called
  `isAccessTokenRevoked({ jti, sub, epoch }, 'dashboard')` without the tenant; the SSE handshake
  answered `200` and then registered nothing, and the connection registry sat at `count: 0` while
  every stream was silently refused. It reads as a realtime bug rather than an auth one, and every
  gate agreed with that reading: `tsc` passes because `tenantId` is optional on
  `RevocableTokenPayload`, and a unit suite passes at 100% mutation score while asserting the
  forwarded payload is exactly `{ jti, sub, epoch }` — a faithful test of a contract that had moved
  underneath it. Twenty minutes of bisecting, ended by a log line that costs two.

  The message names the missing field and the remedy, and says the refusal is deliberate so it is
  not filed as a library bug. No identifier is logged: `sub` names an account and `jti` a live
  token, and neither is needed to act on it.

  **The tenant check also moved ahead of the per-token blacklist read**, which validates the input
  before consulting a channel. The answer is unchanged — `true` either way, indistinguishable to a
  caller — but behind the blacklist read the warn fired only for a token that happened not to be
  blacklisted, so a bridge calling this wrongly on every request could go on doing so unheard, the
  diagnostic coming and going with unrelated state. It also spares a Redis round trip on a request
  that is already refused, and makes "without a store read" true of the path rather than nearly
  true.

  **A distinct error code was considered and rejected.** `isAccessTokenRevoked` returns a boolean
  and the three guards turn it into a refusal, so giving this case its own `AuthErrorCode` means
  widening the return of an exported service and threading it through all three — and an `auth.*`
  code is wire vocabulary, so it would answer an unauthenticated client with a detail about the
  deployment's own wiring that today's refusal does not leak. The operator's log is the one place
  that can act on it.

  **Apply to a derived backend.** Nothing to do — behaviour is unchanged, and the only new output
  is a `warn` on a path that was already refusing. If it appears in your logs, a caller is reaching
  the service without the tenant from its verified token; fix the caller rather than the log, and
  consider typing the tenant as REQUIRED on your own port so the omission cannot recur.

- **`AuthRevocationService` is documented in the README**, under the API reference. It has been a
  public export since it was extracted from the three JWT guards, and the README never mentioned it
  — so the one thing a caller outside a guard has to know, that a dashboard check must forward
  `tenantId` from the verified token, was reachable only from the JSDoc or from this changelog.
  That is the omission the entry above was measured on. The new section names both revocation
  channels, states the tenant obligation as a requirement rather than a note, and describes the
  symptom to recognise — `true` with nothing thrown, a stream that registers nothing — because it
  does not read as an auth bug from the transport side.

  It also says what the method is **not**: it answers two channels at the moment it is called, and
  reads no `exp`, holds no subscription, emits no event, and knows nothing about account status,
  roles, tenant binding or the identity plane. It is one check among the many a guarded route
  performs, not a way to authorise a stream.

  **Guidance on doing that safely was drafted and withdrawn**, and the reasoning is worth recording
  because it is a statement about the library rather than about the prose. Seven successive drafts
  were each found wrong by review — a recipe that would have admitted a pre-MFA token, a bare-id
  fan-out reintroducing the cross-tenant defect 1.4.4 removed, a reconnect that carries neither
  route authorization nor `enforceTenantBinding`, and mitigations that cannot reach a
  ticket-authenticated platform socket at all. The through-line is that this library does not
  export the pieces a consumer would need, so the documentation was describing a hand-rolled
  reproduction of a security chain that has no supported form. That belongs in an issue with the
  gaps named, not in a release: [#172](https://github.com/bymaxone/nest-auth/issues/172).

## [1.4.4] - 2026-08-19

### Changed

- **`SessionInfo` now names the shape `GET /sessions` returns.** (#156) Two interfaces answered to
  that name — the session listing in `SessionService`, and the contextual payload sent in
  new-login alert emails — and the barrel exported the **email** one under the plain name, with
  the listing type exported as `ActiveSessionInfo`. That is backwards: a consumer typing a session
  listing imports `SessionInfo`, receives `device` and `ip` with no `id` — and a `sessionHash` that
  means something different. On the alert type it is the TRUNCATED display value; on the listing it
  is the full 64-hex hash. Same field name, same type, different value, and the truncated one is
  precisely what `DELETE /sessions/:id` refuses.

  It does. Two consumer sessions disagreed for a day over exactly that — one read the wire and saw
  an `id`, the other read the published type and did not. Neither was careless; the name resolved
  to the wrong shape.

  **Apply to a derived backend.** The email-alert type is now `SessionAlertInfo`, named for what
  it is. If you implement `IEmailProvider`, rename the parameter type on `sendNewSessionAlert` —
  the fields are unchanged. If you imported `ActiveSessionInfo` to type a session listing, import
  `SessionInfo` instead: same shape, correct name. No runtime behaviour moves.

- **A malformed `sessionHash` answers `VALIDATION`, not `SESSION_NOT_FOUND`.** (#156) The two were
  deliberately indistinguishable, on the argument that telling them apart would let a caller
  enumerate valid hash formats. The format is not a secret: it is 64 hex characters,
  `SessionInfo.sessionHash` publishes it on every listed session, and the route documents it. So
  the pairing protected nothing and cost something real — a consumer sending a malformed hash got
  the same answer as one sending an already-revoked session, and read a UI bug as a race between
  the session list and the click. Twenty minutes chasing a race that cannot happen.

  A well-formed hash that names nothing still answers `SESSION_NOT_FOUND`. That is where the
  no-enumeration argument does apply, because that answer really would say whether a session
  exists.

  **Apply to a derived backend.** If you branch on `auth.session_not_found` to mean "bad input",
  branch on `auth.validation` for that case; the payload names `sessionHash` in `details`.

### Fixed

- **`DELETE /sessions/:id` documented a prefix it has always refused.** (#156) The controller
  described the parameter as accepting "its hash prefix (display id) **or** full 64-character
  SHA-256 session hash". The handler has only ever accepted the full hash — and until the change
  above, a prefix was refused with the same error as a session that no longer exists, which is
  what made it read as a race rather than as a rejected input.

  The prefix will **not** be made to work: `SessionInfo.id` is the first 8 characters of the hash
  and is not unique by construction, so resolving one on a revocation could revoke a different
  session than the one the user clicked. The documentation now says so and names the display value
  as display-only.

- **`mergeHeaders` sent every header twice when the caller's key case differed from the default,
  which broke every authenticated call carrying a body.** (#156)

  Header names are case-insensitive; plain object keys are not. `DEFAULT_HEADERS` keys
  `Content-Type`, `Headers.prototype.forEach` yields lowercase names, and both survived into the
  merged record — so `fetch` joined them on the wire:

  ```
  content-type: application/json, application/json
  ```

  Legal HTTP, so nothing rejects it. The backend simply stops parsing the body and answers
  `400 "role is required"` naming a field that IS present, which reads as a caller bug while the
  caller is correct. The header is the last place anyone looks.

  **Both reports put arrays in the safe column, and that is one notch too narrow.** Measured
  against the shipped function, the rule is only _"the key case differs from the default"_ — the
  `HeadersInit` shape does not enter into it. A record written `content-type`, the spelling the
  platform itself uses, duplicates just as surely as a `Headers` instance does, and so does an
  array of pairs written lowercase. `Headers` merely makes it unavoidable, because `forEach`
  lowercases for you. "We do not pass `Headers`" was not the reassurance it looked like.

  **A second site neither report reached:** the factory built its defaults with the same
  case-sensitive spread, so overriding the content type through the documented
  `defaultHeaders` option also duplicated it — set up once, poisoning every request, far from
  the call anyone is debugging.

  Fixed by letting `Headers` own the semantics on both paths: names normalise per the spec, and
  `set` replaces rather than appends, which is the intent the old code expressed and did not
  achieve. `mergeHeaders` now returns a `Headers` rather than a record, because handing back a
  record hands back a structure in which `Content-Type` and `content-type` are two different
  things — the shape the defect grew in.

  Three `eslint-disable security/detect-object-injection` comments and one Stryker disable went
  with it: a `Headers` has no prototype to pollute, so the guard is no longer working against the
  type it is written on. The unsafe-name drop is kept as observable behaviour, and now also
  covers the factory defaults, which the previous spread never guarded.

  **The class, for anyone auditing the rest of the client surface:** case-insensitive header
  semantics implemented with case-sensitive object keys. Anywhere this library keys a header by
  string, the same latent duplicate exists.

  The regression test asserts what the wire carries rather than what the record contains, and the
  distinction is the whole reason this survived: the previous tests read ONE case-sensitive key
  off the raw record, which held the default's value, while the caller's lowercase twin sat beside
  it unread. Nothing ever asserted against the joined value, so nothing failed. A mock server does
  not help either — it accepts the duplicate without complaint, because the request is well-formed
  and wrong.

### Added

- **`AuthService.isAccountLockedOut()` and `getAccountLockoutSeconds()` — read the lockout, not
  just clear it.** (#157)

  `unlockAccount` was already public, so a host could **clear** a dashboard lockout. There was no
  public way to **read** one, so a console could offer an Unlock button and could not tell anyone
  whether it had anything to do. The write side was exposed and the read side was not.

  The primitives existed — `BruteForceService.isLockedOut` and `getRemainingLockoutSeconds` are
  both public — but the identifier was out of reach. It is an HMAC of
  `dashboard:{tenantId}:{email}` under the library's own derived `hmacKey`, which a consumer does
  not have, and reproducing that preimage is exactly what keeping the derivation in one place
  prevents: a third copy in a consumer repository is a third chance to drift, and a drifted key
  reads a record that never exists. That reports **"not locked out" for every account, including
  locked ones** — a false negative on a security indicator, delivered confidently and silently.

  The second method matters more than it looks. A bare flag with no horizon is the interface that
  invites the support call the indicator was meant to prevent: it can say an account is locked and
  cannot say for how long, so the only honest advice left is "try again later".

  **Cheap enough for every row of a directory listing — issue them concurrently.** The reporter
  measured twenty of these against a local Redis over ioredis: `0.39 ms` issued concurrently
  against `0.33 ms` for a single one, and `6.25 ms` awaited one at a time in a loop. Concurrency is
  what buys that, by overlapping the round trips; use `Promise.all` and not `await` inside a loop.

  Those numbers are one environment's, not a guarantee this library makes. Each call is its own
  Redis command, the ioredis client is the host's, and whether the commands are also **batched**
  into a single write depends on `enableAutoPipelining`, which ioredis leaves off by default.

  `getAccountLockoutSeconds` reads the threshold before the TTL. The underlying counter is created
  on the FIRST failed attempt, so its raw TTL is positive long before the lockout exists —
  returned unchecked it would show "locked for 14 minutes" beside an account whose next attempt
  would succeed, with the two reads contradicting each other on the same account.

  Argument order mirrors `unlockAccount(email, tenantId)` so the three read as a set, and a test
  asserts all three address the SAME record rather than pinning three copies of the preimage.

- **`authDocumentSecurity()` — the document-level default, derived instead of copied.** An OpenAPI
  contributor carries operations and components, never the document root, so the top-level
  `security` that covers a consumer's OWN routes stays theirs to set. But the scheme it has to
  name, and whether that scheme exists at all, are decided by THIS library's configuration. The
  consumer was left writing a name they do not control.

  Exporting `AUTH_SECURITY_SCHEMES` narrowed that and did not close it: a correct spelling read
  off a constant still leaves "which of the four applies to my deployment" unanswered, and the
  answer takes the guard family and `tokenDelivery` together. Every consumer setting a default was
  re-deriving it by reading this package's source.

  ```ts
  import { authDocumentSecurity } from '@bymax-one/nest-auth'

  security: authDocumentSecurity({ guard: 'dashboard', tokenDelivery })
  ```

  **Pass the option exactly as you wrote it, `undefined` included.** `tokenDelivery` is optional
  on the module, so a deployment relying on the documented `'cookie'` default has nothing to
  forward — and requiring a narrowed value here would have forced `options.tokenDelivery ?? 'cookie'`
  at the call site, putting a library decision back into consumer code one line further out.
  Omission resolves through the same constant the module resolves it with.

  It also settles the part a hand-written default usually gets wrong. Under `tokenDelivery: 'both'`
  the result is a two-entry **list** — OpenAPI reads that as OR, either transport satisfies it.
  Merged into one entry with two schemes it would mean AND, describing a server that demands the
  same credential twice.

  **Reported from a live failure, not from review.** A consumer whose `tokenDelivery` is a
  validated environment enum kept a hard-coded cookie scheme in their document default. Setting
  that variable to `bearer` stopped the process from booting: no cookie scheme is declared in that
  mode, and `assertSchemesDeclared` refuses a default naming one rather than serving a dangling
  reference. Reachable by configuration alone, with no code change and no warning.

  What it does **not** answer is what you mounted — the dashboard schemes are declared only where
  a dashboard controller is registered, and an OAuth-only or platform-only deployment declares
  neither. That row of the README's table is still yours, and the JSDoc says so rather than
  implying the call is sufficient.

  A conformance test now asserts that every scheme this function names is one the contributor
  declares for the same delivery mode. The two derive independently — the requirement from the
  guard family and the mode, the definitions from the resolved options and the registration — so
  nothing but that assertion makes them agree.

### Fixed

- **The sink's own documentation routed consumers into the wiring that drops
  `containsCredential`.** `AuthEmailSink` said `@bymax-one/nest-notification`'s
  `EmailService.send` "satisfies it structurally". True of the shape and false of the semantics:
  passed in directly, as that sentence invites, `containsCredential: true` lands in a property
  that library does not read, while its own switch — `publishProviderText` — stays at its
  default. A relay answering `550` with the offending body quoted then puts a reset code in an
  audit record, from a `send` call that looked correctly wired.

  The JSDoc now states that structural fit is not enough, that an implementation owes a
  **translation** of the flag into whatever its channel calls the same thing, and it names that
  library as both the worked example and the trap, with the adapter to copy. Nothing about the
  types changed; the field was always emitted. What changed is that the documentation stops
  pointing at the one configuration where it is ignored.

  Raised by the `nest-notification` seat, which is taking the symmetric half on its side. Emitting
  `publishProviderText` from here was considered and rejected: it would put another contract's
  vocabulary into this package's published surface, and that field has a rename open upstream.

- **The reuse-detection hook reported a compromise and no way to act on it.**
  `onRefreshTokenReuseDetected` fires on the strongest evidence this library produces — a refresh
  token presented after it was already exchanged, so one of its two holders is not the owner — and
  it received a context whose `ip` and `userAgent` were **empty strings**. `HookContext` declares
  both as required `string`, so the type promised a value the path did not deliver.

  The values were never unavailable: `reissueTokens(oldRefresh, ip, userAgent)` and its platform
  twin have both in scope as their own parameters, and the emit built
  `createEmptyHookContext()` anyway. `userId` says whose account the family belongs to; `ip` and
  `userAgent` are the only description of **who presented** the token. A report carrying the first
  and not the second names a victim and says nothing about the party holding a credential that
  should not exist.

  Both planes now carry them. `sanitizedHeaders` stays `{}` deliberately — the rotation path
  receives the address and the agent, never the header map, so there is nothing to sanitize and an
  invented value would be worse than an empty object a consumer can see is empty.

  Found by a consumer wiring the hook into a real backend and reading the emitted record, not by a
  test: the two specs covering this hook asserted the context as `expect.anything()`, which cannot
  distinguish a populated context from an empty one. Both now pin it exactly.

### Added

- **`AUTH_SECURITY_SCHEMES` is exported from the package entry**, and `AUTH_ERROR_STATUS` now
  also from `./shared`. Two different defects, worth keeping apart: `AUTH_SECURITY_SCHEMES` was
  declared and never re-exported, so there was nowhere to import it from at all;
  `AUTH_ERROR_STATUS` shipped from the server entry and only from there, so reaching it meant
  pulling the NestJS peer dependencies — which the three cases the README points at (a typed
  client, an API document, a browser test) are precisely the ones that must not.

  The scheme names are stable identifiers — renaming one is a break a generated client feels —
  while their DEFINITIONS are derived from configuration, which is why the names are worth
  exporting and the definitions are not. A platform-only deployment guarding its own routes with
  `JwtAuthGuard` has to declare the dashboard access scheme itself, because `schemesFor` gates
  dashboard schemes on `dashboardMounted`; before this it was told to write
  `bymaxAuthAccessCookie` by hand, with nothing checking the spelling, in a section whose whole
  subject is that literals drift from configuration.

  The 1.4.3 entry and the README both said the constant was not public and to use string
  literals. **That advice is now wrong**; the 1.4.3 section is left as written, because it was
  true when it shipped, and this entry is the correction. The README paragraph is rewritten.

### Security

- **The tenant-scoped user port did not bind, and a stale implementation destroyed the password
  hash.** `IUserRepository`'s ten account-naming methods took the tenant as a positional
  `string`. TypeScript accepts an implementation with FEWER parameters, so a consumer who
  upgraded and did not touch their repository still type-checked — proven, not argued:

  ```
  $ tsc --noEmit --strict   # a pre-upgrade implementation against the shipped port
  exit code: 0
  ```

  Two consequences. Their `findById(id)` ignored the tenant, so the cross-tenant read the entry
  below closes stayed open on a clean build, with no error and no warning. And the library calls
  `updatePassword(userId, tenantId, hash)`: a stale two-parameter implementation bound
  `passwordHash = tenantId` and wrote the tenant id into the credential column.

  **Every one of those methods now takes a single object.** An object parameter is structurally
  incompatible with the old positional shape, so the same implementation fails to compile instead
  of failing in production. `TenantScopedUserRef` and the eight params types are exported from the
  package entry, because a consumer implements this port and needs to name what it receives.

  **Apply to a derived backend.** Every `IUserRepository` method that names an account takes ONE
  object now — `findById`, `findByEmail`, `updatePassword`, `updateMfa`, `updateLastLogin`,
  `updateStatus`, `updateEmailVerified`, `updateEmail`, `findByOAuthId` and `linkOAuth`. Destructure
  it and keep filtering on the tenant. **Eight of the ten are keyed by `id`.** Seven of those are
  writes: on Prisma they are still `updateMany({ where: { id, tenantId } })` rather than
  `update({ where: { id } })`, because `update` takes a unique clause and cannot carry the pair.
  The eighth, `findById`, is a **read** — it filters on the same pair through `findFirst`, because
  `findUnique` by id alone can answer with another tenant's row. **The other two are not keyed by
  `id` at all:** `findByEmail` receives `{ email, tenantId }` and `findByOAuthId` receives
  `{ provider, providerId, tenantId }`, and each filters on its own lookup key plus the tenant.

  ```ts
  // before → after, for every signature that changed
  findById(id, tenantId)
  findById({ id, tenantId })

  findByEmail(email, tenantId)
  findByEmail({ email, tenantId })

  updatePassword(id, tenantId, passwordHash)
  updatePassword({ id, tenantId, passwordHash })

  updateMfa(id, tenantId, data)
  updateMfa({ id, tenantId, data })

  updateLastLogin(id, tenantId)
  updateLastLogin({ id, tenantId })

  updateStatus(id, tenantId, status)
  updateStatus({ id, tenantId, status })

  updateEmailVerified(id, tenantId, verified)
  updateEmailVerified({ id, tenantId, verified })

  updateEmail(id, tenantId, email)
  updateEmail({ id, tenantId, email })

  findByOAuthId(provider, providerId, tenantId)
  findByOAuthId({ provider, providerId, tenantId })

  linkOAuth(userId, tenantId, provider, providerId)
  linkOAuth({ id, tenantId, provider, providerId })
  ```

  **This supersedes the note in the tenant-scoping entry below**, which told you to take `tenantId`
  as the _second argument_. Follow that note today and the implementation does not compile:
  `findById(id: string, tenantId: string)` is rejected against `findById(params: TenantScopedUserRef)`
  with `TS2416 — Target signature provides too few arguments`. That loud failure is the entire point
  of the shape.

  What still passes silently is narrower, and worth stating exactly rather than overstating:
  TypeScript accepts an implementation declaring FEWER parameters than the signature, so one taking
  no parameters at all compiles — and so does one that takes the object and never reads `tenantId`
  off it. The compiler rules out a value bound into the wrong slot. It cannot rule out a body that
  ignores the tenant, which is why every method documents the scoping as a MUST.

  The `AuthService` guidance in that note is unaffected:
  `getMe(userId, tenantId)` and `issueTokensForUserId(userId, tenantId, ip, userAgent)` are
  unchanged. The README's example implementation shows the whole shape.

  ```ts
  // before
  await repo.updatePassword(userId, tenantId, hash)
  // after
  await repo.updatePassword({ id: userId, tenantId, passwordHash: hash })
  ```

  The property is pinned by a type test that compiles a stale implementation against the real port
  and requires `tsc` to refuse it, with a positive twin that compiles the current shape — a
  negative test that cannot pass for the wrong reason. Nothing else in the suite can see this:
  every other check reads the declaration, and a positional signature reads as correct in all of
  them. One residual hole is stated rather than hidden: TypeScript always accepts an
  implementation taking NO parameters, which cannot put a value in the wrong slot.

- **Two re-authentication counters were tenant-blind.** `changePassword` and `requestChange`
  scoped their account read and then derived the brute-force identifier from
  `reauth:{flow}:{userId}` — the bare id. A repository id is unique only within a tenant, so
  failures against `t1/u1` spent `t2/u1`'s budget and locked that account out of changing its own
  password or address without any credential, and a success on either side cleared the other's
  count. Both now derive from the injective `userSubject`, and the tests assert the separation
  rather than pinning a digest — a pinned hex string is satisfied by any preimage that produces
  it, so updating the constant after a preimage change keeps the test green with its rule gone.

- **Two tenants could share one session index, one token epoch and one recovery-code claim.**
  The subject every user-derived key is HMACed over was `dashboard:{tenantId}:{userId}`, and a
  bare `:` between two free-form components is not injective. Both halves may legitimately
  contain it — the DTO charset deliberately admits a tenant id like `acme.eu-west-1:prod`, and a
  composite `tenant:user` subject is a documented `sub` shape — so:

  ```
  tenantId 'acme:prod' + userId 'u1'      ->  dashboard:acme:prod:u1
  tenantId 'acme'      + userId 'prod:u1' ->  dashboard:acme:prod:u1   <- same preimage, same HMAC
  ```

  Two unrelated tenants then shared every key derived from it: the session index, the token
  epoch, the five MFA store keys, the three MFA failure counters, the recent-authentication
  marker and — worst — `rcu:`, the claim that stops a recovery code being spent twice. Revoking
  one tenant's sessions swept the other's, and one tenant could spend the other's recovery code.
  That is precisely the cross-tenant revocation the entry below removes, reintroduced through the
  delimiter.

  **Whether a given deployment could reach that collision depends on its user ids, and the two
  halves are not equally exposed.** The `tenantId` half is attacker-chosen by default: it arrives
  in the request body, validated only for length and control characters, and a deployment only
  takes that away by configuring `tenantIdResolver`. The `userId` half comes from
  `IUserRepository`, and the **scheme** is the host's — but the resulting value is not
  automatically outside the caller's reach, because `CreateUserData` carries `email` and `name`
  straight from the registration request. `name` in particular is validated for length and
  nothing else: no charset constraint, so `:` passes. A host that derives its id from either
  field has handed the caller influence over both halves.

  The arithmetic makes the user id the gate. For `{t1}:{u1}` and `{t2}:{u2}` to render the same
  string with `(t1,u1) ≠ (t2,u2)`, one of the two **user ids** must itself contain a `:` — there
  is no way to move the boundary otherwise. Three tiers follow, and they are not the same risk:

  - **Host-generated ids with no colon** (UUID, a sequence): unreachable. The preimage is
    ambiguous in principle and no input can exercise it.
  - **Composite host-assigned ids** (`dept:1234`, a stored `tenant:user` subject): reachable by
    accident. Two unrelated accounts can collide with nobody trying.
  - **Ids derived from caller-supplied input in a way that PRESERVES the delimiter** (the display
    name stored verbatim; a `{name}:{n}` disambiguator): reachable **on purpose**. The attacker
    picks the tenant, then picks a value that splits the preimage where they want, and both
    halves are theirs. `name` is the field that carries this: `@IsString`, `@MinLength(2)`,
    `@MaxLength(128)` and **no charset rule**, so a `:` passes.

    The address is the instructive near-miss. `@IsEmail` does accept a colon —
    `"ana:silva"@x.com` is a valid addr-spec with a quoted local part, and class-validator
    takes it. What saves the scheme is the second half of the condition below: splitting there
    leaves `silva"@x.com`, and that is not a valid address, so no second account can hold it.
    The colon is present and the suffix pair still cannot be formed.

    The qualifier carries the tier, and it is a property of the **sets of values the two sides
    admit**, not of one id and not of the transform that made it. A colon in the id is necessary
    and not sufficient. Both halves have to cooperate:

    > can the id scheme produce two valid ids `u1` and `u2` with `u1 = p + ":" + u2`, **and** is
    > `t + ":" + p` still a valid tenant for some tenant `t` the caller can send?

    Only then does moving the boundary turn one pair into the other. The tenant clause is not
    decoration: a body-supplied tenant is non-empty, at most 128 characters and control-free, so
    a scheme whose only suffix pair needs a 200-character or control-bearing `p` satisfies the
    first clause and is still unreachable.

    A worked pair that clears every validator this library applies:

    ```
    name 'ana:silva' -> id 'ana:silva'      tenant 'acme'      -> dashboard:acme:ana:silva
    name 'silva'     -> id 'silva'          tenant 'acme:ana'  -> dashboard:acme:ana:silva
    ```

    And the case that does **not** qualify despite carrying a colon: a fixed-width
    `sha256:{64 hex}` id. Every id in that scheme is the same length, so none is a proper suffix
    of another, and no tenant makes `t1:u1` equal `t2:u2`. Slugging to `[a-z0-9-]`, or rendering
    a digest as bare hex or base64url, removes the delimiter and settles it a step earlier.

    Read the value sets you can actually store — not the provenance of the input, not the
    transform's reputation, and not one example id in isolation.

  That third tier is the reason the previous wording mattered: it read as though the user id were
  always the host's to control, which would have left this the mildest of the three. The tier is
  narrow on purpose — a note that over-warns gets discounted the same way one that under-warns
  gets ignored, and only one of those failures is visible to whoever wrote it.

  That does not make the fix conditional. A library may not assume the shape of ids its consumers
  assign — it is the same assumption `findById` taking a tenant already refuses to make — and a
  preimage that is injective only for well-behaved input is not injective. But an operator
  reading this entry should be able to tell which side of that line they are on, and the previous
  wording did not let them.

  **This predates the release.** The same preimage shipped in 1.4.3 as `mfaSubject`, backing the
  MFA keyspace; renaming it to `userSubject` and extending it to `sess:`/`ep:` widened the blast
  radius rather than creating it.

  The dashboard arm now carries a length prefix —
  `dashboard:{utf8ByteLength(tenantId)}:{tenantId}:{userId}` — which makes the split unambiguous
  while rejecting no identifier, and the charset is deliberately permissive. The platform arm has
  one component after the plane and is unchanged.

  **The prefix counts UTF-8 bytes, not characters**, and the contract says so: JavaScript's
  `String.length` counts UTF-16 code units while Rust's `str::len()` counts bytes, so `açaí` is 4
  by one measure and 6 by the other. A character count would agree for ASCII and derive different
  keys on the first accented tenant id — a split between the paired libraries that shows up only
  in production, in one locale.

  **Apply to a derived backend.** The MFA keyspace relocates too, on top of the session and epoch
  migration described below, under the same first rule — copy state forward, never drop it — but
  **not** under the same fan-out. Those keys already carried the tenant, so the remap is 1:1 for
  every pair, with one exception that is the entire point of this entry: a pair that was
  **colliding** shared one old key, and that key has to be written to each of the pairs that shared
  it. There is no way to tell from the old key which of them last wrote it, so copy it to all of
  them and let the safe direction win — for `rcu:`, a claim present on a code that was never spent
  costs one unusable recovery code, while a claim missing on a code that WAS spent makes it usable
  again. The MFA keys are where dropping is least acceptable for exactly that reason.

- **Suspending one tenant's user revoked another tenant's.** The session index and the token
  epoch were keyed on the bare user id — `sess:{userId}` and `ep:{userId}` — while the status
  cache beside them had been tenant-scoped for releases. `IUserRepository.findById` takes a
  `tenantId` precisely because ids may not be unique across tenants, so on a deployment that
  numbers users per tenant, deleting or suspending `t1/u1` swept the sessions and bumped the
  token epoch of `t2/u1`. A **credential-free cross-tenant revocation**, reachable by anyone who
  can get an account suspended in their own tenant.

  Both keys now derive the way every other account-naming key in this library already did:
  `{prefix}:{hmac_sha256(hmacKey, userSubject)}`. The **derivation** was not invented here — it is
  what the five MFA store keys, the three MFA failure counters and the recent-authentication
  marker have used since they were fixed for the same reason, and the wire contract already
  carried its argument. The two joining it close the gap between what `recentAuthKey`'s own
  documentation claimed — _"keyed by HMAC rather than the raw id, like every other user-derived
  key in this library"_ — and what was true.

  The **subject** those keys are derived from does change in this release, and the entry above is
  why: it is now `dashboard:{utf8ByteLength(tenantId)}:{tenantId}:{userId}` on the dashboard plane
  and `platform:{userId}` on the platform one. The form it inherited from the MFA keyspace —
  `dashboard:{tenantId}:{userId}`, without the length prefix — is the one that was not injective.

  The HMAC is the second half and it matters on its own: rust-auth reads this keyspace, so a
  bare id there was an account identifier in the clear to anyone with store access. A user id
  carries too little entropy for a plain digest to hide, which is why the identifier preimages
  are HMACed rather than merely hashed.

  The platform plane keeps no tenant segment. Its admins are cross-tenant and have none, exactly
  as `userSubject`'s platform arm has always said.

  **Apply to a derived backend.** The five `SessionService` methods —
  `createSession`, `listSessions`, `revokeSession`, `revokeOtherSession`,
  `revokeAllExceptCurrent` — now take a **single object** instead of positional arguments:

  ```ts
  // before
  await sessions.listSessions(user.sub, currentHash)
  // after
  await sessions.listSessions({ userId: user.sub, tenantId: user.tenantId, currentSessionHash })
  ```

  The object is the point, not a style preference. Threading the tenant through positionally put
  a second `string` beside `userId`, and the old two-argument call **still compiled** against the
  new signature — binding the session hash to `tenantId` and returning an empty listing that is
  indistinguishable from "this user has no sessions". On `revokeSession` the same transposition
  is a revocation that silently reaches nothing. A named field cannot be transposed; the worst it
  can be is misspelled, which the compiler catches. `CreateSessionParams`, `ListSessionsParams`,
  `RevokeSessionParams` and `RevokeAllExceptCurrentParams` are exported from the package entry so
  a caller can name the shape.

  `AuthService.revokeAllSessions` takes the same treatment and for the same reason — two
  unconstrained strings side by side, where `revokeAllSessions(user.tenantId, user.id)` compiled,
  derived an unrelated subject and returned normally:

  ```ts
  await auth.revokeAllSessions({ userId: user.sub, tenantId: user.tenantId })
  ```

  Also taking the tenant they always needed: the three
  `AuthRedisService` entry points (`invalidateUserSessions`, `getUserTokenEpoch`,
  `bumpUserTokenEpoch`), whose `kind` argument also **loses its default** — a positional tenant
  next to a positional plane is a transposition nobody notices, and the two call sites that
  passed `'platform'` in what became the tenant slot compiled silently until the default was
  gone. If you call any of these, pass `user.tenantId`; on the platform plane pass `undefined`
  and name the plane.

  `readSessionOwner` now answers `{ userId, tenantId }`. Logout takes both off the record the
  refresh token just proved possession of, rather than from a caller who could aim the
  revocation at a colliding id. A record written before this carries no tenant: the index revoke
  is skipped rather than guessed, and the session still dies because `rt:{hash}` is deleted
  either way.

  **This is a paired wire change and it has no compatibility path.** `sess` and `ep` are pinned
  in `conformance/wire-contract.json` and byte-shared with `@bymax-one/rust-auth`; a backend on
  the old shape writes `sess:{userId}` while one on the new shape reads `sess:{hmac}`, so
  sessions survive a revoke-all that never saw them. **Both libraries must ship this in the same
  release.**

  **Three paths now fail closed on a dashboard subject with no tenant**, because an absent
  tenant interpolates as the literal text `undefined`, so `userSubject` builds
  `dashboard:9:undefined:{userId}` — a keyspace belonging to no tenant, in which nothing has ever
  been written. The MFA flows already refused a blank tenant for exactly this reason; these three did
  not.

  - `AuthRevocationService.isAccessTokenRevoked` **failed open**: it read the epoch under
    `dashboard:9:undefined:{sub}`, got `0`, and reported a bulk-revoked token as valid. It is
    exported for callers that never pass a guard — a realtime bridge checking a socket — and its
    payload type marks `tenantId` optional, so the omission is a shape a caller can produce. A
    dashboard payload without a tenant is now treated as **revoked**, without touching the store.
  - `reissueTokens` accepted a **pre-upgrade record**: `parseSession` validates `userId`, `role`
    and `mfaEnabled` but never `tenantId`, so a session written before this change rotated into
    `dashboard:9:undefined:{userId}` and minted an access token with no tenant claim — one every
    dashboard guard then refuses. The caller held a session that could be neither used nor
    revoked. Both the primary and the grace-recovery path now refuse it as
    `REFRESH_TOKEN_INVALID`; the platform plane is exempt, its subject carries no tenant segment.
  - `revokeFamily` derived an index for such a record and pruned a key nobody writes while the
    real index kept every member. It now omits the index, exactly as logout already did.

  **Deploy this as a cutover, not a rolling upgrade.** Drain the pods on the old release before
  the new ones serve. The MFA keyspace is where this bites hardest: `mutate`'s transition lock,
  which serializes the read-modify-write on the recovery-code list, is keyed by the same subject
  as everything else — so two pods that disagree about the subject take **different locks and do
  not exclude each other at all**, and the `rcu:` claim that stops a code being spent twice splits
  the same way. The library carries a fallback for the _pre-tenant_ preimage but deliberately none
  for the tenant-scoped one this release replaces: a fallback is compatibility weight for a
  deployment shape the cutover removes the need for.

  **A live keyspace must be migrated, not dropped.** Deleting the old keys is unsafe in both
  directions, and each direction is a hole rather than an inconvenience.

  **On the dashboard plane the migration is a fan-out: one old key becomes N new ones.** The old
  keys are tenant-blind — `ep:{userId}` and `sess:{userId}` name a bare user id — which is the
  defect this release removes, so a single old key served **every** tenant that has a user with
  that id, and each of those pairs derives its own key now. Copying an old key to one derived key
  and dropping it migrates one tenant and silently resets all the others: for them it is not a
  partial migration, it is exactly the deletion described below. Enumerate the tenants that user
  id appears in and write every one of them. On the platform plane the mapping is 1:1 — that
  subject carries no tenant — so the fan-out is a dashboard-only obligation.

  Deleting an old `ep:{userId}` does not expire the tokens it revoked. `getUserTokenEpoch` answers
  `0` for an absent key — `Number(null)` is `0`, and that is deliberately the "never bumped"
  default — and under `0` the `stamped < epoch` test is false for **every** token. A password
  reset, an MFA reset or a sign-out-everywhere that had already invalidated an access token is
  undone by the migration, and that token works again for the rest of its lifetime. Epochs must be
  **copied to every derived key the old one served**, each with at least the old value and at
  least the remainder of its TTL, and only then dropped. An epoch may never move backwards.

  Deleting an old `sess:{userId}` does not end the sessions it listed. Its `rt:`/`rp:` members
  outlive the index and become unreachable: a later revoke-all reads the new, empty index, finds
  nothing to delete, and reports success while those refresh tokens keep rotating. Either re-add
  the members under the derived index keys, or delete the member keys and their `sd:` details
  **before** dropping the index. The second costs a forced re-login and is the safer of the two;
  the first preserves sessions and must be done atomically per user.

  Re-adding is where the fan-out bites hardest, because the old index **mixes tenants**: its
  members are the sessions of every tenant's user with that id, so emptying it into one derived
  index would hand that tenant another's live sessions — worse than the collision being fixed,
  because it turns a shared keyspace into a listable, revocable cross-tenant handle. Partition
  instead: every member names an `rt:`/`rp:` record carrying its **own** `tenantId`, so read the
  record, derive that pair's index, and place the member there. A member whose record is already
  gone is a dead session and is dropped rather than guessed at.

  **Both obligations apply to the PLATFORM twins, `pep:{userId}` and `psess:{userId}`, which this
  release relocates identically.** They are the easier pair to forget and the worse pair to get
  wrong: a platform epoch left behind revalidates previously revoked **admin** JWTs, and a
  platform index left behind hides an admin's live refresh sessions from revoke-all. The platform
  subject carries no tenant segment — `platform:{userId}` — but the HMAC relocates the key just as
  it does on the dashboard plane, so "we have no tenants" is not a reason to skip either step.

- **The dashboard user port let every account read and write skip the tenant.** The sibling half
  of the entry above, on the layer the keyspace fix cannot reach. `IUserRepository` documented the
  rule — _"ids may not be unique across tenants"_ — and then declined to enforce it, in three
  shapes that hid one another because they sat on adjacent lines:

  - `findById(id, tenantId?)` took the tenant as **optional**, for _"internal admin flows where
    cross-tenant access is intentional"_. All twelve of this library's own call sites omitted it,
    and not one was such a flow: `getMe`, `changePassword`, the email-change request and confirm,
    the three invitation authority checks, the OAuth re-fetch, the session-limit resolver, the
    WebSocket ticket snapshot and the password-reset fingerprint all read the account by bare id.
    On a host that numbers users per tenant, each of those could resolve **another tenant's row**
    — and then decide status, role, MFA state or a password change against it.
  - Six mutators — `updatePassword`, `updateLastLogin`, `updateStatus`, `updateEmailVerified`,
    `updateEmail`, `linkOAuth` — took **no tenant at all**, under JSDoc telling implementations
    they MUST scope the write. An obligation the signature does not permit fulfilling is not a
    contract; the implementation has nothing to scope by.
  - `updateMfa` typed its tenant `string | undefined` beneath a sentence promising it was _"never
    omitted for a dashboard account"_.

  Every method now requires `tenantId: string`, positioned immediately after the account id, and
  the library passes it everywhere. `MfaService` gained `assertDashboardTenant`, an assertion
  signature splitting the dashboard half out of the existing `assertPlaneTenant` so the guard the
  entry points already ran narrows the type instead of only throwing.

  **The rule is now a test, not a paragraph.** `test/e2e/tenant-scoped-port.e2e-spec.ts` reads the
  port's TypeScript AST and fails when a method can name an account without a tenant, when the
  tenant is typed anything but `string`, when it does not follow the id, or when
  `IPlatformUserRepository` — whose admins belong to no tenant — grows one. It also compares the
  README's example `PrismaUserRepository` signature-for-signature against the port: that example
  is what a consumer pastes in, and it had drifted to `update({ where: { id } })` on six mutators,
  a query that crosses tenants by construction. Prose does not close by grep.

  **Apply to a derived backend.** **Superseded — see the object-parameter entry above.** The
  positional shape described here no longer compiles against the port: written as this note
  describes it, the implementation is rejected with `TS2416`. Kept as written because this entry
  describes the release it shipped in; the note above is the one to follow.

  Your `IUserRepository` implementation must take `tenantId` as
  the second argument of `findById`, `updatePassword`, `updateMfa`, `updateLastLogin`,
  `updateStatus`, `updateEmailVerified`, `updateEmail` and `linkOAuth`, and must filter on it. On
  Prisma that means `updateMany({ where: { id, tenantId } })` rather than
  `update({ where: { id } })` — `update` takes a unique clause and so cannot carry the pair. Two
  service methods take the tenant too: `AuthService.getMe(userId, tenantId)` and
  `AuthService.issueTokensForUserId(userId, tenantId, ip, userAgent)`; pass `user.tenantId` from
  the verified claims. The README's example implementation shows the whole shape.

### Fixed

- **The compromise line left `userId` empty on repeat attack traffic.** `revokeFamily` resolves
  the owner by reading the first LIVE member of the token family. On the second and later replay
  of an already-revoked family there is none — the consumed marker outlives the sessions it points
  at, so reuse is detected again while every record that could name the owner is gone — and the
  line read `userId= familyId=…`.

  That is an empty field on what this library's own documentation calls the strongest evidence of
  compromise it produces, and `userId` is the only field an on-call can act on. It emptied
  precisely on **repeat** attack traffic, which is the traffic worth reading.

  The line now says what is unknown and what was measured:
  `userId=<unknown: no live session remains in this family to name it>`. An empty field reads as a
  defect in the logger and makes a reader distrust the tool instead of the event; a family with no
  readable member is itself the fact worth seeing. The `familyId` is still named, because it is
  the only handle left on the lineage.

  It names the observation and not a cause on purpose. `readFamilyOwner` answers with nothing for
  three different reasons — every member record gone, a member whose JSON will not parse, a member
  carrying no `userId` — and only the first is the already-revoked case, which even then cannot be
  told apart from ordinary TTL expiry. A line asserting "already revoked" would send an on-call
  looking for a revocation during what may be store corruption.

  Reported by the `@bymax-one/bymax-one` seat from a measured audit against real Postgres and
  Redis — two runs of the same path, one populated and one not. The cause was traced rather than
  guessed, and it also explains their second observation: a `revoked` line with no `detected` line
  before it is the same repeat replay.

- **The README's own contract test could not fail for a name mentioned anywhere in a barrel.**
  It searched the barrel's SOURCE TEXT for the identifier, so a name in a comment, a JSDoc
  paragraph or an internal import satisfied it without being exported. `src/client/index.ts`
  carries the sharpest instance — a comment reading _"Constants like `AUTH_ERROR_CODES` and
  `AUTH_ROUTES` stay [in shared]"_ — so a README documenting either import FROM `/client` passed
  on the strength of the very sentence saying it does not export them. Measured: across the five
  barrels, 77 capitalised tokens appear in text without being exports.

  It now reads the barrel's export DECLARATIONS from the TypeScript AST, and four arms joined it:
  no barrel may `export *` (which would name nothing and make the check under-report); the README
  may not call a symbol non-public that a barrel exports (the contradiction this release ships the
  fix for); the documented subpaths are checked against **`package.json#exports`** rather than the
  suite's own hand-kept map, which agreed with the manifest only for as long as somebody kept both
  in step; and every published subpath must have a source barrel mapped, because an unmapped one
  was skipped silently by the arms above.

  The scheme-table check had the same defect in a second form: it searched the **whole README** for
  each scheme name, so deleting the `controllers.platform` row still passed — the name appears
  three more times below the table. That table had already lost a row twice, under a check that
  was running the whole time. Completeness is now asked of the table alone; invention is still
  asked of the whole document, because a name the prose made up is wrong wherever it sits.

  And the claim that `AUTH_ERROR_STATUS` ships from `/shared` was prose, which this suite does not
  read — removing the export left it green. It is shown as an import now, which the suite does
  read.

- **A rate-limited refresh signed the user out of a session that was still valid.**
  `createAuthFetch`'s refresh reduced the response to `response.ok`, so `429`, `401`, `503` and a
  `404` from a mistyped `routePrefix` arrived at the caller as one indistinguishable `false` — and
  the caller treats `false` as expiry. Measured by a consumer against a real browser round; twelve
  browser specs passed on both runs that produced the finding, so no green suite covered it.

  `performRefresh` now returns a `RefreshOutcome`: `{ ok: true }`, or `{ ok: false, reason, status }`
  where `reason` is `'rejected'` (a 401, **or a 403 whose error code names a terminal account
  state** — the server looked at the credential and refused it, so `rejected.status` is `401` or
  `403`), `'unavailable'` (it answered, but not with a session) or `'unreachable'` (no answer at
  all).
  **`onSessionExpired` now fires only on `'rejected'`.**

  403 is decided by the error **code**, because the route answers it for two unrelated reasons.
  `TrustedOriginGuard` covers `/refresh` and answers `auth.untrusted_origin` with 403 — reading
  that as expiry would sign out every user of a deployment whose `trustedOrigins` is wrong. But
  `refresh` also revokes every session before rethrowing a blocked-account status
  (`auth.account_suspended`, `auth.account_banned`, `auth.account_inactive`,
  `auth.pending_approval`), and there the session really is over. The wrapper reads the code
  itself, since it drains the refresh body and the caller only ever sees the original response.

  A new `onRefreshFailed?: (failure: RefreshFailure) => void` reports **every** failure with its
  reason and status, before the expiry decision. That is what makes the answer to _why_ usable: a
  rate limit deserves "retrying", a dropped connection deserves "you appear to be offline", and
  only a refused credential deserves the sign-in screen.

  A `429` branch was offered and declined by the consumer who found it: _"the refresh needs to
  report why it failed, not whether"_. A boolean with one carve-out reproduces the same defect for
  whichever status matters next.

  **Behaviour change for consumers.** Before, any refresh failure invoked `onSessionExpired`. Now a
  dropped connection, a rate limit or a server fault does not — the caller still receives the
  original `401`, so a failed request stays failed, but it no longer receives a claim that the
  session is over. If you relied on the callback to mean "the refresh did not succeed", read the
  `reason` instead: `RefreshOutcome` and `RefreshFailureReason` are exported from
  `@bymax-one/nest-auth/client`.

### Security

- **No error object reaches the logger any more.** Twenty-seven log sites passed the thrown value
  as Nest's second `Logger` argument, which prints its `stack`. On every one of those paths the
  thrower is code this library does not own: a hook, an OAuth plugin, the consumer's repository,
  a Redis client — and in `AuthExceptionFilter`'s case, literally anything the surrounding
  application threw. None of them hands the logger an error object any more, and on the twenty
  sites where the caller could not name what the thrower held, **nothing the thrower authored is
  published at all** — `describeChannelStatus` reports the shape of the failure (that a throw
  happened, and how many links its `cause` chain has) and reads neither `message` nor `name` nor
  `stack`. Where the caller CAN name the values it passed in, `describeError` still publishes the
  text with those removed.

  **An empty redaction list is the shape that looked safe and was not.** `describeError(err, [])`
  publishes the thrower's `name` and `message` with an empty list asserting there is nothing to
  remove — an assertion none of these call sites can make, because every thrower on them is
  consumer code: a repository handed `findByEmail(dto.email, tenantId)`, a hook handed the IP and
  user agent, a `maxSessionsResolver` handed the full `AuthUser` including the password hash, a
  repository call carrying re-encrypted MFA material. A consumer error that quotes its own input
  put those in the log. The empty list did not make the line safe; it removed the only defence
  being attempted while reading like one. The form is now banned outright and the guard suite
  enforces it.

  **A partial list is the same defect with a longer sleeve.** Seven more sites named one to three
  fields while the thrower had been handed a whole object: every `afterRegister`, `afterLogin`,
  `afterEmailVerified`, `afterPasswordReset`, `afterInvitationAccepted` and `onNewSession` hook
  receives the complete `SafeAuthUser`, so a hook throwing `new Error(user.name)` published a name
  that no list mentioned. Those are opaque now too. What survives is the rule the list was always
  meant to express — **name the values the thrower actually received** — which three sites can
  still satisfy honestly, because they hand a repository or a hook exactly one identifier and
  name exactly that.

  Those three also had the list naming the wrong string: `describeError(err, [logSafe(user.id)])`
  redacted the SANITISED id, and `logSafe` returns `<malformed>` for precisely the ids worth
  worrying about — so the value the repository was handed was not in the list at all. They name
  the value as passed now, and the guard rejects any redaction list containing a call.

  **The highest-value site was not in the original report.** `OAuthService.handleCallback` wraps
  `plugin.exchangeCode(code, codeVerifier)` and `plugin.fetchProfile(accessToken)`. The plugin is
  consumer code that RECEIVED all three, and an HTTP client attaching its request config to the
  error is the ordinary case rather than an exotic one — axios does it by default. A live access
  token could reach the operator's pipeline through a rejection this library then logged in full.
  The handler publishes nothing the plugin wrote. Naming the three values was the first fix and it
  was the weaker half by its own reasoning: redaction is a substring match, so it holds for a token
  the plugin echoed as given and not for one it re-encoded — and a token inside a base64 or
  URL-encoded request body is not present as written. The test drives exactly that: the plugin
  echoes the token base64url-encoded, and the line contains neither form.

  The second was found by the guard rather than by reading: `AuthExceptionFilter`, whose parameter
  is called `exception`, not `err`. It is the branch a re-thrown mail-channel error lands in under
  `onDeliveryError: 'rethrow'` — this library's own documentation says so — so it is the most
  exposed log site of the set, and a name-based sweep walked straight past it.

  **What you lose:** the stack trace for a hook, plugin or repository failure. That stack belongs
  to the consumer's own code, which can log it where the audience is known; a library's log line
  reaches a wider one. Same argument that took the recipient address out of the delivery-failure
  line. On the twenty opaque sites you also lose the message and the error's class; what remains
  is that a failure happened, where, and how deep its `cause` chain ran.

  `redactSecrets` was hardened in the process. It read `.length` off each element, so a single
  `undefined` in the list threw a `TypeError` — out of a `catch` block, turning a failure the
  caller meant to absorb into an unhandled rejection with no log line at all, which is worse than
  the leak it exists to prevent. It is exported, so a consumer reaches that edge from plain
  JavaScript. Found when a caller named a field the compiler believed was a `string`; the suite
  did not fail an assertion, it crashed the worker.

- **A consumer-supplied identifier could forge a second record in the log.** Every value this
  library interpolates into a log template now passes a guard: `logSafe` for identifiers,
  `maskEmail` for addresses, `describeError` for a rejection's own text. Forty-eight
  interpolations did not, across nine files.

  `IUserRepository` places no character constraint on `id`, `role` or `tenantId` — `role` is a
  bare `string` in the interface — so a value carrying CR/LF closes the log record and opens one
  the reader attributes to this library. That is the attack `logSafe` was written for.

  **The convention already existed and had been applied to `tenantId` at fourteen sites.** It was
  never extended to anything else, and the omission was invisible because it sat on the SAME
  LINES: `userId=${user.id} tenantId=${logSafe(tenantId)}` reads as deliberate until you ask why
  one half is wrapped and the other is not.

  Two sites went further and stringified a rejection straight into the line
  (`logout: session cleanup failed — ${String(err)}`). `String()` strips nothing and bounds
  nothing; those now go through `describeError`, which does both. The rejection is Redis's rather
  than a mail channel's, so no credential is implied — but the failing key it names embeds the
  consumer's user id.

  A guard suite (`test/e2e/log-injection-guard.e2e-spec.ts`) now walks every `this.logger.*` call
  in `src/` and fails on any interpolation that is neither guarded nor named in an explicit
  allowlist of values this library authors. It fails **closed**: a new interpolation breaks the
  build until somebody decides which it is. The guard call must BE the whole expression —
  `${logSafe(a) || attackerValue}` is rejected, as are a concatenation, a ternary arm, and a
  helper whose name merely starts with a guard's.

  It reads the **TypeScript AST**, not the text. Three hand-rolled scanners preceded it and each
  was fooled by ordinary punctuation: a comma inside a message read as an argument separator, a
  `)` inside a template's literal text ended the call early, and a guard's name matched anywhere
  in the expression. Parentheses and quotes inside string literals defeat every version of that
  approach, and a gate whose parser can be fooled by punctuation is not a gate. It caught the two `String(err)` sites on its first
  run, which is the argument for it — forty-eight had drifted silently under a convention that
  lived only in reviewers' heads.

  Two corrections to the walker itself, both held by synthetic fixtures because `src/` has no
  example of either. It now knows `fatal`, the sixth level Nest 11's `Logger` exposes — a level
  list has to be complete rather than sufficient, and the first `this.logger.fatal(...)` anyone
  wrote would otherwise have been invisible to a gate claiming to walk them all. And it no longer
  descends into a guard's argument: what reaches the record is the guard's OUTPUT, so
  ``logSafe(`id=${user.id}`)`` was being reported twice, once as guarded and once as bare, failing
  a line that cannot carry a control character. A false positive on correct code is how a gate
  gets weakened by whoever hits it next.

  Requires no action from a consumer: `logSafe` returns an ordinary identifier unchanged, so log
  lines are byte-identical unless a value actually carried a control character, in which case the
  field is replaced with `<malformed>` and the record stays one record.

  **`maskEmail` was one of those guards and did not enforce the boundary.** It preserves the
  domain verbatim to keep the line useful to an operator, so `a@example.com\nforged` masked to
  `a***@example.com\nforged`: the address was hidden and the injection was not, and being on the
  allowlist meant the gate reported those sites as safe. Masking and record safety are two
  separate duties and the helper owed both; it now passes its result through `logSafe`. The
  addresses reaching those lines are not all DTO-validated — `profile.email` is whatever an OAuth
  provider's userinfo response contained and `oldEmail` is whatever the host's repository stored,
  so `@IsEmail()` saw neither. The allowlist's claim is now a test rather than a sentence: every
  name on it is fed a value carrying LF, CR, NEL and both Unicode separators, and must return
  something that cannot end a record. `safeLogLine` was removed from the allowlist in the same
  pass — it is a check on a fully composed line, not a field guard (`safeLogLine(raw, [])` is
  `raw`), and it appears inside no interpolation in `src/`.

- **`onDeliveryError` takes a per-message map, so an opt-in stops being all-or-nothing.** It was one
  switch for all ten messages. A deployment sets `'rethrow'` for a specific benefit — deleting an
  undelivered reset token early, not recording "verification sent" for a send that failed — and the
  same setting then handed it the channel's **original, unlaundered** error on every other path.
  Five messages render a credential, and those two flows are two of the five — so the bare form
  reached three further credential-bearing paths that neither flow asked for.

  ```typescript
  new DefaultAuthEmailProvider(sink, {
    onDeliveryError: { passwordResetToken: 'rethrow', emailChangeVerification: 'rethrow' }
  })
  ```

  A message left out keeps `'swallow'`, so the safe value is what you get by saying nothing and
  widening the opt-in is always explicit. A bare `'swallow' | 'rethrow'` still works and still
  applies to all ten. A key the catalogue does not know is dropped — a typo leaves the message
  swallowing, never exposed. The resolved policy is read from a `Map` and built by iterating the
  deployment's own entries, so no lookup walks a prototype chain.

  `AUTH_EMAIL_KINDS`, `AuthEmailKind` and `DeliveryErrorPolicyMap` are exported. A catalogue entry
  added without a matching kind fails to compile.

- **`AuthEmailSink.send` now states which message it is carrying and whether it holds a live
  credential** — anywhere in the rendered message, subject included, since all three fields reach
  the sink. `kind` and `containsCredential` are always set. The obligation is in the port's own
  documentation, where an implementer meets it: **a sink must not publish the content of a message
  flagged `containsCredential`** — not in an error it throws, not in a log line, not in an audit
  record that outlives delivery.

  This is a statement of fact, **not** protection, and the docs say so plainly. Once the body leaves
  `send`, what happens to it belongs to the sink. It is delivered at the only moment a sink could
  act on it.

  **A rendering can declare a credential its kind does not imply.** `AuthEmailMessage` gained an
  optional `containsCredential`, OR-ed with the kind's baseline. `messages` replaces a renderer
  outright, so a product whose own `mfaEnabled` copy hands the user recovery codes has turned a
  notice into a credential-bearing message while its kind still reads `mfaEnabled` — and the sink
  would have been told `false` about a body carrying a live secret. That is the flag being _wrong_,
  which is worse than the flag being merely non-protective. The combination is one-way: a renderer
  can only add. Returning `containsCredential: false` from an override of `passwordResetOtp`
  changes nothing, because a consumer does not get to switch off a statement this library makes
  about its own messages.

  Why a flag and not a list of values to redact: that was measured and rejected. Redaction is a
  substring match, so it holds for a value quoted as written and not for the same bytes re-encoded —
  a relay may answer with the body in base64, and then no list matches. A categorical "publish none
  of this message" has to find nothing, which is the only shape that survives an encoding it cannot
  predict. The same reasoning took every channel-authored byte out of this library's own log lines.

  Adding fields to the input is not breaking for a sink: an implementation taking fewer properties
  still satisfies the port.

- **A one-time code could reach the operator's log in clear text when the mail relay rejected the
  message.** `DefaultAuthEmailProvider` logged the raw error object on a delivery failure. The
  comment justifying it read "the error is the channel's own, not the rendered body" — and a
  measurement against a real relay disproved exactly that premise. A policy, DLP or anti-spam
  relay answering `550` **quotes the offending content**, so the channel's error _is_ the rendered
  body, and for this provider that body carries a live password-reset OTP, an email-verification
  OTP, a reset token, an email-change token or an invitation token. The credential landed in the
  log pipeline valid until it expired. Reported by the `@bymax-one/nest-notification` seat from a
  run measured on a real relay, where the code captured from the SMTP `DATA` appeared verbatim in
  the consumer's error entry under the same request id.

  **The rule that came out of it, after four weaker ones failed: this library publishes nothing a
  mail channel authored.** Not the error's `message`, not its `name`, not the rendered subject —
  and not on "credential paths" only, but on every path. What a delivery failure logs is the
  message's own label and, per link of the error's cause chain, an opaque stand-in:

  ```
  delivery failed sending passwordResetOtp: <error>
  ```

  Every part of that line is text this library wrote. The guarantee is simpler to hold than any
  amount of stripping, and it is what the four earlier attempts each failed to reach.

  **Why redaction is not enough.** It is a substring match, so it assumes the credential reaches
  the error the way this library wrote it. A relay is free to quote what it rejected in transfer
  encoding instead, and base64 is the ordinary case. Measured: the whole reset-code body is 96
  base64 characters, and the first 200 characters of the line decode straight back to the OTP.

  **Why a length cap is not enough either.** The encoding runs from the body's FIRST byte, so the
  code sits in the first sentence, well inside any cap that leaves enough text to decode. A bound
  on volume was never a bound on disclosure, and this changelog described it as a second lock
  before the measurement above.

  **Why validating the `name` by shape is not enough.** Closing only `message` moves the leak one
  field over: an error class built around a relay reply is a normal thing for a mail client to do.
  Requiring the name to look like an identifier excludes a quoted body and does **not** exclude an
  encoded one — `MTIzNDU2` is the base64 of the OTP `123456`, eight characters, alphanumeric,
  leading letter, a valid identifier by any such rule, and reversible by anyone reading the log.

  **Why redacting the rendered subject is not enough.** A subject comes from the `messages`
  catalogue, which a consumer may override with arbitrary code. Redaction only ever covered a
  subject that reproduced a value verbatim, and `Code 123-456` for the OTP `123456` is a
  reasonable-looking thing to write. The line carries a fixed label instead, which also identifies
  the message more stably for anyone parsing it.

  **Nothing is kept.** The line carries the message's label and, when the chain has one, the
  `<error>` stand-in per link — no status, no name, no message. A parsed SMTP status survived
  several rounds on the reasoning that a value rebuilt from a validated grammar cannot carry body
  content, and the test that finally settled it is whether the output DEPENDS on the secret. It
  does: an OTP of `424242` grouped as `424-242` at the head of a quoted body publishes `424`, and a
  different code publishes different digits. That is derivation, not the coincidence that `550
5.7.1` reassembling into `550571` turned out to be — and no grammar separates a reply from body
  text shaped like one, because a reply code and a grouped credential prefix are the same three
  digits and a separator.

  What an operator loses is the transient-versus-permanent split, which their mail provider's own
  dashboard carries. What they keep is which message failed, which is the half this library is the
  only source for.

  **The same defect was one port over, in the breach checker.** `IPasswordBreachChecker.isBreached`
  receives the PLAINTEXT PASSWORD by contract, so an error it raises is a place the plaintext can
  be — an HTTP client that echoes the request it failed on is the ordinary shape. The fail-open
  handler passed that error straight to `logger.error(msg, err)`, publishing it with its stack and
  whatever the client hung on it, under a comment claiming the plaintext never reached the logger.
  **Nothing** from that error reaches the line now — not the object, not a description, not a status
  parsed off its front. The first fix described it with `describeChannelStatus` and was wrong in a
  way worth recording: that helper validates the SMTP reply grammar, and a breach checker is not an
  SMTP channel. A password of `424 Correct Horse!` echoed back parses as the reply `424` and
  publishes the first three characters of the credential. Right tool, wrong port. No status is lost
  by dropping it, because an HTTP checker's own code would have to come from a structured field the
  interface does not expose.

  Two DTO comments carried the same over-claim (`RegisterDto.password`,
  `AcceptInvitationDto.password`: _"never logged or persisted in plaintext"_) and now say **by this
  library**, pointing at the ceiling. Found by sweeping for the CLAIM rather than for the wording
  already corrected — the method comes from the `@bymax-one/nest-notification` seat, who found two
  more in their own README the same way. A sweep by phrase misses the siblings written in other
  words, and the most scannable claim in a file is rarely worded like the one you just fixed.

  **What still needs you: `onDeliveryError: 'rethrow'`.** What the provider re-throws is the
  channel's original error, deliberately unaltered — a caller that opted into that policy did so to
  branch on the channel's codes, and handing it a laundered replacement would take those away. So
  the quoted body travels with it. Whatever catches it must not log it raw, and must not merely
  redact it either: describe it with **`describeChannelStatus`**, which is exported for exactly
  this. Deployments on the default `'swallow'` policy need no action.

  **Apply to a derived backend:** nothing to change for the fix itself — it is internal to the
  provider. **Three** things to check.

  If you parse the log line, it changed from `delivery failed for "<subject>"` with the error
  attached as a second argument to a single string, `delivery failed sending <label>: <error>`,
  with `<-` between cause links and no status anywhere in it; `<label>` is a fixed name this
  library owns (`passwordResetOtp`, `mfaEnabled`, …) and the rendered subject is gone.

  If you run `onDeliveryError: 'rethrow'`, audit what your handler does with the error, per the
  paragraph above.

  And **the three MFA notices no longer reject the operation that triggered them** — enabling a
  factor, disabling one, and resetting one now send detached, with the failure logged instead. A
  deployment on `'rethrow'` that relied on an undelivered MFA notice failing the request will stop
  seeing that failure. The change is deliberate: by the time the notice is sent, the factor is
  already enabled or removed, and answering the caller with an error reports a change that HAPPENED
  as one that did not. The other seven messages are unaffected — `'rethrow'` still surfaces their
  failures, which is the whole reason the two flows that react to a throw opt in.

  One more, if you catch errors from `EmailChangeService.requestChange` or
  `InvitationService.invite`: **what they throw is now laundered.** Both awaited the provider with
  no handler, so a rejection travelled to your code carrying the channel's own error — its
  `message`, its `name`, whatever fields your mailer attached. They now throw
  `new Error(describeChannelStatus(err))`, whose message is the opaque description and nothing
  else. This is not about `'rethrow'`: a custom `IEmailProvider` that throws is laundered here too.
  The reason is that on these two paths the caller **is this library** — the rejection reaches
  `AuthExceptionFilter`'s unknown-exception branch, which logs it — so propagating the original
  publishes the credential through this library's own filter, with no consumer given a chance to
  contain it. The HTTP response is unchanged: that branch answered `auth.internal` with the generic
  message before and does now.

  Not exploitable by an unauthenticated caller on its own — it requires a relay configured to
  quote rejected content — but it needs no attacker at all where such a relay is in the path, and
  the value exposed is a working credential.

### Changed

- **Stryker deletes its sandbox even when the run fails (`cleanTempDir: "always"`).** `true` — the
  previous value, and the default — deletes `.stryker-tmp` only after a run that PASSED, and a run
  that fails the 100 threshold is the normal state while iterating, so a 45 MB copy of `src/` was
  left behind on every failed run. Wanted on its own terms: `jest.coverage.config.ts` has to name
  it in `modulePathIgnorePatterns` precisely because a second copy of `src/` in the tree is
  hazardous, and the cheapest way to hold that is for it not to be there. Contributor-facing only;
  nothing ships differently.

### Added

- **A table key must now name a route handler, not merely a method that exists.** The conformance
  spec already checked both directions between the operations table and the controllers — every
  route handler described, every described key naming a real method — so the second half was
  looser than it read: `typeof === 'function'` accepts a method carrying no verb decorator, and
  the lookup resolves through the **prototype chain**, so `toString`, `valueOf` and
  `hasOwnProperty` answer `'function'` on any class. A typo landing on an inherited member passed
  here and would have failed in a consumer's document build instead, which is the wrong
  repository to find out in. It is the same prototype-chain reach that once let a catalog lookup
  hand a **function** to `HttpException` as a status.

  Both halves falsified before the change was trusted: `'AuthController.toString'` and
  `'AuthController.onModuleInit'` are now red, and were not.

  Recorded because the first draft of this entry claimed the table could fall behind the
  controllers unnoticed. It could not — that direction has been covered since the contributor
  shipped, and removing `AuthController.wsTicket` from the table already failed the conformance
  spec. Caught in review, verified by running it.

## [1.4.3] - 2026-08-15

### Changed

- **BREAKING — the bulk session revocation moved to `POST {prefix}/sessions/revoke-all`.** It was
  `DELETE {prefix}/sessions/all`, and the verb was the defect. The handler reads the refresh token
  that names the caller's own session — the one session it must NOT revoke — and under
  `tokenDelivery: 'bearer'` that token arrives in the request body. OpenAPI 3.0.3 defers to
  RFC 7231 there: a payload on DELETE has no defined semantics, so `requestBody` on it **SHALL be
  ignored by consumers**. A generated client therefore sent no body, the server found no refresh
  token, and every call answered `auth.session_not_found` — an operation the document could not
  describe and a generated client could not reach, in the delivery mode a mobile or cross-origin
  consumer runs. POST is the method whose body semantics are defined.

  Found in review of the contributed OpenAPI fragment rather than by a failing test, which is the
  uncomfortable part: the e2e suite drove the endpoint with a hand-written request that DID carry
  a body, so it passed throughout. The suite proved the server works; nothing proved a client
  built from the document could reach it.

  Two smaller truths came out of the same reading. `GET {prefix}/sessions` reads the same token to
  mark which session is the caller's, and a GET has no body either — so on a bearer-only
  deployment the cookie is its only channel, the fragment no longer contributes a body it would
  never receive, and the listing simply marks nothing as current. And `test/e2e` now asserts, from
  the router Nest actually built, that no contributed `requestBody` lands on a method without
  payload semantics; the rule is enforced rather than remembered.

  **Apply to a derived backend.** Change `DELETE {prefix}/sessions/all` to
  `POST {prefix}/sessions/revoke-all` wherever a client calls it — or read it from
  `AUTH_ROUTES.sessions.revokeAll`, which is what that constant is for. The request body,
  response (`204`), guards, rate limit and error codes are unchanged; only the method and the last
  path segment move. `DELETE {prefix}/sessions/:id` is untouched, and no longer has to out-rank a
  static sibling in routing.

### Added

- **Nine routes this library serves were missing from `AUTH_ROUTES`,** which is the map a client
  composes URLs with — so a consumer reaching any of them had to hardcode the path the constants
  exist to spare them, and would keep it hardcoded through a rename. Added:
  `AUTH_DASHBOARD_ROUTES.wsTicket`, `AUTH_MFA_ROUTES.recoveryCodes`,
  `AUTH_PASSWORD_ROUTES.changePassword`, the whole `AUTH_PLATFORM_MFA_ROUTES` family (setup,
  verify-enable, disable, recovery-codes) and `AUTH_OAUTH_ROUTES` (initiate, callback).
  `AUTH_EMAIL_CHANGE_ROUTES` and the two new families are exported from `./shared` by name, the
  way every other family already was.

  A test now compares the map against `PATH_METADATA` on the controllers — the same metadata Nest
  routes with — in **both** directions: no route served without a constant, and no constant
  pointing at a route nobody serves. It is worth saying how the platform MFA family was found,
  because it is the failure mode this test exists for: a manual sweep reported those four paths as
  present, because they appear elsewhere in the same file (in the refresh skip list) and a grep
  for the literal cannot tell one list from another. The test reads the map, not the file.

### Fixed

- **A wrong password no longer spends a refresh — and ten of them no longer sign the user out.**
  `createAuthFetch` treated every 401 outside its path skip list as an expired session. A consumer
  measured what that costs on a live instance: a wrong `currentPassword` on
  `POST {prefix}/password/change` answers `401 auth.invalid_credentials`, the client refreshed,
  and the retry then surfaced the real error — one refresh per typo. Ten typos inside a minute
  exhaust the refresh limiter (`429 auth.too_many_requests`), the client read **that** as an
  irrecoverable expiry and called `onSessionExpired`.

  The session was never revoked: `GET {prefix}/me` answered `200` throughout. The sign-out was
  entirely client-side — the wrapper discarding a session the server still honoured, triggered by
  a rate limit that exists for something else. Behind a proxy with `clientIpSource: 'peer'` the
  bucket is shared, so the ten are the whole deployment's.

  **The skip list could not fix it, which is the finding under the finding.** That route is behind
  the JWT guard: an expired token 401s there too. One path, two meanings — so the decision moved
  to the error **code**, the only thing that separates them. `auth.token_invalid` is the expiry
  (every guard collapses expired, revoked, malformed and absent onto it deliberately); every other
  code is the server answering about something else, and a new token would not change its mind.

  Measured across the family rather than fixing the one route reported: `password/change`,
  `mfa/recovery-codes` and `email/change` all answer a non-expiry 401 and none was on the list,
  while `mfa/setup` and `mfa/disable` answer the same codes and were. The list was three entries
  short, not one — which is why the mechanism changed instead of the data.

  **And the whole platform surface joined it.** The list carried five platform routes and left
  out `platform/me` and all four `platform/mfa/*` — every one of them JWT-**platform**-guarded, so
  an expired platform token answers `auth.token_invalid`, the code that means "refresh me" on the
  dashboard plane. A dashboard refresh cannot fix another plane's credential: it spends the
  budget and can call `onSessionExpired` for a session that is perfectly healthy. Found in review
  of the paragraph claiming the list already covered the plane.

  **Three routes left the path skip list**: `mfa/setup`, `mfa/verify-enable` and `mfa/disable`.
  They were there because a wrong password or a wrong TOTP code 401s from them — which the code
  check now recognises — but all three are **JWT-guarded**, so an expired token 401s from them
  too, and skipping the refresh would have left the exact inverse of the defect above: a client
  refusing to refresh a session that only needed refreshing. Found in review, and it is the same
  one-path-two-meanings shape as `password/change`.

  What remains on the list is the narrower set where a refresh cannot help **whatever** the code
  says: the token endpoints themselves (recursion), the credential-issuing endpoints (no session
  to refresh yet), and the **platform** surface — a dashboard refresh cannot fix a platform
  credential, so attempting one spends the refresh budget and can call `onSessionExpired` for a
  dashboard session that is perfectly healthy.

  **The classification is time-bounded.** Reading the error body waits at most two seconds; on
  expiry the pre-existing behaviour applies and a refresh is attempted. The request itself has
  already completed and its timeout has already been cleared, so an unbounded read would hang the
  wrapper on a 401 whose body never terminates — including on deployments that disable `timeout`
  for long-polling. This step may narrow what refreshes; it may never suspend the wrapper.

  **A 401 the client cannot read still refreshes.** No envelope, an empty body, a non-JSON body, a
  code that is not a string — every one behaves exactly as before, so this wrapper stays usable as
  a general fetch against an application's own API. Both envelope shapes are read: this library's
  `{error: {code}}` and the flat `{statusCode, code, …}` a `@bymax-one/nest-core` backend answers
  with. The body is read from a **clone**, so the caller still receives an unconsumed response —
  otherwise every consumer parsing the error body would meet `TypeError: body already used`.

  **Apply to a derived backend.** No server change. If your frontend relied on the old behaviour —
  a 401 from any endpoint eventually reaching `onSessionExpired` — note that only
  `auth.token_invalid` does now. A 401 your own API answers with no auth envelope is unaffected.

- **Two internal-only error codes now say so in the shared catalogue.** `auth.token_expired` and
  `auth.token_revoked` are never on the wire — both implementations collapse them onto
  `auth.token_invalid`, deliberately, because telling a caller "expired" rather than "invalid"
  separates a token that WAS valid from one that never was, which is what an attacker holding a
  captured value wants to learn. `rust-auth` maps them through `AuthErrorCode::to_wire`; this
  library never throws them at all.

  Three of the five internal-only codes already carried that note (`auth.token_missing`,
  `auth.otp_expired`, `auth.otp_max_attempts`) and these two did not — so a reader concluded,
  reasonably, that the unmarked ones do appear. A consumer seat did exactly that while reviewing
  the refresh fix above, and asked whether it had a hole for `auth.token_expired`. It does not,
  and now the catalogue answers the question without anyone reading the emit sites. **A code in a
  published catalogue is something a consumer will write a branch for**, so an unreachable one has
  to say it is unreachable.

### Added

- **The OpenAPI security posture is contributed at the consumer's boot, not shipped as a file.**
  A deployment building its document with `@bymax-one/nest-core` >= 1.4.0 now gets this library's
  operations described automatically: which schemes exist, which operation requires which, and
  which are reachable unauthenticated. The module registers a contributor; nest-core discovers it
  while building the document. Nothing to enable, nothing to import.

  It cannot be a static file, and that is the whole reason the contract exists. The same build
  serves `/auth/login` here and `/api/v2/identity/login` there, with the credential in a cookie
  on one deployment and an `Authorization` header on the next, under cookie names the consumer
  chose. So the fragment is derived from the options that actually resolved, and keyed by handler
  identity — which survives every prefix, version and mount point.

  | resolved options             | contributed                                                                                                                                                                                                                                                                                                                                                                                                                              |
  | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `tokenDelivery: 'cookie'`    | `bymaxAuthAccessCookie`, `bymaxAuthRefreshCookie`, carrying the configured cookie names                                                                                                                                                                                                                                                                                                                                                  |
  | `tokenDelivery: 'bearer'`    | `bymaxAuthAccessBearer` only; `refresh` gets `security: []` and a `{refreshToken}` body that is **required twice** — the body must be sent and the property must be in it, because with no cookie to carry the token a generated client accepting `{}` would be describing a call that fails. `logout` takes the same body **optional**: measured, the two differ, since logout answers 204 with no credential at all where refresh 401s |
  | `tokenDelivery: 'both'`      | both access schemes as a **two-entry requirement list**, which OpenAPI reads as OR; the refresh operations add an **empty** alternative beside the cookie — how OpenAPI says "or a credential this member cannot model", without which the document would refuse to describe the valid body-only caller                                                                                                                                  |
  | `controllers.platform: true` | `bymaxPlatformAccessBearer`, in every mode — platform credentials are header-read whatever `tokenDelivery` says. The registration switch decides, not `platform.enabled`                                                                                                                                                                                                                                                                 |
  | a controller not mounted     | no operation, and no scheme only it would have referenced                                                                                                                                                                                                                                                                                                                                                                                |

  **Two operations need two credentials at once, and the document says so.** Found in review of
  this PR, against the controllers rather than against the guard stack: `revokeAllSessions` is
  JWT-guarded AND reads the refresh token, because it revokes every session except the caller's
  and cannot spare a session it cannot name — without one it answers `auth.session_not_found`.
  `listSessions` and `changePassword` read the same token and succeed without it, with a lesser
  answer (`isCurrent` false everywhere; every session ended, the caller's included). Describing
  all three as access-only told a bearer-mode client to send no body to an endpoint that refuses
  without one, and a cookie-mode client that the refresh cookie was not read.

  OpenAPI writes AND as one requirement entry carrying both schemes, so that is what they get —
  and under `'both'` the list is the product of the two channels: each access form, once with the
  refresh cookie beside it and once without, the second being the body-borne token that `security`
  cannot name. The required and the optional case produce the same document in that mode, which is
  a property of OpenAPI rather than a shortcut: once a body-borne alternative exists, no
  requirement list can insist on a credential that might be arriving in the body.

  **The fragment also carries one sentence of prose, and it is there because a document cannot
  say this any other way.** `logout` requires nothing — an operator whose access token expired
  must still be able to sign out — so `security` renders "requires none" and "accepts and acts on
  whichever arrives" identically to anyone skimming. A consumer read the `@Public()` decorator,
  simplified to `security: []`, and measured what that produced: a logout called with no
  credential answers `204` and revokes **nothing**, with the same access token still getting `200`
  from `/me` afterwards. The user clicks sign out, sees success, and stays signed in, and no layer
  reports a failure. Under `tokenDelivery: 'bearer'` the refresh token in the body is the only
  channel there is, so omitting it is exactly that silent no-op. The operation therefore carries a
  `description` saying so. It is contributed the way everything else is — nest-core merges a
  fragment member only where the scan produced none, so a consumer who wrote their own
  `@ApiOperation` keeps it.

  **And `logout` names the access token it revokes.** Also found in review, and the one with a
  security consequence rather than an ergonomic one: `logout` is `@Public()` — deliberately, so a
  user whose 15-minute access token expired can still sign out — but it READS that token and
  blacklists its `jti` for whatever life it has left. Described as refresh-only, a generated
  client sent no `Authorization` header, so the refresh session was revoked while a valid access
  token stayed usable until it expired. Every form it reads is now an alternative, richest first,
  with the empty entry last saying that nothing is required. Its platform twin already worked this
  way (`[{platformBearer}, {}]`), which is what made the dashboard side look like the oversight it
  was.

  The refresh-cookie scheme is now defined when **any** of the three controllers that reference it
  is mounted, not only `auth` — a deployment mounting the session surface alone was referencing a
  scheme its own document never declared.

  **A scheme the options cannot satisfy is absent**, never defined-and-unreferenced: nest-core
  fails a boot on a requirement naming an undefined scheme, and a document defining a credential
  the server will not read tells a generated client to offer it. Both directions are asserted —
  no dangling reference, and no unreferenced definition — under all three delivery modes.

  **No coupling at all** — not a dependency, not a peer, not a devDependency, and no import even
  in tests. The contributor class is unexported, the contract revision is inlined and the marker
  is the documented string literal, so nothing published or unpublished names
  `@bymax-one/nest-core`. A conformance gate walks the whole tree and fails on an import of any
  other `@bymax-one/*` package, this package's own subpaths excepted; falsified from both a
  production file and a test file.

  An earlier draft of this work took nest-core as a devDependency so the conformance suite could
  compare its constants as values, on the reasoning that test files do not ship. That reasoning
  is true and beside the point: **a library does not take a dependency on its consumers' stack in
  order to assert a composition** — the rule this repository already applies to
  `AuthExceptionFilter`. The check moves to the consumer, who can make it better anyway, because
  their suite runs both packages at the versions they installed. The README carries the two
  expectations to write, and says which of the two failures is silent.

  Two acceptance checks run in both directions over the handler table: every declared key names a
  method that exists on the controller it names, and every route handler on every controller is
  declared. The first matters because a key nest-core cannot resolve **fails a consumer's
  document build** — a renamed handler here would break their repository on upgrade, not ours.
  The second is what stops the table falling quietly behind: a new endpoint that nobody described
  would inherit the consumer's document-level default, which is the wrong answer for a public
  route and an unenforced promise for a protected one.

  **On nest-core older than 1.4.0 the fragments are silently ignored** — no contributor lane, so
  the document renders exactly as before with no error and no warning. Documented symptom-first
  in the README, with the diagnosis order, because "the contributor has not shipped yet" and "the
  nest-core version is too old" are indistinguishable from the document.

  **Apply to a derived backend.** If you wrote `securitySchemes` or `openapi.operationSecurity`
  entries for this library's routes by hand, **delete them** — and note what that sentence is
  not saying. Those entries are not stale and not wrong: they are what makes the document correct
  today, and a maintainer told to remove "incorrect config" will go looking for a defect and find
  none. The accurate instruction is _delete the entries that currently do this job correctly,
  because the library now does it_ — the deletion is what transfers the work, and it is needed
  exactly because the entries were doing it. Precedence — read from nest-core's
  `augmentOperation`, not summarised — is: the generated operation's own `security`, then your
  override, then this library's fragment. So the stale vocabulary keeps winning and the
  contributed one never lands.

  **And your own document test will not catch it.** A consumer seat measured their case: ten
  `operationSecurity` entries, all for this library's routes, and a suite asserting the
  operation-to-posture map with `toEqual`. On adoption every fragment loses to those entries, the
  old scheme names survive, and the suite stays **green** — it is asserting the old answer that is
  still being served. A test that pins your document confirms the staleness instead of finding
  it, so nothing downstream will remind you. Delete the literals, update whatever pins the
  document to the four-name vocabulary, rebuild, and regenerate any typed client.

  **Delete the entries for THIS library's routes. Keep your document-level `security`.** Reported
  after publication by the consumer who ran the comparison this note asks for, and it is the one
  way following this instruction makes a document **worse**: the two usually live in the same
  options block, and removing the block removes the default. In `augmentOperation`, an operation
  with no requirement of its own, no override and no fragment falls through to `ownRouteSecurity`,
  which answers `undefined` for anything that is not a health or metrics route — so a backend's
  **own** guarded routes carry no requirement and inherit the document default. Take the default
  away and every one of those routes reads as public. The condition travels with the claim: this
  reaches routes that state nothing of their own — no decorator feeding the scanned operation, no
  `operationSecurity` entry, not a health or metrics route a policy answers for. Anything carrying
  its own requirement outranks the default and is untouched, which is why the fix works at all. A
  backend that annotates every guarded route individually is unaffected; the reason this bit two
  consumers is that annotating each route is what a document-level default exists to avoid. The
  health probes do move, losing their explicit `[]`, since `ownRouteSecurity` returns it only
  while `openapi.security.length > 0`.

  On nest-core below 1.5.0 nothing reports it: no error, no unmatched key, no failing build. The
  document just stops asking for credentials on those routes — the ones the backend owns.
  nest-core 1.5.0 warns on this shape and names the bare operations, which makes
  it visible rather than impossible. Keep the default, and **derive it instead of writing a
  literal** — from the guard your own routes use, your `tokenDelivery`, and the controllers you
  registered, all three. A literal goes wrong in two distinct ways: where the named scheme is not
  declared, nest-core's `assertSchemesDeclared` throws the build; under `both`, where both access
  schemes exist, nothing throws and the default is merely incomplete, describing one of the two
  channels the routes accept. Loud in one place, quiet in the other. Two cases a delivery-only
  recipe gets wrong: `schemesFor` gates both dashboard schemes on a dashboard controller being
  registered — and `oauth` is not one of them, since its operations are public — so **any
  deployment with no dashboard surface declares neither and throws under `cookie` too**,
  platform-only and OAuth-only alike;
  and a route behind `JwtPlatformGuard` always wants `bymaxPlatformAccessBearer`, since
  `extractPlatformAccessToken` reads the `Authorization` header whatever the mode says. A backend
  guarding different routes with both families needs per-operation `security` for one of them —
  not because the default holds only one entry, but because its entries are alternatives applied
  to every inheriting operation, so listing both would document each credential as valid for
  either family.

  The no-dashboard case gets a remedy rather than only a diagnosis, because those deployments are
  legitimate: `JwtAuthGuard` is registered and exported unconditionally, so mounting no dashboard
  controller does not stop a backend from guarding its own routes with a dashboard access token.
  Deriving correctly there answers "the scheme does not exist", which is true and unusable — so
  that deployment **declares the scheme itself** in `openapi.securitySchemes`. Which scheme is
  still a function of delivery, not a fixed recipe: `cookie` needs the `apiKey`-in-cookie
  definition carrying the configured `cookies.accessTokenName`; `bearer` needs the HTTP bearer
  definition and has no cookie name to carry; `both` needs **both**, or the document is incomplete
  in the same quiet way described above. `AUTH_SECURITY_SCHEMES` is not public API today, so the
  names are written as literals for now; exporting them is tracked.

  Per-operation beats document-level, so the default cannot reach this library's operations.
  Verified on a real adoption: thirteen contributed operations render byte-identical with and
  without it.

  **Not in this change:** per-operation error responses (the `4xx` set each operation can answer,
  read from `errorCatalog.statuses`) and the DTO request schemas. Both are additive to the same
  contributor and are next; the security posture is the half a consumer asserts today.

- **`WsJwtGuard` is now driven by a real WebSocket handshake.** 228 lines at **0% e2e coverage**:
  every other guard here is reached by an HTTP request, this one by a socket upgrade, and no
  suite spoke that protocol — so its only proof was unit tests handing it an `ExecutionContext`
  whose `switchToWs()` returned an object literal. That proves the code runs; it cannot prove a
  real handshake presents the credential where the guard looks for it, which is the entire
  question about a guard fed by a transport.

  The alternative was to exclude it from the e2e-only rule with the residual risk written down.
  The devDependency was taken instead — `@nestjs/platform-socket.io`, `socket.io` and
  `socket.io-client`, dev-only, none of them in the published bundle. Statements 0% → **90.16%**,
  branches → **81.25%**, functions → **100%**, from a gateway declared in the test module the way
  a consumer declares one.

  Both credential channels are exercised: the single-use ticket in the upgrade query (the only
  path a browser has, since the `WebSocket` API cannot set handshake headers) and the
  `Authorization` header. So are the refusals that matter — a replayed ticket, a token this
  deployment never signed, a token killed by a logout, a token killed by an epoch bump, one
  carrying no `jti`, and a ticket redeeming to a snapshot with **no tenant**, which is the shape
  `rust-auth` writes for a platform ticket into the `wst:` keyspace both libraries share.

  **A second finding, from taking a review question seriously enough to measure it: the guard
  crashed the socket on the native `ws` adapter.** `WsJwtGuard` reads both credential channels
  from `client.handshake`, and `@nestjs/platform-ws` hands a gateway the raw `ws` socket, which
  has none — so the first property access threw a `TypeError`. Not an `AuthException`, so no
  filter could answer it: the connection dropped with no close frame and the caller learned
  nothing at all. It now **refuses** with `auth.token_invalid`, the same code a missing
  credential gets, and the filter delivers it. The guard still cannot authenticate on that
  adapter — `ws` does not retain the upgrade request — and the README says so where a consumer
  chooses an adapter.

  **The finding this surfaced, and its fix — `WsAuthExceptionFilter`, exported.** The library's
  error catalogue did not reach the socket: `WsJwtGuard` throws `AuthException`, which extends
  `HttpException`, and Nest's WebSocket exception layer understands only `WsException` — so a
  refused client received `{status: 'error', message: 'Internal server error'}`. The refusal was
  correct (the handler never runs); what was lost is everything the client could act on. A
  reconnect policy cannot tell a dead credential from a crashed handler, and the sensible default
  for an unknown error is to retry, so an expired token became a reconnect loop against an
  endpoint that will refuse it forever.

  Register it on a gateway that applies the guard (`@UseFilters(new WsAuthExceptionFilter())`) and
  the client reads `error.code` instead. `status: 'error'` is kept — the field Nest itself sets
  and the one socket.io clients branch on — with the envelope added beside it. The
  `AuthException` travels whole, so a `details` payload survives.

  **Scoped to `AuthException`, and answering both transports.** An argument-less `@Catch()` would
  claim every exception the gateway raises, so a `WsException` an unrelated handler throws — a
  domain error with its own contract — would come back as an `auth.*` code: following the README
  would silently rewrite errors a consumer already ships. Everything that is not this library's
  refusal keeps travelling through Nest's own layer. And a native `ws` client is written to with
  `send`, not emitted on: it extends `EventEmitter`, so `emit` succeeds, dispatches a local event
  and sends the peer nothing — a filter that only emits is inert on exactly the transport whose
  refusal this fix exists to deliver.

  Opt-in, like its HTTP twin: a library does not get to decide how an application answers
  failures it did not raise. It imports neither `socket.io` nor `@nestjs/websockets` — the client
  is typed structurally — so it costs a consumer with no gateway nothing. The e2e runs **two
  gateways under one application**, one filtered and one not, because the claim is that the two
  answer a refused client differently and one gateway can only show one of the two answers.

  Three branches remain unreachable through this transport and say so in the suite: the
  missing-`@nestjs/websockets` arm of `onModuleInit`, `assertDashboardSnapshot`'s non-string
  `sub` (`redeemWsTicket` refuses such a record before it becomes a snapshot), and
  `readUpgradeTicket`'s unparseable-URL arm (Socket.IO builds the URL itself).

- **`AuthService.refresh` read the account without its tenant.** `findById(session.userId)` with
  no tenant argument, in the path that re-validates the account on every rotation — while the
  interface documents that ids may collide across tenants, and `UserStatusGuard` passes both for
  that reason. On a deployment whose ids are per-tenant, a homonym in another tenant could pass
  the status gate on the caller's behalf, and the re-stamp path a line below would sign **that
  account's tenant and role** into the token handed back. Now scoped to the tenant the session
  already carries, with a test that goes red without it.

  Found in review of the documentation change below, which was recommending tenant-scoped reads
  to consumers while the library's own refresh path did not do one.

- **The access token's `status` claim is documented as point-in-time and never authoritative.**
  Three states, and a client can tell them apart from nothing: minted at login it carries the
  account's value _at that moment_; an ordinary refresh rotation stamps an **empty string**,
  because the session record holds no live status; and a refresh that re-signs — which
  `AuthService.refresh` does when `role`, `tenantId` or `mfaEnabled` changed — stamps the value
  read during _that_ request. `rust-auth` stamps the same empty string on its rotation path, with
  a test pinning it, so the middle state is a shared contract rather than a defect in either
  library.

  Reported by a consumer seat that measured it on a live boot: `"pending"` before the first
  refresh, `""` after. Nothing in this library's own enforcement reads the claim — `UserStatusGuard`
  resolves status from the cache and the repository — so it is not a bypass. The exposure is a
  derived backend reading `request.user.status`, which is wrong in **both** directions:
  `!== 'active'` refuses everyone once a session has been refreshed, `=== 'suspended'` refuses
  nobody, ever. Both fail quietly, hours from the code that caused them.

  Every populated value is stale the instant the account changes, because nothing re-stamps a live
  token — so the exceptional re-stamp is the worst of the three for a reader, not the best: it
  makes the claim _usually_ wrong rather than reliably empty. That is also why backfilling the
  rotation path was considered and rejected: it would extend the failure mode that survives
  testing. The empty string is the one state that cannot be mistaken for an answer.

  Stated in the README as a three-row table and at the call site, with `mfaVerified: false` on
  rotation beside it, and the `userStatusCacheTtlSeconds` window (default 60) that decides how
  quickly a suspension bites.

  **Apply to a derived backend.** Read status per request — `UserStatusGuard` on the route, and
  for anything richer `findById(request.user.sub, request.user.tenantId)`, **tenant-scoped**, the
  way that guard reads it — and never from the token. The tenant argument matters: ids may collide
  across tenants and `findById` accepts an absent tenant only for deliberately cross-tenant flows,
  so an unscoped read can resolve another tenant's account. If you already gate
  on the claim, that gate is either refusing everyone or nobody depending on which way you wrote
  the comparison.

- **The controller layer is now measured by the suite that goes through the framework.** E2E-only
  branch coverage of `src/server/controllers` was **75%**, and the shortfall was mostly whole
  endpoints nobody drove over HTTP. It is now **87%**, and everything still uncovered is named
  below rather than left as a number.

  What had no e2e at all: the **address-change flow** (`EmailChangeController` sat at 0%
  functions — request, mail, confirm, replay, and the boot-time refusal when the provider cannot
  deliver the token), **invitation revocation**, the **two challenge routes crossed** (a platform
  temp token on the dashboard route and a dashboard one on the platform route — the branches that
  stop a credential from one surface becoming a session on the other), **logout and refresh with
  no credential at all** on both surfaces, and a **host that never mounted a cookie parser**,
  which is a supported deployment this library takes no dependency on.

  Two of those found real defects: the MFA one is under _Fixed_ below, and the invitation case
  corrected the test rather than the code — revocation is by **rank**, not admin-only, and an
  outranked revoke answers the same `204` a permitted one does, on purpose. Asserting the two
  responses **against each other** is what makes that an anti-enumeration property instead of two
  endpoints agreeing because nothing happened in either; the effect is then read where the
  invitee's token is spent.

  **What remains, and why it stays uncovered:** eight occurrences of `req.ip ?? ''` and one
  `err instanceof AuthException` fallback. Express sets `req.ip` for every request with a live
  socket, so the fallback needs a socket that is already gone — real, and not producible over
  supertest. They are one duplication rather than nine independent gaps, and folding them into a
  single helper (which would also fix the User-Agent bound being applied by `OAuthController` and
  by nobody else) is its own change.

- **The five guards this library exports and never mounts are now driven from a host's own
  controller.** `RolesGuard`, `PlatformRolesGuard`, `MfaRequiredGuard`, `OptionalAuthGuard` and
  `SelfOrAdminGuard` exist for a consumer to apply to their routes, and nothing here applied them
  — so their only proof was unit tests handing each guard an `ExecutionContext` no middleware
  would build. E2E-only branch coverage of `src/server/guards` was **34.19%**; it is now
  **65.16%**, and the five are at 100% apart from two branches named below.

  The fixture controller is declared in the **test module**, not inside `BymaxAuthModule`, and
  that is the point: `@UseGuards(...)` re-instantiates a guard in the declaring module's injector,
  so it resolves only what this library actually **exports**. The module's export list has carried
  comments claiming that works — `AuthRedisService`, `AuthRevocationService`,
  `BYMAX_AUTH_USER_REPOSITORY`, `WsTicketService` and `JwtModule` are all exported for exactly
  this reason — and nothing exercised the claim until now. It holds: every one of the five mounts
  and runs from a consumer's controller.

  Three of them are proven by falsification rather than by watching green: admitting a
  user-less request in `RolesGuard`, swallowing an invalid token in `OptionalAuthGuard`, and
  dropping the `mfaEnabled` type check in `MfaRequiredGuard` each turn exactly the case that
  names them red.

  With the wildcard route and the literal-`admin` deployment both driven, `SelfOrAdminGuard`
  reaches **100% on every axis from e2e alone**, and `RolesGuard`, `OptionalAuthGuard` and
  `MfaRequiredGuard` were already there.

  **`SelfOrAdminGuard`'s array-valued param is reachable, and is now driven.** The first draft of
  this work called it impossible — Express builds `req.params` from the path, where a name cannot
  repeat — and that was wrong: Express 5 (path-to-regexp 8) fills a **named wildcard**'s param
  with an array of segments, `['abc']` even for a single one. Any consumer writing
  `@Get('files/*path')` behind the guard reaches it on every request, including the URLs that
  look exactly like a plain param. Measured, then covered: the fixture declares a wildcard route
  and the suite drives one segment and three. Refusing is deliberate — picking an element would
  compare an identity against one segment of a caller-chosen path and admit the rest unlooked-at.

  **One branch is out of reach of the compositions this library supports**, and says so in its own
  source rather than being quietly missing from the report: `PlatformRolesGuard`'s missing
  `platformHierarchy`. Reaching it needs `JwtPlatformGuard`, which needs `platform.enabled`, which
  `resolveOptions` refuses without that map — so nothing this library mounts gets there, while a
  consumer's own guard populating `request.user` does, over HTTP, which is what the arm defends.
  Covered by its unit spec.

- **The shared wire contract is pinned by hash, so it cannot change unnoticed.**
  `conformance/wire-contract.json` is the one artifact `rust-auth` and this library are supposed
  to hold **byte-identically** — it is the source on both sides rather than a derivation of one.
  Nothing asserted it had not moved. The conformance suite now pins its SHA-256.

  **What it catches:** an _unaccompanied_ byte change — an edit that forgets to advance the
  constant, a formatter rewriting the file, a merge resolving it differently. Falsified by
  re-serialising the file with identical data and different bytes.

  **What it does not catch, stated because the first draft of this note claimed otherwise:**
  cross-implementation divergence. Changing the file _and_ the constant in one commit leaves this
  suite green while `rust-auth`'s untouched pair leaves theirs green too — both green, bytes
  divergent. Two independent local hashes cannot enforce agreement between two repositories,
  because neither reads the other. Closing that needs a real cross-repository comparison (one
  side fetching the other's committed blob in CI, or both consuming an immutable versioned
  artifact); it is proposed and unbuilt.

- **The E2E config was the one place the OOM bounds from #41 were never applied.**
  `jest.config.ts` and `jest.coverage.config.ts` both carry `maxWorkers: '50%'` and
  `workerIdleMemoryLimit: '1GB'` — added in #41, _"bound mutation and jest memory to stop OOM
  restarts"_ — and `jest.e2e.config.ts` carried neither. E2E is where they matter most: every spec
  boots a full Nest application with its own `ioredis-mock`, so per-worker memory grows with the
  number of spec **files**, not with the number of tests.

  Found by adding spec files. Three unrelated suites began failing intermittently — password
  reset, platform MFA, refresh-token reuse — alongside `Test suite failed to run`, which is a
  worker dying rather than a test disagreeing. Which suites break depends on how Jest distributes
  files across workers, so it presents as a flake in whatever spec was added last, and the first
  diagnosis is always the new spec.

- **The cookie flags are pinned, and the half no server-side suite can reach is stated as a
  consumer contract.** Cookie delivery exists for one guarantee — the tokens are never readable
  from JavaScript — and a leak into JS-readable storage is invisible from the server: the API
  answers identically, the wire looks correct, and every test here passes. Only a browser
  observes it.

  This suite now asserts **its half**: `access_token` and `refresh_token` carry `HttpOnly` and
  `Secure`, the refresh cookie is path-scoped to the auth prefix rather than origin-wide, and the
  set of cookies is pinned so a new credential-bearing one cannot appear outside those checks.
  Asserted **per cookie**, not as a blanket rule, because `has_session` is deliberately
  JS-readable — it carries no credential and is what lets a SPA know a session probably exists
  without touching a token. A blanket "everything is HttpOnly" assertion would fail on it, and the
  obvious fix for that would remove the feature silently.

  The README now states the other half as the consumer's: assert in a browser suite that
  `localStorage` and `sessionStorage` are empty and that `document.cookie` carries neither token.

- **The framework-fed layers are now proven by a suite that goes through the framework.**
  Per-layer measurement, which the aggregate 100% hides: filters were at **0%** e2e coverage and
  guards at **30.4% of branches**. A unit test on a controller, guard or filter _invents_ its
  input — it proves the code runs, never that it is reachable.

  `AuthExceptionFilter` reached 100% on every axis, and was found never to have been registered in
  the harness at all while three specs carried comments crediting it for envelopes it was not
  producing. The guard work drove the **refusals** — every prior e2e exercised guards admitting a
  valid caller on the way somewhere else — including every refusal branch of the CSRF guard, a
  token whose account was deleted after issue, and `/ws-ticket`, which had no e2e of its own.

### Changed

- **An OAuth callback carrying neither `code` nor `error` now answers `401 auth.oauth_failed`
  instead of `400 auth.validation`.** Wire change, and the one place this library and `rust-auth`
  still disagreed on the same request.

  `OAuthCallbackQueryDto.code` no longer carries a requirement: it is validated when it is present
  and `error` is not, so its bounds are unchanged and an empty or oversized `code` is still the
  pipe's to refuse, naming the field. What moved is the **absent** case. The handler already
  carried the answer — `if (query.code === undefined) return this.handleCallbackFailure(...)`,
  written when the "user clicked Cancel" path was fixed — and the DTO's conditional requirement
  made that branch **unreachable over HTTP**: the pipe refused the request first, every time. The
  branch nonetheless read as covered, by a unit test handing the controller a query object the
  HTTP surface could not produce (`{ state } as never`). A test that invents its input proves the
  code runs, never that it is reachable.

  A codeless callback is a failed authorization, not a malformed request, and both libraries now
  say so in the same code. Under `oauth.errorRedirectUrl` it takes the same `?error=oauth_failed`
  redirect every other OAuth failure takes, rather than escaping the redirect as a validation
  envelope.

  `conformance/openapi-declared-structures.json` follows the behaviour: the `anyOf` over
  `code | error` was a request structure while the pipe enforced it, and is now a handler refusal
  (`OAuthController.callback#codelessCallback`) with probes both layers answer — the pipe half
  read where the pipe answers, the HTTP half over a bootstrapped application. Falsified by putting
  the requirement back: exactly one case goes red in each suite, and it is the codeless callback
  in both.

  **Apply to a derived backend.** No code change. If you match on the response to a malformed
  OAuth callback — an error page keyed by `code`, a log alert, an e2e assertion — a callback with
  no `code` and no `error` now arrives as `401 auth.oauth_failed` with no `details` array, where
  it used to arrive as `400 auth.validation` with `details[0].field === 'code'`. The provider's
  own error callback (`?error=access_denied`) is unaffected; it already answered
  `auth.oauth_failed`.

### Fixed

- **A malformed `mfaTempToken` answered `500 auth.internal` instead of `401
auth.mfa_temp_token_invalid`.** `TokenManagerService.verifyMfaTempToken` let the verifier's own
  error propagate — its JSDoc said so — and nothing above catches it, so any garbage in the body's
  `mfaTempToken` or in the `mfa_temp_token` cookie an OAuth callback plants produced a 5xx. Every
  other failure in that method already answered `MFA_TEMP_TOKEN_INVALID`; the verification failure
  now says the same thing.

  Three consequences, none visible from a unit test that only ever passed it a token it had just
  minted: an attacker-controlled input produced a 5xx (free noise in an operator's error budget,
  and cover for the 500s that mean something); `MfaController` clears the temp cookie only for an
  `AuthException` it recognises, so a browser holding a malformed cookie was never told to drop
  it and replayed the same dead value on every attempt; and **`rust-auth` maps the same failure to
  `MfaTempTokenInvalid`** (`token_manager.rs`,
  `verify_rotating(...).map_err(|_| AuthError::MfaTempTokenInvalid)`), so the two backends
  answered one request differently. Found by driving the cookie path over HTTP for the first
  time.

  **Apply to a derived backend.** No code change. A request that used to come back `500` now
  comes back `401 auth.mfa_temp_token_invalid`. If you alert on 5xx from `/auth/mfa/challenge`,
  that alert was firing on client input and will now go quiet.

- **`AuthExceptionFilter` silently displaces `@bymax-one/nest-core`'s envelope filter.**
  Documented rather than code-changed: the behaviour is correct and only the advice was
  incomplete. **Nothing in this repository verifies it** — doing so would mean depending on
  `@bymax-one/nest-core`, and this library does not depend on its consumers' stack. The
  measurement below was taken once, deliberately, and then the dependency was removed; a consumer
  composing both libraries owns the standing assertion. `useGlobalFilters` binds ahead of an `APP_FILTER` provider and this filter is
  `@Catch()` with no argument, so registering it in a nest-core application means nest-core's
  never runs. Measured — the same request answers `{error: {code, message, details}}` with it and
  the flat `{statusCode, code, message, timestamp, path, details}` without it.

  **Apply to a derived backend.** Building on `@bymax-one/nest-core`? **Do not register
  `AuthExceptionFilter`.** Take theirs — it already recognises this library's envelope and passes
  the code, message and per-field details through unchanged. Registering both loses `statusCode`,
  `timestamp`, `path` and the correlation id, which is the opposite of what adding a filter looks
  like it should do. The symptom is a body nested under `error` where your other endpoints answer
  flat.

- **The declared structural overlay**
  ([`conformance/openapi-declared-structures.json`](conformance/openapi-declared-structures.json)).
  The 1.4.2 schema artifact named three contracts in its own header that it could not express,
  plus the anti-enumeration semantics that are a property of two responses rather than of either
  one. They are now **structure** — `oneOf` for `reset-password`'s exactly-one-of proof set,
  `required` + `anyOf` for the OAuth callback's conditional requirement — and executable probes
  for the two that are not structural at all: the 8-vs-15 password floor and the four endpoints
  that answer identically for an address with no account.

  Kept honest by three rules. The evaluator understands `required`, `oneOf` and `anyOf` and
  nothing else, and a structure using `allOf` or `not` — both valid OpenAPI 3.0 — is **refused at
  load** rather than skipped, because a keyword nothing evaluates publishes a claim nothing
  checks. Every entry ships probes, split across the two suites that can actually answer them:
  the unit suite evaluates each body against its own structure and enforces the pipe-refused
  ones, the e2e suite answers the service-enforced and response-level ones against a real
  application. And each entry must **discriminate** — a probe set that all expected the same
  refusal would be satisfied by a server that refuses everything, so at least one accepted body
  must be answered differently.

  Presence, for `required`, means present **and not `null`** — this server's rule rather than
  JSON Schema's. Measured, not assumed: `@IsOptional()` registers a conditional whose predicate is
  `value !== null && value !== undefined`, so `{"token": null, "otp": "…"}` carries one proof, not
  two. The probes carrying an explicit `null` are what prove it.

  One correction to how the exactly-one-of had been described, including in the 1.4.2 header: it
  is **necessary but not sufficient**. Which of `token`, `otp`, `verifiedToken` is eligible
  depends on the deployment's `passwordReset.method`, and an ineligible proof is refused with the
  same `auth.password_reset_token_invalid` a structural violation gets — indistinguishable to the
  client, and inexpressible in any committed document because it is option-derived. It is declared
  with its own probes, under its own name, so a reader is not left inferring a symmetry that is
  not there.

- **`POST {prefix}/password/change` refused the `refreshToken` it reads.**
  The handler takes the caller's own refresh token through
  `TokenDeliveryService.extractRefreshToken`, which reads **the request body** under
  `tokenDelivery: 'bearer'` and body-after-cookie under `'both'` — but `ChangePasswordDto` never
  declared the field, and the controller pipe runs `forbidNonWhitelisted: true`. So a bearer-mode
  caller sending it was answered `auth.validation` naming `refreshToken`, and the only way to
  change a password was to lose every other session. `refreshToken?: string` is now declared, and
  appears in the generated request schema.

  **A `tokenDelivery: 'cookie'` deployment was never affected** — the credential arrives in the
  cookie and no body field exists — which is why this survived: the default hides it. Confirmed
  live on a derived backend against the published 1.4.2, in both modes: `bearer` answers
  `400 auth.validation` with `details: [{ field: 'refreshToken', message: 'property refreshToken
should not exist' }]`, and the same call without the field answers `204` while ending every
  other session; `cookie` answers `204` clean.

  Found by the harness fix below: the global `ValidationPipe` stripped the property before the
  controller's own pipe could refuse it, so every E2E exercised a request production never sees.

  The README's request-body table is updated in the same release: it had listed the old body, so
  the documentation shipped in the tarball was stale about the very field this fixes. `tenantId`
  aside, the table now names `refreshToken` and says what both answers mean — send it and the
  calling device stays signed in, omit it and every session ends. `check:published` cannot catch
  that class: it compares exported types against the docs and does not see a prose table drift
  from a DTO.

- **The E2E harness shadowed the library's own validation pipe, so no E2E had ever seen
  `auth.validation`.** `test/e2e/setup.ts` installed a global `ValidationPipe`, and global pipes
  run **before** the controller-scoped `@UsePipes(createAuthValidationPipe())` every auth
  controller declares. A DTO failure therefore answered with the framework's
  `{ statusCode, message, error }` instead of `{ error: { code: 'auth.validation', details:
[{ field, message }] } }` — measured: a seven-character `newPassword` came back as
  `{"message":["newPassword must be longer than or equal to 8 characters"],"error":"Bad
Request","statusCode":400}`.

  The suite would have stayed green if `createAuthValidationPipe` had stopped producing the
  envelope entirely. The one E2E touching the path asserted `status === 400`, which the
  framework's shape satisfies exactly as well as the library's — the same range-assertion
  blindness that let thirteen wrong statuses survive.

  The harness now installs **no** global pipe at all, so each auth controller's own runs first.
  Installing the library's pipe globally was not enough: with `whitelist: true` it strips unknown
  properties before the controller's `forbidNonWhitelisted: true` can refuse them, so the harness
  still would not have exercised the production contract — which is how the `refreshToken` defect
  above stayed invisible. That assertion now names the code and the field.

  **Apply to a derived backend.** This is a test-harness fix, but it names a real deployment
  hazard: **if your application registers `app.useGlobalPipes(new ValidationPipe(...))`, it
  shadows this library's pipe on every auth route.** DTO failures then answer the framework's
  shape rather than `auth.validation`, and a client switching on `error.code` never sees it. With
  `@bymax-one/nest-core`'s envelope filter in front, the failure is re-shaped again and surfaces
  as `BYMAX_VALIDATION_FAILED` with `details: [{ issue }]` — a different code **and** a different
  details shape from the `auth.validation` / `[{ field, message }]` this library and `rust-auth`
  both document.

  **How to tell in one query:** you have it if a DTO failure on an auth route answers
  `BYMAX_VALIDATION_FAILED` with `details[].issue`; you do not if it answers `auth.validation`
  with `details[].field`. Grep your own error logs for the first pair rather than auditing where
  pipes are registered.

  **The fix:** scope your global pipe away from the auth routes, or build it with
  `createAuthValidationPipe()`, which is exported for exactly this.

  **The durable guard — assert the composed envelope in your application's E2E**, because neither
  library can. This library's suite sees its own pipe; `nest-core`'s suite sees its own filter;
  the shape a client actually receives exists only where the two are wired together, which is your
  application. A consumer who fixes the pipe today and adds a global one next quarter is back here
  otherwise. One scenario is enough: drive a real request that fails validation and shape-match
  both `code: 'auth.validation'` and `details: [{ field, … }]`.

- **`/client` required a `tenantId` the server refuses, so a consumer had to bypass it.**
  `LoginInput`, `RegisterInput`, `ResetPasswordInput` and `forgotPassword(email, tenantId)` all
  demanded the field. On a deployment with a configured `tenantIdResolver` — the case 1.4.2 made
  breaking — sending it answers `400 auth.validation` with a `tenantId` field detail, so the
  library's own typed client could not talk to the library's own server. A consumer building an
  SPA rejected `createAuthClient` and `AuthProvider` over exactly this and hand-wrote the request
  shapes.

  All four are now `tenantId?: string`. The defect was type-level rather than on the wire —
  `JSON.stringify` already dropped an `undefined` property — which is why the guard is that the
  client suite now calls `login`/`register`/`forgotPassword`/`resetPassword` **without** a tenant
  and would stop compiling if the field went back to required.

  The JSDoc was the worse half. It read _"`tenantId` is required because the server-side
  `LoginDto` enforces it with `@IsNotEmpty()`"_ — and that was never true: `@IsNotEmpty()` sits
  under `@IsOptional()`, so it rejects an empty string when the field is present and says nothing
  about absence. `LoginDto.tenantId` has been optional since **1.3.0**; the comment misread its own
  decorator stack and survived three minors, because a comment is checked by nobody. The
  replacements state the consequence and name where the mechanism is asserted, rather than
  restating decorators they cannot see.

- **Draining the response body deadlocked under request interception.**
  `await response.body?.cancel()` in `createAuthFetch` and `createAuthClient`. Under MSW or
  undici-in-jsdom the promise never settles, so every call whose response carries a body hung.
  `/auth/refresh` carries one on success as well as on failure, which put it on the happy path at
  every token rotation.

  **Production was never affected, and that is measured rather than assumed** — a real browser
  cancels the stream cleanly, confirmed under Playwright by deleting only the `access_token`
  cookie and watching a reload produce exactly one `POST /auth/refresh`, status 200, with no
  bounce to sign-in. So this is a **testing defect**, and the cost is precise: every consumer
  using request interception cannot test refresh-and-retry at all, and it is the _success_ path
  that is untestable. A four-way probe established the body's construction is irrelevant —
  `HttpResponse.json`, a raw string and a hand-built `ReadableStream` all hang while `.json()` on
  the same response resolves — so it is the interceptor's stream teardown, and dropping the
  `await` fixes it for every consumer without MSW changing anything.

  The drain is no longer awaited; nothing downstream needs it to have completed, the status has
  already been read. Regression test: a response whose `cancel()` never settles.

- **`refreshEndpoint` was undocumented, and its default 404s in a plain SPA.**
  It defaults to `/api/auth/client-refresh`, a Next.js proxy route, and a Vite/CRA app serves
  nothing there — refresh silently fails and every access-token expiry presents as a session bug.
  The README now covers it, with the symptom: _if every expiry logs the user out, check
  `refreshEndpoint` before looking at cookies._

  **Apply to a derived backend.** Nothing changes server-side. Frontends on a non-Next stack
  should set `refreshEndpoint` explicitly, and frontends on a resolver deployment should now stop
  passing `tenantId` — the client no longer forces them to.

## [1.4.2] - 2026-08-13

Closes the two findings that came out of auditing this library from the outside: every DTO it
ships published an empty schema, and a request naming a tenant a configured resolver would not
honour was answered `201` with the account created elsewhere. **One breaking change rides along
in a patch** — the tenant refusal — so `^1.4.0` and `~1.4.1` both pick it up on a routine update.
Read the `Apply to a derived backend` note before upgrading.

### Added

- **Request-body schemas, generated from the DTOs' own decorators**
  ([`conformance/openapi-request-schemas.json`](conformance/openapi-request-schemas.json)).
  OpenAPI 3.0 for all 22 DTOs, derived from class-validator metadata and regenerated by
  `pnpm gen:openapi-schemas`. It closes a gap a consumer's OpenAPI audit found: because the
  `@nestjs/swagger` CLI plugin does not run over precompiled `node_modules`, every DTO this
  library ships published as `{"type":"object","properties":{}}`, and the real contracts were
  discoverable only by triggering validation errors.

  The artifact is data rather than code so `rust-auth` can assert the same file, and it is
  **generated, not hand-written**: the suite regenerates and fails on drift, so a decorator
  change nobody mirrored is a red test in the repository that caused it. Three guards make the
  gate mean what it says — the committed copy must equal the regeneration, the set of validators
  the derivation understands is pinned by name (an unmapped decorator is silent, so a new one
  must fail rather than thin the schema), and the DTO list is asserted so a DTO added later
  cannot be quietly uncovered.

  A regex carrying flags is **refused** rather than rendered: `pattern` is the ECMA 262 dialect
  with no flags slot (JSON Schema Wright Draft 00 §5.2.3) and ECMA 262 has no inline modifier to
  rewrite them into, so emitting `.source` would publish a stricter pattern than the server
  enforces, silently.

- **Normalisation descriptions, each carrying the probe that verifies it**
  ([`conformance/openapi-request-descriptions.json`](conformance/openapi-request-descriptions.json)).
  Twelve e-mail fields are trimmed and lowercased before validation — a fact a client needs and
  no schema keyword expresses. A generator cannot derive it, because `@Transform` runs an opaque
  lambda, so the prose is written by hand and every entry ships an `{ input, expected }` probe the
  suite runs through `plainToInstance`. The probe is the sentence's operational meaning rather
  than a test beside it, so prose and behaviour cannot drift.

  The opposite direction is covered by a canary sweep: one rich input through every string
  property of all 22 DTOs, failing when a property transforms without a declared entry. Stated
  limit, in the artifact itself: a future transform that is the identity on that canary escapes
  both checks. The rejected alternative — reading class-transformer's `cjs/storage` internals —
  has no type declarations and is an unpublished path that can move between minors.

### Fixed

- **BREAKING: a request body naming `tenantId` is now refused when the deployment configures a
  `tenantIdResolver`**, instead of being accepted and silently discarded. A security audit of a
  derived backend found `POST /register` answering `201` for
  `{"tenantId": "attacker-chosen-tenant", ...}` while creating the account under the resolved
  tenant — the caller's belief about which tenant it registered into diverging from server state,
  on the boundary the resolver exists to defend, with nothing in the response saying so. No
  privilege crossed, and that is why it survived: accept-and-ignore is the worst of the three
  available answers precisely because it looks like success.

  The refusal is **conditional, and the asymmetry is the point**. Without a resolver the field is
  the only thing that can name a tenant — `resolveTenantId` already answers `400` when it is
  absent — so rejecting it outright would break every deployment that relies on it. With a
  resolver configured it does not participate at all, and whitelist validation already refuses
  `role` and `status` on exactly that principle. This makes the principle config-aware rather
  than carving an exception out of it.

  `null` and an omitted field are not refused: the caller asserted nothing, so there is nothing
  to contradict.

  **Apply to a derived backend:** if you configure `tenantIdResolver`, stop sending `tenantId` on
  the nine endpoints that accept it. Eight read it from the **request body** — `register`,
  `login`, `verify-email`, `resend-verification`, `forgot-password`, `reset-password`,
  `verify-otp`, `resend-otp` — and one reads it from the **query string**:
  `GET /oauth/:provider?tenantId=…`, so dropping a body field is not the change to make there.
  All nine answered `201`/`200` while discarding the value and now answer `400 auth.validation`
  with `field: "tenantId"`. Deployments without a resolver are unaffected — the field remains
  required there.

## [1.4.1] - 2026-08-12

Aligns every HTTP status with `rust-auth` and makes the pairing structural rather than
conventional. **Two breaking changes ride along in a patch release** — the `AuthException`
signature and thirteen HTTP status codes — matching how this line has shipped breaking changes
before (see `1.3.2`). Both `^1.4.0` and `~1.4.0` resolve to it, so a routine update picks it up:
read the migration notes below before upgrading. The `AuthException` half is compiler-guided;
the status half is not, and will surface as failing assertions in any suite that pins statuses.

### Fixed

- **BREAKING: thirteen error codes answered the wrong HTTP status, and five answered two.**
  A consumer's OpenAPI audit surfaced `auth.email_already_exists` answering `401` here and `409`
  in `rust-auth`. It was not one code. `auth.session_not_found` answered `401` instead of `404`;
  `auth.mfa_already_enabled` `401` instead of `409`; `auth.mfa_not_enabled`,
  `auth.mfa_setup_required`, `auth.password_reset_token_invalid`,
  `auth.email_change_token_invalid` and `auth.invalid_invitation_token` `401` instead of `400`.
  Five more disagreed with _themselves_ depending on the throw site: `auth.account_locked` was
  `429` on login but `401` on the MFA and password-reset lockouts — so a client backing off on
  `429` did not back off on the others — and `auth.email_not_verified`, `auth.mfa_required`,
  `auth.forbidden` and `auth.token_invalid` each answered two statuses across the codebase.
  Every value now matches `rust-auth`, which was the correct side throughout.

  **Root cause, and why no gate caught it.** `conformance/wire-contract.json` pinned the code
  _vocabulary_ and not the status per code, so the field had no gate at all; and
  `AuthException`'s status argument defaulted to `401`, making an omission neither a type error
  nor a lint error but a plausible-looking wrong answer. Both libraries' suites were green
  throughout — each side was self-consistent, and neither read the other.

  **Apply to a derived backend:** if you assert on HTTP statuses, thirteen codes move. The eight
  above take their new value everywhere. The five that answered two statuses now answer one, and
  a route-level assertion can fail on any of them even where the code itself is unchanged:
  `auth.account_locked` is `429` on every path (it was `401` on the MFA and password-reset
  lockouts), `auth.email_not_verified` is `403` (it was `401` on login and in `UserStatusGuard`),
  `auth.mfa_required` is `403` (it was `401` on the login MFA gate), `auth.forbidden` is `403`
  (it was `401` at every throw site), and `auth.token_invalid` is `401` (it was `400` in
  `SelfOrAdminGuard`'s hash-format rejection). Statuses only — no code string, message or
  envelope shape changed.

### Changed

- **BREAKING: `AuthException` no longer takes a status argument.** The signature is now
  `new AuthException(code, details?)`; the status is derived from the code via the new
  `AUTH_ERROR_STATUS` table. One code answering two statuses is no longer expressible, which is
  what the defaulted argument allowed. **Apply to a derived backend:** drop the second argument
  where you passed a status — `new AuthException(CODE, HttpStatus.FORBIDDEN)` becomes
  `new AuthException(CODE)`, and `new AuthException(CODE, status, details)` becomes
  `new AuthException(CODE, details)`. TypeScript flags the old three-argument form and any
  numeric status passed where `details` is now expected, so the migration is compiler-guided
  rather than silent.

### Added

- **`AUTH_ERROR_STATUS`** ([`src/server/errors/auth-error-codes.ts`](src/server/errors/auth-error-codes.ts)),
  exported from the package root: the `code → HTTP status` map every error answers by. Useful
  for a generated client, an API document, or a test asserting against the wire contract.

- **`errorCatalog.statuses` in [`conformance/wire-contract.json`](conformance/wire-contract.json)**,
  byte-identical with `rust-auth` like the rest of that file, plus conformance tests asserting
  `AUTH_ERROR_STATUS` against it, that the table covers the catalog exactly, and that each
  internal-only code carries the status of the public code it collapses onto — a differing
  status would hand back through the status line what the collapse removes from the body.
  These are wire statuses: `auth.otp_max_attempts` is `401` because a caller receives it as
  `auth.otp_invalid`, and a `429` would say the address was registered, since only a record
  that exists can reach an attempt ceiling.

### Tests

- **19 end-to-end status-window assertions replaced with an exact `(code, status)` pair**, across
  six spec files, via a shared `expectAuthError` helper: 16 were a bounded `status >= 400 &&
status < 500`, and 3 asserted only the `>= 400` lower bound, which is looser still. That form
  is why the drift above survived the suite — `401` where the contract says `404` is still a 4xx,
  so the check was satisfied by the right answer and the wrong one alike. Four of them asserted
  no error code at all and now do.

- **Two negated status assertions replaced in the rate-limit spec.** `expect(status).not.toBe(429)`
  accepts every wrong answer but one: the allowed login attempts now assert
  `auth.invalid_credentials` at the contract's status, and the separate-budget reset asserts
  `200` exactly, which also pins the anti-enumeration answer. Same defect as the range, one
  shape further out — and harder to spot, because a negation reads like a deliberate claim
  about a specific status.

- **The internal-only code list is now pinned by name.** Every other assertion about those codes
  lives inside a `for … of contract.errorCatalog.internalOnly` loop, so an empty or shortened
  list did not fail them — it stopped them running, and they reported success for having checked
  nothing. Unlike `codes` and `statuses`, nothing had pinned that array's contents.

- **MFA specs derive TOTP codes from the live step rather than a remembered one**
  ([`mfa-disable-flow`](test/e2e/mfa-disable-flow.e2e-spec.ts),
  [`mfa-recovery-codes-flow`](test/e2e/mfa-recovery-codes-flow.e2e-spec.ts)). The fixtures spend
  two adjacent TOTP counters and then reached one step backwards for a free slot, assuming the
  whole fixture lands inside a single 30-second step. Crossing a step boundary inverted that
  assumption: the slot reached for was the one `verify-enable` had burned, the anti-replay guard
  refused it, and `/mfa/disable` answered `401`, which surfaced as a pre-disable token still
  being accepted. A test defect, not a library one — the guard and the ±1 window behaved as
  designed.

- **`AuthException` is now tested against inherited `Object` members** (`constructor`,
  `toString`, `__proto__`, `hasOwnProperty`) and against a code absent from the catalog.

### Internal / CI

- **OSV-Scanner workflow** ([`.github/workflows/osv-scanner.yml`](.github/workflows/osv-scanner.yml)),
  a thin caller of the shared reusable. It scans the full resolved dependency tree on push, pull
  request and a weekly schedule — coverage neither `dependency-review` (pull-request diff only)
  nor `peer-advisory-drift` (declared ranges only) provides, since an already-installed
  transitive package can turn vulnerable between releases.

- **`conformance/wire-contract.json` excluded from Prettier**
  ([`.prettierignore`](.prettierignore)). Its bytes are the contract — the file must stay
  byte-identical with `rust-auth`'s copy, and the `lint-staged` glob `*.{json,md,yml,yaml}` runs
  `prettier --write` over it, so an ordinary commit was one formatting-default change away from
  breaking the pairing with no signal at all. Nothing in either repository compares one copy to
  the other, which is what makes a silent reformat unrecoverable rather than merely wrong.

## [1.4.0] - 2026-08-11

### Changed

- **BREAKING: `ioredis` peer range raised to `^6.0.0`** ([`package.json`](package.json); the `^5`
  and `^6` ranges are disjoint, so an existing ioredis 5 consumer no longer satisfies the peer
  contract). A host that also
  runs `@bymax-one/nest-queue` (which peers `ioredis ^6.0.0`) can now resolve a single copy of
  `ioredis` across the workspace, which is what lets a queue `Redis` and the client injected here
  as `BYMAX_AUTH_REDIS_CLIENT` be the same instance and typecheck as such. The bump is a peer
  contract only: this package imports `ioredis` for its `Redis` type alone — it never constructs a
  client — so no runtime path changed. ioredis 6 defaults to the RESP3 protocol but keeps its
  legacy reply mapping, so every reply shape this library reads is byte-for-byte what it read under
  ioredis 5; the wire contract with `rust-auth` is untouched. **Apply to a derived backend:** raise the
  `ioredis` version your app installs to `^6.0.0` so it satisfies the new peer range.

- **Mutation gate raised to a perfect score** ([`stryker.config.json`](stryker.config.json)). The
  `break`, `high` and `low` thresholds are now 100, and the suite meets it: every mutant in
  `src/` is killed or a documented equivalent, with no survivors. Six equivalent mutants in
  `otp.service.ts` — the empty-code guard and the EXPIRED/MAX arms of `verify`, each of which
  answers the same `OTP_INVALID` after the same padding as the constant-time comparison that
  follows — are marked inline with their reason rather than being removed, keeping the verifier's
  defense in depth and anti-enumeration structure intact. **Apply to a derived backend:** if your
  backend runs the shared mutation gate, expect it to require 100 rather than 95.

## [1.3.2] - 2026-08-10

Binds the MFA challenge to its tenant and scopes every MFA key, counter and write by it — the
multi-tenant hardening rust-auth mirrors byte-for-byte. It stays in the 1.3.x line, where the
library still has no published dependents; the one breaking change is the
`IUserRepository.updateMfa` signature, which a derived backend adopts as it upgrades.

### Security

- **The MFA challenge is bound to its tenant, and every MFA key is scoped by it.** The MFA temp
  token carried no tenant, so the challenge resolved its subject by id across every tenant
  (`findById(sub)` with no tenant) — and the status gate, the decrypted secret, the recovery
  digests and the account the session was finally minted for all ran against whatever row the
  repository returned. A library cannot assume a host's user ids are unique across tenants —
  `findById` takes a tenant precisely because they may not be — so under a schema that numbers users
  per tenant, every tenant has a user `1`. The token now carries `tenantId` (present on the
  dashboard plane, absent on the platform plane), `verifyMfaTempToken` refuses a dashboard token
  that lacks it and a platform token that carries it — a refusal, not a fallback (RFC 8725 §3.9 /
  §3.12, ASVS 5.0 6.6.2) — and `assertPlaneTenant` enforces the same rule at the five public
  `MfaService` entry points before any repository read.

- **Eight MFA store keys and failure counters were scoped by plane but not by tenant**, so two
  tenants' user `1` shared all of them. The three `lf:` counters were the worst: a shared lockout
  counter is a credential-free cross-tenant lockout — failures against one tenant's user spend
  another's budget, and a success on either clears the other — which is not the per-subscriber
  rate limiting NIST SP 800-63B requires. All eight now derive from one tenant-scoped `mfaSubject`,
  driven by the plane rather than by whether a tenant was supplied. The wire contract gains
  `mfaSubjectPreimages` and `mfaSubjectDerivedKeys`, pinning the shape rust-auth mirrors byte-for-byte.

- **The MFA write is scoped by tenant too, and a blank tenant is refused.** Every MFA transition
  writes — the recovery-code splice and the key-rotation re-encrypt — and both wrote through
  `updateMfa(id, data)`, keyed by id alone, so under colliding ids the write could land on another
  tenant's row and leave a spent recovery code in the list. **`IUserRepository.updateMfa` now takes
  the tenant: `updateMfa(id, tenantId, data)`** — a breaking change that forces every implementation
  to scope the write as its read is scoped (the platform repository is unchanged). And
  `assertPlaneTenant` now refuses a blank `tenantId`, not merely a missing one: `''` — what an unset
  environment variable becomes — would build `dashboard::{userId}`, a third keyspace.

**Apply to a derived backend:** upgrade and deploy this release **in full** before the one that
follows it. For a rolling upgrade this release dual-writes the anti-replay marker and the three
failure counters (every read consults both the old plane-only key and the new tenant-scoped key,
every write touches both) and dual-acquires the transition lock, so old and new pods stay
consistent while both are live. A later release drops the legacy arm; deploying it before this one
has fully rolled out would split the anti-replay and lockout state across the two key shapes. Host
code changes: every `IUserRepository.updateMfa` implementation takes the tenant and scopes its
write by it, and any direct dashboard call into `MfaService` passes one. The tenant is sourced from
the authenticated account, never from the request.

## [1.3.1] - 2026-08-08

Adds the revocation checker and the overridable default auth-email provider, carries the tenant
on the email port, and refreshes the mutation figures the packaged README and CHANGELOG report.
All of it stays in the 1.3.x line: there are no published dependents, so nothing installed breaks.

### Added

- **`DefaultAuthEmailProvider` is exported**, the overridable default that fills the email port so a
  derived backend no longer hand-writes the same bridge onto its notification channel. It carries
  the policy that should not be copied per backend: HTML escaping on a path that renders
  caller-chosen text (an inviter's name, a tenant's name, the address an account moved to), the
  NIST SP 800-63B notification catalogue (a password-changed notice, MFA enable/disable notices, an
  email-changed notice to the _previous_ address), and a swallow-and-log failure policy so a down
  channel never turns "enable MFA" into a failed request. It sends through `AuthEmailSink`, a port
  narrow enough that the class imports no concrete mailer — `@bymax-one/nest-notification`'s
  `EmailService` satisfies it structurally — and it consumes the tenant the email port now carries,
  so a multi-tenant channel can attribute and route each message. Pass `messages` to override any
  subset of the copy with a product's own wording or branding; the escaping and failure policy
  still apply. It closes bymaxone/nest-notification#54.

- **`AuthRevocationService` is exported**, answering whether a verified access token has been
  revoked across both channels the module writes to — the per-token blacklist a logout writes and
  the per-user epoch a password reset or revoke-all advances. It closes bymaxone/nest-auth#92: a
  backend bridging this library to a realtime transport can inject it and consult the same two
  channels the HTTP guards do, instead of verifying a token's signature and granting a stream that
  outlives every revocation window. The `JwtAuthGuard`, `WsJwtGuard` and `JwtPlatformGuard` now
  delegate to it rather than each carrying its own copy of the two Redis reads — one source of
  truth for the check, so a fix reaches all three and every consumer at once. No behaviour changed:
  the guards' full suites pass unmodified.

### Changed

- **`IEmailProvider` carries the tenant on every method.** Each of the ten methods now
  takes `tenantId: string` as its first parameter, ahead of the recipient address. A notification
  backend serving more than one tenant could not, before this, tell which tenant a password-reset
  or invitation email belonged to: it saw only an address, so it could not pick the right sender
  identity, branding, locale default or audit stream. The tenant was known at every call site — a
  dashboard user carries its own `tenantId`, and a cross-tenant platform admin is attributed to the
  `'platform'` plane, mirroring the `pep:` epoch namespace — it simply was not being passed. It
  closes bymaxone/nest-auth#93.

  **Apply to a derived backend.** Any `IEmailProvider` implementation must add `tenantId: string`
  as the first argument of every method it defines and route on it as its backend requires; a
  provider that ignores tenancy can name the parameter `_tenantId` and change nothing else. The
  bundled `NoOpEmailProvider` already conforms.

  Migrate **every** method, not only the one the compiler flags. Because the added argument is a
  `string` prepended to methods whose other arguments are also strings, a stale
  `sendPasswordResetToken(email, token)` stays assignable to the new type — TypeScript accepts an
  implementation with fewer parameters — so it compiles while binding `tenantId` to the recipient
  at runtime. Only `sendInvitation`, whose second argument is an object, fails compilation. Fixing
  that one is not proof the rest are done; the surest path is to extend the `DefaultAuthEmailProvider`
  this release adds rather than hand-write the port.

  The library has no published dependents yet, so this breaks nothing already released and ships in
  the ordinary `1.3.x` line rather than as a major — SemVer's promise is to existing consumers, and
  there are none to break.

- **The mutation score is re-measured rather than restated.** The last recorded run was
  2026-07-28, before 1.1.0, 1.1.1, 1.2.0, 1.3.0 and the third security audit, and the README still
  quoted its figures: 3,474 faults killed against 2,458 tests. A cold run on 2026-08-08 —
  incremental baseline deleted, nothing inherited, and now covering this release's own additions —
  puts the library at **100.00% with 4,870 mutants detected (4,849 killed, 21 timed out), no
  survivors and none without coverage**, out of 7,718 instrumented across 147 files. The suite
  behind it is **3,547 tests** (3,420 unit, 127 end-to-end). All five subpaths are individually at
  100.00%.

  The count of documented equivalents is now reported as the number it is — **350 mutants under
  217 `// Stryker disable` directives** — instead of "the handful that no test can kill". Nothing
  about them changed; the README's description of them had simply stopped matching their size, and
  a number that is written down can be audited.

- **`docs/mutation_testing_results.md` records the run** in a new dated section, with the full
  outcome table, the per-subpath split, and where the twenty-one timeouts sit. The earlier
  sections are left as they were — they are the record of the passes that produced them. The
  reproduce instructions are corrected in the same pass: they named `pnpm mutation:incremental`,
  which is not a script in this package, and promised a ten-minute run that now takes
  forty-eight at `--concurrency 2`.

## [1.3.0] - 2026-08-08

Minor rather than patch because the API now accepts a request it previously rejected: with a
`tenantIdResolver` configured, `tenantId` may be omitted from the body. Nothing a consumer sends
today stops working, and no option changed meaning.

### Fixed

- **`tenantId` is optional on every DTO that carries it**, so a deployment that configures
  `tenantIdResolver` no longer forces its clients to send a value the server discards. The
  option's whole purpose is that the resolved tenant wins and the body's is ignored, but the nine
  DTOs declared the field with `@IsString() @IsNotEmpty()` and no `@IsOptional()`, so a request
  that omitted it was rejected before any service ran. The two configurations were both wrong in
  opposite directions: without a resolver the body named the tenant and was trusted, and with one
  the body was mandatory and ignored.

  `resolveTenantId` now refuses a request that no resolver and no body value can scope, answering
  `auth.validation` with the same `{ field, message }[]` shape the validation pipe produces. It is
  refused rather than defaulted deliberately: inventing a tenant name would gather into one scope
  every account a misconfigured deployment created. `null` counts as absent there, because
  `@IsOptional()` skips validation for `null` as well as for `undefined` — a caller may send
  `tenantId: null` past every DTO constraint, and admitting it would carry `null` into the
  tenant-scoped lookups and into the Redis and HMAC keys built from it.

  Nothing changes for a consumer that sends `tenantId` today, with or without a resolver.

- **`jwt.absoluteSessionLifetimeDays` is documented as the 30-day default it actually is.** The
  option's doc comment, the README's option table, the README's "deliberately off by default"
  note and the specification's table all still described the pre-1.2.0 behaviour, where the cap
  was off unless a deployment asked for it. 1.2.0 turned it on at 30 days as a security fix and
  the prose did not follow, so the surface a consumer reads in their editor argued for planning
  around sessions that never end.

### Changed

- `AuthService.register`, `AuthService.login`, `AuthService.verifyEmail`,
  `AuthService.resendVerificationEmail` and `OAuthService.initiateOAuth` accept `tenantId` as
  optional, matching the DTOs that feed them. The password-reset flows now read the resolved
  tenant from the local binding rather than from the reassigned DTO, which is the same value and
  removes the question of whether the reassignment happened.

## [1.2.0] - 2026-08-08

Carries the third security audit and the findings that surfaced while driving the mutation
score, across two pull requests that landed without versions of their own.

> **Action required for two deployments.** The Next.js proxy now **requires** `jwtSecret`;
> the decode-only fallback is gone, so a consumer that never set it fails at boot instead of
> trusting an unverified token. And the password floor moved from 8 to **15** by default —
> existing stored passwords keep working, but a set or change below 15 is now refused unless
> `password.minLength` says otherwise.

### Security

- **A live session could hide from revoke-all.** Pruning removed members whose `rt:` key was
  still present, so a session survived the call meant to end every session for an account.
  Prune now removes only a member whose `rt:` key is actually gone.
- **The Next.js proxy fell back to decoding a token without verifying it.** `jwtSecret` is
  required and the decode-only path is removed. An unverified decode answers with whatever
  the token claims.
- **A crafted password record could OOM-kill the process.** `compare()` derived scrypt's
  `maxmem` from the stored PHC parameters and widened it to fit, so `ln=31` with the shipped
  `r=8` asked for 2 TiB — which does not fail the request, it takes the process and every
  in-flight connection with it. The ceiling is a constant that input cannot widen. A block
  size above the parameter ceiling that the memory ceiling let through is closed with it.
- **An OTP check could pass on two absent values.** A non-string stored code fell back to
  `''`, and `timingSafeEqual` answers true for two empty buffers, so an empty submitted code
  compared equal to the placeholder and verification succeeded. The non-string record is
  refused instead.
- **Two guards were exported but unusable.** `UserStatusGuard` was missing
  `BYMAX_AUTH_USER_REPOSITORY` and `WsJwtGuard` was missing `WsTicketService` from the
  module's exports, so `@UseGuards(JwtAuthGuard, UserStatusGuard)` failed a consumer's boot
  and every route on a derived backend was protected by token validity alone — a suspended
  or deleted account kept access for a full access-token lifetime. The ticket handshake was
  likewise unreachable, so realtime authenticators replayed the access-token cookie and never
  consulted the revocation blacklist. All nine guards' constructor deps were audited; these
  were the only gaps.
- **OAuth `state` was not bound to its provider** (RFC 9700 mix-up). The provider is carried
  in the state record.
- **A cookie prefix whose attributes cannot satisfy it** is dropped silently by the browser.
  The contract is validated at boot.
- **The absolute session lifetime inherited no cap.** Capped at 30 days (NIST SP 800-63B-4
  §3).
- **The rate limit charged a single IPv6 address**, which costs an attacker nothing to move
  within. Charged to the /64.
- **"Is this production" was sniffed from `NODE_ENV`** in six places. An explicit
  `environment` option decides it, defaulting to production.

### Added

- **`password.minLength`** — configurable, defaulting to **15**. NIST SP 800-63B-4 §3.1.1.1
  allows 8 only for a password used as part of multi-factor authentication and requires 15
  for a single factor; MFA here is opt-in per user, so the default deployment is
  single-factor. The check moved to `PasswordService.assertAcceptable`, one entry point for
  the four sites that set a password, screening length before the breach corpus — a password
  refused for being short should not cost a round trip nor be sent anywhere first.
- **`MfaService.resetMfa`** — administrative removal of a second factor, for a user who lost
  both the authenticator and the recovery codes. Every self-service exit needs the factor
  itself, so without it that user is locked out permanently by the control meant to protect
  them (ASVS v5 §6.1.1). It ships as a method and **not** a route, the decision
  `unlockAccount` already made: every route this library exposes is scoped to the caller's
  own account, and who may reset whom is a question only the host can answer. It invalidates
  sessions, bumps the token epoch so `mfaVerified: true` tokens die with the factor, and
  notifies the account holder — an administrative reset the owner cannot see is an
  account-takeover path.
- Log lines where the response is deliberately uninformative, so the log is the only record
  the event happened: ws-ticket refusals, invitation and revoke-rank refusals, email-change
  and change-password lockouts, MFA re-authentication refusals, and corrupted MFA setup
  payloads.

### Changed

- **`sendNewSessionAlert` is optional.** It was a required provider method the library never
  called, with a docstring claiming it fired on login. Without device recognition it would
  fire on every login, and an alert on every login is one the user learns to dismiss — the
  control stops existing while appearing to be in place. `onNewSession` already fires on
  every session created; the docs now say what is true.

## [1.1.1] - 2026-08-05

This release carries the second cross-implementation security audit as well as the dependency-injection fix below. Both landed as separate pull requests; the audit one carried no version of its own, so its account is here.

### Security

- **The AES key over every stored second factor was enumerable.** `1.1.0` hid `jwt.secret`, its
  rotation predecessors and the derived HMAC keys, but not `mfa.encryptionKey` or
  `mfa.previousEncryptionKeys` — the AES-256-GCM key protecting every enrolled user's TOTP secret
  and their recovery-code set. `JSON.stringify`, object spread and `util.inspect` on the resolved
  options all emitted it, which is what a structured logger does when handed a provider.
- **Refresh-token reuse was logged anonymously.** The strongest compromise signal this library
  produces reached only a consumer who had wired the hook, and the shipped hooks are no-ops.
- **A `getMe()` in flight could resurrect a session after logout.** `status` returned to
  `authenticated` and the profile returned to context, so `useAuthStatus().isAuthenticated` — which
  this library's own JSDoc calls safe to gate protected routes on — answered `true` after sign-out.

### Fixed

- **The two libraries could not read each other's password hashes.** This library wrote
  `scrypt:N:r:p:{saltHex}:{derivedHex}` while `rust-auth` writes PHC. Neither parser accepted the
  other's output, and because verification is total the failure surfaced as `invalid_credentials`
  rather than a parse error — so five correct attempts by the owner tripped the brute-force
  counter the two backends key identically and locked the account out of both.
- **Every non-Latin password was refused as compromised.** Two ASCII filters in the breach screen:
  `isDecoration` used `\W`, so Cyrillic, Greek, Han, Kana, Arabic, Hebrew and Thai characters all
  counted as decoration and were stripped, and what survived was filtered to `[a-z0-9]`.
- **`baseUrl: '/api'` sent every request to `/api/api/auth/*`.** The client composed the full URL
  and also handed `baseUrl` to the fetch wrapper it builds — the value the README and
  `AuthProvider`'s own example document for the same-origin/Next-proxy setup.
- **A new session was written with five loose Redis commands**, where `rust-auth` does the same
  work in one `MULTI/EXEC`. A revoke-all landing between the record write and the index `SADD`
  swept an index the session was not in yet, and a dropped connection between the `SADD` and the
  `EXPIRE` left the index with no expiry at all, permanently.
- **The session index grew one permanent member per refresh.** A rotation adds `rp:{old}`
  alongside `rt:{new}`, only a full revoke-all ever removed it, and the rotation re-armed the
  set's TTL each time. Every reader is linear in its size, including the script a password reset
  runs, which blocks the whole single-threaded store.

### Fixed

- **Dependency injection no longer depends on a transitive dev dependency.** Seventy-one
  constructor parameters across thirty classes were resolved from `design:paramtypes`,
  the metadata TypeScript emits — and this package emitted it only because `@swc/core`
  happened to be in the tree via `ts-node`. tsup enables its SWC transform when that
  package is present and prints a warning when it is not:

  ```
  You have emitDecoratorMetadata enabled but @swc/core was not installed, skipping swc plugin
  ```

  Nine sibling packages get that second path and none of their bundles carry the metadata. Had the transitive dependency moved,
  every one of those parameters would have stopped resolving at once — silently wherever
  `@Optional()` is present. They now carry explicit `@Inject`, which writes
  `self:paramtypes` and is independent of any build transform.

- `@swc/core` is a declared devDependency. The metadata is still needed — `ValidationPipe`
  finds a DTO class through the reflected parameter type, and thirty-one controller
  parameters here are typed by DTO — so the emission stays. It is now deliberate rather
  than inherited.

## [1.1.0] - 2026-08-03

The API changes marked **Breaking** below are breaking against `1.0.11`. They are
released as a minor because the package has no consumers yet — it is published but
not in use anywhere. The marks stay because the changelog records what changed, not
who it reached.

This cycle closes the divergences between this library and its Rust counterpart
[`bymaxone/rust-auth`](https://github.com/bymaxone/rust-auth) — the two can back the same
deployment over one Redis, so keys, stored record shapes, JWT claims and Lua scripts are a
contract between them — and then ships five security items that came out of auditing both
against `better-auth`. Every change here has a matching change on the Rust side, and
`conformance/wire-contract.json` is held byte-identical in both repositories.

### Added

- **`pnpm check:exports`** runs `attw --profile strict` against the tarball this
  package would publish. Its absence is why both resolution defects above went
  unnoticed: a source-level typecheck compiles `src` and never resolves through the
  `exports` map. The gate packs the tarball itself rather than letting `attw --pack`
  do it, because `npm publish --dry-run` exports `npm_config_dry_run`, a nested pack
  inherits it, and a dry pack writes no file — so the gate could not otherwise run
  from inside `prepublishOnly`, which is the one place standing between a manual
  `npm publish` and the registry.
- **`pnpm check:runtime`** packs the tarball, lays it out the way npm would, and
  loads every subpath from it in ESM _and_ CommonJS. `./nextjs` is excluded by
  design — it reaches `next/server`, which Next ships without an `exports` map, so
  a bare ESM specifier cannot resolve it outside a bundler, and under CommonJS it
  trips Next's own Server-Component guard. Both are Next's behaviour, not this
  package's.

- **Refresh-token reuse detection by family lineage** ([`src/server/redis/auth-redis.service.ts`](src/server/redis/auth-redis.service.ts), [`src/server/services/token-manager.service.ts`](src/server/services/token-manager.service.ts)). A login opens a family; every rotation inherits it; replaying a consumed token past its grace window revokes that lineage — and only that lineage. Previously a theft signed the user out of every device they owned. Platform rotation gains the same detection, which it never had.
- **Bulk access-token revocation by epoch** ([`src/server/redis/auth-redis.service.ts`](src/server/redis/auth-redis.service.ts)). A per-user generation counter replaces the `utc:` cutoff timestamp. The counter has no clock semantics — a token issued in the same second as a password reset was previously indistinguishable from one issued just before it — and does not depend on the token carrying a well-formed `iat`.
- **Cross-site request refusal** ([`src/server/guards/trusted-origin.guard.ts`](src/server/guards/trusted-origin.guard.ts)). `Origin` / `Sec-Fetch-Site` verification on cookie-authenticated writes. `SameSite` covers this for `lax`/`strict`; it does not for `SameSite=None`, which this library allows and which sends the session cookie cross-site. On by default; `cookies.trustedOrigins` is required as soon as `cookies.sameSite: 'none'` is set.
- **Breached-password refusal** ([`src/server/providers/hibp-breach-checker.provider.ts`](src/server/providers/hibp-breach-checker.provider.ts)). `IPasswordBreachChecker` with an opt-in `HibpBreachChecker` using Have I Been Pwned k-anonymity ranges: only a 5-character SHA-1 prefix leaves the process. Fails **open** by contract — an unreachable corpus must never stop someone changing their password. Off by default (`AllowAllBreachChecker`): it is the only part of the credential path that reaches the network.
- **Per-IP rate limiting enforced by the library** ([`src/server/guards/auth-rate-limit.guard.ts`](src/server/guards/auth-rate-limit.guard.ts), [`src/server/decorators/auth-rate-limit.decorator.ts`](src/server/decorators/auth-rate-limit.decorator.ts)). `AUTH_THROTTLE_CONFIGS` existed but was advisory: the numbers only applied if the host wired `ThrottlerModule`, and nothing said so. The refusal is now the library's own `auth.too_many_requests` envelope with `Retry-After`, matching what `rust-auth` already returned. On by default (`rateLimit.enabled`).
- **Absolute session lifetime** ([`src/server/services/token-manager.service.ts`](src/server/services/token-manager.service.ts)). `jwt.absoluteSessionLifetimeDays` caps how long one login can be extended by rotation. `refreshExpiresInDays` bounds a single token, not a session — a client rotating every fifteen minutes renews it forever. Off by default: switching it on ends sessions already older than the cap.
- **Startup validation of `jwt.accessExpiresIn` against the token-epoch retention window** ([`src/server/config/resolved-options.ts`](src/server/config/resolved-options.ts), [`src/server/constants/token-epoch.ts`](src/server/constants/token-epoch.ts)). The epoch is what makes a stateless access token revocable, and it only holds while the bumped value is still readable. An access token allowed to outlive the 30-day record sat past that: the lookup falls back to `0`, the staleness check stops firing, and a token a password reset had revoked verified again. The Redis TTL now derives from the same constant the validation reads, so the bound enforced and the bound honoured cannot drift. An unreadable time string or a non-positive lifetime is refused here too, rather than at the first token issued. `rust-auth` enforces the identical rule.
- **`server-only` guard on the Next.js JWT helper** ([`src/nextjs/helpers/jwt.ts`](src/nextjs/helpers/jwt.ts)). The module receives the HS256 secret; importing it from a Client Component is now a build error rather than a secret published to every visitor. Declared as an **optional peer dependency**, so the zero-direct-dependency rule holds and a consumer not using `./nextjs` installs nothing — install it alongside `next` if you do. `rust-auth`'s Next.js package guards its verifier the same way.

- **Single-use WebSocket upgrade tickets** ([`src/server/services/ws-ticket.service.ts`](src/server/services/ws-ticket.service.ts), [`POST {prefix}/ws-ticket`](src/server/controllers/auth.controller.ts)). The browser `WebSocket` API cannot set handshake headers, and `WsJwtGuard` refuses a token in the query string — correctly, since that writes a long-lived credential into access logs, browser history and proxy caches. Between the two, browser clients had no supported path, which in practice means the consumer writes the query-string token themselves. A ticket is the alternative: opaque, 30 seconds, consumed by the first redemption, and stored as a verified-identity snapshot with no `jti`, no signature and no expiry of its own — so it authorizes a socket and cannot be turned back into a session. Minting requires an authenticated session in good standing with its second factor already satisfied. `rust-auth` has authenticated its upgrades this way from the start; this closes the gap.

- **`rateLimit.clientIpSource`** (`'peer'` | `'trusted-proxy'`, **required** when rate limiting is enabled — `rateLimit` itself is now a required, discriminated option group, so the omission is a compile error and not only a startup one). The limiter keyed on `req.ip`, which honours Express's `trust proxy` setting: with it enabled — the usual configuration behind a proxy — `req.ip` is whatever the client wrote in `X-Forwarded-For` unless the hop count is exactly right, and a caller who chooses their own key is not limited at all. Reading the socket address instead is not a safe default either: behind any proxy it is the proxy's address for every client, so all of them share one bucket and a single caller sending a handful of logins locks out the whole user base, with no credential. Each value is a working limiter in one deployment and no limiter at all in the other, both look like a working limiter at runtime, and nothing detects the mismatch — so the deployment states which shape it is, or the module refuses to start. Pass `rateLimit.enabled: false` if the limits are enforced at the edge. `rust-auth` draws the same distinction (`ClientIpSource`) and requires it too.
- **`jwt.previousSecrets`** — secrets retired by a rotation, accepted for verification only. Rotating `jwt.secret` used to sign every user out at once **and** invalidate every stored recovery-code digest, which is keyed by an HMAC derived from that secret: users would lose the codes they printed and filed, and find out at the moment they most need them. Both stay readable while the old tokens drain. Signing always uses the current secret, so a rotation is one-way.
- **`mfa.previousEncryptionKeys`** ([`src/server/services/mfa.service.ts`](src/server/services/mfa.service.ts)) — AES-256 keys retired by a rotation of `mfa.encryptionKey`. The stored ciphertext carries no key identifier, so changing that key made every enrolled user's TOTP secret undecryptable at once, with no way back: the authenticator they set up simply stops matching, and nothing in the library could tell them why. A secret that opens under a retired key is now re-encrypted under the current one on the next successful challenge, so the rotation drains instead of requiring the retired key to stay configured forever — a key that still opens every stored secret is not retired. Every entry is held to the same bar as the current key at startup (base64, exactly 32 bytes, never equal to the current key or to another entry), because a malformed one would otherwise surface at a user's first challenge. Same option on both sides.

- **Startup bounds on the parameters that carry a control's strength** ([`src/server/config/resolved-options.ts`](src/server/config/resolved-options.ts)). `mfa.totpWindow` (`0..=10`), `mfa.recoveryCodeCount` (`1..=50`), `password.blockSize` (`>= 8`) and `password.parallelization` (`>= 1`) had no validation while every sibling parameter did. The window counts 30-second steps on _either_ side of now, so `2n + 1` codes are valid at once: at 60 that is 121, and a six-digit code becomes a hundred times easier to guess while the configuration still reads as "MFA enabled". Zero recovery codes enrols an account with no way back if the authenticator is lost. And scrypt's memory cost is `128 * N * r`, so a block size below 8 divides the hardness that `password.costFactor`'s floor exists to guarantee — invisibly, because the parameter that _is_ bounded stays intact. `rust-auth` enforces the identical ranges.

- **`tenantIdResolver` is now honoured by every tenant-scoped flow** ([`src/server/utils/resolve-tenant-id.ts`](src/server/utils/resolve-tenant-id.ts)). The option documents itself as ignoring the body's `tenantId` when a resolver is configured, "to prevent tenant spoofing" — but only `login` and `register` called it. Password reset (all four steps) and email verification (both) read the caller's value verbatim, so on a deployment that derives the tenant from the request, a caller on one tenant could drive reset and verification mail at accounts in another, and a reset started under the resolved tenant could never be completed because the two steps derived different identifiers. **Breaking:** `PasswordResetService`'s four methods and `AuthService.verifyEmail` / `resendVerificationEmail` now take the request as their final argument; the library's own controllers pass it. The resolution itself moved out of `AuthService` into a shared helper — one rule with two implementations is how the gap opened. `rust-auth` takes the same change as `&RequestContext`.

- **`POST /auth/logout` no longer requires a live access token** ([`src/server/controllers/auth.controller.ts`](src/server/controllers/auth.controller.ts)). The route sat behind `JwtAuthGuard`, so the overwhelmingly common case — a user returning after the 15-minute access token expired and clicking "sign out" — answered 401 and `logout` never ran: the refresh session, the long-lived credential logout exists to kill, stayed live for its full seven days on a device the user had just signed out. The refresh token is what authorizes the operation now, and the session's owner is read from the stored record rather than from the token's claims. The access token is still _verified_ (signature + pinned algorithm) before its `jti` is blacklisted, waiving only the expiry check — reading it unverified would let a caller blacklist a token they do not own by naming its id. **Breaking:** `AuthService.logout` drops its `userId` parameter and returns the revoked session's owner. `rust-auth` takes the same change.

- **MFA enrolment re-authenticates against the account password** ([`src/server/dto/mfa-setup.dto.ts`](src/server/dto/mfa-setup.dto.ts), [`src/server/services/mfa.service.ts`](src/server/services/mfa.service.ts)). `POST /mfa/setup` and `/platform/mfa/setup` were guarded by the access token alone, so a token lifted by XSS or from a shared machine could enrol an authenticator the attacker holds — and the enable then revokes every session and bumps the epoch, locking the real owner out of an account they still know the password to, with the recovery codes displayed only to the attacker. ASVS requires re-authentication before an authentication factor changes; `disable` already demanded a TOTP code. Gating `setup` rather than `verify-enable` means the attacker cannot even obtain a secret they control, at the cost of one prompt at the natural moment. An account provisioned purely through OAuth has no local password and is exempt — its credential belongs to the provider, which this library cannot re-verify inline. **Breaking:** `MfaService.setup` takes the password as a third argument and the two `setup` endpoints accept a `password` body field. `rust-auth` takes the same change.

- **The OAuth `state` is bound to the browser that started the flow** ([`src/server/oauth/oauth.service.ts`](src/server/oauth/oauth.service.ts), [`src/server/constants/oauth-state-cookie.ts`](src/server/constants/oauth-state-cookie.ts)). The `state` nonce was validated against Redis alone, which proves only that _somebody_ started a flow. An attacker could run their own authorization, complete consent at the provider, capture the resulting `?code=…&state=…` callback URL without visiting it, and lure the victim there: the victim's browser then received the attacker's session, and everything they did next — a payment method, an uploaded document, a linked account — landed in the attacker's hands. PKCE does not cover this, because the verifier is held server-side and replayed for whoever presents the state. `initiateOAuth` now plants the raw state as an HttpOnly cookie and the callback refuses any request that does not carry it back, as RFC 6749 §10.12 requires. The cookie is `SameSite=Lax` regardless of `cookies.sameSite` — the provider's callback is a cross-site top-level GET, and `strict` would withhold the cookie on exactly that hop — and the check runs _before_ the state is consumed, so a lured victim cannot burn a state the legitimate browser is still entitled to spend. **Consumers must mount `cookie-parser`** for the OAuth routes; without it every callback is refused. `rust-auth` takes the same change.

- **Session cookies are host-only unless `cookies.resolveDomains` says otherwise** ([`src/server/services/token-delivery.service.ts`](src/server/services/token-delivery.service.ts)). With no resolver configured the library derived the `Domain` attribute from the request host, and a cookie carrying `Domain=app.example.com` is sent to **every subdomain** of that name (RFC 6265 §5.2.3) — so the session was readable by a marketing site, a user-content host, or a stale DNS record someone else now answers for, on a deployment that never asked for any of that. The default is now no `Domain` attribute at all; sharing across subdomains stays available and is what `resolveDomains` is for. The logout clear follows the same rule, since a browser matches a deletion on name, domain and path. `rust-auth` is host-only by default too, and now actually honours its `resolve_domains` resolver, which it had been ignoring.

- **Six documented defaults corrected** ([`src/server/interfaces/auth-module-options.interface.ts`](src/server/interfaces/auth-module-options.interface.ts), [README](README.md)). `bruteForce.maxAttempts` documented `10` against a real `5`; `passwordReset.tokenTtlSeconds` documented `3600` against a real `600`; `emailVerification.required` documented `false` against a real `true`; and `controllers.sessions` / `.platform` / `.invitations` claimed to default on "when the feature is enabled" when all three are opt-in and refuse to mount without an explicit `true`. A consumer reading the JSDoc — the only place most of these are described — would size a lockout window, a reset window, and a login gate wrongly, and would wait for endpoints that were never going to appear.

- **The Next.js proxy refuses a token that is not an access token** ([`src/nextjs/internal/tokenState.ts`](src/nextjs/internal/tokenState.ts)). A valid signature was the only question asked, but the server signs several kinds of token with one key — including the short-lived `mfa_challenge` temp token, issued to a user who has proven their password and **not** their second factor. Moving that value into the access cookie walked past every proxy-protected page, which is precisely the state the second factor exists to stop. The upstream API rejected it all along, because its guards check `type`; the gap was the edge, where the page renders. The proxy now admits `dashboard` and `platform` and nothing else, matching `rust-auth`'s `ACCESS_TOKEN_TYPES`, which had this gate from the start.

- **`isSafeSameOriginPath` rejects every C0 control and DEL** ([`src/nextjs/helpers/routeHandlerUtils.ts`](src/nextjs/helpers/routeHandlerUtils.ts)), not just the CR / LF / NUL trio. Those three are the ones that smuggle a header; the others have no business in a path either, and enumerating the dangerous characters is the kind of allowlist-by-omission that only looks complete until someone finds the character nobody thought of.

- **The provider's error callback reaches the OAuth error handling instead of the `ValidationPipe`** ([`src/server/dto/oauth-callback-query.dto.ts`](src/server/dto/oauth-callback-query.dto.ts), [`src/server/oauth/oauth.controller.ts`](src/server/oauth/oauth.controller.ts)). RFC 6749 §4.1.2.1 defines a callback carrying `error` and no `code` — the response a provider sends when the user declines consent. The DTO required `code`, so a user who simply clicked "Cancel" got a raw validation envelope rather than the configured error redirect. `code` is now optional and the controller refuses a callback carrying neither it nor `error` on the same path. The provider's value is logged and never echoed: it is provider-chosen text that would otherwise land in a URL the browser follows, and `oauth_failed` already says everything the library is willing to vouch for. `rust-auth` takes the same change.

- **A second token-epoch bump extends the record's lifetime** ([`src/server/redis/auth-redis.service.ts`](src/server/redis/auth-redis.service.ts)). `bumpUserTokenEpoch` was built on the rate-limiter's `incrWithFixedTtl`, which applies the expiry only on the first increment — correct for a fixed window, wrong here. It anchored the 30-day retention to the _first_ bump a user ever took: a password reset on day 0 and a "sign out everywhere" on day 29 shared one expiry, the key vanished on day 30 while the tokens the second bump revoked were still inside their lifetime, and `getUserTokenEpoch` then answered `0` — under which `stamped < epoch` is false for every token and the revocation quietly stopped applying. `rust-auth` has always issued the unconditional `EXPIRE`; a shared Redis cannot have the two libraries disagree about when the key dies.

- **`initiateReset` shares the resend cooldown** ([`src/server/services/password-reset.service.ts`](src/server/services/password-reset.service.ts)). `resendOtp` was throttled and `initiateReset` was not, which made the throttle decorative — a caller just used the other door. It also made the OTP's 5-attempt ceiling per-issuance rather than per-account, because every issuance rewrites the record with `attempts: 0`: an attacker who knew an address could loop "initiate, guess five times" at a six-digit code indefinitely, mailing the victim once per lap. Both entry points now claim one budget under one key. `rust-auth` takes the same change.

- **The absolute session-lifetime cap is enforced on the grace-recovery path** ([`src/server/services/token-manager.service.ts`](src/server/services/token-manager.service.ts)). The check ran against the seed, and on that path the seed is the placeholder used when the live key is already gone — its `familyCreatedAt` is `now`, so the check compared `now - now` and always passed. A lineage that had just passed its cap could still mint a fresh access token and a full-length refresh session by presenting a token inside its grace window: the cap ended normal rotation and left the one remaining door open. `rust-auth` takes the same check on both planes.

- **`POST /auth/logout` and `POST /auth/ws-ticket` are rate-limited** (20/60s each, pinned in `conformance/wire-contract.json`). Logout became public in this cycle by necessity — a user whose access token expired has to be able to sign out — but public and unlimited are different things, and each call costs a SHA-256 and several Redis round trips for an unknown caller. `ws-ticket` is authenticated but writes a fresh single-use key per call.

- **The Next.js proxy strips the caller's identity headers on `/api/auth/*` too** ([`src/nextjs/createAuthProxy.ts`](src/nextjs/createAuthProxy.ts)). That arm returned before sanitisation ran, so a client-forged `x-user-id: admin` reached whatever the consumer mounts there — in direct contradiction of the module's own promise that a forged header cannot reach a server component via _any_ response path. `rust-auth`'s proxy had the same gap on its public-path arm and takes the same fix.

- **The OAuth state cookie is cleared only when the browser sent it** ([`src/server/oauth/oauth.controller.ts`](src/server/oauth/oauth.controller.ts)). The callback is a `GET`, so `SameSite=Lax` withholds the cookie from a cross-site subresource — an `<img src=…/callback>` carries none — but a `Set-Cookie` deleting it took effect anyway. Any page could therefore kill an OAuth login that was still at the consent screen, repeatably. The provider's `error` and the `provider` path segment are also no longer interpolated into a log line verbatim: both are attacker-controlled, and a newline in either forges whole log records.

- **Refresh re-reads the account and re-applies the status and email-verification gates** ([`src/server/services/auth.service.ts`](src/server/services/auth.service.ts)). Rotation worked entirely from the Redis record, so nothing on that path ever looked at the user again — and rotation is the door a signed-in caller actually uses. Two consequences, both in the default configuration. A banned or suspended account renewed its access token every fifteen minutes for the refresh token's whole seven days, because the ban closes only the login door (ASVS v5 §7.4.2 requires disabling an account to terminate its sessions). And an address that was never verified held an authenticated session **indefinitely**: `register` issues a session deliberately, this library's own specification bounds that window at one access-token lifetime, and rotation is what un-bounded it. Both gates now run on refresh, and a blocked account that touches the system has every session revoked and its epoch bumped in the same breath. The account is returned with the rotation, so the caller does not pay a second repository read.

- **`AuthService.revokeAllSessions(userId)`** — the dashboard twin of `PlatformAuthService.revokeAllPlatformSessions`. A library cannot see the moment a host suspends, bans, or deletes an account, so the host needs a supported way to say so; `SessionService.revokeAllExceptCurrent` could not serve, because it wants the hash of a session to keep and an administrator banning somebody else has none.

- **`POST /platform/logout` no longer requires a live access token** ([`src/server/controllers/platform-auth.controller.ts`](src/server/controllers/platform-auth.controller.ts)). The route sat behind `JwtPlatformGuard`, which refuses an expired token — so an operator who stepped away for longer than the fifteen-minute access lifetime could not sign out at all, and the seven-day refresh session of the highest-privilege identity in the system stayed live on a console they believed they had left. This is the same fix the dashboard plane took earlier in this cycle; the platform plane kept the old shape. The owner is now read from the stored record instead of the token's claims, and the access token is still verified — signature and pinned algorithm — before its `jti` is blacklisted. **Breaking:** `PlatformAuthService.logout` takes `(accessToken, rawRefreshToken)` and returns the revoked session's owner.

- **The absolute session-lifetime cap now covers the platform grace path too** ([`src/server/services/token-manager.service.ts`](src/server/services/token-manager.service.ts)). The check was added to the dashboard twin earlier in this cycle and not to its platform counterpart, which left the higher-privilege identity with the hole the dashboard one had just closed: the pre-script check runs against the seed, and on the grace path the seed is the placeholder used when the live key is gone — its `familyCreatedAt` is `now`, so the cap compared `now - now`.

- **`POST {prefix}/password/change` — authenticated password change** ([`src/server/controllers/password-reset.controller.ts`](src/server/controllers/password-reset.controller.ts), [`src/server/dto/change-password.dto.ts`](src/server/dto/change-password.dto.ts)). ASVS v5 §6.2.2 and §6.2.3 require it at **Level 1** — "users can change their password", and the change "requires the user's current and new password" — and it was the one credential operation this library did not own. Without it a consumer either sent users through the _unauthenticated_ recovery flow to rotate a password they already knew, or rebuilt the operation against a hash format the README forbids them to touch. The current password is what makes it safe: a session alone is not proof of identity, so a token lifted by XSS or from a shared machine could otherwise rotate the credential, lock the real owner out of an account they still know the password to, and keep the attacker in. Every other session ends on success and the token epoch is bumped (§7.4.3), while the caller's own session survives when the request carries its refresh token — so the device that made the change stays signed in.

- **`@Authenticated()`** ([`src/server/decorators/authenticated.decorator.ts`](src/server/decorators/authenticated.decorator.ts)) — un-exempts a single handler from a class-level `@Public()`. Until now that exemption was irreversible: the guards resolve the flag with `getAllAndOverride([handler, class])` and only `true` was ever written, so adding `@UseGuards(JwtAuthGuard)` to a method of a public controller changed nothing. The route mounted, the guard ran, and everyone was let through — a silent failure, and the reason the new change endpoint could not simply be added to the password controller.

- **`CommonPasswordChecker` is the default password screen** ([`src/server/providers/common-password-checker.provider.ts`](src/server/providers/common-password-checker.provider.ts)). NIST SP 800-63B §3.1.1.2 states a verifier **SHALL** compare a prospective secret against a blocklist of commonly used values, and ASVS v5 §6.2.4 asks for it at **Level 1**. The previous default, `AllowAllBreachChecker`, approved everything: a deployment on defaults accepted `password1` and `12345678`, and the brute-force machinery never fired, because a spraying campaign that tries one password across ten thousand accounts never crosses any single account's threshold. The new default is offline — no network call, so it can be on by default where the HIBP checker could not. It refuses the base words behind the bulk of real-world weak passwords, keyboard walks, repeats, sequential runs, and any _decorated_ form of those: `Password1`, `P@ssw0rd`, and `PASSWORD123!` all reduce to the same base, which is why a few hundred entries stand in for a list many times longer. It is a floor, not a corpus — `password.blocklist` adds the deployment's own context words (§6.2.11), and `HibpBreachChecker` remains the opt-in upgrade to a real breach corpus. `AllowAllBreachChecker` is still exported for a deployment with a deliberate reason to screen nothing.

- **Password-change notification** ([`src/server/interfaces/email-provider.interface.ts`](src/server/interfaces/email-provider.interface.ts)). `IEmailProvider` gains an optional `sendPasswordChangedNotification`, fired after both a completed change and a completed reset. NIST SP 800-63B §4.6 requires the subscriber to be notified through a channel independent of the transaction that bound the new credential, and this was the one credential change the interface stayed silent about while announcing every MFA change unprompted. The classic takeover starts with a compromised mailbox — trigger a reset, complete it, delete the mail — so the notice is what turns "the victim finds out days later, at a failed login" into "the victim finds out now". Optional, so an existing provider keeps compiling; delivery failures never fail the password change.

- **An invitation is re-validated against its inviter at redemption** ([`src/server/services/invitation.service.ts`](src/server/services/invitation.service.ts)). The inviter's authority was checked when the link was minted and never again, so for the token's whole 48-hour life the invitation outlived the person behind it: an admin could send one, be banned and stripped of their role, and the invitee would still arrive as an admin of that tenant with a live session. That is a clean way to keep a foothold across the account kill switch, which makes the switch advisory. The inviter must now still exist, still be in good standing, still belong to the tenant, and still out-rank the role being granted. `POST /invitations` also gains `UserStatusGuard`, closing the window in which a just-suspended admin could still mint one. `rust-auth` takes the same change.

- **A completed password change or reset invalidates the reset tokens issued beside it** ([`src/server/services/password-reset.service.ts`](src/server/services/password-reset.service.ts)). Each `forgot-password` writes its own `pw_reset:` key, so several can be alive at once — a 60-second cooldown against a 600-second TTL allows up to ten. Completing a reset with one left the others valid, which is the wrong end state precisely when it matters: a victim who resets _because_ an attacker read a link from their mailbox had not closed the link the attacker read, and the attacker could set the password again for the rest of the TTL. Each token now carries `passwordFingerprint` — a digest of the password hash in force when it was minted — and is refused once that no longer matches. The hash itself never leaves the repository. An absent field reads as "no binding" and is accepted, so a rolling deploy does not break the resets already in flight.

- **Revoking a named session cuts its access token too** ([`src/server/services/session.service.ts`](src/server/services/session.service.ts)). `DELETE /sessions/:id` deleted the refresh session, which stops rotation but says nothing about the stateless access token that device is already carrying — and that token kept working until it expired, up to whatever `jwt.accessExpiresIn` allows. Someone who opens their session list and revokes a device does so because they think it is compromised: a decision about _right now_. The new `SessionService.revokeOtherSession` bumps the token epoch, which is the only lever available since a session hash names no `jti`. The collateral is that the account's other devices re-mint their access token on the next rotation, which the shipped client does silently. `logout` deliberately keeps the plain `revokeSession`: it blacklists its own `jti` by name, and ending one session must not reach every other device.

- **Failure-side hooks: `onLoginFailed`, `onLockout`, `onRefreshTokenReuseDetected`** ([`src/server/interfaces/auth-hooks.interface.ts`](src/server/interfaces/auth-hooks.interface.ts)). Every one of the fourteen existing hooks fired on a success path, which left the failure side of authentication with no structured seam at all: a burst of wrong passwords, an account tripping its lockout, and a stolen refresh token being replayed existed only as English log lines whose wording is not a contract and whose change is not semver-visible. ASVS v5 §16.3.1 expects authentication operations to be logged with their outcome and §6.1.1 an _adaptive_ response, which needs a signal to adapt to. `onLoginFailed` carries the reason and — only when the account resolved — the user id, so a consumer can tell "someone is guessing at this account" from "someone is spraying addresses". `onLockout` fires on the attempt that _crosses_ the threshold, not the next one, because an attacker who trips the lock and walks away would otherwise never produce the event. `onRefreshTokenReuseDetected` is the strongest evidence of compromise the library produces: a token already exchanged has been presented again, so one of its two holders is not the owner.

- **Reuse detection can finally name its victim, and fires on the platform plane too**
  ([`src/server/redis/auth-redis.service.ts`](src/server/redis/auth-redis.service.ts)).
  `revokeFamily` now returns `{ removed, ownerId }` instead of a bare count. The owner could
  not be read any other way: the replayed token's own `rt:` key is deleted the moment it is
  rotated, so the previous lookup — `readSessionOwner('rt:' + sha256(oldRefresh))` — was
  reading a key that reuse detection guarantees is gone, and `onRefreshTokenReuseDetected`
  would have been skipped every time in production. The family index is the last surviving
  link between a replayed token and an account, and the revocation already reads a member
  record to find the session index it prunes. The platform rotation now emits the hook as
  well: an operator watching for account takeover cares about a replayed platform token at
  least as much as a dashboard one.

- **`POST /invitations/revoke` — withdrawing a pending invitation**
  ([`src/server/controllers/invitation.controller.ts`](src/server/controllers/invitation.controller.ts)).
  `controllers.invitations` has always been documented as "send, accept, **revoke** invitations"
  and there was no revoke: an invitation provisions an account, at a role, inside a tenant, to
  whoever holds the link — a credential in every sense — and once sent it stayed redeemable for
  its whole TTL with nothing an operator could do about it. A link sent to the wrong address was
  simply unrecoverable. ASVS v5 §6.1.1 expects an administrative path to invalidate a credential
  that should no longer work.

  The record is keyed by the hash of a token only the invitee's mailbox ever held, so nothing on
  the issuing side could _name_ a pending invitation. A new `invidx:{tenantId}:{sha256(email)}`
  index carries the invitation's TTL and points at its record; the email is hashed so a dump of
  the keyspace does not enumerate who a tenant has been inviting. Re-inviting an address now
  supersedes the previous invitation through that index rather than adding a second live token —
  two tokens for one invitee is two chances for an intercepted link, and a revoke would only ever
  have reached the newest. The revoker is held to the same bar as the issuer (in the tenant, in
  good standing, out-ranking the granted role), and the endpoint answers `204` whether or not
  anything was pending, so it cannot be used as an oracle for which addresses have invitations.

- **`AuthService.unlockAccount(email, tenantId)` — clearing a brute-force lockout**
  ([`src/server/services/auth.service.ts`](src/server/services/auth.service.ts)). A lockout is
  a denial of service the library imposes on its own users, and it could only be waited out:
  the counter is keyed by an HMAC of `{tenantId}:{email}` under the library's own `hmacKey`,
  which no consumer can derive, so a support desk facing "I am locked out and I need in now"
  had nothing to offer. The lockout is also the lever an attacker pulls to deny service to one
  specific account, which makes the ability to undo it part of the defence rather than a
  convenience (ASVS v5 §6.1.1). It grants no access — the password, the status gate, the
  verification gate and MFA all still apply; it restores the ability to _try_. No route ships
  with it, because who may unlock whom is a decision only the host application can make.
  `BruteForceService` is now exported for consumers building their own lockout tooling.

- **The session index is maintained by the rotation script, not after it**
  ([`src/server/redis/auth-redis.service.ts`](src/server/redis/auth-redis.service.ts)).
  `rotateRefreshSession` now takes the owner and does the `sess:{userId}` bookkeeping inside
  the Lua. Doing it in the service afterwards left a window between the atomic consume and the
  `SADD` in which "log out everywhere" could sweep the index without seeing the session the
  rotation had just minted: that session survived a revocation the user was told had happened,
  and went on rotating — re-stamping a fresh access token under every later epoch, so the token
  epoch did not contain it either. The window is attacker-aimable: a thief holding a stolen
  refresh token and refreshing in a loop is most likely to be mid-rotation exactly when a
  password reset is trying to evict them. Inside the script the two operations serialize —
  either the sweep sees the new member and revokes it, or the rotation runs after the sweep and
  finds no live key to rotate. Held byte-compatible with rust-auth, which rotates the same
  sessions.

  The grace-recovery path still writes its session after the script (the recovered identity is
  only known once the script has answered), so it keeps a much narrower version of this window.
  Unlike the primary path it cannot be summoned on demand — it is reachable only by a client
  retrying a rotation whose response it lost, inside a grace window measured in seconds.

- **A recovery code is claimed before it is accepted**
  ([`src/server/services/mfa.service.ts`](src/server/services/mfa.service.ts)). Consuming a
  recovery code is a read-modify-write against the consumer's user repository: the challenge
  reads the whole array, removes one entry, and writes the rest back. Two challenges landing
  together both read the array containing the code, both match it, and both write — one code
  minting two sessions, which is the one property a recovery code has. The library cannot make
  the consumer's repository atomic, because that repository is theirs and its atomicity is
  theirs to define; it can be atomic in the store it owns. A `SET NX` over
  `rcu:{hmac(plane:userId:code)}` claims the code, and the losing challenge reads as an invalid
  code — which is what a code already spent is. Same construction as the TOTP anti-replay
  marker, for the same reason: the key discloses neither the user nor the code, and binding the
  plane stops a dashboard user and a platform admin sharing an id from burning each other's
  codes. The marker is deliberately short-lived (5 minutes): it serializes a race, it is not
  the durable record of consumption, and outliving the repository write would turn a failed
  write into a code the account can see but can never use.

- **`jwt.issuer` and `jwt.audience` — binding tokens to who minted them and who they are for**
  ([`src/server/utils/verify-with-rotation.ts`](src/server/utils/verify-with-rotation.ts)).
  Optional and absent by default, so an existing deployment is unchanged. When set, the value
  is stamped on every token the backend mints — access, platform and MFA challenge alike — and
  **required** on every token it verifies: one carrying a different value, or none at all, is
  rejected. Accepting an unstamped token would give an attacker a way to opt out of the check
  simply by omitting the claim.

  This matters here specifically because HS256 means the verifier can also sign. Every service
  holding the secret to check a token can mint one, so audience binding is what stops a token
  minted for one service being replayed at another that trusts the same secret. It is opt-in
  because both backends of a shared deployment must carry the same pair or they stop accepting
  each other's tokens, and because turning it on invalidates the access tokens already in
  flight — a window of one access-token lifetime, which clients close by refreshing, since the
  refresh token is opaque and carries no claims.

  An empty string reads as unconfigured rather than as "require the empty issuer", so a
  consumer threading an unset environment variable through does not silently turn the check on
  and start minting tokens their own verifier rejects.

- **`createAuthValidationPipe` and `auth.validation`** ([`src/server/pipes/auth-validation.pipe.ts`](src/server/pipes/auth-validation.pipe.ts)). Nest's default rejection is `{ statusCode, message, error }`, while everything else this library throws answers `{ error: { code, message, details } }` — so a client parsing `error.code` needed a second parser, and the one shape it could not read was the one that says which field to fix. Every auth controller now mounts the shared pipe, which raises `auth.validation` with the per-field failures as `[{ field, message }]` under `error.details`. Same code and same shape `rust-auth` emits.
- **`AuthExceptionFilter` and `auth.internal`** ([`src/server/filters/auth-exception.filter.ts`](src/server/filters/auth-exception.filter.ts)). Opt-in, because a library does not get to decide how an application answers failures it did not raise. Registered, it gives every failure the library envelope: an `AuthException` passes through with its `details` intact, a body already in the envelope is left alone, any other `HttpException` keeps the status the application chose, and an unhandled throw answers `auth.internal` with the generic message — never the thrown one, which is the one path where a stack detail or a connection string would reach a response body. `rust-auth` answered `auth.internal` in its own envelope already.
- **`PlatformAuthService`, `InvitationService` and `EmailChangeService` are exported** ([`src/server/index.ts`](src/server/index.ts)). Every other service already was, for consumers driving a custom route; these three had the same reason to be.
- **`identifierPreimages`, `requestFieldBounds` and `errorCatalog` in the shared contract** ([`conformance/wire-contract.json`](conformance/wire-contract.json)). The preimages each backend HMACs, the length bounds every request DTO applies, and the full `auth.*` vocabulary with the codes that must never reach a client. Both conformance tiers assert against them by exercising the real derivations and the real validators, not by reading the numbers back to themselves. Writing the catalog down immediately found that `rust-auth`'s own catalog test was missing three codes it does emit.

### Changed

- **The release publishes with `npm publish` rather than `pnpm publish`.** pnpm 11
  does not send the registry's `readme` field; every package in this family
  published under it carries an empty one, which renders the npm page with no
  documentation. It already cost this family two corrective patch releases.
- **Dependabot groups the `github/codeql-action/*` bumps.** Split one per
  sub-action, merging any single one leaves the default branch with mismatched
  versions — `init` writes a config that `analyze` refuses to read back.

- **The stored password hash records the parameters it was written under** ([`src/server/services/password.service.ts`](src/server/services/password.service.ts)). The format is now `scrypt:{N}:{r}:{p}:{salt}:{derived}`. Without this a verify can only assume the cost configured today, which made `password.costFactor` unchangeable: raise it and every stored hash becomes unreproducible — every user locked out, irreversibly, because the value they were derived under is gone. No test could see it, because a suite that writes and reads inside one configuration never represents "written yesterday, read today under a new setting". `rust-auth` has always carried its parameters (PHC strings); this is the same guarantee.
- **Rehash on verify** ([`src/server/services/auth.service.ts`](src/server/services/auth.service.ts)). A hash written under weaker parameters is re-derived at the current cost after a successful login and stored, fire-and-forget. This is what makes raising the cost factor a migration rather than a mass invalidation — `rust-auth` had it, this side did not.
- **`mfaEnabled` is required on a stored session record.** It used to default to `false` when absent, which turns a truncated or corrupt record into a silent second-factor bypass: the gate refuses only a token whose claims say `mfaEnabled && !mfaVerified`, so a missing field reads as "no second factor here" and the rotated token clears every MFA-gated route. Refusing the record costs the holder a login; defaulting it costs the account. Same change on both sides.
- **The decoy derivation no longer reads a stored hash.** With parameters recorded per hash, a constant decoy would carry whatever they were the day it was generated, and the moment a deployment configured a different cost it would stop taking the same time as a real verify — reopening the timing oracle it exists to close. It derives under the configured parameters instead.

- **`OAuthProfile.emailVerified` is now required** ([`src/server/oauth/oauth.service.ts`](src/server/oauth/oauth.service.ts)). `createWithOAuth` was called with `emailVerified: true` unconditionally. There is no bug today — the one shipped plugin is Google's, and it refuses an unverified profile before building one — but the roadmap opens `oauth.plugins` for GitHub, Microsoft and Apple, and GitHub hands back unverified addresses. The field cannot be defaulted to `true` without reintroducing exactly that assumption. **Breaking** for anyone implementing a custom OAuth plugin.
- **`cookies.sameSite: 'none'` now requires `cookies.trustedOrigins`**, and the allowlist is refused only where it genuinely cannot be consulted ([`src/server/config/resolved-options.ts`](src/server/config/resolved-options.ts)). `'none'` with no list rejects every cross-site call, so that half is required. The inverse holds only for a single host: `lax` withholds the cookie cross-**site**, not cross-**origin**, so a deployment serving `app.example.com` and `api.example.com` from one `.example.com` cookie is same-site and the browser does send it — while `Sec-Fetch-Site: same-site` is not proof the request came from the app itself, so the guard falls through to the origin check. The list is therefore accepted whenever `cookies.resolveDomains` is configured, and still refused without one. **Breaking** for a deployment already on `SameSite=None`.
- **Signing out other devices now advances the token epoch** ([`src/server/services/session.service.ts`](src/server/services/session.service.ts)). Deleting a refresh session stops that device rotating, but its already-issued access token is stateless and kept verifying for the rest of its lifetime — up to `jwt.accessExpiresIn` of continued access on a device the user had just revoked. Someone doing that because they believe a device is compromised means now. The caller's own access token is invalidated too, and the caller is the one party who recovers instantly: their refresh session is the one deliberately preserved. **Behavioural** for a client without silent refresh, which sees one 401 after the call.
- **The default scrypt cost is `131072` (2¹⁷)**, OWASP's recommended minimum at `r=8, p=1`, up from `32768`. **Behavioural**: roughly 128 MiB and ~100 ms per hash. Lower `password.costFactor` deliberately if the memory is not there.
- **A duplicate registration now spends the same derivation as a new one** ([`src/server/services/auth.service.ts`](src/server/services/auth.service.ts)). Skipping it was cheaper and leaked: a taken address answered in single-digit milliseconds against ~100 ms for a free one, which enumerates accounts by clock regardless of the status code.
- **`revokeAllUserTokens` is removed** ([`src/server/services/token-manager.service.ts`](src/server/services/token-manager.service.ts)). The password reset names its two steps directly. **Breaking** for a consumer calling it.

- **Every OTP failure answers `auth.otp_invalid`, in the same time.** `forgot-password` answers the same whether or not the address exists — but it only writes an OTP record when it does, so `auth.otp_expired` for an absent record and `auth.otp_invalid` for a wrong code turned that uniform answer definitive after one extra request. `auth.otp_max_attempts` said the same thing more slowly, since only a record that exists can reach a ceiling. Both sentinels stay in the catalog as internal, diagnostic codes — the treatment `auth.token_expired` and `auth.token_revoked` already get. `rust-auth` collapses them the same way, and now derives the HTTP status from the wire code so the oracle does not survive as 429-vs-401.
- **The reset and verification flows canonicalize the address** ([`src/server/services/password-reset.service.ts`](src/server/services/password-reset.service.ts), [`src/server/services/auth.service.ts`](src/server/services/auth.service.ts)). Every control on them is keyed on `hmac(tenantId:email)` — the OTP record, its five-attempt ceiling, the resend cooldown — so a change of case was a change of key: the same six-digit code could be guessed five times per spelling, and one send per minute became one send per spelling. `login` and `register` had always canonicalized; the four reset doors and both verification doors had not. `rust-auth` normalizes on all of them, which is what made this a disparity rather than a shared blind spot.
- **The invitee index is keyed by an HMAC of the address** ([`src/server/services/invitation.service.ts`](src/server/services/invitation.service.ts)). It used a bare SHA-256, which an address carries far too little entropy to survive — and this key is the one handle anyone reading a keyspace dump has on who a tenant has been inviting, which is the reason every other identifier here is an HMAC. **Breaking for the keyspace:** invitations pending across the upgrade stay redeemable but can no longer be superseded or withdrawn by address. Same change on both sides, pinned by the contract.
- **OAuth runs the configured `tenantIdResolver`, and tells `onOAuthLogin` what it resolved** ([`src/server/oauth/oauth.service.ts`](src/server/oauth/oauth.service.ts)). Every other entry point already did, on the stated principle that a deployment deriving the tenant from the request has said the caller's value is not to be trusted — and this is the door that decides which tenant an account gets provisioned into. The resolved value goes into the state record, so the callback cannot be talked into a different one. The hook context now carries that tenant and the verified address: `onOAuthLogin` is the only place a deployment can enforce tenant membership, and it was being asked to decide without being told which tenant. **Breaking:** `initiateOAuth` takes the request as its third argument.
- **The new password is judged before any reset proof is spent** ([`src/server/services/password-reset.service.ts`](src/server/services/password-reset.service.ts)). Every proof is single-use and consumed atomically, so a breach-list rejection that arrived afterwards burned it: the caller was told their password was unacceptable and, in the same breath, that the credential they needed to fix it was gone. Same change on both sides.
- **`revokeInvitation` answers an outranked revoker exactly as it answers an address with nothing pending** ([`src/server/services/invitation.service.ts`](src/server/services/invitation.service.ts)). The caller names an address and nothing else, so `INSUFFICIENT_ROLE` said "there is a pending invitation here, at a role above yours" while `204` said "there is none" — an oracle any member could walk an address list through, and precisely the disclosure hashing the address into the index exists to prevent. The revoker's own standing is a fact about the caller, so it still refuses out loud, and now does so before any lookup.
- **The platform login password floors at 1, not 12** ([`src/server/dto/platform-login.dto.ts`](src/server/dto/platform-login.dto.ts)). A policy floor on a door that _proves_ a credential refuses an operator whose password predates the current policy — with a validation error rather than an authentication one — and tells an unauthenticated caller what the policy is before any key derivation runs. The dashboard login always floored at 1 and `rust-auth` bounds the field the same way. Blank is still refused.
- **Request bounds are held identical to `rust-auth`'s** and pinned by `requestFieldBounds`. The email-verification OTP is exactly six digits on both sides, which is the only length either backend issues.
- **`controllers` returned from `useFactory` is now a startup error** ([`src/server/bymax-auth.module.ts`](src/server/bymax-auth.module.ts)). Nest decides a module's shape before any factory runs, so the flags were read by nothing: the endpoints they were meant to enable were simply absent, surfacing as a 404 whose cause lives in a different object from the one the developer edited. It had been documented for as long as it existed; documentation is not a control.

### Removed

- **Every legacy-compatibility path in the credential surface.** The libraries are new and
  unreleased into production, so a parsing allowance for a corpus that does not exist is a
  widened input for nothing — and each of these sat in the credential-verification core, which
  is exactly where an unused branch is most expensive:
  - the parameterless `scrypt:{salt}:{hash}` password form,
  - the `scrypt:`-prefixed recovery-code digest, which cost one key derivation **per stored
    code** on every wrong submission — an amplifier reachable by anyone holding a temp token,
  - the UUID-v4 refresh-token shape,
  - and the corresponding `refreshTokenLegacy` / `recoveryCodeDigestLegacy` contract entries.

- **Five error codes nothing could emit.** `SESSION_EXPIRED` and `SESSION_LIMIT_REACHED` describe behaviours the library chose not to have — rotation answers `REFRESH_TOKEN_INVALID`, and the session cap evicts rather than refuses. `RECOVERY_CODE_INVALID` is unreachable on purpose: a wrong recovery code answers `MFA_INVALID_CODE`, so a caller cannot learn which kind of credential they guessed wrong. `PASSWORD_TOO_WEAK` is the DTO's job, and `PASSWORD_RESET_TOKEN_EXPIRED` was documented as unreachable by design. A code nothing can emit is a client branch that never fires. **Breaking** for a consumer switching on them; gone from both libraries.
- **`AuthRedisModule`** ([`src/server/redis/auth-redis.module.ts`](src/server/redis/auth-redis.module.ts)). It documented itself as imported by `BymaxAuthModule`, which registers `AuthRedisService` directly instead — reachable from nothing, and its own docblock said otherwise.
- **`sessions.evictionStrategy`.** A union of one value: a knob that configures nothing while looking like a choice. Eviction is still FIFO, and the caveat the option carried — that it is silent, so an attacker opening a session pushes a legitimate one out with no signal — moves onto the limit it actually describes.
- **The unreachable platform branches in the dashboard MFA controller** ([`src/server/controllers/mfa.controller.ts`](src/server/controllers/mfa.controller.ts)). `JwtAuthGuard` runs `assertTokenType(payload, 'dashboard')`, so a platform token never reaches it — the platform surface has its own controller. The tests that covered the arm were feeding the methods a payload the guard would have refused, which is how a branch stays at 100% while being unreachable.

### Fixed

- **CommonJS consumers resolved ESM type declarations, on every subpath.** The
  `exports` map declared a single `types` condition, so `require()` landed on
  `.d.ts` instead of the `.d.cts` that was being built all along — `attw` reports
  it as _Masquerading as ESM_ on all five subpaths of the published `1.0.11`.
- **`node10` type resolution failed outright**, the manifest carrying no `main`,
  `module`, `types` or `typesVersions`. A resolver that does not read the
  `exports` map found nothing at all. Each `typesVersions` entry lists the
  CommonJS declaration first and the ESM one as a fallback: a resolver old enough
  to ignore the `exports` map may also be old enough not to load a `.d.cts`, and
  would then find no declarations at all — the state `typesVersions` exists to
  prevent. TypeScript takes the first path that resolves, so nothing changes for a
  toolchain that understands `.d.cts`. `@types/react` 19 ships the same shape for
  TypeScript 5.0 and below. The package root is covered too, keyed on the path in
  `types` rather than on `"."` — TypeScript matches `typesVersions` patterns against
  the value of the `types` field, so a `"."` entry never fires.
- **Four README examples did not compile against the package they document.** The
  module-registration example omitted `rateLimit`, which is a required option group;
  the client example omitted `baseUrl` and a comment claimed it was needed only
  cross-origin, when `AuthClientConfig` requires it (a relative `'/api'` is what
  routes through the Next.js proxy); a component read `user.name` after checking
  `status`, which does not narrow the separate `user` field away from `null`; and the
  proxy example passed `process.env.JWT_SECRET` into an optional property, which
  `exactOptionalPropertyTypes` refuses. Every one of them is a type error the moment
  a reader pastes it. `pnpm check:published` compiles the README's snippets against
  `dist/`, and it was not run before.
- **`check:published` collected links from inside fenced code blocks.** An
  `<a href="${url}">` in an example email template is a string the example builds at
  runtime, not a link a reader can click, and the checker tried to resolve the
  placeholder as a repository path. It now reads the prose, as the anchor check
  already did.

- **The platform guard never read the token epoch back** ([`src/server/guards/jwt-platform.guard.ts`](src/server/guards/jwt-platform.guard.ts)). Platform access tokens have carried an `epoch` stamp since they were introduced — issuing reads `pep:{sub}` — but the guard never consulted it, so a platform epoch bump revoked nothing: the mechanism existed on the wire and was dead on the door. `rust-auth`'s verify has always enforced the admin epoch; the guard now mirrors `JwtAuthGuard` with the platform key.
- **An auth-state change now revokes the outstanding access tokens too** ([`src/server/services/mfa.service.ts`](src/server/services/mfa.service.ts), [`src/server/services/platform-auth.service.ts`](src/server/services/platform-auth.service.ts)). Enabling or disabling MFA, and the platform "log out everywhere", invalidated the refresh sessions but left every access token working to expiry. For MFA enable that is the worst possible window: every pre-enable token is stamped `mfaEnabled: false`, and the MFA gate refuses only `mfaEnabled && !mfaVerified` — so a stolen token kept clearing every MFA-gated route at the exact moment the user enabled a second factor because they suspected that theft. All three flows now advance the plane-scoped token epoch alongside the session sweep, the same rule the password-reset flow already applied. ASVS requires stateless tokens relied on for access control to be revocable on an auth-state change; same change on both sides.
- **Every auth response is stamped `Cache-Control: no-store`** ([`src/server/interceptors/no-store.interceptor.ts`](src/server/interceptors/no-store.interceptor.ts)). RFC 6749 §5.1 requires it on any response carrying a token, and a CDN or corporate proxy that caches a login response serves one user's tokens to the next caller. The Next.js proxy layer already set it on its own responses; nothing set it for consumers reaching the NestJS API directly. Applied per-controller via an interceptor (with `Pragma: no-cache` for HTTP/1.0 intermediaries) and pinned by a test that fails if a future controller forgets it. `rust-auth` stamps the identical headers via router middleware.
- **A grace pointer could resurrect a revoked lineage** ([`src/server/redis/auth-redis.service.ts`](src/server/redis/auth-redis.service.ts)). Reuse detection only proves the _replayed_ token's own pointer expired; a pointer planted by an earlier rotation of the same lineage can still be live, and recovering from it handed the thief back the family the revocation had just killed. A recovery now requires its family index to still exist. Red-checked: the test needs a three-token lineage to fail without the fix.
- **The MFA challenge did not re-check account status** ([`src/server/services/mfa.service.ts`](src/server/services/mfa.service.ts)). A temp token stays valid for its whole TTL, so an account blocked between the password step and the second factor could still complete the challenge.
- **Platform sessions shared the dashboard's Redis index** ([`src/server/redis/auth-redis.service.ts`](src/server/redis/auth-redis.service.ts)), so "sign out everywhere" on one plane could reach the other.
- **Recovery-code verification amplified CPU** ([`src/server/services/mfa.service.ts`](src/server/services/mfa.service.ts)) by running the KDF once per stored code; refresh tokens widened to the documented entropy.
- **The client parsed its own error shape rather than the server's envelope** ([`src/client/createAuthClient.ts`](src/client/createAuthClient.ts)), so `code` and `details` were lost on every failure.
- **Logout left the rotation grace pointer behind** ([`src/server/services/auth.service.ts`](src/server/services/auth.service.ts)). It deleted `rt:{hash}` but not `rp:{hash}`, so a refresh token that had already rotated and was still inside its grace window could recover into a fresh session _after_ the user logged out — logout was final only for a token that had not yet rotated. The platform plane already cleared its `prp:` twin.
- **An OAuth `create` onto an address that was already taken surfaced as a 500** ([`src/server/oauth/oauth.service.ts`](src/server/oauth/oauth.service.ts)). `findByOAuthId` cannot see an account that owns the address without being linked to this OAuth identity — a local registration, or a link to another provider — so the insert hit the repository's uniqueness constraint and became an opaque error. It is a conflict and it is actionable (sign in and link instead), so it answers **409 `auth.oauth_email_mismatch`**, the code and status `rust-auth` already returned. The concurrent case still reaches the constraint: `IUserRepository` is host-implemented and its errors are untyped.

- **Both login doors answered before proving the password** ([`src/server/services/auth.service.ts`](src/server/services/auth.service.ts), [`src/server/services/platform-auth.service.ts`](src/server/services/platform-auth.service.ts)). The status and email-verification gates ran ahead of the KDF, so a caller who never held the credential learned an account's moderation state from the error code alone — and learned it in single-digit milliseconds, because the derivation was skipped. A wrong password now answers `INVALID_CREDENTIALS` whatever the account's state is, and only the password holder is told why they still cannot sign in. Same change on both sides.
- **A tenant named `platform` shared the platform lockout counter.** The brute-force identifier was written out by hand at four call sites as `dashboard:${tenantId}:${email}`, while the platform door builds `platform:${email}` — and `tenantId` comes from the request body whenever no resolver is configured, which is the default. Nothing stopped the two preimages colliding, so five unauthenticated dashboard logins against an operator's address could lock that operator out of the console, repeatably, without the platform surface being touched — and a successful one cleared their lockout mid-attack. Both planes now derive through a single private helper, and the three preimages are pinned by the contract.
- **Platform rotation never re-read the admin** ([`src/server/services/platform-auth.service.ts`](src/server/services/platform-auth.service.ts)). It worked entirely from the session record, so blocking an administrator closed only the login door: they kept minting access tokens for the refresh token's whole lifetime, which ASVS v5 §7.4.2 asks a disable to end. A blocked or deleted admin now loses every platform session, including the one just minted.
- **Rotation froze the role and the tenant** ([`src/server/services/auth.service.ts`](src/server/services/auth.service.ts)). Claims were built from the session record written at login and inherited unchanged through every later rotation, so demoting an ADMIN to MEMBER, or moving a user between tenants, had no effect on a live session for up to seven days — while every role guard reads that claim. The gates above already re-read the account; the current authority was sitting there, unused. It is re-stamped now, and only when it differs.
- **The WebSocket guard leaked `TOKEN_REVOKED`** ([`src/server/guards/ws-jwt.guard.ts`](src/server/guards/ws-jwt.guard.ts)). `JwtAuthGuard` deliberately collapses a revoked token into `TOKEN_INVALID` so a caller cannot distinguish "valid until someone logged it out" from "never valid". The upgrade handshake is a cheaper place to ask that question, not a more private one.

### Tests

- **`responseBodies` joins the contract, and it caught a real one.** The tier covered stored
  records, claims and prefixes but never the client-facing payloads — the shapes a consumer's
  TypeScript actually describes. `rust-auth`'s generated type named the platform account `user`
  while its own adapter emitted `admin`, so a consumer reading `result.user` got `undefined` at
  runtime. Both sides now assert the login body per delivery mode, the platform body, the
  challenge and the ws-ticket against what each serializes. The cookie-mode entry is the
  load-bearing one: the tokens are in `Set-Cookie` so script cannot read them, and a refresh
  token repeated in the JSON body would make the HttpOnly flag decorative.
- **The conformance tier now covers every section of the shared contract.**
  `credentialFormats` was read as prose — the assertions checked that the agreement still said
  what it said, which a drift in the implementation leaves green — and `errorEnvelope` was not
  asserted at all. Both are now pinned against what the code actually does: a minted refresh
  token, a TOTP secret prepared the way `MfaService` prepares it, and a real serialized
  exception. The envelope assertion is what surfaced a live divergence: `rust-auth` was omitting
  `error.details` where this library sends `null`, so a client reading both backends saw two
  shapes for one meaning.

- **100% mutation score** ([docs/mutation_testing_results.md](docs/mutation_testing_results.md)) — 3,474 seeded faults killed, no survivors and nothing left uncovered, against a `break` threshold of 95. The pass closed 57 open mutants across 19 files; not one was a bug in the library, and every one was a test that could not see its own subject.
- **2,458 tests** at 100% coverage on all four metrics, including a conformance tier that reads `conformance/wire-contract.json` — the same file `rust-auth` reads — and an adversarial suite for the credential paths.

### Security

- **Secrets are no longer disclosed when an injected provider is serialized.** The signing
  secret, its rotation predecessors, the HMAC keys derived from them and each configured
  OAuth `clientSecret` were plain fields on the resolved options, and `AuthRedisService`
  held its ioredis client — which carries `options.password` — in a TypeScript `private`
  property, which is erased at runtime. The resolved options are injected into roughly a
  dozen guards, controllers and services, so `JSON.stringify`, object spread and
  `util.inspect` on any of them emitted key material in plaintext. That is what a
  structured logger does when it renders its arguments, and what an error reporter does
  when it captures the scope of a throw. Every one of those fields is now a
  non-enumerable accessor or an ECMAScript private field, withheld from `showHidden` as
  well. Reads are unchanged, no public type moved, and the consumer's own options object
  is never rewritten — the OAuth provider configs are copied before being adjusted.

- **Peer floors raised to exclude known-vulnerable versions.** Three declared
  ranges admitted versions carrying published advisories:

  | Peer             | Was       | Now        | Advisories cleared                                                                                                                          |
  | ---------------- | --------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
  | `@nestjs/common` | `^11.0.0` | `^11.0.16` | [GHSA-cj7v-w2c7-cp7c](https://github.com/advisories/GHSA-cj7v-w2c7-cp7c) — remote code execution via the `Content-Type` header              |
  | `@nestjs/core`   | `^11.0.0` | `^11.1.18` | [GHSA-36xv-jgw5-4q75](https://github.com/advisories/GHSA-36xv-jgw5-4q75) — improper neutralization of special elements in downstream output |
  | `next`           | `^16.0.0` | `^16.2.11` | 37 advisories, worst high — SSRF in Server Actions and in rewrites, middleware/proxy bypasses, several DoS paths                            |

  A peer range is a statement about which versions this library supports. A floor
  below a published advisory tells a consumer that a vulnerable install is a
  supported one, and nothing in their tooling contradicts it — the install
  resolves cleanly and silently. Dependabot does not catch this: it audits what
  is installed in this repository, never what the package declares it supports.

  Each new floor is the highest first-patched version among the advisories that
  range admitted, which is what clears every one of them at once. No runtime
  behaviour changed.

## [1.0.11] - 2026-05-30

### Security

- **`tmp` forced to `>=0.2.6` via pnpm `overrides`** ([`package.json`](package.json)). The vulnerable `tmp` (`<0.2.6`) shipped transitively through `ioredis-mock` → `fengari` (dev-only). Dependabot cannot bump a sub-dependency, so its security update reported `security_update_not_possible`. The override resolves `tmp` to `0.2.7`, clearing the advisory. Dev-only — not present in the published bundle.

## [1.0.10] - 2026-05-26

### Added

- **`AuthService.issueTokensForUserId(userId, ip, userAgent)`** ([`src/server/services/auth.service.ts`](src/server/services/auth.service.ts)). Password-less token issuance for consumer apps that implement "silent workspace switch", "impersonate user", or any flow where ownership has already been proven through a different mechanism (typically: an authenticated JWT for a sibling user row sharing the same email). The method mirrors every status guard the password-login path applies — `ACCOUNT_SUSPENDED`, `ACCOUNT_BANNED`, `ACCOUNT_INACTIVE`, `PENDING_APPROVAL`, `EMAIL_NOT_VERIFIED` (when verification is required) — and additionally throws `MFA_REQUIRED` when the target user has MFA enabled, so the consumer is forced to route through `MfaService.challenge` rather than silently issuing a session with `mfaVerified: false` that the dashboard's `MfaRequiredGuard` would reject on every request.

  Side effects match `login()`: concurrent-session limit via `SessionService.createSession` when sessions are enabled, fire-and-forget `userRepo.updateLastLogin`, fire-and-forget `IAuthHooks.afterLogin`. **Authorisation is the caller's responsibility** — the method does NOT verify the calling identity has any relationship to `userId`. A consumer using this for workspace switch must enforce the ownership rule (typically: same-email between the calling session and the target user) before invoking.

  Use case for the example app: the workspace switcher needs to issue a session for the target tenant's `User` row (distinct row, same email) without forcing the user to re-type their password. The controller validates the email match against the current JWT, calls `issueTokensForUserId(targetUserId, ip, ua)`, then delivers the result via `TokenDeliveryService.deliverAuthResponse` (also newly exported — see below).

- **`TokenDeliveryService` now public** ([`src/server/index.ts`](src/server/index.ts)). Previously internal to the lib's own controllers. Exporting it gives consumer apps the only correct way to write the lib's auth cookies on a custom controller's response — replicating the cookie attribute set (`httpOnly`, `secure`, `sameSite`, paths, `maxAge`) inline would silently drift when the lib changes one of those values. Pair this with `AuthService.issueTokensForUserId` (above) or any future password-less path. Exports cover both the service class and the four response-shape types it returns: `BearerAuthResponse`, `BothAuthResponse`, `CookieAuthResponse`, `PlatformBearerAuthResponse`.

### Tests

- **8 new unit tests** in [`src/server/services/auth.service.spec.ts`](src/server/services/auth.service.spec.ts) covering `issueTokensForUserId`: happy path (active, verified, MFA off), `TOKEN_INVALID` on missing user, `ACCOUNT_SUSPENDED` propagation, `EMAIL_NOT_VERIFIED` when verification is required, `MFA_REQUIRED` for MFA-enabled targets, `SessionService.createSession` invocation when sessions are enabled, `afterLogin` hook fire-and-forget, `updateLastLogin` error swallow, `afterLogin` error swallow, and the no-hooks-configured branch.
- **104 test suites · 2153 tests · 100% statement / branch / function / line coverage** maintained (verified via `pnpm test:cov:all`).

### Notes on backward compatibility

Every addition is additive: no existing signature, return shape, or behaviour changes. Consumers that do not call `issueTokensForUserId` or `TokenDeliveryService` see zero change.

## [1.0.9] - 2026-05-26

### Fixed

- **OAuth + MFA cookie path now configurable for apps with `setGlobalPrefix`** ([`src/server/interfaces/auth-module-options.interface.ts`](src/server/interfaces/auth-module-options.interface.ts), [`src/server/config/default-options.ts`](src/server/config/default-options.ts), [`src/server/oauth/oauth.controller.ts`](src/server/oauth/oauth.controller.ts), [`src/server/controllers/mfa.controller.ts`](src/server/controllers/mfa.controller.ts)). Prior to v1.0.9, the OAuth callback planted the `mfa_temp_token` cookie with `Path` hard-derived from `routePrefix` (`/${routePrefix}/mfa`). When the consuming Nest app calls `app.setGlobalPrefix('api')`, the lib's routes mount at `/api/auth/mfa/challenge` — but the cookie path stayed at `/auth/mfa`, which the browser refuses to send on requests under `/api/auth/mfa/...` per RFC 6265 prefix-match. The OAuth-driven MFA flow was silently broken end-to-end: cookie set, cookie dropped, every subsequent challenge attempt surfaced as `MFA_TEMP_TOKEN_INVALID` ("MFA session expired") because the controller received no token at all. The lib could not detect this — the global prefix is configured on the Nest app instance after the auth module is constructed, so it is not observable at option resolution time.

  A new `cookies.mfaTempCookiePath?: string` option lets the consumer set the exact `Path` attribute used when the OAuth callback plants the temp cookie and when the MFA challenge controller clears it. Defaults to `'/auth/mfa'` — correct when the lib's routes are mounted at the application root. Apps that call `app.setGlobalPrefix('api')` MUST set this to `'/api/auth/mfa'`. The default keeps existing consumers without a global prefix on the path that worked for them in v1.0.7+; only consumers with a Nest global prefix need to opt in.

  Both call sites (`OAuthController.setMfaTempCookie` and `MfaController.clearMfaTempCookie`) now read from `options.cookies.mfaTempCookiePath` instead of computing `/${routePrefix}/mfa` inline. This also means the set + clear paths can never diverge — the browser uses the path attribute to scope cookie deletion, so a mismatch between set and clear would leave dead cookies in the jar.

  **Backward compatibility**: every existing consumer that did NOT use OAuth + MFA continues to work unchanged. Consumers that DID use OAuth + MFA AND did NOT use `setGlobalPrefix` see no change (default `'/auth/mfa'` matches what they had). Consumers that DID use both and ARE using a global prefix had a silently-broken flow before v1.0.9 — setting `cookies.mfaTempCookiePath` fixes it.

### Tests

- **Updated existing `mfa.controller.spec.ts` and `oauth.controller.spec.ts` fixtures** to surface `cookies.mfaTempCookiePath` on the mocked `ResolvedOptions`. The dedicated path-attribute test that previously pinned the value via `routePrefix: 'api/auth'` is reframed to pin it via `cookies.mfaTempCookiePath: '/api/auth/mfa'`.
- **104 test suites · 2143 tests · 100% statement / branch / function / line coverage** maintained (verified via `pnpm test:cov:all`).

## [1.0.8] - 2026-05-26

### Fixed

- **MFA challenge retry — wrong TOTP no longer invalidates the temp token** ([`src/server/services/token-manager.service.ts`](src/server/services/token-manager.service.ts), [`src/server/services/mfa.service.ts`](src/server/services/mfa.service.ts), [`src/server/controllers/mfa.controller.ts`](src/server/controllers/mfa.controller.ts)). Prior to v1.0.8, `TokenManagerService.verifyMfaTempToken` used an atomic Redis `GETDEL` as its FIRST step — so a single mistyped TOTP digit consumed the JWT, and the user's retry attempt always failed with `MFA_TEMP_TOKEN_INVALID` ("MFA session expired. Please sign in again.") regardless of whether the next code was correct. Affected both flows: the password-login path (sessionStorage temp token) and the OAuth-driven path (HttpOnly cookie temp token added in v1.0.7). The only recovery was to re-drive the whole login or OAuth flow on every typo.

  `verifyMfaTempToken` now uses a non-destructive `GET` and returns the token's `jti` claim alongside `userId` / `context`. A new sibling method `consumeMfaTempToken(jti)` performs an idempotent `DEL` and is invoked by `MfaService.challenge` only AFTER the TOTP / recovery code has been validated. Wrong codes throw `MFA_INVALID_CODE` with the JWT still alive in Redis — the user can retry inside the existing 5-minute TTL. The brute-force counter (`bruteForce.recordFailure` keyed on `challenge:${userId}`) caps how many wrong attempts can be tried under one token before the account is locked, so the security model is unchanged at the boundary.

  The TOCTOU race the original `GETDEL` was designed to prevent (two concurrent successful submissions both completing) collapses into a benign duplicate: two valid sessions for the same legitimate user, not a privilege escalation. Defence-in-depth: the JWT itself is signed and short-lived (5 min), so a stolen token cannot be replayed beyond its TTL, and the brute-force lockout caps the attacker's TOTP-guessing window the same way it caps a legitimate user's typo budget.

  The OAuth-MFA controller's cookie-clearing policy now matches the retry-friendly service contract:
  - On success → clear the (now-consumed) `mfa_temp_token` cookie.
  - On `MFA_TEMP_TOKEN_INVALID` → clear the cookie (token is dead, retry impossible — surface that physically in the jar).
  - On `MFA_INVALID_CODE`, `ACCOUNT_LOCKED`, transient errors → KEEP the cookie so the user can retry without re-driving OAuth.

  **Backward compatibility**: `verifyMfaTempToken`'s public return shape gained a third field (`jti`); callers that destructured only `userId` and `context` continue to compile and run unchanged. The new `consumeMfaTempToken` method is additive. Existing throttle limits, brute-force thresholds, error codes, and cookie attributes are untouched. The `MFA_TEMP_TOKEN_INVALID` shape and HTTP status are identical for every legitimately-expired/forged token.

### Tests

- **3 new unit tests** in [`src/server/services/token-manager.service.spec.ts`](src/server/services/token-manager.service.spec.ts) covering `consumeMfaTempToken`: deletes the `mfa:{sha256(jti)}` entry, hashes the `jti` (never persists it raw), idempotent on repeat calls.
- **Updated existing `verifyMfaTempToken` tests** to assert the new GET-not-GETDEL contract and the new `jti` in the return shape.
- **4 new unit tests** in [`src/server/controllers/mfa.controller.spec.ts`](src/server/controllers/mfa.controller.spec.ts) covering the cookie-clearing matrix: keep on `MFA_INVALID_CODE`, keep on `ACCOUNT_LOCKED`, clear on `MFA_TEMP_TOKEN_INVALID`, keep on a non-`AuthException` transient error.
- **Updated existing integration smoke tests** (`mfa-integration.spec.ts`, `mfa.service.spec.ts`) to mock the split `verifyMfaTempToken` + `consumeMfaTempToken` flow.
- **104 test suites · 2142 tests · 100% statement / branch / function / line coverage** maintained (verified via `pnpm test:cov:all`).

## [1.0.7] - 2026-05-26

### Added

- **OAuth + MFA challenge flow** ([`src/server/oauth/oauth.service.ts`](src/server/oauth/oauth.service.ts), [`src/server/oauth/oauth.controller.ts`](src/server/oauth/oauth.controller.ts), [`src/server/controllers/mfa.controller.ts`](src/server/controllers/mfa.controller.ts)). When an MFA-enabled user authenticates via OAuth, the callback no longer issues a session directly — the resulting JWT would carry `mfaVerified: false`, which the global `MfaRequiredGuard` rejects on every subsequent request, leaving the user effectively locked out. `OAuthService.handleCallback` now branches on `authUser.mfaEnabled` and returns an `OAuthMfaChallengeResult` (`{ mfaRequired: true, mfaTempToken }`) instead. The MFA temp token is issued via the same `TokenManagerService.issueMfaTempToken` path the password-login flow uses, so no additional service dependency is introduced.

  The controller plants the temp token in a short-lived HttpOnly `mfa_temp_token` cookie scoped to `Path=/${routePrefix}/mfa` (5-minute `Max-Age` exactly matching the underlying JWT TTL, `Secure`/`SameSite` derived from `secureCookies`/`cookies.sameSite`). With the new `oauth.mfaRedirectUrl?: string` option configured the callback follows up the cookie with a 302 to that URL; without it, the same temp token is also surfaced as `{ mfaRequired: true, mfaTempToken }` in the JSON body so SPA consumers can drive the redirect themselves. The cookie is HttpOnly so it cannot be read from JavaScript — the JSON fallback is the explicit handshake for clients that need the value.

  The dashboard `MfaController.challenge` route gains a cookie fallback: when `dto.mfaTempToken` is missing, the controller reads `mfa_temp_token` from `req.cookies` and forwards it to `MfaService.challenge`. The body value continues to win when both are present, preserving the existing sessionStorage password-login contract. The cookie is cleared whenever it is present in the jar at challenge time — regardless of whether the cookie or the body drove the call. Rationale: `verifyMfaTempToken` GETDELs the Redis entry as its first step, so on ANY outcome (success, `MFA_INVALID_CODE`, `ACCOUNT_LOCKED`) the token in the cookie is already dead; leaving it would only invite a misleading `MFA_TEMP_TOKEN_INVALID` on a retry. A retry needs the user to re-drive the OAuth flow to mint a fresh token. `MfaChallengeDto.mfaTempToken` is now `@IsOptional()` to support the cookie-only request shape — passing the field continues to work unchanged. The platform `/platform/mfa/challenge` endpoint surfaces `MFA_TEMP_TOKEN_INVALID` directly when the field is omitted (platform admins do not participate in the OAuth + MFA flow).

  A new `OAuthMfaChallengeResult` interface is exported from [`src/server/interfaces/auth-result.interface.ts`](src/server/interfaces/auth-result.interface.ts) and the public surface in [`src/server/index.ts`](src/server/index.ts). Structurally identical to `MfaChallengeResult` but kept as a distinct type so downstream consumers can write OAuth-specific type guards without coupling to the password-login challenge type.

- **`oauth.mfaRedirectUrl?: string` configuration option** ([`src/server/interfaces/auth-module-options.interface.ts`](src/server/interfaces/auth-module-options.interface.ts), [`src/server/config/resolved-options.ts`](src/server/config/resolved-options.ts)). New optional URL the browser is redirected to after the OAuth callback determines that an MFA challenge is required. Validated at startup with the same shape rules as `successRedirectUrl` (non-empty string, HTTPS or same-origin path in production). Unlike `successRedirectUrl`, this option is compatible with every `tokenDelivery` mode because no session token travels through the redirect — only the dedicated `mfa_temp_token` cookie carries credential material on this leg.

- **`oauth.errorRedirectUrl?: string` configuration option** ([`src/server/interfaces/auth-module-options.interface.ts`](src/server/interfaces/auth-module-options.interface.ts), [`src/server/oauth/oauth.controller.ts`](src/server/oauth/oauth.controller.ts), [`src/server/config/resolved-options.ts`](src/server/config/resolved-options.ts)). Symmetric polish for `successRedirectUrl`: when an `AuthException` propagates out of `OAuthService.handleCallback` (provider error, hook reject, invalid state, etc.) the controller redirects to the configured URL with `?error=<code>` appended (e.g. `?error=oauth_failed`). Existing query parameters on the URL are preserved via the WHATWG `URL` constructor. Non-`AuthException` errors are deliberately NOT swallowed — they propagate so monitoring tooling can surface programmer/infrastructure bugs. Same startup validation as the other two redirect URLs (non-empty, production HTTPS, same-origin path allowed).

### Tests

- **5 new unit tests** in [`src/server/oauth/oauth.service.spec.ts`](src/server/oauth/oauth.service.spec.ts) covering the MFA branch (create + link actions, log line shape, session NOT created on the MFA branch).
- **8 new unit tests** in [`src/server/oauth/oauth.controller.spec.ts`](src/server/oauth/oauth.controller.spec.ts) covering: MFA cookie + JSON branch, MFA cookie + 302 (`mfaRedirectUrl`), cookie `Path` shaped by `routePrefix`, error redirect with code extraction, absolute-URL error redirect with existing query params, `AuthException` rethrow when no `errorRedirectUrl` is set, non-`AuthException` errors propagate, error-code fallback paths.
- **8 new unit tests** in [`src/server/controllers/mfa.controller.spec.ts`](src/server/controllers/mfa.controller.spec.ts) covering: cookie-sourced challenge, body-over-cookie precedence, `clearCookie` on cookie-sourced success, no clear on body-sourced success, no clear on challenge failure, `MFA_TEMP_TOKEN_INVALID` when neither source carries a token, non-string cookie defence.
- **1 new unit test** in [`src/server/controllers/platform-auth.controller.spec.ts`](src/server/controllers/platform-auth.controller.spec.ts) pinning that the platform endpoint rejects empty `mfaTempToken` directly.
- **15 new unit tests** in [`src/server/config/resolved-options.spec.ts`](src/server/config/resolved-options.spec.ts) covering `mfaRedirectUrl` and `errorRedirectUrl` validation (empty rejection, production HTTPS, same-origin path, dev HTTP allowed, no-throw when absent, bearer compatibility for `mfaRedirectUrl`, and one combined-options scenario).
- **5 new e2e tests** in [`test/e2e/oauth-flow.e2e-spec.ts`](test/e2e/oauth-flow.e2e-spec.ts) covering the full lifecycle: MFA-enabled OAuth user without `mfaRedirectUrl` (cookie + JSON), cookie-only challenge completion through `POST /mfa/challenge`, MFA-enabled OAuth user with `mfaRedirectUrl` (cookie + 302), OAuth error redirect with `errorRedirectUrl` set, OAuth error JSON when `errorRedirectUrl` is absent.
- **Backward compatibility**: every existing test continues to pass without modification (1992 → 2027 unit tests, 102 → 107 e2e tests). 100% statement / branch / function / line coverage maintained across every source file (verified via `pnpm test:cov`).

### Notes on backward compatibility

Every new option is optional and defaults to `undefined`. Existing consumers that do not opt in see ZERO behaviour change:

- `OAuthService.handleCallback` still returns `AuthResult` for non-MFA users; the union widening to `AuthResult | OAuthMfaChallengeResult` is additive.
- `OAuthController.callback` still returns the JSON body (or the `successRedirectUrl` 302) for non-MFA users; the MFA and error redirect branches only activate when the new options are set.
- `MfaChallengeDto.mfaTempToken` becoming `@IsOptional()` does not break callers that pass the field — the validator still rejects oversized / non-string values and the service-layer error path is unchanged when the field is absent (now surfaces `MFA_TEMP_TOKEN_INVALID` directly instead of forwarding `undefined`).

## [1.0.6] - 2026-05-26

### Added

- **MFA recovery code regeneration endpoint** ([`src/server/services/mfa.service.ts`](src/server/services/mfa.service.ts), [`src/server/controllers/mfa.controller.ts`](src/server/controllers/mfa.controller.ts), [`src/server/dto/mfa-regenerate-recovery-codes.dto.ts`](src/server/dto/mfa-regenerate-recovery-codes.dto.ts)). New `POST /mfa/recovery-codes` route on the dashboard `MfaController` (and `POST /platform/mfa/recovery-codes` on the new `PlatformMfaController` — see Feature B below) lets an MFA-enabled user rotate their recovery code list without having to disable + re-enrol MFA. The endpoint requires a valid TOTP code (recovery codes are intentionally NOT accepted as the proof factor — a user who has lost their authenticator should disable and re-enrol so the TOTP secret rotates too). Returns the fresh plain-text codes once; only their scrypt hashes are persisted. Shares the `mfaDisable` throttle config and the `disable:` brute-force counter namespace, mirroring the security posture of the disable endpoint.

  A companion lifecycle hook `IAuthHooks.afterMfaRecoveryCodesRegenerated(user, context)` ([`src/server/interfaces/auth-hooks.interface.ts`](src/server/interfaces/auth-hooks.interface.ts)) fires after a successful rotation (fire-and-forget — hook errors do not undo the DB write). Existing hook implementations are unaffected because the new method is optional, exactly like every other `IAuthHooks` lifecycle method.

  **Backward compatibility**: the dashboard `MfaController` adds a new route only — no existing route changes shape, no existing DTO gains or loses fields, no existing hook callsite changes. Consumers that do not add the new hook continue to work unchanged.

- **Platform admin MFA enrolment / disable / recovery-code surface** ([`src/server/controllers/platform-mfa.controller.ts`](src/server/controllers/platform-mfa.controller.ts), [`src/server/bymax-auth.module.ts`](src/server/bymax-auth.module.ts)). New `PlatformMfaController` mounted under `/platform/mfa/*` when `controllers.platform: true` is set, mirroring the dashboard `MfaController` routes (`setup`, `verify-enable`, `disable`, `recovery-codes`) but protected by `JwtPlatformGuard` instead of `JwtAuthGuard`. Closes the previous gap where platform admins could authenticate against a pre-existing MFA secret via `/platform/mfa/challenge` but had no in-lib endpoint to enrol, disable, or rotate that secret — host applications were forced to reimplement the entire flow.

  `MfaService.setup()` and `MfaService.verifyAndEnable()` now accept the same `context: 'dashboard' | 'platform' = 'dashboard'` parameter the existing `disable()` already shipped. The internal routing reads from `userRepo` or `platformUserRepo` based on this flag, matching the existing `disable()` pattern. A misconfiguration guard fires fast: if `context === 'platform'` is passed but `BYMAX_AUTH_PLATFORM_USER_REPOSITORY` was not provided in `extraProviders`, the call throws `MFA_NOT_ENABLED` instead of silently falling back to the dashboard repo (which would persist a platform admin's MFA secret on the wrong table).

  **Backward compatibility**: the new `context` parameter has a default of `'dashboard'`, so existing callers continue to work without changes. The dashboard `MfaController.setup` and `MfaController.verifyEnable` routes pass no `context` argument (dashboard remains the default). The `PlatformMfaController` is registered conditionally — only when `controllers.platform: true` — alongside the existing `PlatformAuthController`, so consumers who do not opt into the platform surface see no change in registered routes.

### Tests

- **15 new unit tests** across `mfa.service.spec.ts` (8: platform context branches for `setup`, `verifyAndEnable`, and the full `regenerateRecoveryCodes` happy path + 6 negative paths) and `mfa-regenerate-recovery-codes.dto.spec.ts` (6: 6-digit acceptance, empty/short/long/non-digit/recovery-shape rejection).
- **6 new unit tests** in `mfa.controller.spec.ts` for the new `POST /mfa/recovery-codes` route (delegation, platform-context routing, empty IP/UA fallback, MFA_NOT_ENABLED / MFA_INVALID_CODE / ACCOUNT_LOCKED propagation).
- **14 new unit tests** in the new `platform-mfa.controller.spec.ts` exercising every route on the platform MFA controller.
- **1 new unit assertion** in `bymax-auth.module.spec.ts` pinning that `PlatformMfaController` is registered alongside `PlatformAuthController` when `controllers.platform: true`.
- **11 new e2e tests** in [`test/e2e/mfa-recovery-codes-flow.e2e-spec.ts`](test/e2e/mfa-recovery-codes-flow.e2e-spec.ts): full dashboard regenerate flow (old codes rejected via /mfa/challenge, new codes accepted), wrong-TOTP and MFA-not-enabled negative paths, and the platform enrol → mfa-required-login → challenge → rotate / disable lifecycle including dashboard-token rejection by `JwtPlatformGuard`.
- Existing 1948 unit + 91 e2e tests continue to pass unchanged. 100% statement / branch / function / line coverage maintained across every source file (verified via `pnpm test:cov:all`).

## [1.0.5] - 2026-05-25

### Changed

- **Default `cookies.sameSite` lowered from `'strict'` to `'lax'`** ([`src/server/config/default-options.ts`](src/server/config/default-options.ts), [`src/server/services/token-delivery.service.ts`](src/server/services/token-delivery.service.ts)). The previous `'strict'` default broke the OAuth return-trip: Chromium does not include `SameSite=Strict` cookies on the very first request after a cross-site-initiated navigation (e.g. `accounts.google.com → /auth/oauth/google/callback → /dashboard`), so the freshly-issued auth cookies never reached the destination route. The `'lax'` default mirrors what Chromium applies to cookies that omit the attribute entirely and is the industry posture for browser auth cookies (Passport, Auth0, NextAuth all default to or expect Lax). The CSRF margin loss is negligible — POST endpoints are still cross-site safe under Lax, and the lib already short-circuits forgery vectors with origin checks at the controller boundary.

  This is a **behavior change** for consumers that relied on the `'strict'` posture; they can restore it explicitly with `cookies.sameSite: 'strict'`. SemVer-wise this is a patch because the previous behavior broke a documented feature (OAuth callbacks).

### Added

- **`cookies.sameSite?: 'lax' | 'strict' | 'none'` configuration option** ([`src/server/interfaces/auth-module-options.interface.ts`](src/server/interfaces/auth-module-options.interface.ts)). Lets consumers explicitly pick the SameSite posture for every cookie the module issues (access token, refresh token, session signal). Defaults to `'lax'` (see Changed above).

  Validated at startup by [`src/server/config/resolved-options.ts`](src/server/config/resolved-options.ts): `cookies.sameSite: 'none'` requires `secureCookies: true` (browser-spec rule — `SameSite=None` cookies without `Secure` are silently dropped, which would surface as "auth doesn't work" instead of a configuration error).

  Covered by 3 new unit tests in [`src/server/services/token-delivery.service.spec.ts`](src/server/services/token-delivery.service.spec.ts) (default propagates, explicit `'strict'` overrides, explicit `'none'` propagates) and 5 new validator tests in [`src/server/config/resolved-options.spec.ts`](src/server/config/resolved-options.spec.ts) (default to `'lax'`, explicit override, `'none' + secureCookies: true` accepted, `'none' + secureCookies: false` rejected, `'none'` accepted in production via `NODE_ENV`-driven default). One existing e2e cookie-header assertion in [`test/e2e/auth-flow.e2e-spec.ts`](test/e2e/auth-flow.e2e-spec.ts) updated to match the new default; the rest of the suite continues to pass unmodified.

## [1.0.4] - 2026-05-25

### Added

- **`oauth.successRedirectUrl?: string` configuration option** ([`src/server/interfaces/auth-module-options.interface.ts`](src/server/interfaces/auth-module-options.interface.ts), [`src/server/oauth/oauth.controller.ts`](src/server/oauth/oauth.controller.ts)). When set, `GET /auth/oauth/:provider/callback` issues a `302` redirect to the configured URL after delivering tokens, instead of returning the JSON body that API/SPA consumers expect. Cookies are still set on the same response — the destination page lands fully authenticated. This closes a UX gap that left browser users on the JSON payload after a successful OAuth round-trip (every consumer was forced to reimplement the OAuth controller just to get a redirect). The option is opt-in and the legacy JSON-body contract is preserved when it is omitted. Aligns the lib with `passport.successRedirect`, `next-auth.callbackUrl`, and `auth0.returnTo`.

  Validated at startup by [`src/server/config/resolved-options.ts`](src/server/config/resolved-options.ts) with three rules:
  1. Must be a non-empty string when set.
  2. Must use `https://` or be a same-origin path (`/...`) in production — HTTP rejected so the post-callback leg cannot strip cookie `Secure` guarantees.
  3. Requires `tokenDelivery: 'cookie'` or `'both'` — `bearer` is rejected because the 302 would discard the JSON body that carries the access token.

  Covered by 3 new unit tests in [`src/server/oauth/oauth.controller.spec.ts`](src/server/oauth/oauth.controller.spec.ts), 7 new validator tests in [`src/server/config/resolved-options.spec.ts`](src/server/config/resolved-options.spec.ts), and 2 new e2e scenarios in [`test/e2e/oauth-flow.e2e-spec.ts`](test/e2e/oauth-flow.e2e-spec.ts) (cookie-attached 302 to the configured URL + Set-Cookie headers on the redirect response).

## [1.0.3] - 2026-05-25

### Fixed

- **OAuth callback accepts standard provider query parameters** ([`src/server/dto/oauth-callback-query.dto.ts`](src/server/dto/oauth-callback-query.dto.ts)). Previously the controller-level `ValidationPipe(forbidNonWhitelisted: true)` paired with a `code` + `state`-only DTO rejected real-world Google callbacks with `HTTP 400 — property iss should not exist` because Google appends `iss` (OAuth 2.0 Issuer Identification, RFC 9207), `scope` (RFC 6749 §3.3 echoed grants), `authuser` (Google Account-chooser index), `prompt` (which prompt was shown), and `hd` (Workspace hosted-domain) to the redirect. The DTO now declares all five as `@IsOptional()` strings with sensible `@MaxLength` bounds — the values are validated for shape and ignored by the service. Covered by a new e2e scenario in [`test/e2e/oauth-flow.e2e-spec.ts`](test/e2e/oauth-flow.e2e-spec.ts) that submits the exact param set Google sends. No breaking change — existing `code` + `state`-only callbacks continue to work.

### Tests — E2E coverage (audit-driven, surface gaps closed)

A systematic audit of `test/e2e/` against the lib's HTTP surface identified
several uncovered scenarios. Each new spec exercises real routes via supertest
against a fully-bootstrapped NestJS app — no controller methods are called
directly, no network is touched (Google OAuth + email + Redis are mocked).
The full e2e count goes from **9 suites / 59 tests** to **14 suites / 89 tests**.

- **[`test/e2e/platform-auth-flow.e2e-spec.ts`](test/e2e/platform-auth-flow.e2e-spec.ts)** — closes
  the entire platform admin HTTP surface (previously zero e2e coverage):
  `/platform/login`, `/platform/me`, `/platform/refresh`, `/platform/logout`,
  `DELETE /platform/sessions`, plus cross-context rejection (dashboard token →
  `/platform/me` returns 401, and platform token → `/me` returns 401).
- **[`test/e2e/mfa-disable-flow.e2e-spec.ts`](test/e2e/mfa-disable-flow.e2e-spec.ts)** — closes
  the MFA lifecycle's final transition. Asserts `/mfa/disable` returns 204
  with a valid TOTP, flips `mfaEnabled` to false on the persisted user,
  restores the no-challenge login path, and rejects with `MFA_INVALID_CODE` /
  `MFA_NOT_ENABLED` on the negative paths.
- **[`test/e2e/email-verification-flow.e2e-spec.ts`](test/e2e/email-verification-flow.e2e-spec.ts)** —
  closes `/verify-email` + `/resend-verification` (both previously untouched
  by e2e). Verifies the OTP-driven happy path, OTP_INVALID rejection, fresh
  OTP dispatch on resend, and anti-enumeration responses for unknown +
  already-verified emails.
- **[`test/e2e/negative-paths.e2e-spec.ts`](test/e2e/negative-paths.e2e-spec.ts)** — bundles
  eight negative-path scenarios that were silent gaps: unknown invitation
  token, single-use invitation replay, foreign-user session revoke (auth-
  bypass class), `DELETE /sessions/all` without a refresh token, unknown
  password-reset token, wrong reset OTP, unknown OAuth provider, OAuth init
  without `tenantId`.
- **[`test/e2e/hooks-lifecycle.e2e-spec.ts`](test/e2e/hooks-lifecycle.e2e-spec.ts)** — replaces
  the implicit "if it works, the hook fired" assumption with explicit spy
  assertions on `beforeRegister`, `afterRegister`, `beforeLogin`, `afterLogin`,
  `afterLogout`, `afterMfaEnabled`, `afterEmailVerified`, and
  `afterPasswordReset`. Each hook is verified to receive a `HookContext`
  carrying `ip`, `userAgent`, and sanitized headers — a regression that drops
  any single dispatch would fail the corresponding scenario.

### Tests — Helpers

- **`MockPlatformUserRepository.seed(user)`** ([`test/e2e/setup.ts`](test/e2e/setup.ts)) — exposes
  a deterministic seed entry-point that populates both the user map AND the
  internal `emailIndex` so `findByEmail` resolves the row. Required for the
  platform spec; useful for any future test that needs pre-existing platform
  admins (the lib intentionally ships no `createPlatformUser` endpoint).

## [1.0.2] - 2026-05-25

### Security

- **Forced patched versions of four transitive dependencies via `pnpm.overrides`** to close GitHub Security Advisories surfaced by OpenSSF Scorecard's `Vulnerabilities` check. None of these affect runtime behavior of the published package — they live exclusively in the build/test dependency graph — but pinning them tightens our supply-chain posture and removes the warnings from any consumer running `npm audit` against a clone of the repo:
  - `brace-expansion@>=5.0.6` ([GHSA-jxxr-4gwj-5jf2](https://github.com/advisories/GHSA-jxxr-4gwj-5jf2) — DoS via large numeric range bypassing `max` protection)
  - `postcss@>=8.5.10` ([GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93) — XSS via unescaped `</style>` in CSS stringify output)
  - `qs@>=6.15.2` ([GHSA-q8mj-m7cp-5q26](https://github.com/advisories/GHSA-q8mj-m7cp-5q26) — DoS via `TypeError` on null/undefined entries in comma-format arrays)
  - `ws@>=8.20.1` ([GHSA-58qx-3vcg-4xpx](https://github.com/advisories/GHSA-58qx-3vcg-4xpx) — uninitialized memory disclosure)

### Internal / CI

- **OpenSSF Scorecard pipeline** — added `.github/workflows/scorecard.yml` running on push to `main`, weekly schedule (Mondays 06:00 UTC), and manual dispatch. Results upload SARIF to the GitHub Security tab and publish publicly to [scorecard.dev](https://scorecard.dev/viewer/?uri=github.com/bymaxone/nest-auth). The OpenSSF Scorecard badge is now visible in the README alongside CI, coverage, mutation, and license badges.
- **Vulnerability disclosure policy** — added `SECURITY.md` covering supported versions, the GitHub Private Vulnerability Reporting flow, response timeline (acknowledgement < 72 h, coordinated fix for High/Critical < 90 days), and in/out-of-scope categories tuned for an authentication library. Issue templates now point to `support@bymax.one` for security questions.
- **Contact address consolidation** — every `contact@` / `security@bymax.one` reference across `package.json` author, README security note, `SECURITY.md`, and `.github/ISSUE_TEMPLATE/{config.yml,bug_report.md}` unified to **`support@bymax.one`**. Eliminates ambiguity for vulnerability reporters and aligns with the single-inbox routing on `bymax.one`.
- **Top-level workflow permissions** — `codeql.yml` and `release.yml` now declare `permissions: contents: read` at the workflow root, with the analyze/publish jobs widening only where necessary. Closes the OpenSSF Scorecard `Token-Permissions` gap (9/10 → 10/10) by ensuring every workflow has an explicit least-privilege default.

## [1.0.1] - 2026-05-25

### Fixed

- **README license badge** — replaced the npm-registry-backed `shields.io/npm/l/...` badge with the GitHub-backed `shields.io/github/license/...` equivalent. The npm-based badge fails on first-publish for several hours while npm's full-document CDN propagates; the GitHub-based badge reads the `LICENSE` file directly from the repo and resolves immediately and consistently.

### Internal / CI

- **First end-to-end exercise of the OIDC trusted publishing pipeline** — tag `v1.0.1` exercises `release.yml`: tag-version verification → `prepublishOnly` (typecheck + lint + 100% coverage + build) → `npm-publish` environment approval gate → `pnpm publish --provenance` via OIDC trusted publisher → automatic GitHub Release. No production-code or public-API changes in this version.

## [1.0.0] - 2026-05-25

### Added

**Next.js subpath (`@bymax-one/nest-auth/nextjs`)**

- `createAuthProxy(config)` — Edge-Runtime factory that produces a Next.js 16 proxy function. Classifies routes (`/api/auth/*`, public, protected, unmatched), reads the access-cookie JWT (HS256 verify via Web Crypto when `jwtSecret` is provided; decode-only fallback otherwise), and dispatches to public / protected handlers. Strips client-spoofed identity headers on every response path and propagates trusted `x-user-id`, `x-user-role`, `x-tenant-id`, `x-tenant-domain` from the verified token via `NextResponse.next({ request: { headers } })`.
- **Anti-redirect-loop defence-in-depth** — two guards must BOTH fail before the proxy issues a silent-refresh redirect: a `_r` query-param counter (clamped to `maxRefreshAttempts`, rides on the DESTINATION so it survives the handler round-trip) AND a `reason=expired` signal that the silent-refresh handler sets on its terminal fallback. Either guard alone stops the loop.
- **RBAC + status blocking** — `protectedRoutes` patterns support exact, `:segment`, and trailing-wildcard matches. Role mismatch redirects to `getDefaultDashboard(role)?error=forbidden`; blocked `status` claim (case-insensitive against `blockedUserStatuses` via `toLocaleLowerCase('en-US')`) redirects to `loginPath?reason=<allowlist-entry>`. The `reason` value is pulled from the configured allowlist, never from the raw JWT claim.
- **Background-request handling** — RSC, `Next-Router-Prefetch`, and `Next-Router-State-Tree` fetches return `401 + Cache-Control: no-store, no-cache` instead of redirecting, preventing visible redirect loops on client-side navigation.
- **Decode-only warning at factory time** — `warnOnInsecureConfiguration` logs a `console.warn` when `jwtSecret` is omitted so the trust-boundary decision is visible in startup logs.
- `createSilentRefreshHandler(config)` — GET handler for `/api/auth/silent-refresh`. Forwards cookies to the upstream refresh endpoint, propagates deduplicated `Set-Cookie` headers on success, and redirects to `loginPath?reason=expired` with the three auth cookies cleared (`Max-Age=0`) on failure. **Open-redirect defence**: rejects `redirect` query-param values that (a) are empty/null, (b) do not start with `/`, (c) start with `//`, (d) contain CR/LF/NUL/backslash, or (e) resolve to a different origin. Opaque-redirect responses from the upstream and 2xx responses with no `Set-Cookie` are treated as failures.
- `createClientRefreshHandler(config)` — POST bridge for client-side JavaScript refresh. Returns 200 + propagated `Set-Cookie` on success, 401 empty body on any failure. Rejects non-POST methods with 405.
- `createLogoutHandler(config)` — POST logout handler with discriminated-union config: `mode: 'redirect'` requires `loginPath` and returns 302; `mode: 'status'` returns 200 empty body. Cookies are cleared unconditionally regardless of upstream response — the logout guarantee survives network failures.
- **Helpers**: `isBackgroundRequest`, `buildSilentRefreshUrl`, `parseSetCookieHeader` / `dedupeSetCookieHeaders` / `getSetCookieHeaders` (multi-domain white-label dedup by `(name, domain)` with last-writer-wins, CRLF-smuggling rejection, comma-split fallback for pre-Node 18.14 runtimes), `decodeJwtToken` / `verifyJwtToken` (HS256 pinning via `globalThis.crypto.subtle`; rejects `alg: none`, RS256, HS384/512, and whitespace-suffix bypass attempts), `isTokenExpired`, `getUserId`, `getUserRole`, `getTenantId`, `resolveSafeDestination`, and `SILENT_REFRESH_ROUTE` / `CLIENT_REFRESH_ROUTE` / `LOGOUT_ROUTE` constants.
- **Types**: `AuthProxyConfig`, `AuthProxyInstance`, `ResolvedAuthProxyConfig`, `ProtectedRoutePattern`, `SilentRefreshHandler` / `SilentRefreshHandlerConfig`, `ClientRefreshHandler` / `ClientRefreshHandlerConfig`, `LogoutHandler` / `LogoutHandlerConfig` (discriminated union) / `LogoutHandlerRedirectConfig` / `LogoutHandlerStatusConfig`, `DecodedToken`, `JwtHeader`, `ParsedSetCookie`, `HeadersLike`, `RequestWithHeaders`, `RequestWithUrl`.
- **Factory-time validation** — every factory validates its config at construction time: `apiBase` must be absolute HTTP(S); `loginPath` / `redirectPath` must be same-origin pathnames with no CR/LF/NUL/backslash; cookie names must match RFC 6265 token grammar; cookie paths must start with `/` and contain no attribute-smuggling characters; `logoutPath` / `refreshPath` must not contain `..`, `?`, `#`, or control bytes; protected-route patterns reject mid-pattern wildcards and segment-0 catch-alls.

**React subpath (`@bymax-one/nest-auth/react`)**

- `AuthProvider({ client, onSessionExpired?, revalidateInterval? })` — React 19 provider that owns the `loading → authenticated / unauthenticated` state machine, bridges a `createAuthClient` instance into the auth context, and schedules a best-effort revalidation loop (default 5 minutes) so long-lived UIs surface role/status changes without a manual refresh. `onSessionExpired` fires only on a live `authenticated → unauthenticated` transition (not on initial mount or explicit logout).
- `useAuth()` — imperative API: `login`, `register`, `logout`, `forgotPassword`, and `resetPassword`, bound to the provider's client with stable identity. The MFA challenge is exposed through `AuthClient.mfaChallenge()`; session revalidation is exposed through `useSession().refresh()`.
- `useSession()` — reactive snapshot: `{ user, status, isLoading, refresh, lastValidation }` read from context (the `refresh` method triggers an ad-hoc revalidation).
- `useAuthStatus()` — lightweight selector returning just the `AuthStatus` string for components that only need to branch on it.
- `AuthContext`, `AuthContextValue`, `AuthStatus`, `AuthProviderProps` types exported from the subpath barrel.

**Client subpath (`@bymax-one/nest-auth/client`)**

- `createAuthFetch(config)` — fetch wrapper with cookie-mode defaults, single-flight 401 refresh interception, per-instance dedup, configurable timeout (`AbortController`-based), prototype-pollution-safe header merging, and `routePrefix` option for deployments mounted under non-default prefixes
- `createAuthClient(config)` — typed `AuthClient` facade with `login`, `register`, `logout`, `refresh`, `getMe`, `mfaChallenge`, `forgotPassword`, and `resetPassword` methods; composes on top of `createAuthFetch` and supports a pre-built `authFetch` override for sharing dedup state across clients
- `AuthFetch`, `AuthFetchConfig`, `AuthClient`, `AuthClientConfig`, `LoginInput`, `RegisterInput`, `ResetPasswordInput` types exported from the subpath barrel

**Shared subpath (`@bymax-one/nest-auth/shared`)**

- `buildAuthRefreshSkipSuffixes(routePrefix?)` — factory producing the pathname-suffix skip list used by the client's 401 refresh interception, parameterized by the NestJS `routePrefix`; backwards-compat `AUTH_REFRESH_SKIP_PATH_SUFFIXES` retained for the default `'auth'` prefix
- `AuthResponseCode` type — `AuthErrorCode | (string & {})` union so consumers get autocomplete on known codes while preserving flexibility for non-auth Nest exceptions (e.g. `ValidationPipe` 400s)

### Changed

- `AuthErrorResponse.code` and `AuthClientError.code` retyped from plain `string` to `AuthResponseCode`, enabling exhaustive narrowing on `AUTH_ERROR_CODES` values at consumer call sites
- `parseJsonOrThrow` inside `createAuthClient` now throws `AuthClientError` on an empty 2xx body instead of silently returning `undefined` cast as `T`; void endpoints continue to route through `expectNoContent`
- `AuthResult.accessToken` and `PlatformAuthResult.accessToken` JSDoc now carries a `@warning` block explicitly forbidding persistent storage (`localStorage`, `sessionStorage`, `IndexedDB`) in bearer mode — consumers must hold the token in memory only
- `AuthFetch` JSDoc now documents that `Request` objects carrying stream bodies are unsupported when a refresh-retry may occur (the retry would fail with `body already used`)
- `onSessionExpired` callback errors are now surfaced via `console.warn` instead of being silently swallowed, aiding consumer debugging without breaking the fetch contract

### Security

- Split `tsconfig.json` into a root config (used for editors, client, react, nextjs) and a dedicated `tsconfig.server.json` (lib `ES2022` only, no `DOM`) so server-side code cannot silently typecheck against browser globals like `window`, `document`, or `localStorage`; `pnpm typecheck` now runs both configs
- **JWT algorithm pinning** in `verifyJwtToken` (HS256 only) blocks `alg: none`, RS256→HS256 confusion, `alg: 'HS256 '` whitespace bypass, and the `HS384`/`HS512` downgrade attempts before any key material is imported. Empty-string secrets fail closed instead of silently degrading to decode-only mode
- **Anti-redirect-loop defence-in-depth** via two independent guards (the `_r` counter rides on the DESTINATION so it survives the silent-refresh round-trip; `reason=expired` breaks the loop even when the counter is attacker-reset to 0)
- **Open-redirect defence** in `createSilentRefreshHandler` rejects `redirect` query params that do not start with `/`, start with `//`, contain CR/LF/NUL/backslash, or resolve cross-origin
- **Header-spoofing defence** — `buildSanitizedRequestHeaders` deletes the configured `userHeaders.*` slots AND a hardcoded baseline (`x-user-id`, `x-user-role`, `x-tenant-id`, `x-tenant-domain`) from the inbound request before any handler runs, so a client-sent `x-user-id: admin` never reaches server components on any response path (public, protected, unmatched, or silent-refresh redirect)
- **Cookie-smuggling defence** — `parseSetCookieHeader` rejects inputs containing CR/LF (response-header splitting); `assertSafeCookieName`/`assertSafeCookiePath` validate consumer-configured cookie names and paths at factory time against RFC 6265 token grammar and attribute-terminator characters (`;`)
- **Factory-time validation** throws on absolute-URL `loginPath` / `redirectPath`, relative `apiBase`, mid-pattern protected-route wildcards, and segment-0 catch-alls, preventing misconfigurations from manifesting as silent runtime behaviour
- **Cache-Control: no-store, no-cache** on every 401 and redirect response prevents CDN poisoning (a cached 401 or expired-session redirect replayed for an authenticated user)

### Tests

- **221 tests** in the `nextjs` subpath across 10 suites covering the proxy pipeline (redirect-loop prevention, RBAC, status blocking, background-request handling, identity-header sanitisation), the three route handlers (silent-refresh, client-refresh, logout) including open-redirect vectors and method guards, the JWT helpers (algorithm-confusion attacks, UTF-8 validity, base64url alphabet, Web-Crypto failure-path mocks), the cookie helpers (RFC 6265 token coverage, legacy comma-split, CRLF rejection, length bounds), and all validators
- Co-located `*.spec.ts` per helper; every `it()` carries a dedicated English comment explaining the security vector or correctness invariant under test
- New `createAuthFetch.spec.ts` and `createAuthClient.spec.ts` covering refresh interception, timeout, header merge, prototype-pollution guards, MFA handshake, error body parsing, and retry semantics
- New `routes.spec.ts` giving `buildAuthRefreshSkipSuffixes` 100% statement/branch/function coverage (default prefix, custom prefix, slash normalization, empty-prefix branch, unprefixed proxy routes)
- New `barrel.spec.ts` asserting the `shared` subpath public surface
- React subpath specs cover the `loading → authenticated / unauthenticated` state machine, revalidation loop, `onSessionExpired` firing policy (transition-only, not on mount or explicit logout), MFA challenge short-circuit, and the three hook selectors
- Existing `error-codes.spec.ts` drift guard between `server` and `shared` `AUTH_ERROR_CODES`

## Pre-release development — 2026-04-16

This section predates the first publish. `1.0.0` reached npm on 2026-05-25 and is
the section above; what follows is the scaffold-and-foundation work that led to it,
kept for history and deliberately not labelled as a release — no such version was
ever installable.

### Added

#### Phase 1 — Foundation and Infrastructure (NEST-001 to NEST-042)

**Scaffold and tooling**

- `package.json` with scope `@bymax-one`, peer dependencies (NestJS 11, ioredis, class-validator), zero direct runtime dependencies
- `tsconfig.json` and `tsconfig.build.json` with `strict: true`, ES2022 target, decorator support
- `tsconfig.jest.json` for ts-jest compilation
- ESLint flat config (`eslint.config.mjs`) with `@typescript-eslint`, `eslint-plugin-import`, `eslint-plugin-security`, `eslint-plugin-prettier`
- Prettier configuration (`.prettierrc`)
- Jest configuration (`jest.config.ts`) with ts-jest, 80% global coverage threshold, 95% for `crypto/` and `guards/`
- tsup build configuration (`tsup.config.ts`) for 5 subpaths with dual ESM+CJS output and `.d.ts` declarations
- Source directory structure: `server/{interfaces,config,services,controllers,guards,decorators,redis,dto,crypto,errors,oauth,constants,providers,hooks,utils}`, `shared`, `client`, `react`, `nextjs`
- MIT License, `.gitignore`, `AGENTS.md`, `CLAUDE.md`

**Interfaces**

- `BymaxAuthModuleOptions` — full module configuration interface with 15 optional groups (jwt, password, tokenDelivery, cookies, mfa, sessions, bruteForce, passwordReset, emailVerification, platform, invitations, roles, blockedStatuses, oauth, controllers)
- `AuthUser` and `SafeAuthUser` — user entity interfaces (15 fields) with credential-free safe variant
- `IUserRepository` — data access interface with 11 methods (findById, findByEmail, create, updatePassword, updateMfa, updateLastLogin, updateStatus, updateEmailVerified, findByOAuthId, linkOAuth, createWithOAuth)
- `AuthPlatformUser` and `IPlatformUserRepository` — platform admin entity and repository interfaces
- `IEmailProvider` — email delivery interface with 7 methods (OTP, reset, MFA notifications, session alert, invitation), each with optional `locale` parameter
- `IAuthHooks` — lifecycle hook interface with 12 optional hooks (beforeRegister, afterRegister, beforeLogin, afterLogin, afterLogout, afterMfaEnabled, afterMfaDisabled, onNewSession, afterEmailVerified, afterPasswordReset, onOAuthLogin, afterInvitationAccepted)
- `HookContext` — sanitized request context passed to all hooks (ip, userAgent, sanitizedHeaders, optional userId/email/tenantId)
- `BeforeRegisterResult` — hook result type with `allowed`, `reason`, and `modifiedData` fields
- `DashboardJwtPayload`, `PlatformJwtPayload`, `MfaTempPayload` — JWT payload interfaces
- `AuthResult`, `PlatformAuthResult`, `MfaChallengeResult`, `RotatedTokenResult` — service result types
- `AuthenticatedRequest` and `PlatformAuthenticatedRequest` — Express Request extensions with typed `user` payload
- `OAuthProviderPlugin` — native OAuth2 plugin interface (no Passport)
- `OAuthProfile` and `OAuthLoginResult` — OAuth profile and hook result types

**Constants and configuration**

- 6 Symbol-based DI injection tokens: `BYMAX_AUTH_OPTIONS`, `BYMAX_AUTH_USER_REPOSITORY`, `BYMAX_AUTH_PLATFORM_USER_REPOSITORY`, `BYMAX_AUTH_EMAIL_PROVIDER`, `BYMAX_AUTH_HOOKS`, `BYMAX_AUTH_REDIS_CLIENT`
- `DEFAULT_OPTIONS` — all default values (jwt.accessExpiresIn `'15m'`, refreshExpiresInDays `7`, tokenDelivery `'cookie'`, bruteForce 5 attempts / 900s window, etc.)
- `resolveOptions()` — startup function that merges consumer options with defaults, validates all security invariants, and produces `ResolvedOptions` with no optional fields
- Throttle configurations (`THROTTLE_CONFIGS`) per endpoint category

**Crypto utilities** (`src/server/crypto/`)

- `sha256(input)` — deterministic SHA-256 hex digest via `node:crypto`
- `hmacSha256(input, secret)` — keyed HMAC-SHA256 hex digest for low-entropy inputs (composite keys with email addresses)
- `encrypt(plaintext, keyBase64)` / `decrypt(ciphertext, keyBase64)` — AES-256-GCM authenticated encryption using random 12-byte IV per call; wire format `base64(iv):base64(authTag):base64(ciphertext)`
- `generateSecureToken()` — cryptographically random opaque token via `node:crypto.randomBytes`

**Error handling** (`src/server/errors/`)

- `AUTH_ERROR_CODES` — typed string union of all 30+ error codes with Portuguese end-user messages
- `AuthException` — NestJS `HttpException` subclass carrying structured `{ code, message, details? }` response body

**Redis layer** (`src/server/redis/`)

- `AuthRedisService` — typed wrapper around ioredis with automatic namespace prefixing; exposes `get`, `set`, `del`, `setnx`, `incr`, `expire`, `ttl`, `sadd`, `srem`, `smembers`, `sismember`, `eval`, `getdel`, `incrWithFixedTtl`
- `AuthRedisModule` — internal NestJS module registering `AuthRedisService`

**Services** (`src/server/services/`)

- `PasswordService` — scrypt-based password hashing and constant-time comparison; configurable cost factor, block size, and parallelization
- `BruteForceService` — fixed-window rate limiting via atomic `incrWithFixedTtl` Lua script; lockout with `getRemainingLockoutSeconds`
- `TokenManagerService` — JWT issuance (`issueTokens`, `issueMfaTempToken`), token rotation (`reissueTokens`), revocation blacklist via Redis `rv:{jti}` keys, raw refresh token storage via `rt:{sha256(token)}`
- `TokenDeliveryService` — cookie/bearer/both delivery modes; multi-domain support via `resolveDomains` callback; `extractAccessToken`, `extractRefreshToken`, `clearAuthSession`

**Utilities** (`src/server/utils/`)

- `sanitizeHeaders()` — removes sensitive headers (authorization, cookie, x-api-key, x-auth-token, x-csrf-token, x-session-id, pattern `/^x-.*-token$/i`) before passing to hook context
- `sleep(ms)` — Promise-based delay for timing normalization in anti-enumeration flows
- `hasRole(userRole, requiredRole, hierarchy)` — recursive role hierarchy checker supporting denormalized role trees

**NoOp fallback providers**

- `NoOpEmailProvider` — silent no-op implementation of `IEmailProvider` (registered when consumer does not supply one)
- `NoOpAuthHooks` — silent no-op implementation of `IAuthHooks` (registered when consumer does not supply one)

**Phase 1 barrel export** (`src/server/index.ts`) — all interfaces, types, constants, error codes, and injectable tokens

---

#### Phase 2 — Core Authentication (NEST-043 to NEST-064)

**Guards** (`src/server/guards/`)

- `JwtAuthGuard` — native NestJS guard (no Passport); verifies JWT via `@nestjs/jwt` `JwtService.verify()` with algorithm pinning from `ResolvedOptions.jwt.algorithm`; checks `rv:{jti}` revocation blacklist; skips public routes decorated with `@Public()`; asserts token type is `'dashboard'` via `assertTokenType` utility
- `RolesGuard` — hierarchical role guard using denormalized `roles.hierarchy`; reads `@Roles()` metadata via `Reflector`; throws `INSUFFICIENT_ROLE` (403) on failure
- `UserStatusGuard` — status-based access guard with Redis caching (`us:{userId}`, TTL from `userStatusCacheTtlSeconds`); maps blocked statuses to specific error codes (ACCOUNT_BANNED, ACCOUNT_INACTIVE, ACCOUNT_SUSPENDED, PENDING_APPROVAL) with ACCOUNT_INACTIVE as fallback
- `assertTokenType` utility — reusable guard helper that throws `TOKEN_INVALID` when the JWT `type` claim does not match the expected value

**Decorators** (`src/server/decorators/`)

- `@CurrentUser(property?)` — param decorator extracting `request.user` or a specific property from it
- `@Roles(...roles)` — metadata decorator setting `ROLES_KEY` for `RolesGuard`
- `@Public()` — metadata decorator setting `IS_PUBLIC_KEY` to skip `JwtAuthGuard`

**DTOs** (`src/server/dto/`)

- `RegisterDto` — `email`, `password` (8–128 chars), `name` (2+ chars), `tenantId`; all with class-validator decorators
- `LoginDto` — `email`, `password` (no `@MinLength` — deliberate anti-enumeration), `tenantId`

**Services** (`src/server/services/`)

- `OtpService` — `generate(length)` via `crypto.randomInt` with leading-zero padding; `store(purpose, identifier, code, ttl)` to Redis; `verify(purpose, identifier, code)` with constant-time comparison via `crypto.timingSafeEqual` (safe for different-length inputs), max-attempt enforcement (5), key deletion on exhaustion, and timing normalization (100ms floor); atomic attempt increment via Lua eval (single round-trip preserving TTL)
- `AuthService` — full authentication lifecycle: `register`, `login`, `logout`, `refresh`, `getMe`, `verifyEmail`, `resendVerificationEmail`; `@Optional()` hooks with fire-and-forget error isolation; tenant resolution via `tenantIdResolver`; brute-force integration; MFA challenge path

**Controllers** (`src/server/controllers/`)

- `AuthController` — 7 endpoints: `POST /register`, `POST /login`, `POST /logout`, `POST /refresh`, `GET /me`, `POST /verify-email`, `POST /resend-verification`; `@UsePipes(new ValidationPipe({ whitelist: true }))` at class level; conditional registration via `controllers.auth` option

**Module**

- `BymaxAuthModule.registerAsync(options)` — dynamic NestJS module; wraps consumer factory with `resolveOptions()`; conditionally registers `AuthController`; registers NoOp fallback providers when consumer omits email/hooks tokens; class-shorthand provider detection in `hasProviderToken`; `JwtModule.registerAsync` reads `jwt.secret` directly (no double `resolveOptions` call)

**Phase 2 barrel export** — adds `BymaxAuthModule`, `AuthService`, `JwtAuthGuard`, `RolesGuard`, `UserStatusGuard`, `CurrentUser`, `Roles`, `ROLES_KEY`, `Public`, `IS_PUBLIC_KEY`, `RegisterDto`, `LoginDto`

---

#### Phase 3 — Multi-Factor Authentication (TOTP)

**Crypto utilities** (`src/server/crypto/totp.ts`)

- `generateTotpSecret()` — generates a cryptographically random 20-byte TOTP secret via `node:crypto.randomBytes`; returns both raw `Buffer` and `base32`-encoded string
- `buildTotpUri(secret, account, issuer)` — constructs a standard `otpauth://totp/` URI for QR code generation
- `verifyTotp(secret, code, window)` — validates a 6-digit TOTP code within a configurable step window (±1 by default) using HMAC-SHA1 per RFC 6238
- `generateHotp(secret, counter)` — low-level HOTP generation (RFC 4226) used internally by `verifyTotp` and exposed for testing
- `fromBase32(input)` / `toBase32(buf)` — pure Base32 encode/decode without external dependencies; `fromBase32` strips whitespace, hyphens, and padding before decoding

**Services** (`src/server/services/mfa.service.ts`)

- `MfaService.setup(userId)` — generates TOTP secret and recovery codes; uses atomic `setIfAbsent` to guarantee idempotency under concurrent requests; encrypts secret with AES-256-GCM; returns plain recovery codes once (then discarded)
- `MfaService.verifyAndEnable(userId, code, ip, userAgent)` — validates the first TOTP code against the pending setup key; atomically consumes the setup key to prevent double-enable races; persists encrypted secret and hashed recovery codes to the user repository; invalidates all existing refresh sessions
- `MfaService.challenge(tempToken, code, ip, userAgent)` — exchanges a short-lived MFA temp token for full auth tokens; accepts both TOTP codes and recovery codes; enforces anti-replay via 90-second `setnx` key; brute-force lockout with `challenge:`-namespaced counter; supports both `dashboard` and `platform` contexts
- `MfaService.disable(userId, code, ip, userAgent, context)` — disables MFA after TOTP verification; only accepts TOTP (recovery codes cannot disable by design); invalidates all sessions; supports both dashboard and platform repositories via `context` parameter

**Guards** (`src/server/guards/mfa-required.guard.ts`)

- `MfaRequiredGuard` — enforces MFA verification on routes where the authenticated JWT has `mfaEnabled: true`; gates on `mfaVerified: true` claim; respects `@SkipMfa()` decorator to exclude specific endpoints (e.g. the challenge endpoint itself)

**Decorators** (`src/server/decorators/skip-mfa.decorator.ts`)

- `@SkipMfa()` — metadata decorator that marks an endpoint as exempt from `MfaRequiredGuard`; used on `POST /mfa/challenge` and any other pre-MFA routes

**DTOs** (`src/server/dto/`)

- `MfaChallengeDto` — `mfaTempToken` (string) + `code` (string); `@MaxLength(14)` as defence-in-depth before regex
- `MfaVerifyDto` — 6-digit TOTP code; `@MaxLength(6)` + `@Matches(/^\d{6}$/)`
- `MfaDisableDto` — 6-digit TOTP code; `@MaxLength(6)` + `@Matches(/^\d{6}$/)`; JSDoc explains why recovery codes are not accepted

**Controllers** (`src/server/controllers/mfa.controller.ts`)

- `POST /mfa/setup` — initiates TOTP setup; returns secret, QR URI, and plain recovery codes (shown once); idempotent within 10-minute window; dashboard users only
- `POST /mfa/verify-enable` — submits the first TOTP code to permanently activate MFA; returns 204 No Content
- `POST /mfa/challenge` — public endpoint (protected only by temp token); exchanges temp token + TOTP or recovery code for full auth tokens; returns cookie or bearer response for dashboard, plain JSON for platform
- `POST /mfa/disable` — disables MFA for dashboard or platform users; derived `context` from `user.type` JWT claim; returns 204 No Content

**Redis additions** (`src/server/redis/auth-redis.service.ts`)

- `setIfAbsent(key, value, ttl)` — atomic `SET NX EX`; returns `true` if the key was newly created, `false` if it already existed; used for idempotent setup key reservation
- `invalidateUserSessions(userId)` — Lua script that reads all members of `sess:{userId}`, deletes each session key (including grace pointers tracked in the SET), and removes the SET itself in a single round-trip

**Module integration** (`src/server/bymax-auth.module.ts`)

- `controllers.mfa: true` option conditionally registers `MfaController`; startup validation throws if `controllers.mfa: true` is set without the `mfa` configuration group

---

#### Phase 4 — Sessions & Password Reset

**Services** (`src/server/services/`)

- `SessionService` — full session lifecycle management: `createSession` records device/IP metadata and enforces concurrent session limit via FIFO eviction; `listSessions` returns sorted `SessionInfo[]` with `isCurrent` marked via timing-safe comparison; `revokeSession` atomically verifies ownership (SISMEMBER) before deletion; `revokeAllExceptCurrent` preserves the caller's session while revoking all others; `rotateSession` atomically renames session detail key on token rotation, preserving `createdAt`; device parsing is regex-only (no external libraries); two Lua scripts (`REVOKE_SESSION_LUA`, `ROTATE_SESSION_DETAIL_LUA`) prevent TOCTOU races
- `PasswordResetService` — dual-flow password reset supporting `token` and `otp` modes (configured via `passwordReset.method`); `initiateReset` always returns success (anti-enumeration); `resetPassword` validates mutual exclusivity of proof fields and delegates to `resetWithToken`, `resetWithOtp`, or `resetWithVerifiedToken`; `verifyOtp` exchanges a validated OTP for a 5-minute `verifiedToken`; `resendOtp` subject to atomic 60-second cooldown via Redis NX key; all tokens consumed atomically via `getdel()` (single-use); `applyPasswordReset` hashes the new password and invalidates all sessions via Lua script; `initiateReset` and `resendOtp` apply a 300ms timing floor to prevent email-existence probing

**Controllers** (`src/server/controllers/`)

- `SessionController` — 3 endpoints: `GET /sessions` (list active sessions), `DELETE /sessions/all` (revoke all except current), `DELETE /sessions/:id` (revoke single session by 64-char hash); all require `JwtAuthGuard` + `UserStatusGuard`; current session identified by extracting refresh token via `TokenDeliveryService`
- `PasswordResetController` — 4 endpoints: `POST /password/forgot-password`, `POST /password/reset-password`, `POST /password/verify-otp`, `POST /password/resend-otp`; all `@Public()`; all return 200/204 regardless of email existence; per-endpoint throttle configs

**DTOs** (`src/server/dto/`)

- `ForgotPasswordDto` — `email` (normalized lowercase) + `tenantId`
- `ResetPasswordDto` — `email`, `newPassword` (8–128 chars), exactly one of `token` / `otp` / `verifiedToken`, `tenantId`
- `VerifyOtpDto` — `email`, `otp` (4–8 chars), `tenantId`
- `ResendOtpDto` — `email` + `tenantId`

**Configuration** (`BymaxAuthModuleOptions`)

- `sessions.enabled`, `sessions.defaultMaxSessions` (default 5), `sessions.maxSessionsResolver`, `sessions.evictionStrategy` (`'fifo'`)
- `passwordReset.method` (`'token'` | `'otp'`, default `'token'`), `passwordReset.tokenTtlSeconds` (default 3600), `passwordReset.otpTtlSeconds` (default 600), `passwordReset.otpLength` (default 6)

**Module integration** (`src/server/bymax-auth.module.ts`)

- `controllers.sessions: true` opt-in gate with startup cross-validation: throws if `sessions.enabled` is not `true` in the factory return value
- `controllers.passwordReset` opt-out gate (enabled by default); `PasswordResetService` only registered when controller is active
- `SessionService` always registered unconditionally — `AuthService.login()` and `AuthService.refresh()` call session methods regardless of whether the sessions controller is exposed

**Phase 4 barrel export** — adds `SessionService`, `PasswordResetService`, `ForgotPasswordDto`, `ResetPasswordDto`, `VerifyOtpDto`, `ResendOtpDto`, and `ActiveSessionInfo` type

---

#### Phase 5 — Platform Authentication, OAuth & Invitations

**Services**

- `PlatformAuthService` (`src/server/services/`) — operator/super-admin authentication layer backed by `IPlatformUserRepository`; `login` validates credentials, applies brute-force protection (HMAC-SHA-256 identifier, no PII in Redis), and returns `PlatformAuthResult` or `MfaChallengeResult`; `logout` blacklists JTI and deletes primary + grace session keys; `refresh` delegates to `TokenManagerService.reissuePlatformTokens()`; `getMe` returns `SafeAuthPlatformUser` (no credential fields); `revokeAllPlatformSessions` atomically deletes all session keys via `invalidateUserSessions()` Lua script; platform sessions are always bearer-mode (never cookies)
- `OAuthService` (`src/server/oauth/`) — provider-agnostic Authorization Code flow; `initiateOAuth` validates provider name format, generates 64-char hex CSRF state nonce stored under `os:{sha256(state)}` (10-min TTL), and redirects to provider authorize URL; `handleCallback` atomically consumes state via `getdel()`, exchanges authorization code for access token, fetches normalized profile, calls required `hooks.onOAuthLogin` for account resolution (`'create'` / `'link'` / `'reject'`), and issues dashboard tokens; creates session if `sessions.enabled: true`; currently supports Google OAuth 2.0
- `InvitationService` (`src/server/services/`) — `invite` validates the target role against the inviter's own role via `hasRole()` (cannot invite higher), stores `StoredInvitation` JSON under `inv:{sha256(token)}`, and emails the raw token; `acceptInvitation` atomically consumes the token via `getdel()`, re-validates role against the hierarchy (prevents Redis tampering), verifies email uniqueness, hashes password, creates the user with `emailVerified: true`, issues dashboard tokens, creates session if enabled, and fires `hooks.afterInvitationAccepted`

**Guards** (`src/server/guards/`)

- `JwtPlatformGuard` — validates HS256-signed JWTs for platform routes; reads token exclusively from Authorization Bearer header; enforces `type: 'platform'` claim; throws `PLATFORM_AUTH_REQUIRED` (not `TOKEN_INVALID`) when a dashboard token is submitted, enabling precise cross-context error detection; algorithm pinned from `options.jwt.algorithm`; checks `rv:{jti}` revocation blacklist; respects `@Public()`
- `PlatformRolesGuard` — enforces role-based access on platform routes via `@PlatformRoles()` metadata; requires fully denormalized `roles.platformHierarchy`; denies access by default when hierarchy is missing

**Decorators** (`src/server/decorators/`)

- `@PlatformRoles(...roles)` — metadata decorator under `PLATFORM_ROLES_KEY` symbol; declares required platform role(s) for a route handler

**Controllers**

- `PlatformAuthController` (`src/server/controllers/`) — 6 endpoints: `POST /platform/login`, `POST /platform/mfa/challenge`, `GET /platform/me`, `POST /platform/logout`, `POST /platform/refresh`, `DELETE /platform/sessions`; all authenticated routes use `JwtPlatformGuard`; `mfa/challenge` cross-validates token context and throws `PLATFORM_AUTH_REQUIRED` on dashboard-context token submission
- `OAuthController` (`src/server/oauth/`) — 2 endpoints: `GET /oauth/:provider` (initiate, 302 redirect) and `GET /oauth/:provider/callback` (handle, issues auth tokens); both `@Public()` + `@SkipMfa()`; per-endpoint throttle configs
- `InvitationController` (`src/server/controllers/`) — 2 endpoints: `POST /invitations` (authenticated, `tenantId` extracted from JWT never from body) and `POST /invitations/accept` (public, returns 201 with auth response)

**DTOs** (`src/server/dto/`)

- `PlatformLoginDto` — `email` (normalized lowercase) + `password` (12–128 chars)
- `CreateInvitationDto` — `email`, `role`, optional `tenantName` (max 128 chars)
- `AcceptInvitationDto` — `token` (exactly 64 hex chars), `name` (2–100 chars), `password` (8–128 chars)
- `OAuthInitiateQueryDto` — `tenantId` (1–128 chars)
- `OAuthCallbackQueryDto` — `code` (32–2048 chars), `state` (max 128 chars)

**OAuth module** (`src/server/oauth/`)

- `OAuthModule` — exposes `getOAuthProviders()` and `getOAuthControllers()` static methods for inline inclusion in `BymaxAuthModule` providers/controllers arrays, avoiding sub-module circular dependency; `buildOAuthPlugins()` factory constructs registered provider plugins from `ResolvedOptions`
- `OAUTH_PLUGINS` — Symbol injection token for the `OAuthProviderPlugin[]` array; internal to the library (not exported in public API)

**Configuration** (`BymaxAuthModuleOptions`)

- `platform.enabled` (default `false`); requires `roles.platformHierarchy`
- `oauth.google` — `clientId`, `clientSecret`, `callbackUrl` (required), `scope` (optional, default `['openid', 'email', 'profile']`)
- `invitations.enabled` (default `false`), `invitations.tokenTtlSeconds` (default 172800 — 48 hours)
- `roles.platformHierarchy` — required when `platform.enabled: true`

**Module integration** (`src/server/bymax-auth.module.ts`)

- `controllers.platform: true` opt-in gate with three startup cross-validations: requires `platform.enabled: true`, the `mfa` config group, and `BYMAX_AUTH_PLATFORM_USER_REPOSITORY` in `extraProviders`
- `controllers.oauth: true` opt-in gate with startup cross-validation: requires `oauth` config group; `OAUTH_PLUGINS` built lazily via factory provider after `BYMAX_AUTH_OPTIONS` resolves
- `controllers.invitations: true` opt-in gate with startup cross-validation: requires `invitations.enabled: true`
- `OAuthService` exported individually (not `OAUTH_PLUGINS` — internal token not part of the public integration surface)

**Phase 5 barrel export** — adds `PlatformAuthService`, `OAuthService`, `InvitationService`, `JwtPlatformGuard`, `PlatformRolesGuard`, `PlatformRoles`, `PLATFORM_ROLES_KEY`, `PlatformLoginDto`, `CreateInvitationDto`, `AcceptInvitationDto`, `SafeAuthPlatformUser`, `IPlatformUserRepository`, `OAuthProfile`, `OAuthProviderPlugin`

---

#### Phase 6 — Integration, Polish, and Publication (NEST-122 to NEST-151)

**Additional guards** (3)

- `WsJwtGuard` — WebSocket dashboard JWT guard (header-only, soft peer-dep on `@nestjs/websockets`, runtime check via dynamic import)
- `SelfOrAdminGuard` — self-access or admin override with strict SHA-256 session-hash validation; documents multi-tenant ownership limitation
- `OptionalAuthGuard` — extends `JwtAuthGuard`, allows unauthenticated access while validating tokens when present

**E2E test suite** (`test/e2e/`)

- Full auth flow (bearer + cookie modes)
- MFA flow (setup, verify, challenge with TOTP and recovery codes)
- Sessions flow (3-device login, list, revoke single, revoke all-except-current)
- Password reset flow (token method + OTP method)
- Invitations flow (admin creates, invitee accepts, login)
- OAuth flow (mocked Google plugin, create/link actions, CSRF state)
- FIFO session eviction (sessions.defaultMaxSessions exceeded → oldest evicted)
- Refresh concurrency (Promise.all on /refresh, grace window served distinct rotated tokens, original invalidated after grace expiry)
- Security scenarios (brute-force lockout, blacklist, missing jti, MFA cross-context token rejection, OTP cooldown)

**Security audits**

- Password & crypto audit — scrypt parameters, AES-256-GCM, recovery code hashing, opaque refresh tokens, `crypto.timingSafeEqual` (PASS)
- Token & session audit — refresh rotation grace window, blacklist, HttpOnly+SameSite cookies, algorithm pinning HS256, SHA-256 Redis keys (PASS)
- Anti-enumeration & brute-force audit — per-tenant identifier (fixed prefix-collision in identifier separator), rate limiting on 15 sensitive endpoints, generic error responses, PII masking, TOTP anti-replay, OTP attempt limit, hook header sanitization

**Documentation**

- README.md — install, configuration, IUserRepository + IEmailProvider reference implementations with XSS warning, endpoints table, guards/decorators table, security checklist, throttler version note
- JSDoc completion across all public services, guards, and decorators

**Test infrastructure**

- Jest E2E config (`jest.e2e.config.ts`)
- ioredis-mock + supertest test harness
- Shared bootstrap helper (`test/e2e/setup.ts`) with mock repositories, email capture, and in-memory Redis

---

### Fixed

#### Phase 6 — Bug fixes

- `auth.service.ts` brute-force identifier separator: added explicit `:` between tenantId and email to prevent prefix-collision (e.g., tenant `'abc'` + email `'x@y.com'` no longer collides with tenant `'abcx'` + email `'@y.com'`)
- `self-or-admin.guard.ts` (during initial implementation): replaced `ForbiddenException` wrapping `AuthException` with direct `AuthException` throw for correct error response shape
- `ws-jwt.guard.ts` (during initial implementation): replaced `require.resolve` with dynamic `await import()` for ESM compatibility

---

### Security

- **Grace pointer survivorship fix** — `rotateFromPrimary` and `rotateFromGrace` now add grace pointer keys (`rp:{hash}`) to the `sess:{userId}` Redis SET so that `invalidateUserSessions` (called on MFA enable/disable) deletes them atomically, preventing stale refresh tokens from surviving MFA state changes
- **Brute-force counter namespacing** — MFA challenge and disable endpoints use HMAC identifiers prefixed with `challenge:` and `disable:` respectively, preventing a pre-auth attacker from exhausting the disable counter via the public challenge endpoint
- **`verifyAndEnable` re-entry guard** — added `MFA_ALREADY_ENABLED` check at entry so that a stale Redis setup key from a previous attempt cannot overwrite an active MFA secret and recovery codes
- **`disable()` context-awareness** — the disable flow now accepts a `context` parameter (`'dashboard'` | `'platform'`) and dispatches to the correct repository, preventing platform admins from receiving `TOKEN_INVALID` when attempting to disable MFA
- **HMAC keying for composite Redis keys** — all `sha256(tenantId + email)` call sites replaced with `hmacSha256(..., jwt.secret)` to prevent rainbow-table reversal of email addresses stored as Redis key segments
- **Atomic resend cooldown** — GET+SET TOCTOU race in `resendVerificationEmail` replaced with atomic `SET NX EX` (`setnx`) preventing duplicate OTP sends under concurrent requests
- **Immutable DTO merging** — `Object.assign(dto, hookResult.modifiedData)` replaced with `dto = { ...dto, ...modifiedData }` preventing mutation of the class-validator–validated DTO and bypassing decorator constraints
- **`secureCookies` resolved at startup** — `process.env.NODE_ENV === 'production'` check moved from per-request code inside `TokenDeliveryService` to `resolveOptions()`, eliminating an environment-variable read inside library service methods
- **Algorithm pinning from options** — `JwtAuthGuard` now reads `algorithms: [this.options.jwt.algorithm]` instead of hardcoding `['HS256']`, ensuring the algorithm is validated once at startup and consistent across the full JWT lifecycle
- **Atomic OTP attempt increment** — `incrementAttempts` now uses a single Lua `EVAL` (GET+SET with preserved TTL) instead of separate `TTL` + `SET EX` calls, eliminating a race window between reads and writes
- **OTP key deleted on max-attempt exhaustion** — `verify()` now calls `redis.del(key)` when `attempts >= MAX_ATTEMPTS` before throwing `OTP_MAX_ATTEMPTS`, preventing further probing after lockout
- **`refreshCookiePath` validation is now a hard error** — mismatched `routePrefix` without explicit `refreshCookiePath` previously logged a warning; now throws at startup to prevent misconfigured cookie paths reaching production
- **`validateRefreshGraceWindowSeconds`** — startup validation added: throws if `refreshGraceWindowSeconds >= refreshExpiresInDays * 86400` to prevent a grace window larger than the token's lifetime
- **Anti-enumeration timing normalization** — `initiateReset` and `resendOtp` apply a 300ms minimum floor via `sleep()` so response time cannot reveal whether an email is registered
- **Single-use token enforcement** — password-reset tokens, OTP `verifiedToken`, OAuth CSRF state, and invitation tokens all consumed atomically via `redis.getdel()`, preventing concurrent redemption races
- **Session ownership verification** — `revokeSession` performs an SISMEMBER check before deletion; throws `SESSION_NOT_FOUND` for sessions not owned by the requesting user, preventing cross-user revocation
- **OAuth CSRF protection** — state nonce is 64 hex chars (256 bits), stored under `os:{sha256(state)}` and consumed in a single atomic `getdel()` call; provider format validated before the state is touched to prevent probe-and-consume attacks
- **Platform token type isolation** — `JwtPlatformGuard` throws `PLATFORM_AUTH_REQUIRED` (not the generic `TOKEN_INVALID`) when a dashboard-context token is submitted to a platform route, enabling clients to distinguish wrong-context from expired/invalid token errors
- **Tenant spoofing prevention** — `InvitationController` extracts `tenantId` exclusively from the authenticated JWT payload; body field is absent from `CreateInvitationDto`, making tenant injection structurally impossible
- **Invitation role re-validation on acceptance** — `acceptInvitation` re-validates the stored role against the live `roles.hierarchy` after consuming the token, preventing privilege escalation via Redis tampering between invite creation and acceptance
- **Platform brute-force HMAC identifiers** — `PlatformAuthService` uses `hmacSha256(email, jwt.secret)` as the brute-force counter key, consistent with dashboard pattern; no PII stored in Redis key segments

---

### Tests

- 561 tests across 34 co-located spec files through Phase 3; Phase 4 and Phase 5 add spec files for `session.service`, `password-reset.service`, `platform-auth.service`, `oauth.service`, `invitation.service`, `jwt-platform.guard`, and `platform-roles.guard`
- **100% coverage** on all metrics (Statements, Branches, Functions, Lines) across every source file
- Per-directory coverage thresholds enforced: 95% for `crypto/` and `guards/`, 80% global
- Every `it()` block has an English comment explaining the branch under test
- All spec files have a file-level JSDoc docblock describing strategy, mocks, and special setup
- Phase 3 integration smoke test (`mfa-integration.spec.ts`) validates: full setup→enable→challenge flow, idempotency, recovery codes, anti-replay, brute-force lockout, counter namespacing, platform context, session invalidation, disable TOTP-only enforcement, and `@SkipMfa()` guard bypass
- Phase 4 session tests cover: `createSession` FIFO eviction, `listSessions` `isCurrent` marking, `revokeSession` ownership check, `revokeAllExceptCurrent` current-session preservation, `rotateSession` atomic rename, and stale member cleanup
- Phase 4 password-reset tests cover: both `token` and `otp` flows, mutual exclusivity validation, `verifiedToken` exchange, resend cooldown, anti-enumeration (no error on unknown email), and session invalidation on reset
- Phase 5 tests cover: platform login with MFA path and brute-force lockout, `JwtPlatformGuard` cross-context rejection, `PlatformRolesGuard` hierarchy enforcement, OAuth CSRF state lifecycle, `onOAuthLogin` hook resolution strategies, and invitation role-authorization + acceptance single-use enforcement

[Unreleased]: https://github.com/bymaxone/nest-auth/compare/v1.13.0...HEAD
[1.13.0]: https://github.com/bymaxone/nest-auth/compare/v1.12.1...v1.13.0
[1.12.1]: https://github.com/bymaxone/nest-auth/compare/v1.12.0...v1.12.1
[1.12.0]: https://github.com/bymaxone/nest-auth/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/bymaxone/nest-auth/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/bymaxone/nest-auth/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/bymaxone/nest-auth/compare/v1.8.4...v1.9.0
[1.8.4]: https://github.com/bymaxone/nest-auth/compare/v1.8.3...v1.8.4
[1.8.3]: https://github.com/bymaxone/nest-auth/compare/v1.8.2...v1.8.3
[1.8.2]: https://github.com/bymaxone/nest-auth/compare/v1.8.1...v1.8.2
[1.8.1]: https://github.com/bymaxone/nest-auth/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/bymaxone/nest-auth/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/bymaxone/nest-auth/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/bymaxone/nest-auth/compare/v1.5.24...v1.6.0
[1.5.24]: https://github.com/bymaxone/nest-auth/compare/v1.5.23...v1.5.24
[1.5.23]: https://github.com/bymaxone/nest-auth/compare/v1.5.22...v1.5.23
[1.5.22]: https://github.com/bymaxone/nest-auth/compare/v1.5.21...v1.5.22
[1.5.21]: https://github.com/bymaxone/nest-auth/compare/v1.5.20...v1.5.21
[1.5.20]: https://github.com/bymaxone/nest-auth/compare/v1.5.19...v1.5.20
[1.5.19]: https://github.com/bymaxone/nest-auth/compare/v1.5.18...v1.5.19
[1.5.18]: https://github.com/bymaxone/nest-auth/compare/v1.5.17...v1.5.18
[1.5.17]: https://github.com/bymaxone/nest-auth/compare/v1.5.16...v1.5.17
[1.5.16]: https://github.com/bymaxone/nest-auth/compare/v1.5.15...v1.5.16
[1.5.15]: https://github.com/bymaxone/nest-auth/compare/v1.5.14...v1.5.15
[1.5.14]: https://github.com/bymaxone/nest-auth/compare/v1.5.13...v1.5.14
[1.5.13]: https://github.com/bymaxone/nest-auth/compare/v1.5.12...v1.5.13
[1.5.12]: https://github.com/bymaxone/nest-auth/compare/v1.5.11...v1.5.12
[1.5.11]: https://github.com/bymaxone/nest-auth/compare/v1.5.10...v1.5.11
[1.5.10]: https://github.com/bymaxone/nest-auth/compare/v1.5.9...v1.5.10
[1.5.9]: https://github.com/bymaxone/nest-auth/compare/v1.5.8...v1.5.9
[1.5.8]: https://github.com/bymaxone/nest-auth/compare/v1.5.7...v1.5.8
[1.5.7]: https://github.com/bymaxone/nest-auth/compare/v1.5.6...v1.5.7
[1.5.6]: https://github.com/bymaxone/nest-auth/compare/v1.5.5...v1.5.6
[1.5.5]: https://github.com/bymaxone/nest-auth/compare/v1.5.4...v1.5.5
[1.5.4]: https://github.com/bymaxone/nest-auth/compare/v1.5.3...v1.5.4
[1.5.3]: https://github.com/bymaxone/nest-auth/compare/v1.5.2...v1.5.3
[1.5.2]: https://github.com/bymaxone/nest-auth/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/bymaxone/nest-auth/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/bymaxone/nest-auth/compare/v1.4.22...v1.5.0
[1.4.22]: https://github.com/bymaxone/nest-auth/compare/v1.4.21...v1.4.22
[1.4.21]: https://github.com/bymaxone/nest-auth/compare/v1.4.20...v1.4.21
[1.4.20]: https://github.com/bymaxone/nest-auth/compare/v1.4.19...v1.4.20
[1.4.19]: https://github.com/bymaxone/nest-auth/compare/v1.4.18...v1.4.19
[1.4.18]: https://github.com/bymaxone/nest-auth/compare/v1.4.17...v1.4.18
[1.4.17]: https://github.com/bymaxone/nest-auth/compare/v1.4.16...v1.4.17
[1.4.16]: https://github.com/bymaxone/nest-auth/compare/v1.4.15...v1.4.16
[1.4.15]: https://github.com/bymaxone/nest-auth/compare/v1.4.14...v1.4.15
[1.4.14]: https://github.com/bymaxone/nest-auth/compare/v1.4.13...v1.4.14
[1.4.13]: https://github.com/bymaxone/nest-auth/compare/v1.4.12...v1.4.13
[1.4.12]: https://github.com/bymaxone/nest-auth/compare/v1.4.11...v1.4.12
[1.4.11]: https://github.com/bymaxone/nest-auth/compare/v1.4.10...v1.4.11
[1.4.10]: https://github.com/bymaxone/nest-auth/compare/v1.4.9...v1.4.10
[1.4.9]: https://github.com/bymaxone/nest-auth/compare/v1.4.8...v1.4.9
[1.4.8]: https://github.com/bymaxone/nest-auth/compare/v1.4.6...v1.4.8
[1.4.6]: https://github.com/bymaxone/nest-auth/compare/v1.4.5...v1.4.6
[1.4.5]: https://github.com/bymaxone/nest-auth/compare/v1.4.4...v1.4.5
[1.4.4]: https://github.com/bymaxone/nest-auth/compare/v1.4.3...v1.4.4
[1.4.3]: https://github.com/bymaxone/nest-auth/compare/v1.4.2...v1.4.3
[1.4.2]: https://github.com/bymaxone/nest-auth/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/bymaxone/nest-auth/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/bymaxone/nest-auth/compare/v1.3.2...v1.4.0
[1.3.2]: https://github.com/bymaxone/nest-auth/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/bymaxone/nest-auth/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/bymaxone/nest-auth/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/bymaxone/nest-auth/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/bymaxone/nest-auth/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/bymaxone/nest-auth/compare/v1.0.11...v1.1.0
[1.0.11]: https://github.com/bymaxone/nest-auth/compare/v1.0.10...v1.0.11
[1.0.10]: https://github.com/bymaxone/nest-auth/compare/v1.0.9...v1.0.10
[1.0.9]: https://github.com/bymaxone/nest-auth/compare/v1.0.8...v1.0.9
[1.0.8]: https://github.com/bymaxone/nest-auth/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/bymaxone/nest-auth/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/bymaxone/nest-auth/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/bymaxone/nest-auth/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/bymaxone/nest-auth/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/bymaxone/nest-auth/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/bymaxone/nest-auth/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/bymaxone/nest-auth/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/bymaxone/nest-auth/releases/tag/v1.0.0
