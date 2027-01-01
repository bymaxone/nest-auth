/**
 * @fileoverview How an operation's error list becomes OpenAPI response objects: the layer
 * vocabulary an entry can name, `errorResponses`, which turns a list into status-keyed responses
 * carrying the `error.code` values in `x-bymax-error-codes`, and `envelopeSchema`, the body those
 * responses describe. The per-operation lists are in `operation-errors.ts`.
 *
 * Each response object has a `description` and the extension. With `openapi.errorBodies: 'nested'`
 * (the default) it also has an `application/json` body: the `{ error: { code, message, details } }`
 * envelope that `AuthExceptionFilter` writes, and that Nest's own handler writes unchanged for every
 * exception this library throws, with `code` restricted to the codes listed. With `'none'` it has
 * no `content` key. A status that the consumer's own scan already describes with a
 * body keeps the scanned description; `openapi-error-responses.e2e-spec.ts` asserts that the
 * library's own controllers describe none of the statuses contributed here.
 *
 * @layer OpenAPI
 */
import { STATUS_CODES } from 'node:http'

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_STATUS } from '../errors/auth-error-codes'
import type { AuthErrorCode } from '../errors/auth-error-codes'
import { registrySlotOf } from '../utils/registry-tenant-resolver'

/** The OpenAPI extension holding the `error.code` values a response can carry. */
export const ERROR_CODES_EXTENSION = 'x-bymax-error-codes'

/** The response header a refusal that names a wait carries. */
const RETRY_AFTER_HEADER = 'Retry-After'

/**
 * `Retry-After` as the document declares it: optional, because only a refusal that names a wait
 * sets it (the throttle guard always does; `resend` does for its interval and its ceiling), and a
 * status can also carry codes that name none.
 */
const RETRY_AFTER_DECLARATION: Readonly<Record<string, unknown>> = {
  [RETRY_AFTER_HEADER]: {
    description:
      'Whole seconds to wait before retrying. Sent when the refusal names a wait; a refusal at ' +
      'this status that names none omits it.',
    schema: { type: 'integer', minimum: 1 }
  }
}

/** The status the encoding guard answers, which is not the status of the code it carries. */
const UNSUPPORTED_MEDIA_TYPE = 415

/**
 * A source of error codes that a guard or pipe shares across operations, named once here rather
 * than repeated on every row. Each name stands for route metadata the conformance spec reads back:
 * a row that names one the route does not carry, or omits one it does, fails that spec.
 */
export type ErrorLayer =
  /** `TrustedOriginGuard`, on a method that is not safe: `auth.untrusted_origin`. */
  | 'origin'
  /** `RequestEncodingGuard`, on a method with a body whose route checks it: `415 auth.validation`. */
  | 'encoding'
  /** The validation pipe, on a handler that takes a DTO: `400 auth.validation`. */
  | 'dto'
  /** `AuthRateLimitGuard`, on a throttled handler, when `rateLimit.enabled`. */
  | 'throttle'
  /** `JwtAuthGuard`. */
  | 'jwt'
  /** `JwtPlatformGuard`. */
  | 'platformJwt'
  /** `UserStatusGuard`. */
  | 'accountStatus'
  /** `WorkspaceGuard`. */
  | 'workspace'
  /** A route the tenant gate can refuse: `auth.tenant_suspended`, `auth.tenant_not_found`, in `enforce`. */
  | 'tenant'
  /**
   * A route whose tenant is resolved from the request (the host or the body) through
   * `tenantIdResolver`, so the registry resolver answers `auth.tenant_not_found` for an unknown host
   * in `observe` too. The OAuth callback is not one: its tenant comes from the stored state.
   */
  | 'tenantHost'

/** One row of {@link OPERATION_ERRORS}: the shared layers first, then the handler's own codes. */
export type ErrorSource = ErrorLayer | AuthErrorCode

/**
 * The codes each layer contributes at their catalogue status. `encoding` lists none here because
 * its code is answered at `415`, not at the catalogue status; {@link errorResponses} adds it.
 */
const LAYER_CODES: Readonly<Record<ErrorLayer, readonly AuthErrorCode[]>> = {
  origin: ['auth.untrusted_origin'],
  encoding: [],
  dto: ['auth.validation'],
  throttle: ['auth.too_many_requests'],
  jwt: ['auth.token_invalid'],
  // The guard reads the administrator's stored status on every request (`platform.checkStatus`) and
  // refuses an enrolled session that has not cleared its challenge. The enrolment-only refusal is
  // listed on the routes that do not carry `@AllowMfaEnrollment()`, not here.
  platformJwt: [
    'auth.token_invalid',
    'auth.platform_auth_required',
    'auth.mfa_required',
    'auth.account_banned',
    'auth.account_suspended',
    'auth.pending_approval',
    'auth.account_inactive'
  ],
  accountStatus: [
    'auth.token_invalid',
    'auth.email_not_verified',
    'auth.account_pending_deletion',
    'auth.account_banned',
    'auth.account_suspended',
    'auth.pending_approval',
    'auth.account_inactive'
  ],
  workspace: [
    'auth.validation',
    'auth.workspace_not_found',
    'auth.workspace_pending_deletion',
    'auth.workspace_suspended',
    'auth.insufficient_workspace_role'
  ],
  // Both tenant layers answer by mode; `errorResponses` decides which of these codes a deployment
  // can produce.
  tenant: ['auth.tenant_suspended', 'auth.tenant_not_found'],
  tenantHost: ['auth.tenant_not_found']
}

