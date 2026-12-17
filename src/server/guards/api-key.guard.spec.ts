import { Logger } from '@nestjs/common'
import type { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import {
  API_KEY_ANY_SCOPES_KEY,
  API_KEY_SCOPES_KEY,
  ApiKeyAnyScope,
  ApiKeyScopes
} from '../decorators/api-key-scopes.decorator'
import { formatApiKey } from '../crypto/api-key'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { eventOf } from '../__tests__/log-events'
import type { ApiKeyAccessEvent, HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import { ApiKeyVerifierService } from '../services/api-key-verifier.service'
import { guardRepository } from '../utils/host-read'
import { API_KEY_REPOSITORY_CONTRACT } from '../utils/repository-contracts'
import {
  FakeClock,
  KEY_ID,
  MemoryApiKeyRepository,
  sentinelKey,
  SENTINEL_SECRET,
  makeOptions,
  makeRow
} from '../services/__tests__/api-key-fixtures'
import { ApiKeyGuard } from './api-key.guard'

// ---------------------------------------------------------------------------
// Routes under test: the metadata is real, so the guard reads what Nest would give it.
// ---------------------------------------------------------------------------

/** Declares the routes that carry an any-of set. */
function defineAnyOfRoutes() {
  class AnyOf {
    @ApiKeyAnyScope('read', 'operate')
    either(): void {}

    @ApiKeyScopes('publish-claim')
    @ApiKeyAnyScope('read', 'operate')
    both(): void {}

    malformed(): void {}
  }
  Reflect.defineMetadata(API_KEY_ANY_SCOPES_KEY, ['read', 1], AnyOf.prototype.malformed)

  @ApiKeyAnyScope('read', 'operate')
  class AnyOfClass {
    inherits(): void {}

    @ApiKeyAnyScope('admin')
    narrows(): void {}
  }

  return { AnyOf, AnyOfClass }
}

/** Declares the routes. Called before the tests and not at load, so a decorator that throws fails the tests rather than the file. */
function defineRoutes() {
  @ApiKeyScopes('admin')
  class ClassScoped {
    inherits(): void {}

    @ApiKeyScopes('read')
    narrows(): void {}

    @ApiKeyScopes()
    emptyHandler(): void {}
  }

  class Undeclared {
    bare(): void {}
  }

  @ApiKeyScopes()
  class EmptyClass {
    bare(): void {}
  }

  class Mixed {
    mixed(): void {}

    allWrong(): void {}
  }
  Reflect.defineMetadata(API_KEY_SCOPES_KEY, ['read', 1], Mixed.prototype.mixed)
  Reflect.defineMetadata(API_KEY_SCOPES_KEY, [1, 2], Mixed.prototype.allWrong)

  class Plain {
    @ApiKeyScopes('read', 'operate')
    both(): void {}

    @ApiKeyScopes('read')
    read(): void {}
  }

  return { ClassScoped, Undeclared, EmptyClass, Mixed, Plain, ...defineAnyOfRoutes() }
}

type Routes = ReturnType<typeof defineRoutes>
let routes: Routes

beforeAll(() => {
  routes = defineRoutes()
})

type Req = {
  method: string
  route?: { path?: unknown } | undefined
  ip?: string
  ips?: string[]
  socket?: { remoteAddress?: string }
  headers: Record<string, string | string[] | undefined>
  apiKey?: unknown
}

function request(header: string | string[] | undefined, extra: Partial<Req> = {}): Req {
  return {
    method: 'GET',
    route: { path: '/videos/:id' },
    ip: '10.0.0.7',
    headers: { 'x-api-key': header, 'user-agent': 'agent/1', 'x-trace': 'abc' },
    ...extra
  }
}

function contextFor(cls: new () => object, method: string, req: Req): ExecutionContext {
  return {
    getHandler: () => (cls.prototype as Record<string, () => void>)[method],
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => req })
  } as unknown as ExecutionContext
}

interface Harness {
  guard: ApiKeyGuard
  repo: MemoryApiKeyRepository
  events: Array<{ event: ApiKeyAccessEvent; context: HookContext }>
  errors: unknown[]
}

