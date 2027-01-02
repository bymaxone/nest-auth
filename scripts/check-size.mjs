#!/usr/bin/env node
// Bundle-size gate. It measures two things against budgets, and also runs two build checks (see
// `treeShakingProblems()` and `errorClassProblems()`). It exits 1 when a budget is exceeded or a check
// fails. What it measures:
//
//   1. THE CONSUMER SURFACES, which are the budgets that count. What a frontend ships is not the
//      published entry file: it is what its bundler keeps of it after tree-shaking and
//      minification. Each surface below is a minimal import of the published `dist/` entry, bundled
//      and minified the way a consumer's build does, then brotli-compressed.
//   2. THE ENTRY FILES, a secondary bound: every published subpath's ESM entry, raw and brotli, so
//      growth that no surface imports yet cannot accumulate unnoticed.
//
// The bundler is esbuild, a direct devDependency pinned to the exact version `tsup` resolves, so the
// lockfile holds one. It already produces the bytes being measured, so measuring with it adds no
// trust that building did not already require. Besides esbuild, the script imports only Node's own
// modules.
// `node:zlib`'s brotli matches what npm/CDN compression produces on the wire.

import { readFileSync, statSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { build } from 'esbuild'
import { brotliCompressSync, constants } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// Budgets are in bytes (KiB units, `n * 1024`, matching the table's ÷1024
// display) of brotli output: the published entry `.mjs` for `BUDGETS`, and a minified, tree-shaken
// minimal import for `SURFACES`, which is what a consumer's bundler/CDN ships. Brotli, not gzip, to
// match real wire compression.
//
// Bymax bundle-size convention (canonical: Obsidian → 03 - Resources/NestJS/
// Bymax-Conventions.md → "Bundle-size budgets"):
//   1. The .mjs ships UNMINIFIED with JSDoc (tsup `minify: false`) on purpose —
//      readable stack traces inside a consumer's node_modules outweigh a few KB
//      on a backend lib that never reaches a browser. We do NOT minify just to
//      satisfy a budget.
//   2. The budget is CALIBRATED to the real built artifact + MODEST headroom
//      (~20-25%; a few percent for the entry-file lines, see BUDGETS IN FORCE): tight enough to catch accidental bloat (e.g. a dep leaking in),
//      loose enough that a normal feature commit passes. Avoid >2× headroom — it
//      silently lets bloat through. When real growth is legitimate, raise it and
//      say why here; when the artifact shrinks, tighten it.
//
// Calibration snapshot (point-in-time, 2026-05-30 against dist/) — indicative
// only; this comment is NOT the source of truth and goes stale as the code
// changes. For the LIVE measured sizes vs. these budgets, run `pnpm build &&
// pnpm size` and read the Brotli column. Re-derive headroom from that output
// before changing any budget below.
//   server 100.84 KiB → 108 KiB  (~7% headroom; large module, active dev)
//     Raised from 68 KiB when the first security-audit work landed (the single-use
//     WebSocket ticket and JWT verification across a secret rotation), then from 72 KiB
//     when the blind-audit fixes did. That second round is: the MFA encryption-key
//     rotation, the atomic OTP verify/store scripts, the grace-pointer successor probe,
//     the trusted-origin and no-store layers, plane-namespaced MFA keys, and the tenant
//     resolver reaching every tenant-scoped flow. Every one of those is a shipped control
//     with a test behind it, which is the distinction this budget exists to force someone
//     to make — growth for features, not drift.
//     Raised again from 76 KiB for the two ASVS Level 1 gaps the capability audit found:
//     the authenticated password-change flow, and `CommonPasswordChecker` becoming the
//     default screen. Most of the delta is that checker's word list — about 2.5 KiB — and
//     it is the one kind of growth worth taking without argument: NIST SP 800-63B §3.1.1.2
//     says a verifier SHALL screen against a blocklist, the previous default approved
//     everything, and this bundle runs on a server rather than being shipped to a browser.
//     Raised again from 82 KiB for the third audit round: the failure-side hooks
//     (`onLoginFailed`/`onLockout`/`onRefreshTokenReuseDetected`), the invitation-revoke
//     flow with its invitee index, and the administrative lockout clear. Three capabilities
//     the audits found missing rather than three refactors — the same test this budget
//     exists to apply.
//     Raised again from 86 KiB for the address-change flow: a service, a controller, two DTOs
//     and their config. It is the last of the four feature-scale gaps the capability audit
//     found that is worth taking — the address is the account's recovery credential, and until
//     now the library could mint one and never move it, so a user whose address died was
//     locked out permanently.
//     Raised again from 92 KiB for the fifth audit round, which is entirely controls rather
//     than capabilities: the serialized MFA transition point (every MFA state change is now
//     one locked read-modify-write, closing the resurrected-recovery-code, rolled-back-
//     regenerate and reverted-disable races), the atomic grace-recovery write, the invitation
//     supersede gated on rank and claimed atomically, the account-backed WebSocket-ticket
//     snapshot, `logSafe` plus a charset constraint against log-record forgery, `tenantScoped`
//     binding every lookup to the tenant that was asked for, and the relative-`Location`
//     redirect helper. Each carries a red-checked test; none adds a feature. That is the
//     distinction this budget exists to force, and it is the answer it was built to accept.
//     Raised again from 100 KiB for the third audit round's remaining work: `password.minLength`
//     with its service-layer screen, the cookie-prefix contract validated at boot, the explicit
//     `environment` option replacing six `NODE_ENV` reads, the OAuth state's provider binding,
//     and `MfaService.resetMfa`. Measured 97.63 → 100.84 KiB, so +3.21 KiB against 2.37 KiB of
//     headroom. Three of those five are shipped controls and two are capabilities the audit
//     found missing, which is the test this budget applies — but be clear about where the bytes
//     actually went: a large share is PROSE, not code. `tsup` builds with `minify: false`, so
//     every JSDoc block ships inside `index.mjs`, and this module's comments carry the reasoning
//     that makes its security decisions reviewable. That is worth paying for in a bundle that
//     runs on a server. It is also the obvious future lever if this budget gets tight again:
//     consumers read the `.d.ts`, never the comments in the `.mjs`, so stripping comments from
//     the JS output alone would give several KiB back without losing a word of documentation.
//     Raised to 115 KiB for the runtime OpenAPI contributor: a deployment building its document
//     with @bymax-one/nest-core now gets this library's operations described automatically —
//     which schemes exist, which operation requires which, and which are reachable
//     unauthenticated — derived from the resolved options, because the same build serves
//     different paths, transports and cookie names in every deployment. Measured 108.00 -> 108.21
//     KiB against 0 headroom, so ~6% back, matching this entry's historical band.
//     Worth recording because it contradicts the note above: for THIS subpath the prose lever did
//     not apply. Trimming ~4 KB of JSDoc out of the two new files changed the bundle by ZERO
//     bytes — measured, not assumed — because tsup does not carry those files' comments into the
//     output. The growth is the handler table and the derivation: code, not documentation.
//     Raised to 122 KiB for the tenant-scoping round: the session index and token epoch keyed on
//     the tenant-scoped subject, that subject made injective with a byte-length prefix, and the
//     seven `IUserRepository` mutators taking the tenant their reads already took. Measured
//     114.82 -> 115.27 KiB across the two changes, against 0.18 KiB of headroom — so the second
//     one failed the gate by 0.27 KiB. Both are shipped controls with red-checked tests behind
//     them, which is the distinction this budget exists to force, and 122 puts headroom back at
//     ~5.8%, inside this entry's historical band.
//     One correction to the entry above, because it left a wrong impression of the WHOLE bundle:
//     the prose lever emphatically DOES apply here. Measured on the built artifact, stripping
//     every block comment takes `dist/server/index.mjs` from 115.27 to 63.39 KiB brotli — 51.88
//     KiB, or 45% of the subpath, is JSDoc. The zero-byte result above was true of the two
//     OpenAPI files specifically, not of the module. Acting on that is a build-config decision
//     with a stack-trace tradeoff rather than something to do while unblocking a PR, so it is
//     tracked separately; recorded here so the next person reads a measurement instead of the
//     narrower claim.
//     129 KiB: the bundle measures 122.48 KiB, of which 0.60 KiB is the request-body schemas the
//     OpenAPI contributor offers (measured by removing that one block from the built bundle and
//     compressing both). They are data compiled into the bundle, so the comment-stripping lever
//     above does not touch them. The budget keeps about 5% headroom over the measured size.
//     Raised to 137 KiB for the scoped service API keys: an issue/revoke/rotate service, the guard
//     and its verifier, the last-used batcher, the bootstrap scope scan, three decorators, the
//     option group with its validation, and the audit hook. Measured 123.32 -> 129.23 KiB, so
//     +5.91 KiB, against a 129 KiB budget the build overran by 0.23 KiB; 137 puts headroom back at
//     about 6%, inside this entry's historical band. It is a capability the consumer's interim
//     guard cannot be deleted without, with red-checked tests behind it, which is the
//     distinction this budget exists to force.
//     161 KiB sits about 5% above the measured 154.09 KiB. The size includes the workspace
//     layer (its option group with validation, the membership access service with its Lua
//     scripts, the key builders, the guard and the lifecycle services) and workspace invitations
//     (their service and Redis store, the controller, three request DTOs with their schemas, the
//     page helper and the operation rows).
//     169 KiB sits about 5% above the measured 161.05 KiB, which also holds the OAuth acceptance of a
//     workspace invitation, the closed-registration gate, the workspace verifier option, the socket
//     guard, the live job check and the workspace name encoder.
//     169.5 KiB sits 0.03 KiB above the measured 169.47 KiB, which holds the compile-checked key
//     tables of `unset-options.ts` and the named refusals of `shape-checks.ts`. The headroom is
//     deliberate: the next growth is measured and set in the change that causes it.
//     170.59 KiB sits 0.03 KiB above the measured 170.56 KiB, which also holds the flag and documented-set
//     validators with their tables, the shape check of the hooks and the email provider with its name
//     tables, and the key tables of `oauth` and `roles`.
//     171.09 KiB sits 0.03 KiB above the measured 171.06 KiB, which also holds the type checks of the text
//     options, lists and groups (`text-options.ts`) and the single reading of the controller flags.
//     171.21 KiB sits 0.03 KiB above the measured 171.18 KiB, which also holds the best-effort write of the
//     email-verification code.
//     174.55 KiB sits 0.03 KiB above the measured 174.52 KiB, which also holds the log-event catalog and
//     its helper, the closed-set tally, the span seam, the interceptor that counts and traces the eight observed routes, the readiness probe, bounded and
//     recovering from a PING that never settles, the refusal and plane markers, and the call that marks
//     every way a verified MFA token's flow can end.
//     185.44 KiB (189,890 B; measured 189,864 B) holds what no decision waiting through a static or a derived promise on any
//     path needs, for the host caller too: the pin, the own-only reads of a descriptor, the refusals they need, and the handler
//     that hears the rejection of a promise the pin refused.
//     185.47 KiB (189,922 B) sits 30 B above the measured 189,892 B, which holds the same set. The limit follows the
//     brotli output and not the raw size: a change that removes source can still leave the compressed output larger.
//     185.76 KiB (190,215 B) sits 30 B above the measured 190,185 B, which holds the decoy of each contract of a
//     repository: the table of one value per reader, the cache of one decoy per contract, the loop that builds them when
//     the module loads, and the copy a miss makes of it. A miss copies a decoy so that it costs the work a found row
//     costs, which is the control this line pays for and which a test counts call by call.
//     182.43 KiB sits 0.03 KiB above the measured 182.40 KiB, which holds the boundary that ends a failed read of what
//     the host owns (the options, the records of a repository) in the library's own error, the guarded view of each
//     repository, the contract of every repository method that says which fields of an answer are read and as which
//     kind, the bounds of that copy (per container and in all), the record of the entity behind each copy, the tenant
//     check and the id checks of the workspace access, the secret named in every sign and verify, the single read of
//     the role hierarchies, of the permissions of the workspaces and of the lists of retired secrets and keys and of
//     scopes, the refusal of an id that names nothing or is absent, the shape checks of the platform hierarchy, the
//     release of a resend cooldown, the kind check of each hierarchy child, the reading of an option from the object or
//     its class and never from the root object, the options and the resolved tree that hold no prototype, and the
//     refusal of a blank tenant and of a lookalike of a built-in value as an id, and the reading of each field of a
//     repository's record from the record or its class, into a copy that holds no prototype., the own keys of every option object handed to the JWT
//     libraries, scrypt and the cookie methods, and the guard that refuses while the root object holds a planted key.
//     186.87 KiB (191,357 B) sits 30 B above the measured 191,327 B, which also holds the cheaper comparison of
//     the recorded built-ins, the revoke and acceptance paths that drop an invitee index only while it names the
//     invitation they act on, with their bounded retry, and the integer replies read from their string form.
//     186.96 KiB (191,447 B) sits 30 B above the measured 191,417 B, which also holds the startup refusal of a
//     Redis client with `keyPrefix`.
//     187.17 KiB (191,664 B) sits 30 B above the measured 191,634 B, which also holds the Lua key names under
//     `keyPrefix`, the string forms of integer replies, the one-step invitation scripts, the websocket ticket
//     checks at redeem and the current-session fallback of the listing.
//     187.35 KiB (191,847 B) sits 30 B above the measured 191,817 B, which also holds the refusal of a reply
//     or stored counter that is no integer and of a tenantless socket ticket before any other read.
//     187.58 KiB (192,081 B) sits 30 B above the measured 192,051 B, which also holds the verify script's
//     refusal of an unreadable attempt counter.
//     187.70 KiB (192,202 B) sits 30 B above the measured 192,172 B, which also holds the `auth.internal`
//     answer and the log line of a command Redis refuses.
//     188.48 KiB (193,007 B) sits 30 B above the measured 192,977 B, which also holds the host-hook fixes: the
//     judging of a workspace before an invitation signup creates the account, the platform `afterLogin`, and the
//     report of a change whose cache step failed.
//     188.94 KiB (193,473 B) sits 30 B above the measured 193,443 B, which also holds the announcement of
//     an OAuth invitation account after its session is issued.
//     189.28 KiB (193,823 B) sits 7 B above the measured 193,816 B, which also holds the ending of a
//     whole sign-in when one of its sessions ends.
//     190.68 KiB (195,253 B) sits 30 B above the measured 195,223 B, which also holds the
//     revocation-scripts module, the marker-first logout path and the logout of an exchanged token, all
//     shipped with tests.
//     190.76 KiB (195,342 B) sits 30 B above the measured 195,312 B, which also holds the outage-name
//     checks of the ioredis 6.1.0 maintenance errors.
//     190.91 KiB (195,496 B) sits 30 B above the measured 195,466 B, which also holds the captured copies of
//     the built-ins that the guarded call sites read.
//     191.24 KiB (195,834 B) sits 30 B above the measured 195,804 B, which also holds the tenant binding of
//     a redeemed WebSocket ticket.
//     195.86 KiB (200,560 B) sits 30 B above the measured 200,530 B, which also holds the native sign-in
//     by ID token: the token verifier, the provider key fetch and cache, the token route and its DTO,
//     and the hook context and module wiring.
//     195.92 KiB (200,618 B) sits 30 B above the measured 200,588 B, which also holds the refusal of a
//     link the default hooks do not choose: an account another identity holds, or one that never
//     verified its own address.
//     196.09 KiB (200,801 B) sits 30 B above the measured 200,771 B, which also holds both the native
//     sign-in by ID token and the tenant binding of a redeemed WebSocket ticket.
//     201,231 B sits 30 B above the measured 201,201 B, which also holds the server-issued nonce of the
//     native sign-in: its route, the DTO, the one-time store and the mode option.
//     202,796 B sits 30 B above the measured 202,766 B, which also holds the per-operation error
//     responses of the OpenAPI fragment, the `openapi.errorBodies` option and the rows of the
//     native sign-in routes.
//     204,911 B sits 30 B above the measured 204,881 B, which also holds the opt-in account
//     deletion: its service, controller and request body, the hooks it calls, its calls into the
//     services that own the code and enrolment records it drops, and the operation's error
//     responses in the OpenAPI fragment.
//     205,125 B sits 30 B above the measured 205,095 B.
//     205,691 B sits 30 B above the measured 205,661 B.
//     205,772 B sits 30 B above the measured 205,742 B.
//     206,003 B sits 30 B above the measured 205,973 B.
//     206,734 B sits 30 B above the measured 206,704 B.
//     206,780 B sits 30 B above the measured 206,750 B.
//     207,017 B sits 30 B above the measured 206,987 B.
//     207,054 B sits 30 B above the measured 207,024 B.
//     214,115 B sits 30 B above the measured 214,085 B, which also holds the opt-in display-name
//     route (`PATCH me`: service, controller, DTO, throttle and OpenAPI rows) and the one helper that
//     reads an account's language before each mail about it.
//   observability  the metrics contributor and the readiness indicator, which read the
//     tally, the closed sets and the probe from the server entry and so bundle none of them.
//   shared   2.35 KiB →  3 KiB  (~28% headroom)
//     Raised to 3.5 KiB: the subpath gained the two error codes that close the catalog gap
//     with rust-auth (`auth.token_missing`, `auth.internal`) and a linear slash trimmer that
//     replaced a regex CodeQL reports as a polynomial ReDoS. Both are small and both are
//     load-bearing; the budget was at ~28% headroom and is back to ~16%.
//     Raised to 4.25 KiB for the nine routes this library serves that `AUTH_ROUTES` did not name
//     — `ws-ticket`, `mfa/recovery-codes`, `password/change`, the four `platform/mfa/*` and both
//     OAuth routes — plus the two families they needed. Every one of them was a path a consumer
//     had to hardcode, and would have kept hardcoded through a rename; the map exists to make
//     that unnecessary. Measured 3.45 -> 3.84 KiB against 0.05 of headroom.
//     For THIS subpath the prose lever is real and worth stating rather than re-measuring later:
//     of the 3.84 KiB, comments are 2.09 and code is 1.75. `shared` ships to the browser through
//     `client`, `react` and `nextjs`, so that is documentation travelling to end users — the one
//     place in this package where stripping comments from the `.mjs` would buy more than half the
//     bundle back without losing a word a consumer reads (they read the `.d.ts`). Not done here
//     because it is a build change with its own blast radius, and this PR is a route fix.
//     Recorded so the next raise is argued against that number instead of discovering it again.
//     5 KiB sits about 4% above the measured 4.82 KiB. The size includes the nine workspace
//     error codes with their statuses, the route names of the workspace and workspace
//     invitation routes, each of which a client composes a URL from, and `fillRoute` with
//     `pathSegment`, the one way a caller-supplied value becomes a path segment, and
//     `trimSlashes`, the one slash trimmer.
//     5,186 B sits 30 B above the measured 5,156 B, which also holds the account deletion route
//     and the family it needed in `AUTH_ROUTES`.
//   client   2.64 KiB →  3.5 KiB (~33% headroom; fetch client may grow with auth flows)
//     Raised to 4.25 KiB: the 401 interceptor stopped deciding by path alone and now reads the
//     error code, because a path list cannot separate the two meanings a single JWT-guarded
//     route carries — an expired token and a wrong current password both 401 from
//     `password/change`. A consumer measured what the old behaviour cost: one refresh per typo,
//     ten typos inside a minute exhausting the refresh limiter, and the client reading that 429
//     as an expiry and discarding a session the server still honoured. The bytes are the
//     classification plus the bounded body read that keeps it from hanging the wrapper on a 401
//     whose body never terminates. Measured 3.40 → 3.62 KiB, so +0.22 against 0.10 of headroom.
//     A shipped control with a red-checked test behind it, which is the distinction this budget
//     exists to force. Back to ~17% headroom.
//     NOTE, since it is not obvious from the numbers: unlike `server` and `shared`, the client
//     bundle carries NO prose — tsup emits it without comments — so every byte here is code.
//   react    1.71 KiB →  2.5 KiB (~46% headroom; hooks surface may expand)
//   nextjs   8.16 KiB → 10 KiB  (~22% headroom)
//
// BUDGETS IN FORCE. The `SURFACES` lines are the budget that counts. A feature a frontend can leave
// unimported gets a line of its own when it lands instead of being added to `client auth surface`
// (createAuthClient) or `react auth surface` (AuthProvider, useSession). Those two lines protect a
// frontend that uses no workspace, so they sit close to the measured size. `createAuthClient` imports its own
// route groups and never the aggregate `AUTH_ROUTES`, because the aggregate keeps every route
// family, the 16 workspace routes among them, in a frontend that uses none.
// Every line of `BUDGETS` and `SURFACES` holds its measured size plus 28 to 30 B. The client, react
// and nextjs entry lines sit above the surface lines because each entry file holds the whole
// workspace surface (the workspace client, the provider and its hooks, the access reader and the
// landing hint), which a frontend that imports none of it never ships. The react workspace surface
// has a line of its own, and that provider carries the load abort, the account
// key, the unmount cleanup and the revalidation of the session before a broadcast reloads the list,
// each of which keeps another account's or a dead provider's state from being shown. The per-subpath
// notes above are point-in-time calibration records; the two arrays below hold the budgets.
// The client auth surface line includes what keeps
// the headers, body and signal of a `Request` input, labels only a string body or an absent one as
// JSON, and returns the 401 of a stream body instead of sending it again.
// The three react lines hold the measured brotli size plus about 30 bytes: the auth surface, the
// workspace surface and the entry file. The provider owns the abort of its revalidation request and
// the identity a revalidation answers for. A budget is a measured size plus headroom, so a
// change that crosses it states the new measurement here.
// The native sign-in surface (`createIdTokenClient`) has a line of its own, with its measurement. It is a
// line of its own because a web frontend never imports it: `createAuthClient` does not reach it, and its
// line measures the entry without it. The client entry file holds it as well; with
// the bearer client beside it, the entry has its own line, which holds both.
// The cookie-mode refresh is bounded by the request timeout (`createAuthFetch`), which the auth
// surface and the native sign-in surface both carry; their lines hold the measurements.
//
// WHY THE SURFACES CAN BE TRUSTED. A consumer's bundler can only drop what it can prove unused, and a
// top-level `__name(...)` call, which `keepNames` adds after every function, cannot be proven unused.
// tsup's swc plugin turns `keepNames` on whenever the tsconfig has `emitDecoratorMetadata`, so the
// shared, client, react and nextjs entries build with `tsconfig.build.web.json`, which does not.
// `treeShakingProblems()` below fails the run if any of them holds such a call, under the name
// `__name` or a numbered variant of it, because the surface lines alone have enough headroom to hide
// the loss.
// The server entry carries the owner fields of an API key (`level`, `tenantId`, `workspaceId` filters,
// the tenant-confined read and write surface, its owner read-back and cap, the guard's tenant check and the
// strict repository contract for the two columns), the shared refusal
// of a suspended or pending-deletion workspace to an active member, and the refusal of an unpaired
// surrogate (the request pipe's bounded walk, the helper and the three funnels beside it), the code
// delivery answers (`CodeDeliveryService`, the resend cooldown and the response schemas of the routes
// that mail a code) and the hidden `constructor` a
// code-first GraphQL application reads on the options, the filter's GraphQL and message-transport
// branches, the latter delegating to Nest's own filter, and the adaptations to NestJS 12, among them
// opening the wrapper its Express adapter puts around what a body parser or a middleware raises. It also carries the bounded shutdown flush of API
// key last-used times, which waits for the writes already started and gives up after five seconds,
// and the library's own `Throttle`, which keeps the optional throttler peer out of the entry.
// It also answers an exposed client error a middleware passed to `next` with the status the middleware
// chose and the text of that status, or 'Request refused' for a status Node has no name for
// (`answerClientRefusal` in the filter). It also carries the capabilities answer: the service that
// builds the frozen value, its controller with the conditional response, the OpenAPI schema and
// operation tables for the route, and the route constant. It also carries the pending address change:
// the per-account index beside the token (store, consume and drop as three Lua scripts over the `ecu`
// key), the read that never returns the token, its controller, throttle and OpenAPI rows. It also carries
// the API key lifecycle: the actor recorded with a change, the detached `onApiKeyLifecycle` events and
// the any-of scope check in the guard, the audit and the decorators. The cancel and resend of a pending
// change, with its lifecycle hook, are in as well. So is the account creation `provisionAccount` shares
// with the registration, and its provider token for the admin subpath. So are the external-limiter marker,
// the predicate and the startup check that refuses a declared limit no guard enforces It also carries the timer-bound check of the breach checker, the rate-limit identity and the key inspection it reads.
// The invitation role guard and the check of `invitations.requiredRole` are in the entry too.
// It also carries the per-application external-limiter provider (`AuthRateLimitExternalLimiter`, a class over
// the predicate above), the `rateLimit.writeExternalMarker` resolution and the startup refusal of applications
// that disagree about it (`recordMarkerMode`).
// It also carries the capability contributor for `@bymax-one/nest-core`: the rule table of sixteen names, the
// local contract constants and the build-time version, 616 B in all (no module entered the bundle).
// It also carries the startup warning for a marker nothing reads (`AUTH_RATE_LIMIT_MARKER_UNREAD`) and the
// core options key it looks for.
// It also carries the authentication event port: the closed vocabulary table (eighteen types and the
// reason set of each), the `events` option resolution and its validation, the provider cross-check shared
// with the API-key one, the guarded repository view and the best-effort recorder, 2,078 B in all. It also
// carries the sites that record into it: the settle helpers that attempt the writes of one action together and
// raise the first failure last, the login, logout, register, lockout, reuse and removal sites, and the awaited
// append of `events.mode: 'required'`, 1,871 B in all against the entry without them (no module entered the bundle).
// It also carries the platform plane's WebSocket ticket: the route, the plane tag on a ticket and the refusal of a
// ticket redeemed on the other plane, 726 B over the measured 239,363.
// It also carries the static references to `class-validator` and `class-transformer` that the validation pipe
// hands to Nest, which keeps Nest from starting an asynchronous import of either.
// It also carries the sites that record the remaining sign-ins and the registrations behind them: the MFA, OAuth,
// ID-token and invitation logins, the registration of an account those create, and the shared helper that stores
// them (`record-sign-in`, the one module that entered the bundle), 517 B over the measured 241,762.
// The workspace invitation signup records its registration and its login through that helper: 173 B over 242,279,
// two calls and the injected recorder, and no module that was not already in the bundle.
// It also carries the audit-trail export's window rule (`resolveWindow`) and the `reads()` check of the optional
// reads, 281 B over the measured 242,441.
// It also carries platform cookie delivery: the delivery resolution and its boot checks, the cookie helpers, the origin
// guard, the cookie interceptor and the cookie scheme descriptions of the OpenAPI document.
// It also carries the repository guard's reads of the platform user port's optional methods (`create`, `list`,
// `count`, `updateRole` and `updateStatusGuarded`).
// It also carries the four tenant error codes and the tenant vocabulary.
// It also carries `guardPlatformUserRepository` and the platform password preparer, which the platform administration
// of the admin subpath reads through the shared runtime.
// It also carries the workspace directory read: the contract entries of the four optional repository reads,
// the guard that copies a host's answer, the invitation index count and the export helper that lets the admin
// subpath inject the repository.
// It also carries the second-factor event records: `record-account-event`, the one module that entered the bundle,
// and its four call sites.
// The server line holds the measured entry plus 30 B of headroom. It includes the second session
// revocation after the row's removal, the invitation withdrawal of both deletion paths, the comments that
// state where that withdrawal runs, and the lockout verdict settled together with the count in both logins,
// the second-factor flows, the e-mail change, the password change and the re-authentication prompt. It also
// carries the Google sign-in options that take ID-token audiences without redirect credentials: the options
// check, the redirect-credentials helper and the capability read, and the refusal of a credential
// given as `undefined` or as a value that is not a string.
// The embedded package version can move the compressed size without changing the raw length.
const BUDGETS = [
  // 30 B above the measured 280,418 B, which holds the judgement of the inviter's and the revoker's current account, the tenant-usability check at each site that admits a tenant, the refresh seed and grace check, the `tenants.registry` member of the capabilities report, the tenant layer of the operation table's error responses, and also holds the first-password route with its service (the conditional write, the session sweep and the notice shared with the password change), the `hasPassword` account view, the e-mail change for an account with no password, the `auth.password_already_set` refusal, and the one reading of an empty stored hash as no password at the e-mail change, second-factor setup, workspace and deletion proofs, and holds the `sessions_revoked` rows (the row step `revokeEverySession` returns, `attemptInOrder`, `recordAfter` with its value path, and their call sites in the login, second-factor, password, deletion and session flows), the scheduled account deletion with its port check and the cancel route, the tenant gate with its enforce refusals, the registry-status check and the log of a refused tenant, the binding-outage rethrow with its log, the tenant registry gate with its cache, the probe route and the tenant options group, and the central OAuth callback: its options, the handoff store and its redemption, and the flow that delivers a finished callback, with the handoff path the host writes and the boot rules on the mount and on an empty segment in a callbackUrl, and the workspace status transitions of `WorkspaceAdminService` (suspend, reactivate, restore) with the `auth.workspace_status_conflict` refusal, and the doc comments that state what a restore leaves behind, and the workspace refusals declared in the `deleteAccount` row of the operation table, and the refusal of a redirect address that starts with two slashes, with the callback run inside the flow, and the cache overwrite that the administrative tenant writes call (the gate's `remember` and the cache's `remember`), with the version-checked write of the id entry and the deletion-due report of the gate with its second read of the row from the registry, and the second-factor proof for a scheduled deletion with its read inside the lock, and the account-event rows at the password, e-mail change and verification sites with `recordAfter`, and the order of a scheduled deletion that names workspaces: the second read of the owned workspaces after the hook, the withdrawal of the date when an entry fails, and the cancel route's blocked-status rows in the operation table, and the tenant gate's question at the OAuth callbacks and the handoff, with the origin a registry admits, and the tenant check at the guards, the token verifier, the WebSocket ticket redeem and the service-key guard, with the registry host lookup and the single log of a gate outage, and the internal hooks reference with its boot refusal of a hooks provider a singleton cannot hold and its refusal of a read made while the providers are still being built and the hooks are not ready, read by the services and the service-key guard, and provided by the OAuth provider array as well, and the address mask that shows no group written after `::`, and the tenant gate's question at the record-bound routes (refresh, second-factor challenge, invitation accept, e-mail change confirm, and workspace invitation preview, accept and accept-signup).
  { name: 'server  (NestJS module)', path: 'dist/server/index.mjs', brotli: 280_448 },
  // 30 B above the measured 1,453 B, which holds the tenant refusal counter and its reasons.
  { name: 'observ. (metrics + health)', path: 'dist/observability/index.mjs', brotli: 1_483 },
  // The admin subpath: the actor assertion, the audit runner with its timeout, `createUser` with its input
  // check, the account actions with the protected-role and actor-reach rules, the address mask, the module and
  // the key check shared by `forRoot`, `forRootAsync` and `statuses`, and the audit-trail export (the service, its
  // input check and its page loop with the per-page timeout), 30 B above the measured 44,827 B. It includes the removal's awaited event and the provisioner call in
  // `createUser` that keeps the event store's refusal. Everything else it needs is read from the server entry, so
  // none of it is bundled. It also carries `PlatformAdminService`: the reads and the create of platform
  // administrators, their input check, the field-by-field row projection and the guarded repository provider,
  // and the noting wrapper that keeps the create's answer when the guard refuses to copy it, and the role,
  // status and session writes with the reach rule they share, and the credential writes (the second-factor reset,
  // the password set and the own-password change with the availability checks and the re-read that refuses a
  // concurrent recovery write. It also carries `WorkspaceAdminService`, the read-only workspace directory with its
  // input checks, row checks and bounded fan-out, and the second revocation and the invitation withdrawal of
  // `deleteUser` with the doc comment that states its limits, and the session sweep that runs before a
  // reactivation, and the session-by-id selector of `revokeUserSession` with its lookup among the
  // account's own sessions, and `TenantAdminService` with its reads, the paging input check and the configuration description, and the workspace status transitions (suspend, reactivate, restore) with the doc comments that state what a restore leaves behind, and the workspace id check of `read()`, and the tenant writes (`TenantAdminActions` with their input check and the registry port helpers), and the refusal of a workspace or user row that names no tenant and the check for a hole in a list, with their doc comments, and the four status writes (`TenantStatusActions`, with their input check and the audit record they share with the create and update writes), and the instants a status write checks in the row the registry answers, and the `sessions_revoked` row steps of `AccountRemoval.revokeSessions` and of the account deletion actions with their `attemptInOrder` copy, and the audit-trail reads (`AuthEventsAdminService` with its input check, cursor, row projection and the masked address, and the mask that shows no group written after `::`), and the cross-tenant read with its tenant-list input check and sealed scope, and the event log's counts by reason and by address, its export and its purge (the page loop with its bounds,
  // the audit order and the parameter reading), and the reader of a named parameter (an own data value; an own accessor or an inherited value is refused), the `reason`, options and `send` checks of `suspendUser`, `requireEmailReverification` and `countUsersAcrossTenants`.
  { name: 'admin   (audited actions)', path: 'dist/admin/index.mjs', brotli: 44_857 },
  // The description service, the `planes` check and the module, 30 B above the measured 1,323 B. The marker and the predicate it
  // re-exports live in the server entry, so none of them is bundled.
  { name: 'rate-limit (limit description)', path: 'dist/rate-limit/index.mjs', brotli: 1_353 },
  // The workspace, API key, user directory, tenant registry, platform user and authentication event ports' conformance kits and the in-memory
  // reference stores, 30 B above the measured 54,122 B. The bundle holds each port's kit with its cases and failure messages, the runner, and the reference store the kit runs against: the scheduled account deletion, workspace, platform user, tenant registry and authentication event kits, the write and state helpers they share, the optional `seedWithId` and its stored rows, the
  // predicate that leaves it out of the list, and the store's tenant-and-id keys, and the two cases that hold an account to its plane, tenant and id. It is a test-time subpath: a host's production bundle never imports it. It imports nothing at run time but Node built-ins, which `testingImportProblems` checks on the built file, and the instants with milliseconds that the kit writes.
  { name: 'testing (conformance kit)', path: 'dist/testing/index.mjs', brotli: 54_152 },
  // 30 B above the measured 6,686 B, which holds the `auth.password_already_set` error code and the `setPassword: 'password/set'` entry of the shared route table, and the platform cookie names and paths of cookie delivery, the tenant vocabulary and error codes, and the pending-deletion error code, and the cancel route of a scheduled deletion.
  { name: 'shared  (types + constants)', path: 'dist/shared/index.mjs', brotli: 6_716 },
  // The client entry is the whole barrel, compressed as shipped: 30 B above its measurement of 10,582 B, which holds the tenant probe call with its timeout and the bounded read of a refusal body, and also holds the refresh lock that serializes the pages of one origin, with its wait for the extra presentations of the page script that are in flight, the mark that lets `getMe` tell a failed refresh from a refused one, the `auth.password_already_set` code, the `password/set` route entry and the account client's `setPassword` call. It also holds the bearer and platform clients, `createIdTokenClient`, the capabilities calls, the workspace audit read and the account and invitation clients together, the account client with the scheduled deletion's date and its cancellation. A consumer pays only
  // for its imports, which the surface lines below measure; this line catches growth of the barrel
  // as a whole.
  { name: 'client  (fetch auth client)', path: 'dist/client/index.mjs', brotli: 10_612 },
  // The react entry is every provider and hook, compressed as shipped: 30 B above its measurement of
  // 5,884 B.
  { name: 'react   (hooks + AuthProvider)', path: 'dist/react/index.mjs', brotli: 5_914 },
  // 30 B above the measured 12,190 B, which holds the refusal handlers' read of a body only on a 403 or 404, and also holds the proxy, the route handlers, and the page and the
  // static script with which the silent-refresh route orders a restored tab behind the refresh lock.
  { name: 'nextjs  (proxy + handlers)', path: 'dist/nextjs/index.mjs', brotli: 12_220 }
]

/**
 * What a consumer ships for a minimal import, per surface: the named exports of a published entry,
 * bundled and minified, then brotli-compressed. `react` stays external, as it is a peer dependency.
 */
const SURFACES = [
  // 30 B above the measured 5,477 B, which holds the tenant probe call with its timeout, and also holds the `password/set` entry of the shared route table, the `auth.password_already_set` code, the `auth.mfa_enrollment_required` code, the tenant error codes, the refresh lock that serializes the pages of one origin with its wait for the extra presentations in flight, and the mark that lets `getMe` tell a failed refresh from a refused one.
  {
    name: 'client  auth surface (createAuthClient)',
    from: 'dist/client/index.mjs',
    exports: ['createAuthClient'],
    brotli: 5_507
  },
  {
    name: 'react   auth surface (AuthProvider, useSession)',
    from: 'dist/react/index.mjs',
    exports: ['AuthProvider', 'useSession'],
    brotli: 1_571
  },
  // The measured 6,267 B plus 30 B of headroom; it holds the tenant probe call with its timeout, and also holds the auth client with the `password/set` route entry and the `auth.password_already_set` code, the refresh lock it takes with its wait for the extra presentations in flight, the mark that lets `getMe` tell a failed refresh from a refused one, and the workspace client.
  {
    name: 'client  workspace surface (+ createWorkspaceClient)',
    from: 'dist/client/index.mjs',
    exports: ['createAuthClient', 'createWorkspaceClient'],
    brotli: 6_297
  },
  // 30 B above the measured 5,829 B, which holds the tenant probe call with its timeout, and also holds the account client's `setPassword` call with the `password/set` route entry and the `auth.password_already_set` code: the auth client with the account and the invitation clients, the account client carrying the scheduled deletion's date and its cancellation, the refresh lock the auth client takes, with its wait for the extra presentations in flight, and the mark that lets `getMe` tell a failed refresh from a refused one.
  {
    name: 'client  account surface (+ account, invitation)',
    from: 'dist/client/index.mjs',
    exports: ['createAuthClient', 'createAccountClient', 'createInvitationClient'],
    brotli: 5_859
  },
  // 30 B above the measured 5,464 B: the tenant probe call with its timeout, the platform client with the bearer transport it shares, the session revocation, the MFA management and the WebSocket ticket, with the shared `auth.password_already_set` error code and the mark of a failed refresh.
  {
    name: 'client  platform surface (createPlatformAuthClient)',
    from: 'dist/client/index.mjs',
    exports: ['createPlatformAuthClient'],
    brotli: 5_494
  },
  // 30 B above the measured 1,382 B: the enrolment flag the session carries.
  {
    name: 'react   platform surface (PlatformAuthProvider, usePlatformSession)',
    from: 'dist/react/index.mjs',
    exports: ['PlatformAuthProvider', 'usePlatformSession'],
    brotli: 1_412
  },
  {
    name: 'react   workspace surface (+ WorkspaceProvider)',
    from: 'dist/react/index.mjs',
    exports: ['AuthProvider', 'useSession', 'WorkspaceProvider', 'useWorkspaces'],
    brotli: 2_844
  },
  // The bearer lines are what a native app ships, and a cookie frontend never imports them. Each
  // holds its measurement with headroom: the wrapper with the memory store, the client with the memory
  // store and the compose point alone, most of it the shared error-code table that every client import carries. The client reuses the typed methods of `createAuthClient`
  // through `clientOver`, not `createAuthClient` itself, so neither bearer line carries the cookie
  // wrapper. The `createAuthClient` line holds its measurement.
  {
    name: 'client  bearer fetch (createBearerAuthFetch, createMemoryTokenStore)',
    from: 'dist/client/index.mjs',
    exports: ['createBearerAuthFetch', 'createMemoryTokenStore'],
    // 4,342 B measured: the probe timeout and the tenant-refused refresh mark, the store's plane claim and its refusal are part of the transport, with the shared `auth.password_already_set` code and the mark of a failed refresh.
    brotli: 4_372
  },
  {
    name: 'client  bearer client (createBearerAuthClient, createMemoryTokenStore)',
    from: 'dist/client/index.mjs',
    exports: ['createBearerAuthClient', 'createMemoryTokenStore'],
    // 6,508 B measured, the same claim with the tenant probe call and its timeout.
    brotli: 6_538
  },
  {
    name: 'client  bearer compose point (persistAuthResult)',
    from: 'dist/client/index.mjs',
    // 1,848 B measured, which carries the shared codes.
    exports: ['persistAuthResult'],
    brotli: 1_878
  },
  // 30 B above the measured 4,131 B. The line includes the shared error reader that reads the flat envelope, the fetch wrapper's refresh lock with its wait for the extra presentations in flight, the mark of a failed refresh and the `auth.password_already_set` code.
  {
    name: 'client  native sign-in surface (createIdTokenClient)',
    from: 'dist/client/index.mjs',
    exports: ['createIdTokenClient'],
    brotli: 4_161
  },
  // The MFA and sessions clients are separate factories on purpose: a frontend with no MFA screen or
  // no session list imports neither. Each line holds its measurement with 30 B of headroom; both carry the fetch wrapper's refresh lock with its wait for the extra presentations in flight (mfa 4,024 B).
  {
    name: 'client  mfa surface (createMfaClient)',
    from: 'dist/client/index.mjs',
    exports: ['createMfaClient'],
    brotli: 4_054
  },
  // 30 B above the measured 4,210 B, which includes the `auth.workspace_status_conflict` and `auth.password_already_set` error codes the shared constants carry and the fetch wrapper's refresh lock with its wait for the extra presentations in flight.
  {
    name: 'client  sessions surface (createSessionsClient)',
    from: 'dist/client/index.mjs',
    exports: ['createSessionsClient'],
    brotli: 4_240
  },
  {
    name: 'react   mfa surface (+ useMfa)',
    from: 'dist/react/index.mjs',
    exports: ['AuthProvider', 'useSession', 'useMfa'],
    brotli: 1_855
  },
  {
    name: 'react   sessions surface (+ useSessions)',
    from: 'dist/react/index.mjs',
    exports: ['AuthProvider', 'useSession', 'useSessions'],
    brotli: 1_857
  }
]

// Divides by 1024, so the unit is KiB (not the SI kB = 1000 bytes).
const fmt = (n) => `${(n / 1024).toFixed(2)} KiB`

const BROTLI_OPTS = {
  params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY }
}

