/**
 * @fileoverview Authenticates machine callers by service API key and enforces route scopes.
 *
 * @layer Guard
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'

import { BYMAX_AUTH_HOOKS, BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { API_KEY_ANY_SCOPES_KEY, API_KEY_SCOPES_KEY } from '../decorators/api-key-scopes.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { ApiKeyPrincipal, AuthApiKey } from '../interfaces/api-key-repository.interface'
import type {
  ApiKeyAccessEvent,
  ApiKeyDenyReason,
  HookContext,
  IAuthHooks
} from '../interfaces/auth-hooks.interface'
import { logEvent, logHook, logStore } from '../observability/log-event'
import { isServiceUnavailable } from '../redis/redis-outage'
import { ApiKeyVerifierService } from '../services/api-key-verifier.service'
import { applyFunction, freezeObject, hasOwn } from '../utils/captured-builtins'
import { resolveClientAddress } from '../utils/client-address'
import { assertRootIsStandard, rethrowRefusal } from '../utils/object-prototype-guard'
import { attachedApiKey } from '../utils/request-attachments'
import { runDetached } from '../utils/run-detached'
import { sanitizeHeaders } from '../utils/sanitize-headers'
import { pinned, PinnedMethods } from '../utils/settle'

/** The frozen copy of a verified key that a handler is allowed to see. */
function principalOf(key: ApiKeyPrincipal): ApiKeyPrincipal {
  return freezeObject({
    id: key.id,
    label: key.label,
    scopes: freezeObject([...key.scopes])
  })
}

/** A request after this guard admitted it. */
type ApiKeyRequest = Request & { apiKey?: ApiKeyPrincipal }

/**
 * Admits a request only when it presents a valid service key holding every scope the route
 * declares.
 *
 * **Fails closed.** A route this guard is bound to with no non-empty scope declaration is
 * refused before any credential is read, so a forgotten `@ApiKeyScopes` can never become an
 * open route. That branch deliberately takes different steps from the credential paths: it
 * depends on route configuration, not on the key, so there is nothing for the key to leak.
 *
 * Every request ends in exactly one `onApiKeyRequest` event, refusals included. The presented
 * key and its secret appear in no log line, exception, event or `request.apiKey`.
 *
 * @example
 * ```typescript
 * @ServiceKey('read')            // binds this guard and lets the route past the user JWT guards
 * @Get('videos')
 * list(@CurrentApiKey() key: ApiKeyPrincipal) { ... }
 * ```
 */
