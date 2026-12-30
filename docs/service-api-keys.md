# Service API keys: reference

The repository contract, how a key is stored and checked, the audit hook, and operating notes for [service API keys](../README.md#-service-api-keys-machine-callers).

## The repository

You implement `IApiKeyRepository`, as you do for users. The library supplies the `id` and the
`digest`; the store only persists them.

| Method                   | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `findById(id)`           | One primary-key read per request. Return revoked and expired rows too: the library decides validity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `create(row)`            | Insert the row. `rotatedFromId` is set only by a rotation; store it and a listing can show which key a key replaced. Do not make `label` unique. `tenantId` and `workspaceId`, when present, are stored as given and read back by `findById`, `listByLabel` and `list`; see [Ownership](#ownership).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `markRevoked(id, at)`    | `false` when unknown. Revoking twice is not an error. A row with `revokedAt` set is revoked at once on every instance, whatever instant it holds: a future date is not a schedule, so schedule with `expiresAt`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `setExpiry(id, at)`      | `false` when unknown. The scheduling field: a key stops verifying at `expiresAt`. Used by rotation to retire the old key after the overlap.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `limitExpiry(id, at)`    | **Optional, recommended.** An atomic minimum: lower the expiry to `at`, never raise it (`SET expires_at = LEAST(COALESCE(expires_at, :at), :at)`). `false` when unknown. Rotation uses it when present; without it two rotations of one key can interleave and leave the old key valid past the shortest overlap, so serialize rotation per key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `touchLastUsed(entries)` | One batch. **Must be monotonic**: `GREATEST(last_used_at, :at)`, never backwards — several instances flush independently.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `listByLabel(label)`     | Every key of a label, for your admin screen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `list(query)`            | **Optional.** One page of keys, newest first: order by `(createdAt DESC, id DESC)` so a key issued between two requests cannot repeat or skip a row. Judge `query.state` (`active`, `expired`, `revoked`, `all`) against `query.now`, not the database clock: `revoked` is every row with `revokedAt` set, `expired` a row without it whose `expiresAt` is at or before `now`. `query.level` (`installation`: no tenant; `tenant`: has one), `query.tenantId` and `query.workspaceId` narrow the page, and the service applies them again to what you return, so a store that ignores them cannot widen a tenant's view. Return at most `query.limit` rows and the next cursor, or `null`: an adapter must return at most `limit` rows, extra rows are dropped, and the cursor is the adapter's. A cursor that is malformed, or was issued for other filters, starts from the first page; it is never an error. Without this method the service's `list` answers `501 auth.feature_not_configured`, and nothing else stands in for it. |

## How a key is stored and checked

A key looks like `bak_<keyId>_<secret>`: a prefix (`bak` by default), the row's UUID (a public handle that
makes verification an indexed read), and 43 base64url characters carrying 32 random bytes. Only
`HMAC-SHA-256(pepper, secret)` is stored, as lowercase hex. Labels and scopes are not part of the
digest, so editing them never invalidates a key. The grammar and the digest are pinned by
[`conformance/wire-contract.json`](../conformance/wire-contract.json) with a vector.

**Why a fast HMAC rather than a slow password hash.** This is the library's own reasoning, not
an OWASP rule: the OWASP Password Storage Cheat Sheet's case against fast hashes is about
passwords, which people choose and which can be guessed. A key's secret is 256 bits from the
CSPRNG, so the work factor of the hash adds nothing to its resistance, and a per-request scrypt
would only hand an attacker a cheap way to burn CPU. The pepper is what the cheat sheet calls
the HMAC key: kept apart from the database, so a leaked table of digests cannot be tested
offline.

**Every key takes the same steps.** Parse (substituting a dummy when it does not parse), read a
row (always), compute the digest, compare two 32-byte buffers with `timingSafeEqual` (against a
dummy digest when there is no row), and only then decide. An unknown, malformed, wrong, revoked
or expired key all answer `401 auth.api_key_invalid` with the same body; the operator sees the
real reason in the audit event. A key is valid strictly before its `expiresAt`, and not at all once `revokedAt` is set.

Two things this does _not_ claim. The store round trip costs differently for a present and an
absent row, and no library can hide that — put a per-address throttle in front (below). And the
fail-closed branch (a bound route with no scopes) intentionally takes different steps: it
depends on route configuration, not on the key, so there is nothing for the key to leak.

**Changing the pepper makes every issued key unverifiable.** Digests are not portable across
peppers, so a new pepper means re-issuing every key. There is no pepper rotation in this
version.

## Ownership

A key is **installation-level** or **tenant-owned**. `AuthApiKey` carries two optional columns,
`tenantId` and `workspaceId`; a key whose `tenantId` is absent or `null` is installation-level, and
that is what every key issued before the columns existed is.

**Migration.** Add two nullable text columns to the key table and nothing else: no backfill, no
default. Existing rows stay installation-level and behave exactly as before. Deploy the columns before
the first tenant-owned key is issued: a store that cannot hold the tenant would read such a key back as
installation-level, which is why `issue` reads it back and revokes it when the tenant is missing.

`ApiKeyService.rotate` stores the replacement with the tenant and workspace of the key it replaces, so a
rotation never changes who a key belongs to.

A tenant surface also writes: `forTenant(T).issue`, `.revoke` and `.rotate` act only on keys of `T`
(anything else answers `404 auth.api_key_not_found`), and each requires an `actor`, as does the
operator surface for any tenant-owned key. `issue({ tenantId, workspaceId? })` on `ApiKeyService`
creates a tenant-owned key; a `workspaceId` without a `tenantId` is refused.

- A tenant-owned key cannot hold a scope listed in `apiKeys.installationScopes`, and a tenant row
  that stores one anyway does not hold it at request time (`403 auth.api_key_scope_insufficient`).
- With `apiKeys.maxActivePerTenant` set, `issue` counts the tenant's active keys through
  `IApiKeyRepository.list` and answers `409 auth.api_key_limit_reached` at the limit; without `list`
  it answers `501`. The count and the write are not atomic, so racing issues can overshoot: a soft limit.
  A repository that never stops returning another page is a fault of the
  host's adapter, and `issue` answers `500 auth.internal` rather than admit on a count it could not finish.
- After creating a tenant-owned key the service reads it back with `findById` and revokes it, logging
  `AUTH_API_KEY_OWNER_NOT_STORED`, when the row does not carry the tenant, or the workspace when one was
  given. A repository that drops the
  owner therefore fails closed instead of minting an installation-level key.
- With a `tenantIdResolver` configured, the guard compares the request's tenant with a tenant-owned
  key's and refuses a mismatch, or a resolver that throws or returns a non-string, as `401
auth.api_key_invalid` (audit reason `tenant_mismatch`). The exception is a resolver that reports an outage, by throwing
  `auth.service_unavailable` or `auth.tenant_registry_unavailable`: that is a `503` the client can retry, and the audit reason is
  `store_error`, not `tenant_mismatch`. An installation-level key is never compared.
  Without a resolver the request's tenant is not compared, and a tenant-owned key is admitted on that
  count. The verified principal carries `tenantId`, `workspaceId` and `level`, and the audit event
  carries `tenantId`.
- With `tenants.mode` set to `observe` or `enforce`, the guard also asks the tenant gate about the
  tenant that owns the key, with or without a resolver, after that comparison and before the scope
  check. In `enforce` a suspended, pending-deletion or unregistered tenant is refused with the gate's
  own error (`auth.tenant_suspended`, `auth.tenant_not_found`) and the audit reason is
  `tenant_unusable`, naming the key. A registry outage is a `503`, audited as `store_error`. In
  `observe` the request is admitted, and the refusal it would have met is counted and logged. An
  installation-level key has no tenant and is never asked about.

`ApiKeyService.list` takes `level`, `tenantId` and `workspaceId` for the operator's own screen.
`ApiKeyService.forTenant(tenantId)` returns a surface confined to one tenant: it fixes the tenant itself (a `level` or `tenantId` passed anyway is ignored), re-checks
every row against the tenant, and answers a key of another tenant, an installation-level key and an
unknown id with the same `404 auth.api_key_not_found`. Calling `forTenant` itself performs no I/O. Take the
tenant from the authenticated session, never from the request body:

```ts
const mine = await this.keys.forTenant(session.tenantId).list({ state: 'active' })
```

**Isolation rule for handlers.** A handler behind a key filters its data by `request.apiKey.tenantId`;
only `level: 'installation'` may read across tenants. Without a `tenantIdResolver` the guard admits a
tenant-owned key on any route whose scopes it holds, so the handler's own filter is the only isolation.
With one configured the guard also refuses a key presented on another tenant's request.

`workspaceId` is informational inside the tenant: any `forTenant(T)` sees every key of `T`, whatever
its workspace. Filtering by `workspaceId` narrows a listing and confines nothing.

Verify your repository with the kit in `@bymax-one/nest-auth/testing`
(`runApiKeyPortConformance`).

## Audit

Implement `onApiKeyRequest` on your `IAuthHooks`. It fires once for every guarded request:

```typescript
import type { ApiKeyAccessEvent, HookContext, IAuthHooks } from '@bymax-one/nest-auth'

export class AuditHooks implements IAuthHooks {
  async onApiKeyRequest(event: ApiKeyAccessEvent, context: HookContext): Promise<void> {
    // event.outcome: 'allowed' | 'denied'
    // event.reason:  null, or missing | malformed | unknown | wrong_secret | revoked | expired
    //                | scope_insufficient | route_undeclared | store_error | tenant_mismatch
    //                | tenant_unusable
    // `store_error`: the key lookup, the tenant resolver or the tenant gate could not answer; the request ended as a 500 or a 503
    // `tenant_unusable`: the tenant that owns the key is suspended, pending deletion or unregistered
    // event.label, event.keyId, event.tenantId, event.method, event.route (the PATTERN, e.g. /videos/:id),
    // event.requiredScopes, event.ip
    await this.audit.write({ ...event, userAgent: context.userAgent })
  }
}
```

Every refused request reaches the hook too, so anonymous traffic can write audit rows: throttle by address before the guard. By default the hook is fired without being awaited and its failure is logged. With `apiKeys.auditMode: 'required'` it is awaited, and **if it throws the request is
denied** (`500 auth.internal`): use that when the audit row is a record you must have.

## Keep the key out of your logs

The library never logs, throws or emits the presented key, and strips the key header from the
hook's `sanitizedHeaders`. Your HTTP logger sits outside the library, so redact the header
there, custom `apiKeys.header` included:

```typescript
// nest-logger
LoggerModule.forRoot({ redactPaths: ['req.headers["x-machine-key"]'] })
```

```typescript
// plain pino
const logger = pino({ redact: ['req.headers["x-api-key"]'] })
```

## Rate limiting

Rate limiting is deliberately not built in. Use `@nestjs/throttler` in two layers: a per-address
limit in front of everything, which is the only protection for the pre-verification lookup; and
a per-key limit placed **after** `ApiKeyGuard`, keyed on the verified key id:

```typescript
import { UseGuards, Get } from '@nestjs/common'
import { ServiceKey } from '@bymax-one/nest-auth'
import type { ApiKeyPrincipal } from '@bymax-one/nest-auth'
import { ThrottlerGuard } from '@nestjs/throttler'

export class KeyThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const key = req['apiKey'] as ApiKeyPrincipal | undefined
    return key?.id ?? String(req['ip'])
  }
}