let failed = 0
const rows = []

for (const { name, path, brotli: limit } of BUDGETS) {
  const abs = resolve(ROOT, path)
  try {
    statSync(abs)
  } catch {
    console.error(`Missing build artifact: ${path} — run \`pnpm build\` first.`)
    process.exit(2)
  }
  const raw = readFileSync(abs)
  const compressed = brotliCompressSync(raw, BROTLI_OPTS).length
  const ok = compressed <= limit
  if (!ok) failed += 1
  rows.push({
    name,
    raw: raw.length,
    brotli: compressed,
    limit,
    delta: compressed - limit,
    ok
  })
}

/**
 * Bundles and minifies a minimal import of a published entry, the way a consumer's build does.
 *
 * @param {string} from - The entry file, relative to the repository root.
 * @param {string[]} names - The exports a consumer imports.
 * @returns {Promise<Uint8Array>} The bundle.
 */
async function consumerBundle(from, names) {
  const entry = resolve(ROOT, from)
  const result = await build({
    stdin: {
      contents: `export { ${names.join(', ')} } from ${JSON.stringify(entry)}`,
      resolveDir: ROOT,
      loader: 'js'
    },
    bundle: true,
    minify: true,
    treeShaking: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    logLevel: 'silent',
    external: ['react', 'react/jsx-runtime'],
    alias: {
      '@bymax-one/nest-auth/shared': resolve(ROOT, 'dist/shared/index.mjs'),
      '@bymax-one/nest-auth/client': resolve(ROOT, 'dist/client/index.mjs')
    }
  })
  const [file] = result.outputFiles
  if (file === undefined) throw new Error(`esbuild produced no output for ${from}`)
  return file.contents
}