/**
 * What the tenant gate can refuse in a deployment: its mode and whether `tenantIdResolver` is the
 * registry resolver, which refuses an unknown host in `observe` as well.
 */
export interface TenantExposure {
  readonly mode: ResolvedOptions['tenants']['mode']
  readonly registry: boolean
}

/** The exposure of a deployment whose tenant gate is off: the tenant layers add nothing. */
const TENANT_GATE_OFF: TenantExposure = { mode: 'off', registry: false }

/**
 * The tenant exposure of resolved options.
 *
 * @param options - The resolved options.
 * @returns The mode and whether the resolver is the registry resolver.
 */
export function tenantExposureOf(options: ResolvedOptions): TenantExposure {
  return {
    mode: options.tenants.mode,
    registry: registrySlotOf(options.tenantIdResolver) !== undefined
  }
}

/** Whether a tenant layer contributes its codes to a deployment. */
function tenantLayerApplies(layer: 'tenant' | 'tenantHost', tenant: TenantExposure): boolean {
  if (tenant.mode === 'enforce') return layer === 'tenant'
  return layer === 'tenantHost' && tenant.mode === 'observe' && tenant.registry
}

/** Whether a row entry names a layer rather than a code. */
export function isLayer(source: ErrorSource): source is ErrorLayer {
  return Object.hasOwn(LAYER_CODES, source)
}

/** The body the error responses declare: see `BymaxAuthModuleOptions.openapi.errorBodies`. */
export type ErrorBodies = ResolvedOptions['openapi']['errorBodies']

/** The response objects of one operation, keyed by status. */
export type ErrorResponses = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/**
 * Builds the error responses of one operation.
 *
 * @param sources - The operation's row of {@link OPERATION_ERRORS}.
 * @param rateLimited - Whether the deployment enabled `rateLimit`; `throttle` adds nothing without it.
 * @param bodies - `'nested'` declares the envelope's schema as each response's `content`; `'none'`
 *   declares no `content`.
 * @param tenant - The tenant gate's mode and resolver, which the tenant layers answer by; defaults
 *   to a gate that is off.
 * @returns One response per status, each listing its codes sorted.
 */
export function errorResponses(
  sources: readonly ErrorSource[],
  rateLimited: boolean,
  bodies: ErrorBodies,
  tenant: TenantExposure = TENANT_GATE_OFF
): ErrorResponses {
  const byStatus = new Map<number, Set<AuthErrorCode>>()
  const add = (status: number, code: AuthErrorCode): void => {
    const codes = byStatus.get(status) ?? new Set<AuthErrorCode>()
    byStatus.set(status, codes.add(code))
  }
  for (const source of sources) {
    if (source === 'encoding') add(UNSUPPORTED_MEDIA_TYPE, 'auth.validation')
    else if (source === 'throttle' && !rateLimited) continue
    else if (
      (source === 'tenant' || source === 'tenantHost') &&
      !tenantLayerApplies(source, tenant)
    )
      continue
    else
      for (const code of isLayer(source) ? LAYER_CODES[source] : [source])
        add(AUTH_ERROR_STATUS[code], code)
  }
  const responses: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const [status, set] of byStatus) {
    const codes = [...set].sort()
    responses[String(status)] = {
      // Every status in the catalogue has a reason phrase; `operation-errors.spec.ts` asserts it.
      description: `${String(STATUS_CODES[status])}: ${codes.join(', ')}`,
      [ERROR_CODES_EXTENSION]: codes,
      ...(set.has('auth.too_many_requests') && { headers: RETRY_AFTER_DECLARATION }),
      ...(bodies === 'nested' && {
        content: { 'application/json': { schema: envelopeSchema(codes) } }
      })
    }
  }
  return responses
}

/**
 * The schema of the body an error answers with, its `code` restricted to `codes`.
 *
 * @param codes - The codes one status of one operation can carry.
 * @returns An inline schema of the `{ error: { code, message, details } }` envelope.
 */
export function envelopeSchema(codes: readonly AuthErrorCode[]): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message', 'details'],
        properties: {
          code: { type: 'string', enum: codes },
          message: { type: 'string' },
          // `null` for most codes; the validation pipe puts the failing fields here.
          details: { nullable: true }
        }
      }
    }
  }
}