export class LimitedController {
  // @UseGuards sits ABOVE @ServiceKey: decorators run bottom-up and the guards run in that
  // order, so the key guard verifies first and the tracker sees `request.apiKey`.
  @UseGuards(KeyThrottlerGuard)
  @ServiceKey('read')
  @Get('limited')
  limited() {}
}
```

A request that fails verification never reaches the second guard, so garbage cannot spend a real
key's budget. This example is exercised end to end in `test/e2e/api-keys.e2e-spec.ts`.

## Last-used tracking, and what it costs

A verified request does a map write, nothing else; every `lastUsedFlushSeconds` the values are
written to your repository in one batch. With **N instances** a key is written up to N times
per window instead of once, and a crash loses at most one window of `lastUsedAt`. The field is
advisory: authorization never reads it.

Closing the application writes what is left and waits for writes
already started, for five seconds at most. What the store has not taken by then may be lost and is
logged as `AUTH_STORE_DEGRADED`.

A write the store never settles is not cancelled. While the store hangs, each window with new uses
leaves one more write, and its batch, held in memory.

## Who did it

`issue`, `rotate` and `revoke` take an optional `actor`: an opaque identifier the host chooses (1 to
128 characters, typically `<plane>:<userId>`). It is stored as given and never interpreted: `issue`
and `rotate` record it as the new key's `createdBy`, and `revoke` (and a rotation with an overlap of 0,
which revokes the old key) hands it to `markRevoked(id, at, by)` as `revokedBy`. A rotation also
records the key it replaced as `rotatedFromId`. An adapter that ignores `createdBy` or the `by`
argument still compiles and simply loses that field; the event below still carries the actor.

`IAuthHooks.onApiKeyLifecycle(event)` is told after each write, **without being awaited**: a
rejection or a throw is logged and changes neither the result nor the write. One event per state
change written:

| Call                        | Events                                                          |
| --------------------------- | --------------------------------------------------------------- |
| `issue`                     | `issued` for the new key                                        |
| `rotate`, overlap `0`       | `rotated` for the new key, then `revoked` for the old one       |
| `rotate`, overlap above `0` | `rotated` for the new key only: the old key just expires later  |
| `revoke`                    | `revoked`, unless the key was already revoked (nothing changed) |

A consumer that filters on `revoked` therefore sees every revocation the service makes, but not an
expiry. The event is described by `ApiKeyLifecycleEvent` and never carries the digest, the pepper
or the plaintext key.

Because the hook is not awaited, it is not where an audit row you cannot lose belongs.
`ApiKeyService` is called by your own code, so a row you must have before you answer is written at
that call site, where a failure can fail the request. There is no `required` mode for this hook.