const surfaceRows = []
for (const { name, from, exports: names, brotli: limit } of SURFACES) {
  const bundle = await consumerBundle(from, names)
  const compressed = brotliCompressSync(bundle, BROTLI_OPTS).length
  const ok = compressed <= limit
  if (!ok) failed += 1
  surfaceRows.push({
    name,
    raw: bundle.length,
    brotli: compressed,
    limit,
    delta: compressed - limit,
    ok
  })
}

/**
 * The error classes the browser-facing entries export. No `keepNames` wrapper pins their names, so a
 * consumer's minifier may rename the class, and each one must set `this.name` itself. That has to
 * hold in a MINIFIED CONSUMER BUNDLE, which is what is run here. A class in those entries that
 * extends another class and is not listed fails the check, so a new one cannot skip it.
 */
const ERROR_CLASSES = [
  { name: 'AuthClientError', from: 'dist/shared/index.mjs', args: ['message', 500] },
  { name: 'AuthTokenStoreTimeoutError', from: 'dist/client/index.mjs', args: ['get', 10] },
  { name: 'AuthTokenStorePlaneError', from: 'dist/client/index.mjs', args: ['tenant', 'platform'] }
]

/** The published entries a browser bundles. */
const BROWSER_ENTRIES = ['shared', 'client', 'react', 'nextjs']