function build(
  options: {
    auditMode?: 'best-effort' | 'required'
    hooks?: IAuthHooks | null
    rows?: ReturnType<typeof makeRow>[]
    /** Reads the repository through the guard the module installs, as a running application does. */
    guarded?: boolean
  } = {}
): Harness {
  const repo = new MemoryApiKeyRepository(options.rows ?? [makeRow()])
  const opts = makeOptions(options.auditMode === undefined ? {} : { auditMode: options.auditMode })
  const lastUsed = { record: jest.fn() } as never
  const source =
    options.guarded === true ? guardRepository(repo, API_KEY_REPOSITORY_CONTRACT) : repo
  const verifier = new ApiKeyVerifierService(source, new FakeClock(), opts, lastUsed)
  const events: Harness['events'] = []
  const hooks: IAuthHooks | null =
    options.hooks === undefined
      ? {
          onApiKeyRequest: (event, context) => {
            events.push({ event, context })
          }
        }
      : options.hooks
  const errors: unknown[] = []
  jest.spyOn(Logger.prototype, 'error').mockImplementation((m) => {
    errors.push(m)
  })
  return { guard: new ApiKeyGuard(new Reflector(), verifier, opts, hooks), repo, events, errors }
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (err) {
    return (err as { getResponse(): { error: { code: string } } }).getResponse().error.code
  }
  return undefined
}

afterEach(() => {
  jest.restoreAllMocks()
})