@Injectable()
@PinnedMethods('canActivate', 'refuse', 'audit')
export class ApiKeyGuard implements CanActivate {
  private readonly logger = new Logger(ApiKeyGuard.name)

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ApiKeyVerifierService) private readonly verifier: ApiKeyVerifierService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(BYMAX_AUTH_HOOKS) @Optional() private readonly hooks: IAuthHooks | null
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ApiKeyRequest>()
    const declared = this.declaredScopes(context)
    const base = {
      method: request.method,
      route: routePattern(request),
      requiredScopes: declared?.all ?? [],
      anyOfScopes: declared?.any ?? []
    }

    // Route configuration first, and before any credential work.
    if (declared === null) {
      logEvent(this.logger, 'AUTH_API_KEY_REFUSED', { reason: 'unscoped_route' })
      return await pinned(this.refuse(request, base, 'route_undeclared', null))
    }

    let verdict: Awaited<ReturnType<ApiKeyVerifierService['verify']>>
    try {
      verdict = await pinned(this.verifier.verify(this.presentedKey(request)))
    } catch (err: unknown) {
      rethrowRefusal(err)
      logStore(this.logger, 'AUTH_STORE_FAILED', 'api_key_lookup', err)
      await pinned(this.audit(request, { ...base, outcome: 'denied', reason: 'store_error' }))
      // A store that says it cannot answer is a 503 the client retries; any other fault is internal.
      throw isServiceUnavailable(err) ? err : new AuthException(AUTH_ERROR_CODES.INTERNAL)
    }

    assertRootIsStandard()
    if (!verdict.ok) {
      return await pinned(this.refuse(request, base, verdict.reason, verdict.key))
    }

    const { key } = verdict
    if (
      !declared.all.every((scope) => key.scopes.includes(scope)) ||
      (declared.any.length > 0 && !declared.any.some((scope) => key.scopes.includes(scope)))
    ) {
      return await pinned(this.refuse(request, base, 'scope_insufficient', key))
    }

    const delivered = await pinned(
      this.audit(request, { ...base, outcome: 'allowed', reason: null }, key)
    )
    assertRootIsStandard()
    // `required` audit mode: a request whose audit row could not be written is not admitted.
    if (!delivered) throw new AuthException(AUTH_ERROR_CODES.INTERNAL)

    request.apiKey = attachedApiKey.remember(request, principalOf(key))
    return true
  }

  /**
   * The route's scope declaration: handler over class, empty or malformed counting as none.
   *
   * @returns The scopes, or `null` when the route declares none.
   */
  private declaredScopes(
    context: ExecutionContext
  ): { all: readonly string[]; any: readonly string[] } | null {
    const all = this.declaredSet(context, API_KEY_SCOPES_KEY)
    const any = this.declaredSet(context, API_KEY_ANY_SCOPES_KEY)
    if (all === null || any === null || all.length + any.length === 0) return null
    return { all, any }
  }

  /** One declared set: empty when absent, `null` when what is stored is not a list of strings. */
  private declaredSet(context: ExecutionContext, key: symbol): readonly string[] | null {
    const declared = this.reflector.getAllAndOverride<unknown>(key, [
      context.getHandler(),
      context.getClass()
    ])
    if (declared === undefined) return []
    if (!Array.isArray(declared) || !declared.every((scope) => typeof scope === 'string')) {
      return null
    }
    return declared as string[]
  }

  /** Audits a denial and refuses with the code of its reason; never returns. */
  private async refuse(
    request: ApiKeyRequest,
    base: {
      method: string
      route: string
      requiredScopes: readonly string[]
      anyOfScopes: readonly string[]
    },
    reason: ApiKeyDenyReason,
    key: AuthApiKey | null
  ): Promise<never> {
    await pinned(this.audit(request, { ...base, outcome: 'denied', reason }, key))
    throw new AuthException(
      reason === 'route_undeclared'
        ? AUTH_ERROR_CODES.FORBIDDEN
        : reason === 'scope_insufficient'
          ? AUTH_ERROR_CODES.API_KEY_SCOPE_INSUFFICIENT
          : AUTH_ERROR_CODES.API_KEY_INVALID
    )
  }

  /**
   * Emits the audit event.
   *
   * @returns `false` only in `required` mode when the hook threw. In `best-effort` mode the hook
   *   is fired without being awaited and the result is always `true`.
   */
  private async audit(
    request: ApiKeyRequest,
    partial: {
      outcome: 'allowed' | 'denied'
      reason: ApiKeyDenyReason | null
      method: string
      route: string
      requiredScopes: readonly string[]
      anyOfScopes: readonly string[]
    },
    key: AuthApiKey | null = null
  ): Promise<boolean> {
    const hook = this.hooks?.onApiKeyRequest
    if (hook === undefined) {
      // Auditing was demanded and nothing can write it, so the request is not admitted.
      if (this.options.apiKeys.auditMode !== 'required') return true
      logEvent(this.logger, 'AUTH_API_KEY_REFUSED', { reason: 'audit_hook_missing' })
      return false
    }
    const event: ApiKeyAccessEvent = {
      ...partial,
      keyId: key?.id ?? null,
      label: key?.label ?? null,
      ip: resolveClientAddress(request)
    }
    const context = this.hookContext(request)
    const run = (): Promise<void> | void => {
      const outcome = applyFunction(hook, this.hooks, [event, context])
      return outcome as Promise<void> | void
    }

    if (this.options.apiKeys.auditMode === 'required') {
      try {
        await pinned(run())
        return true
      } catch {
        logHook(this.logger, 'onApiKeyRequest', 'threw')
        return false
      }
    }
    runDetached(this.logger, run, 'onApiKeyRequest')
    return true
  }

  /** What the request sent under the configured header; a name it only inherits is not a header. */
  private presentedKey(request: ApiKeyRequest): unknown {
    const { header } = this.options.apiKeys
    return hasOwn(request.headers, header) ? Reflect.get(request.headers, header) : undefined
  }

  private hookContext(request: ApiKeyRequest): HookContext {
    const headers = Object.fromEntries(
      Object.entries(request.headers).filter(([name]) => name !== this.options.apiKeys.header)
    )
    return {
      ip: resolveClientAddress(request),
      userAgent: request.headers['user-agent'] ?? '',
      sanitizedHeaders: sanitizeHeaders(headers)
    }
  }
}

/** The matched route pattern (`/videos/:id`), never the concrete URL; empty when none matched. */
function routePattern(request: Request): string {
  const path: unknown = (request.route as { path?: unknown } | undefined)?.path
  return typeof path === 'string' ? path : ''
}