/** @returns {string[]} The browser entries that a bundler cannot tree-shake, empty when none. */
function treeShakingProblems() {
  const problems = []
  for (const entry of BROWSER_ENTRIES) {
    const file = `dist/${entry}/index.mjs`
    const wrappers = (readFileSync(resolve(ROOT, file), 'utf8').match(/\b__name\d*\(/g) ?? [])
      .length
    if (wrappers > 0) {
      problems.push(
        `${file} holds ${wrappers} top-level __name( call(s), which a bundler must keep: build it with tsconfig.build.web.json`
      )
    }
  }
  return problems
}

/**
 * @returns {string[]} The modules `dist/testing/index.mjs` imports that are not Node built-ins, empty when none.
 *   A package there would be a peer every test-time consumer had to install, for kits that need none.
 */
function testingImportProblems() {
  const text = readFileSync(resolve(ROOT, 'dist/testing/index.mjs'), 'utf8')
  const specifiers = [
    ...text.matchAll(/\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g),
    ...text.matchAll(/\bimport\s*['"]([^'"]+)['"]/g),
    ...text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)
  ].map((m) => m[1])
  return specifiers
    .filter((specifier) => !isBuiltin(specifier))
    .map(
      (s) =>
        `dist/testing/index.mjs imports "${s}"; the testing entry may import only Node built-ins`
    )
}