describe('ApiKeyGuard', () => {
  describe('admitting', () => {
    // A valid key holding every declared scope is admitted and the principal is attached.
    it('admits a key holding every required scope and attaches the principal', async () => {
      const { guard } = build()
      const req = request(sentinelKey())
      await expect(guard.canActivate(contextFor(routes.Plain, 'both', req))).resolves.toBe(true)
      expect(req.apiKey).toEqual({ id: KEY_ID, label: 'automation', scopes: ['read', 'operate'] })
    })

    // The attached principal cannot be altered by the handler.
    it('freezes the principal and its scopes', async () => {
      const { guard } = build()
      const req = request(sentinelKey())
      await guard.canActivate(contextFor(routes.Plain, 'read', req))
      const principal = req.apiKey as { scopes: string[] }
      expect(Object.isFrozen(principal)).toBe(true)
      expect(Object.isFrozen(principal.scopes)).toBe(true)
    })

    // The principal never carries the digest or the secret.
    it('attaches nothing secret', async () => {
      const { guard } = build()
      const req = request(sentinelKey())
      await guard.canActivate(contextFor(routes.Plain, 'read', req))
      expect(JSON.stringify(req.apiKey)).not.toContain(SENTINEL_SECRET)
      expect(Object.keys(req.apiKey as object).sort()).toEqual(['id', 'label', 'scopes'])
    })

    // A key may be read from a differently configured header.
    it('reads the configured header', async () => {
      const repo = new MemoryApiKeyRepository([makeRow()])
      const opts = makeOptions({ header: 'x-machine-key' })
      const verifier = new ApiKeyVerifierService(repo, new FakeClock(), opts, {
        record: jest.fn()
      } as never)
      const guard = new ApiKeyGuard(new Reflector(), verifier, opts, null)
      const req = request(undefined, { headers: { 'x-machine-key': sentinelKey() } })
      await expect(guard.canActivate(contextFor(routes.Plain, 'read', req))).resolves.toBe(true)
    })
  })

  describe('scopes', () => {
    // The key must hold ALL declared scopes.
    it('refuses a valid key missing one of the declared scopes', async () => {
      const { guard } = build({ rows: [makeRow({ scopes: ['read'] })] })
      expect(
        await codeOf(guard.canActivate(contextFor(routes.Plain, 'both', request(sentinelKey()))))
      ).toBe(AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT)
    })

    // A handler-level declaration overrides the class-level one: the most specific wins.
    it('lets the handler narrow the class declaration', async () => {
      const { guard } = build({ rows: [makeRow({ scopes: ['read'] })] })
      await expect(
        guard.canActivate(contextFor(routes.ClassScoped, 'narrows', request(sentinelKey())))
      ).resolves.toBe(true)
    })

    // A handler with no declaration inherits the class declaration.
    it('falls back to the class declaration', async () => {
      const { guard } = build({ rows: [makeRow({ scopes: ['read'] })] })
      expect(
        await codeOf(
          guard.canActivate(contextFor(routes.ClassScoped, 'inherits', request(sentinelKey())))
        )
      ).toBe(AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT)
    })

    // Scope names are matched exactly: no hierarchy, no wildcard, no prefix match.
    it('does not treat admin as implying read', async () => {
      const { guard } = build({ rows: [makeRow({ scopes: ['admin'] })] })
      expect(
        await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey()))))
      ).toBe(AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT)
    })
  })

  describe('credentials', () => {
    it.each([
      ['missing', (): undefined => undefined],
      ['malformed', (): string => 'garbage'],
      [
        'unknown',
        (): string => formatApiKey('bak', '5a1d9e40-7b3c-4f6a-8c21-0e9d4b6a3f12', SENTINEL_SECRET)
      ],
      ['wrong', (): string => formatApiKey('bak', KEY_ID, 'A'.repeat(43))],
      ['a repeated header', (): string[] => ['a', 'b']]
    ])('answers the same code for a %s key', async (_name, header) => {
      const { guard } = build()
      expect(
        await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request(header()))))
      ).toBe(AUTH_ERROR_CODES.API_KEY_INVALID)
    })

    it.each([
      ['revoked', { revokedAt: new Date('2020-01-01') }],
      ['expired', { expiresAt: new Date('2020-01-01') }]
    ])('answers the same code for a %s key', async (_name, patch) => {
      const { guard } = build({ rows: [makeRow(patch)] })
      expect(
        await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey()))))
      ).toBe(AUTH_ERROR_CODES.API_KEY_INVALID)
    })

    // The user-JWT bearer header is not a key source.
    it('ignores the Authorization header', async () => {
      const { guard } = build()
      const req = request(undefined, {
        headers: { authorization: `Bearer ${sentinelKey()}` }
      })
      expect(await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', req)))).toBe(
        AUTH_ERROR_CODES.API_KEY_INVALID
      )
    })

    // A store fault fails closed with a generic answer, and says so to the operator.
    it('fails closed when the store faults', async () => {
      const { guard, repo, events, errors } = build()
      repo.failWith = new Error(`down ${SENTINEL_SECRET}`)
      expect(
        await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey()))))
      ).toBe(AUTH_ERROR_CODES.INTERNAL)
      expect(events[0]?.event).toMatchObject({ outcome: 'denied', reason: 'store_error' })
      expect(JSON.stringify(errors)).not.toContain(SENTINEL_SECRET)
      expect(errors).toEqual([
        eventOf('AUTH_STORE_FAILED', { operation: 'api_key_lookup', detail: '<error>' })
      ])
    })

    // The host's repository says its database is down, read through the guard of a running
    // application: a typed error the host chose to throw reaches the guard as it is. The lookup
    // happens before the key is known to be valid, so the 503 is the same for every key; the log
    // and the denied audit row are written before it.
    it('answers 503 when the repository reports its database as down', async () => {
      const { guard, repo, events, errors } = build({ guarded: true })
      const unavailable = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      repo.failWith = unavailable
      const rejection = await guard
        .canActivate(contextFor(routes.Plain, 'read', request(sentinelKey())))
        .catch((error: unknown) => error)
      expect(rejection).toBe(unavailable)
      expect(events[0]?.event).toMatchObject({ outcome: 'denied', reason: 'store_error' })
      expect(errors).toEqual([
        eventOf('AUTH_STORE_FAILED', { operation: 'api_key_lookup', detail: '<error>' })
      ])
    })

    // Anything else the host throws stays the 500 of every other store fault, through the guard too.
    it('keeps the 500 for an untyped repository failure read through the guard', async () => {
      const { guard, repo } = build({ guarded: true })
      repo.failWith = new Error('constraint violation')
      expect(
        await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey()))))
      ).toBe(AUTH_ERROR_CODES.INTERNAL)
    })
  })

  describe('any-of scopes', () => {
    /** Calls the guard on `method` of `cls` with a well-formed key. */
    const attempt = (guard: ApiKeyGuard, cls: new () => object, method: string) =>
      guard.canActivate(contextFor(cls, method, request(sentinelKey())))

    // Either scope of the any-of set admits; a route declaring only that set is declared.
    it.each([['read'], ['operate']])('admits a key holding only %s', async (scope) => {
      const { guard } = build({ rows: [makeRow({ scopes: [scope as string] })] })
      await expect(attempt(guard, routes.AnyOf, 'either')).resolves.toBe(true)
    })

    // A key holding none of the accepted scopes is refused, and the audit event names the set.
    it('refuses a key holding none of the accepted scopes and names the set in the event', async () => {
      const { guard, events } = build({ rows: [makeRow({ scopes: ['admin'] })] })
      expect(await codeOf(attempt(guard, routes.AnyOf, 'either'))).toBe(
        AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT
      )
      expect(events[0]?.event).toMatchObject({
        reason: 'scope_insufficient',
        requiredScopes: [],
        anyOfScopes: ['read', 'operate']
      })
    })

    // The all-of set and the any-of set are both enforced when a route declares both.
    it.each([
      ['an all-of scope and one accepted scope', ['publish-claim', 'operate'], true],
      ['the accepted scopes but not the all-of scope', ['read', 'operate'], false],
      ['the all-of scope but no accepted scope', ['publish-claim', 'admin'], false]
    ])('on a route declaring both sets, a key holding %s', async (_name, scopes, admitted) => {
      const { guard, events } = build({ rows: [makeRow({ scopes })] })
      const outcome = attempt(guard, routes.AnyOf, 'both')
      if (admitted) {
        await expect(outcome).resolves.toBe(true)
      } else {
        expect(await codeOf(outcome)).toBe(AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT)
        expect(events[0]?.event).toMatchObject({
          requiredScopes: ['publish-claim'],
          anyOfScopes: ['read', 'operate']
        })
      }
    })

    // A handler-level any-of declaration overrides the class-level one, as for the all-of set.
    it('lets the handler narrow the class-level any-of set and falls back to it otherwise', async () => {
      const { guard } = build({ rows: [makeRow({ scopes: ['read'] })] })
      await expect(attempt(guard, routes.AnyOfClass, 'inherits')).resolves.toBe(true)
      expect(await codeOf(attempt(guard, routes.AnyOfClass, 'narrows'))).toBe(
        AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT
      )
    })

    // Stored metadata that is not a list of strings is no declaration: the route is refused.
    it('refuses a route whose any-of metadata is not a list of strings', async () => {
      const { guard } = build()
      expect(await codeOf(attempt(guard, routes.AnyOf, 'malformed'))).toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
    })
  })

  describe('a route that declares no scopes', () => {
    it.each([
      ['no declaration', 'Undeclared', 'bare'],
      ['an empty class declaration', 'EmptyClass', 'bare'],
      ['an empty handler declaration', 'ClassScoped', 'emptyHandler'],
      ['a declaration mixing a string and a non-string', 'Mixed', 'mixed'],
      ['a declaration of only non-strings', 'Mixed', 'allWrong']
    ])('is refused with %s', async (_name, cls, method) => {
      const { guard } = build()
      expect(
        await codeOf(
          guard.canActivate(contextFor(routes[cls as keyof Routes], method, request(sentinelKey())))
        )
      ).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    })

    // The refusal depends on route configuration alone: no credential is read, no store call
    // is made, whatever the key is. This branch intentionally takes different steps from the
    // credential paths, which is why it is separate in the walker and in the README.
    it('does no credential work', async () => {
      const { guard, repo } = build()
      await codeOf(guard.canActivate(contextFor(routes.Undeclared, 'bare', request(sentinelKey()))))
      await codeOf(guard.canActivate(contextFor(routes.Undeclared, 'bare', request(undefined))))
      expect(repo.calls).toEqual([])
    })

    // The verb is client-supplied and the pattern is host-authored; neither reaches the log.
    it('writes nothing of the method or the route to the log', async () => {
      const { guard, errors } = build()
      const req = request(sentinelKey(), {
        method: 'GET\nforged: entry',
        route: { path: '/a\r\nb' }
      })
      await codeOf(guard.canActivate(contextFor(routes.Undeclared, 'bare', req)))
      expect(errors).toEqual([eventOf('AUTH_API_KEY_REFUSED', { reason: 'unscoped_route' })])
      expect(JSON.stringify(errors)).not.toContain('forged')
    })

    // It is an audit event too, and the log records the refusal of an unscoped route.
    it('is audited and logged as a refused unscoped route', async () => {
      const { guard, events, errors } = build()
      await codeOf(guard.canActivate(contextFor(routes.Undeclared, 'bare', request(sentinelKey()))))
      expect(events[0]?.event).toMatchObject({
        outcome: 'denied',
        reason: 'route_undeclared',
        keyId: null,
        route: '/videos/:id',
        requiredScopes: []
      })
      expect(errors).toEqual([eventOf('AUTH_API_KEY_REFUSED', { reason: 'unscoped_route' })])
    })
  })

  describe('the audit hook', () => {
    // One event per request, for the admitted one and for every kind of refusal.
    it('fires exactly once for every outcome', async () => {
      const { guard, events } = build()
      await guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey())))
      await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request('garbage'))))
      await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request(undefined))))
      expect(events.map((e) => [e.event.outcome, e.event.reason])).toEqual([
        ['allowed', null],
        ['denied', 'malformed'],
        ['denied', 'missing']
      ])
    })

    // `constructor` is a legal header name and also a member every object inherits: a request that
    // sends no such header carries no key.
    it('reports a key as missing when the configured header is only inherited', async () => {
      const opts = makeOptions({ header: 'constructor' })
      const verifier = new ApiKeyVerifierService(
        new MemoryApiKeyRepository([makeRow()]),
        new FakeClock(),
        opts,
        { record: jest.fn() } as never
      )
      const reasons: unknown[] = []
      const guard = new ApiKeyGuard(new Reflector(), verifier, opts, {
        onApiKeyRequest: (event) => {
          reasons.push(event.reason)
        }
      })

      await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request(undefined))))

      expect(reasons).toEqual(['missing'])
    })

    // The event names the label, the route pattern, the method, the scopes and the address.
    it('carries label, route, method, scopes and address', async () => {
      const { guard, events } = build()
      await guard.canActivate(contextFor(routes.Plain, 'both', request(sentinelKey())))
      expect(events[0]?.event).toEqual({
        outcome: 'allowed',
        reason: null,
        keyId: KEY_ID,
        label: 'automation',
        method: 'GET',
        route: '/videos/:id',
        requiredScopes: ['read', 'operate'],
        anyOfScopes: [],
        ip: '10.0.0.7'
      })
    })

    // Scenario: behind a trusted proxy `req.ip` is a string the caller wrote that is not an
    // address. Expected: the audit event and the hook context both carry the nearest address
    // instead. Why: both reach the consumer's audit sink, which trusts them.
    it('records an address, never a caller-written string, in the event and the context', async () => {
      const { guard, events } = build()
      const written = `junk-${'x'.repeat(300)}`
      await guard.canActivate(
        contextFor(
          routes.Plain,
          'both',
          request(sentinelKey(), {
            ip: written,
            ips: [written],
            socket: { remoteAddress: '10.0.0.1' }
          })
        )
      )
      expect(events[0]?.event.ip).toBe('10.0.0.1')
      expect(events[0]?.context.ip).toBe('10.0.0.1')
    })

    // A refusal for a wrong secret still names the label the attempt claimed.
    it('names the claimed key on a wrong secret and none on an unknown one', async () => {
      const { guard, events } = build()
      await codeOf(
        guard.canActivate(
          contextFor(routes.Plain, 'read', request(formatApiKey('bak', KEY_ID, 'A'.repeat(43))))
        )
      )
      await codeOf(
        guard.canActivate(
          contextFor(
            routes.Plain,
            'read',
            request(formatApiKey('bak', '5a1d9e40-7b3c-4f6a-8c21-0e9d4b6a3f12', SENTINEL_SECRET))
          )
        )
      )
      expect(events[0]?.event).toMatchObject({
        reason: 'wrong_secret',
        keyId: KEY_ID,
        label: 'automation'
      })
      expect(events[1]?.event).toMatchObject({ reason: 'unknown', keyId: null, label: null })
    })

    // A scope refusal reports who was refused, so an operator sees which machine is misconfigured.
    it('names the key on a scope refusal', async () => {
      const { guard, events } = build({ rows: [makeRow({ scopes: ['read'] })] })
      await codeOf(guard.canActivate(contextFor(routes.Plain, 'both', request(sentinelKey()))))
      expect(events[0]?.event).toMatchObject({
        reason: 'scope_insufficient',
        keyId: KEY_ID,
        label: 'automation'
      })
    })

    // A route with no matched pattern reports an empty route, never the raw URL.
    it('reports an empty route when the framework matched no pattern', async () => {
      const { guard, events } = build()
      await guard.canActivate(
        contextFor(routes.Plain, 'read', request(sentinelKey(), { route: undefined }))
      )
      await guard.canActivate(
        contextFor(routes.Plain, 'read', request(sentinelKey(), { route: { path: /raw/ } }))
      )
      expect(events.map((e) => e.event.route)).toEqual(['', ''])
    })

    // An absent client address becomes an empty string, as in every other hook context.
    it('uses an empty address when the request has none', async () => {
      const { guard, events } = build()
      const req = request(sentinelKey())
      delete req.ip
      await guard.canActivate(contextFor(routes.Plain, 'read', req))
      expect(events[0]?.event.ip).toBe('')
      expect(events[0]?.context.ip).toBe('')
    })

    // The hook context never carries the key header, whatever it is named, nor the user agent
    // of a request that did not send one.
    it('strips the key header from the context and defaults the user agent', async () => {
      const { guard, events } = build()
      const req = request(sentinelKey())
      delete req.headers['user-agent']
      await guard.canActivate(contextFor(routes.Plain, 'read', req))
      expect(events[0]?.context.userAgent).toBe('')
      expect(events[0]?.context.sanitizedHeaders).toEqual({ 'x-trace': 'abc' })
    })

    // A header configured under a name the generic sanitizer would not catch is still removed.
    it('removes a custom key header the sanitizer does not know', async () => {
      const repo = new MemoryApiKeyRepository([makeRow()])
      const opts = makeOptions({ header: 'machine-credential' })
      const events: HookContext[] = []
      const verifier = new ApiKeyVerifierService(repo, new FakeClock(), opts, {
        record: jest.fn()
      } as never)
      const guard = new ApiKeyGuard(new Reflector(), verifier, opts, {
        onApiKeyRequest: (_e, context) => {
          events.push(context)
        }
      })
      await guard.canActivate(
        contextFor(
          routes.Plain,
          'read',
          request(undefined, { headers: { 'machine-credential': sentinelKey() } })
        )
      )
      expect(JSON.stringify(events[0])).not.toContain(SENTINEL_SECRET)
    })

    // No hook implemented, or an implementation without this method, is not an error.
    it.each([
      ['no hooks provider', null],
      ['a hooks object without the method', {}]
    ])('works with %s', async (_name, hooks) => {
      const { guard } = build({ hooks })
      await expect(
        guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey())))
      ).resolves.toBe(true)
    })

    describe('in required mode without a hook to call', () => {
      // Auditing was demanded and nothing can write it: admitting the request would be the one
      // outcome with no audit record at all, so it is refused and the misconfiguration is loud.
      it.each([
        ['no hooks provider', null],
        ['a hooks object without the method', {}]
      ])('denies a valid request with %s', async (_name, hooks) => {
        const { guard, errors } = build({ auditMode: 'required', hooks })
        const req = request(sentinelKey())
        expect(await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', req)))).toBe(
          AUTH_ERROR_CODES.INTERNAL
        )
        expect(req.apiKey).toBeUndefined()
        expect(errors).toEqual([eventOf('AUTH_API_KEY_REFUSED', { reason: 'audit_hook_missing' })])
      })
    })

    describe('in best-effort mode', () => {
      // A failing hook never changes the answer, however it fails.
      it.each([
        ['rejects', () => Promise.reject(new Error('siem down')), 'rejected'],
        [
          'throws synchronously',
          () => {
            throw new Error('siem down')
          },
          'threw'
        ]
      ])('admits the request when the hook %s', async (_name, onApiKeyRequest, how) => {
        const { guard, errors } = build({ hooks: { onApiKeyRequest } })
        await expect(
          guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey())))
        ).resolves.toBe(true)
        await new Promise((resolve) => setImmediate(resolve))
        expect(errors).toEqual([eventOf('AUTH_HOOK_FAILED', { hook: 'onApiKeyRequest', how })])
      })

      // The request does not wait for a slow hook.
      it('does not await the hook', async () => {
        let release: () => void = () => undefined
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const { guard } = build({ hooks: { onApiKeyRequest: () => gate } })
        await expect(
          guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey())))
        ).resolves.toBe(true)
        release()
      })
    })

    describe('in required mode', () => {
      // The hook is awaited: the request is admitted only after the audit row is accepted.
      it('awaits the hook before admitting', async () => {
        const order: string[] = []
        const { guard } = build({
          auditMode: 'required',
          hooks: {
            onApiKeyRequest: async () => {
              await new Promise((resolve) => setImmediate(resolve))
              order.push('hook')
            }
          }
        })
        await guard.canActivate(contextFor(routes.Plain, 'read', request(sentinelKey())))
        order.push('admitted')
        expect(order).toEqual(['hook', 'admitted'])
      })

      // A failing hook DENIES an otherwise valid request: fail closed.
      it('denies a valid request when the hook fails', async () => {
        const { guard, errors } = build({
          auditMode: 'required',
          hooks: { onApiKeyRequest: () => Promise.reject(new Error('row not written')) }
        })
        const req = request(sentinelKey())
        expect(await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', req)))).toBe(
          AUTH_ERROR_CODES.INTERNAL
        )
        expect(req.apiKey).toBeUndefined()
        expect(errors).toEqual([
          eventOf('AUTH_HOOK_FAILED', { hook: 'onApiKeyRequest', how: 'threw' })
        ])
      })

      // A refusal stays the refusal it was even when its own audit row cannot be written.
      it('keeps the original refusal when the hook fails on a denial', async () => {
        const { guard } = build({
          auditMode: 'required',
          hooks: { onApiKeyRequest: () => Promise.reject(new Error('row not written')) }
        })
        expect(
          await codeOf(guard.canActivate(contextFor(routes.Plain, 'read', request('garbage'))))
        ).toBe(AUTH_ERROR_CODES.API_KEY_INVALID)
      })
    })
  })

  describe('the key never leaks', () => {
    // Every refusal path is driven with a recognisable key. Neither the full key nor its secret
    // may appear in a log line, an exception, the hook event, the hook context or the request.
    it.each([
      ['admitted', {}, 'Plain', 'read', (): undefined => undefined],
      [
        'wrong secret',
        {},
        'Plain',
        'read',
        (): string => formatApiKey('bak', KEY_ID, `${SENTINEL_SECRET.slice(1)}Z`)
      ],
      [
        'unknown id',
        {},
        'Plain',
        'read',
        (): string => formatApiKey('bak', '5a1d9e40-7b3c-4f6a-8c21-0e9d4b6a3f12', SENTINEL_SECRET)
      ],
      [
        'revoked',
        { revokedAt: new Date('2020-01-01') },
        'Plain',
        'read',
        (): undefined => undefined
      ],
      [
        'expired',
        { expiresAt: new Date('2020-01-01') },
        'Plain',
        'read',
        (): undefined => undefined
      ],
      ['missing scope', { scopes: ['read'] }, 'Plain', 'both', (): undefined => undefined],
      ['undeclared route', {}, 'Undeclared', 'bare', (): undefined => undefined],
      ['malformed', {}, 'Plain', 'read', (): string => `${sentinelKey()}!`]
    ])('%s', async (_name, patch, cls, method, header) => {
      const capturedLogs: unknown[] = []
      jest.spyOn(Logger.prototype, 'warn').mockImplementation((m) => {
        capturedLogs.push(m)
      })
      const { guard, events, errors } = build({ rows: [makeRow(patch)] })
      const req = request(header() ?? sentinelKey())
      let thrown: unknown
      try {
        await guard.canActivate(contextFor(routes[cls as keyof Routes], method, req))
      } catch (err) {
        thrown = err
      }
      const everything = JSON.stringify([
        events,
        errors,
        capturedLogs,
        thrown instanceof Error
          ? [
              thrown.message,
              thrown.stack,
              (thrown as unknown as { getResponse(): unknown }).getResponse()
            ]
          : [],
        req.apiKey ?? null
      ])
      expect(everything).not.toContain(SENTINEL_SECRET)
      expect(everything).not.toContain(sentinelKey())
      expect(everything).not.toContain(SENTINEL_SECRET.slice(1))
    })
  })
})