/** @returns {Promise<string[]>} What is wrong with the error classes, empty when nothing is. */
async function errorClassProblems() {
  const problems = []
  for (const entry of BROWSER_ENTRIES) {
    const text = readFileSync(resolve(ROOT, `dist/${entry}/index.mjs`), 'utf8')
    for (const [, declared, assigned] of text.matchAll(
      /(?:\bclass (\w+)|\b(\w+) = class(?: \w+)?) extends [\w.]+/g
    )) {
      const className = declared ?? assigned
      if (!ERROR_CLASSES.some((c) => c.name === className)) {
        problems.push(
          `${className} (dist/${entry}) extends another class and is not in ERROR_CLASSES`
        )
      }
    }
  }
  for (const { name, from, args } of ERROR_CLASSES) {
    const bundle = await consumerBundle(from, [name])
    const mod = await import(
      `data:text/javascript;base64,${Buffer.from(bundle).toString('base64')}`
    )
    const made = new mod[name](...args)
    if (made.name !== name)
      problems.push(`${name}.name is "${made.name}" in a minified consumer bundle`)
    if (!(made instanceof Error))
      problems.push(`${name} is not an Error in a minified consumer bundle`)
  }
  return problems
}

/**
 * One string per client factory that no other import carries. A consumer bundle that imports some
 * clients must hold none of the others' strings, so it is that string that proves a factory was
 * dropped. The MFA route is no marker: `createAuthClient` reads `AUTH_MFA_ROUTES.challenge`, which
 * keeps the whole object, so the key of a method only `createMfaClient` returns stands in for it.
 * The account route is no marker either: the refresh-skip list in the shared constants names `account/delete/cancel`, so
 * the key of the method only `createAccountClient` returns stands in for it. The invitation route carries its quotes: unquoted it is a substring of the workspace route
 * `workspaces/:workspaceId/invitations/revoke`.
 */
const CLIENT_MARKERS = {
  createMfaClient: 'regenerateRecoveryCodes',
  createSessionsClient: 'sessions/:id',
  createAccountClient: 'cancelAccountDeletion',
  createInvitationClient: '"invitations/revoke"',
  createWorkspaceClient: 'listWorkspaces',
  createPlatformAuthClient: 'No platform session to refresh'
}

/** The imports whose bundles must hold only their own clients' markers. */
const ISOLATED_IMPORTS = [
  ['createAuthClient'],
  ['createAuthClient', 'createAccountClient'],
  ['createAuthClient', 'createInvitationClient'],
  ['createPlatformAuthClient']
]

/**
 * @returns {Promise<string[]>} The factories a minimal import drags in, and the markers that are
 *   not the property of their own factory, empty when none. A marker is checked against the bundle
 *   of each factory imported alone: it must occur in its own, so the check cannot pass vacuously,
 *   and in no other, so a string that another factory also carries proves nothing about this one.
 */
async function isolationProblems() {
  const problems = []
  const factories = Object.keys(CLIENT_MARKERS)
  for (const name of factories) {
    const alone = Buffer.from(await consumerBundle('dist/client/index.mjs', [name])).toString()
    for (const [owner, marker] of Object.entries(CLIENT_MARKERS)) {
      const has = alone.includes(marker)
      if (owner === name && !has) {
        problems.push(`the marker of ${name} ("${marker}") is not in the bundle that imports it`)
      }
      if (owner !== name && has) {
        problems.push(
          `the marker of ${owner} ("${marker}") is also in the bundle of ${name} alone, ` +
            'so it cannot tell the two apart'
        )
      }
    }
  }
  for (const names of ISOLATED_IMPORTS) {
    const text = Buffer.from(await consumerBundle('dist/client/index.mjs', names)).toString()
    for (const [other, marker] of Object.entries(CLIENT_MARKERS)) {
      if (!names.includes(other) && text.includes(marker)) {
        problems.push(`importing ${names.join(' + ')} also ships ${other} ("${marker}")`)
      }
    }
  }
  return problems
}

const nameProblems = [
  ...treeShakingProblems(),
  ...testingImportProblems(),
  ...(await errorClassProblems()),
  ...(await isolationProblems())
]

const pad = (s, n) => String(s).padEnd(n)
const padL = (s, n) => String(s).padStart(n)
const COL = 50

const printRows = (title, list) => {
  console.log('')
  console.log(
    `  ${pad(title, COL)}${padL('Raw', 12)}${padL('Brotli', 12)}${padL('Budget', 12)}  Status`
  )
  console.log(`  ${'-'.repeat(COL)}${'-'.repeat(12)}${'-'.repeat(12)}${'-'.repeat(12)}  ------`)
  for (const r of list) {
    const status = r.ok ? 'PASS' : `FAIL +${fmt(r.delta)}`
    console.log(
      `  ${pad(r.name, COL)}${padL(fmt(r.raw), 12)}${padL(fmt(r.brotli), 12)}${padL(fmt(r.limit), 12)}  ${status}`
    )
  }
}

printRows('Consumer surface (minified, tree-shaken)', surfaceRows)
printRows('Entry file (published, as built)', rows)
console.log('')

if (nameProblems.length > 0) {
  for (const problem of nameProblems) console.error(`Build check: ${problem}`)
  failed += nameProblems.length
}

if (failed > 0) {
  console.error(`${failed} problem(s): a size budget was exceeded or a build check failed.`)
  process.exit(1)
}
