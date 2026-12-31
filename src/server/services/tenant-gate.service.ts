/**
 * @fileoverview The tenant gate: what the library knows about a tenant, from the registry through
 * one shared cache.
 *
 * In `observe` mode the gate refuses nothing. Each credential flow reports the tenant its resolver
 * decided; a tenant the registry does not hold is logged once per window and counted, and a
 * registry outage is only logged. In `enforce` mode `assertUsable` refuses an unregistered tenant
 * (404), a suspended or pending-deletion one (403) and a registry that cannot answer (503), and
 * counts each refusal. The gate also resolves a host to its owner for `registryTenantResolver` and
 * answers the public probe.
 *
 * @layer Services
 */

import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit
} from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import type { Response } from 'express'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_REGISTERED_CONTROLLERS,
  BYMAX_AUTH_TENANT_REGISTRY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { AuthTenant, ITenantRegistry } from '../interfaces/tenant-registry.interface'
import { AuthMetricsTally, type TenantRefusalReason } from '../observability/auth-metrics-tally'
import { logEvent, logStore } from '../observability/log-event'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import { AuthRedisService } from '../redis/auth-redis.service'
import { normaliseHost } from '../utils/normalise-host'
import { registrySlotOf, type RegistryResolverSlot } from '../utils/registry-tenant-resolver'
import { Pinned, checked, pinned } from '../utils/settle'
import { forgetDeletionDue, reportDeletionDue } from './tenant-deletion-due'
import { TenantRegistryCache, type GateTenant } from './tenant-registry-cache'

/** The longest host name DNS allows, in characters. */
const MAX_PROBE_HOST_LENGTH = 253

/** The cache policy of a probe answer. */
const PROBE_CACHE_CONTROL = 'public, max-age=60'

/** The body of a probe answer. */
export interface TenantProbeResponse {
  readonly exists: boolean
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u

/** What observe mode reports about a tenant it let through. */
type ObservedReason = Extract<
  TenantRefusalReason,
  'unregistered_observed' | 'suspended_observed' | 'pending_deletion_observed'
>

/** What enforce mode refuses a tenant for. */
type RefusedReason = Extract<TenantRefusalReason, 'not_found' | 'suspended' | 'pending_deletion'>

/** The reasons the gate counts and logs for a tenant it found unusable, in either mode. */
type ReportedReason = ObservedReason | RefusedReason

/** Whether the reason is a tenant the registry does not hold. */
function isUnregistered(reason: ReportedReason): boolean {
  return reason === 'unregistered_observed' || reason === 'not_found'
}

/** The reason a looked-up tenant would be refused once the gate enforces, or `null` for a usable one. */
function observedReason(tenant: GateTenant | null): ObservedReason | null {
  if (tenant === null) return 'unregistered_observed'
  if (tenant.status === 'suspended') return 'suspended_observed'
  return tenant.status === 'pending_deletion' ? 'pending_deletion_observed' : null
}

/**
 * Looks tenants up through the registry and its cache.
 *
 * Exported from the package barrel for the admin subpath, which overwrites cached entries; a host never builds it.
 */
@Injectable()
export class TenantGateService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TenantGateService.name)
  private readonly cache: TenantRegistryCache | null
  private bound: RegistryResolverSlot | null = null
  private hooksRead = false
  private hooks: IAuthHooks | undefined

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(BYMAX_AUTH_REGISTERED_CONTROLLERS) private readonly mounted: RegisteredControllers,
    @Optional()
    @Inject(BYMAX_AUTH_TENANT_REGISTRY)
    private readonly registry?: ITenantRegistry | null,
    @Optional() @Inject(AuthMetricsTally) private readonly tally?: AuthMetricsTally,
    @Optional() @Inject(ModuleRef) private readonly moduleRef?: ModuleRef
  ) {
    this.cache =
      this.registry && options.tenants.mode !== 'off'
        ? new TenantRegistryCache(this.registry, this.redis, options.tenants.cacheTtlSeconds)
        : null
  }

  /**
   * Checks the wiring and binds the resolver, when the host passed `registryTenantResolver`.
   *
   * @throws {Error} When the mode asks for a registry that is not provided, when the probe or the
   *   registry resolver is on with the mode off, or when the resolver already serves another module.
   */
  onModuleInit(): void {
    const { mode } = this.options.tenants
    if (mode !== 'off' && !this.registry) {
      throw new Error(
        `[BymaxAuthModule] tenants.mode is '${mode}' but no BYMAX_AUTH_TENANT_REGISTRY provider ` +
          'is registered. Provide an ITenantRegistry in extraProviders, or set tenants.mode to off.'
      )
    }
    if (mode !== 'off' && this.registry) {
      for (const method of ['findById', 'findByHostLabel', 'findByDomain'] as const) {
        if (typeof this.registry[method] !== 'function') {
          throw new Error(
            `[BymaxAuthModule] tenants.mode is '${mode}' but the bound registry has no ` +
              `ITenantRegistry.${method}(). Implement it, or set tenants.mode to off.`
          )
        }
      }
    }
    if (mode === 'off' && this.mounted.tenantProbe) {
      throw new Error(
        '[BymaxAuthModule] controllers.tenantProbe needs tenants.mode other than off.'
      )
    }
    const slot = registrySlotOf(this.options.tenantIdResolver)
    if (slot === undefined) {
      if (this.mounted.tenantProbe) {
        throw new Error(
          '[BymaxAuthModule] controllers.tenantProbe needs registryTenantResolver as the ' +
            'tenantIdResolver: the probe answers from the same base domain the resolver holds.'
        )
      }
      return
    }
    if (mode === 'off') {
      throw new Error('[BymaxAuthModule] registryTenantResolver needs tenants.mode other than off.')
    }
    if (slot.gate !== null) {
      throw new Error(
        '[BymaxAuthModule] this registryTenantResolver is bound to another module; create one ' +
          'resolver per module.'
      )
    }
    slot.gate = this
    this.bound = slot
  }

  /** Releases the resolver, only when it still serves this gate. */
  onModuleDestroy(): void {
    if (this.bound !== null && this.bound.gate === this) this.bound.gate = null
    this.bound = null
  }

  /** The base domain of the bound `registryTenantResolver`, or `null` when none is bound. */
  get baseDomain(): string | null {
    return this.bound?.baseDomain ?? null
  }

  /**
   * Overwrites the cached entries of a tenant the library has just written.
   *
   * Does nothing when no registry is bound or `tenants.mode` is `off`, which keep no cache.
   *
   * @param tenant - The row the registry returned for the write.
   * @param created - `true` for the write that created the tenant: it replaces whatever the id entry holds.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the cache cannot be written.
   */
  @Pinned()
  async remember(tenant: AuthTenant, created = false): Promise<void> {
    if (this.cache === null) return
    await pinned(this.cache.remember(tenant, created))
  }

  /**
   * Finds the tenant that owns a normalised host.
   *
   * An IP address owns nothing and is answered before the cache or the registry is read.
   *
   * @param host - A host from {@link normaliseHost}, port removed.
   * @param baseDomain - The domain host labels live under, or `null` to look custom domains only.
   * @returns The tenant, or `null`.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the registry cannot answer.
   */
  @Pinned()
  async resolveHost(host: string, baseDomain: string | null): Promise<GateTenant | null> {
    if (this.cache === null || host.startsWith('[') || IPV4.test(host)) return null
    if (host === baseDomain) return null
    let found: GateTenant | null
    if (baseDomain !== null && host.endsWith(`.${baseDomain}`)) {
      const label = host.slice(0, host.length - baseDomain.length - 1)
      if (label.includes('.') || this.options.tenants.reservedLabels.includes(label)) return null
      found = checked(await pinned(this.cache.findByHostLabel(label)))
    } else {
      found = checked(await pinned(this.cache.findByDomain(host)))
    }
    await pinned(this.noteDue(this.cache, found))
    return checked(found)
  }

  /**
   * Finds the tenant that owns the host of a request, and counts and logs the refusal the resolver will raise.
   *
   * An unknown host is counted under `not_found` on every lookup, in `observe` mode too, and logged as
   * `AUTH_TENANT_HOST_UNKNOWN` once per window under one fixed key: the host belongs to the caller, so it
   * names no key and no log field. A registry that cannot answer is counted once under `registry_unavailable`
   * and logged as `AUTH_STORE_FAILED` on every failed lookup, and the same error is rethrown. A failed log
   * changes nothing.
   *
   * @param hostname - The request's host name, as the resolver was given it.
   * @param baseDomain - The domain host labels live under.
   * @returns The tenant, or `null` for a host that does not parse or that no tenant owns.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the registry cannot answer.
   */
  @Pinned()
  async resolveRequestHost(hostname: string, baseDomain: string): Promise<GateTenant | null> {
    const host = normaliseHost(hostname)
    let found: GateTenant | null = null
    try {
      if (host !== null) found = await pinned(this.resolveHost(host.host, baseDomain))
    } catch (error: unknown) {
      this.tally?.tenantRefusal('registry_unavailable')
      logStore(this.logger, 'AUTH_STORE_FAILED', 'tenant_host_lookup', error)
      throw error
    }
    if (found === null) await pinned(this.reportUnknownHost())
    return checked(found)
  }

  /** Counts a host nobody owns, then logs it once per window; a failed log changes nothing. */
  private async reportUnknownHost(): Promise<void> {
    this.tally?.tenantRefusal('not_found')
    try {
      const ttl = Math.max(1, this.options.tenants.cacheTtlSeconds)
      if (await pinned(this.redis.setIfAbsent('tn:host_unknown', '1', ttl))) {
        logEvent(this.logger, 'AUTH_TENANT_HOST_UNKNOWN')
      }
    } catch (error: unknown) {
      logStore(this.logger, 'AUTH_STORE_DEGRADED', 'tenant_registry_observe', error)
    }
  }

  /**
   * Forgets that a scheduled deletion instant was reported, once the deletion is cancelled.
   *
   * Does nothing when no registry is bound or `tenants.mode` is `off`.
   *
   * @param tenantId - The tenant.
   * @param scheduledFor - The instant that was scheduled.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the store cannot be written.
   */
  @Pinned()
  async forgetDeletionDue(tenantId: string, scheduledFor: Date): Promise<void> {
    if (this.cache === null) return
    try {
      await pinned(forgetDeletionDue(this.redis, tenantId, scheduledFor))
    } catch (error: unknown) {
      throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, undefined, {
        cause: error
      })
    }
  }

  /**
   * The hooks of the host, read from the container on first use instead of injected: the host's
   * hooks class may itself inject a service that holds this gate, and an edge from the gate to the
   * hooks would close that cycle, which Nest resolves by leaving one end empty. A hooks provider
   * that is request or transient scoped reads as no hooks, and is said once.
   */
  private hostHooks(): IAuthHooks | undefined {
    if (!this.hooksRead) {
      this.hooksRead = true
      try {
        this.hooks = this.moduleRef?.get<IAuthHooks>(BYMAX_AUTH_HOOKS)
      } catch {
        this.hooks = undefined
        // The module always binds the hooks, so what Nest throws here is a request or transient scoped provider,
        // which a singleton cannot hold; that is said instead of read as no hooks.
        this.logger.warn(
          'BYMAX_AUTH_HOOKS is not a singleton provider, so the tenant gate cannot deliver ' +
            'auth.tenant.deletion_due to it. Declare the hooks class without a request or transient scope.'
        )
      }
    }
    return this.hooks
  }

  private async noteDue(cache: TenantRegistryCache, tenant: GateTenant | null): Promise<void> {
    if (tenant === null) return
    await pinned(
      reportDeletionDue(
        this.redis,
        this.hostHooks(),
        this.logger,
        (id) => cache.readStore(id),
        tenant,
        new Date()
      )
    )
  }

  /**
   * Answers the public probe: does a tenant own this host.
   *
   * @param input - The raw `host` query value.
   * @returns `true` for any tenant that exists, whatever its status.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the registry cannot answer.
   */
  @Pinned()
  async probe(input: string): Promise<boolean> {
    const host = normaliseHost(input)
    if (host === null || host.port !== null) return false
    return (await pinned(this.resolveHost(host.host, this.baseDomain))) !== null
  }

  /**
   * Answers whether a host belongs to a tenant the registry holds, for the origin check of the central OAuth
   * callback: a tenant of any status owns its host, so a suspended tenant's person returns to their own address
   * and meets the refusal there.
   *
   * Answers `false` without reading the registry when no `registryTenantResolver` is bound to this gate: a
   * registry that no resolver reads decides nothing about which hosts reach this deployment.
   *
   * @param host - A host from {@link normaliseHost}, port removed.
   * @returns `true` when a tenant owns the host.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the registry cannot answer; the failure is
   *   counted once under `registry_unavailable`.
   */
  @Pinned()
  async isHostAllowed(host: string): Promise<boolean> {
    if (this.bound === null) return false
    try {
      return (await pinned(this.resolveHost(host, this.bound.baseDomain))) !== null
    } catch (error: unknown) {
      this.tally?.tenantRefusal('registry_unavailable')
      throw error
    }
  }

  /**
   * Answers a `GET tenants/probe` with its cache headers.
   *
   * A value that is not a string, or is longer than a host name can be, answers `{ exists: false }`
   * without reading the registry. Every answer is cacheable for a minute; a refusal the library
   * raises is marked `no-store` and rethrown, and any other failure is rethrown untouched.
   *
   * @param host - The raw `host` query value.
   * @param res - The response; only its header setter is used.
   * @returns `{ exists }`.
   * @throws {AuthException} `auth.tenant_registry_unavailable` (503, `no-store`) when the registry cannot answer.
   */
  @Pinned()
  async respondToProbe(
    host: unknown,
    res: Pick<Response, 'setHeader'>
  ): Promise<TenantProbeResponse> {
    if (typeof host !== 'string' || host.length > MAX_PROBE_HOST_LENGTH) {
      res.setHeader('Cache-Control', PROBE_CACHE_CONTROL)
      return checked({ exists: false })
    }
    try {
      const exists = await pinned(this.probe(host))
      res.setHeader('Cache-Control', PROBE_CACHE_CONTROL)
      return checked({ exists })
    } catch (error: unknown) {
      if (error instanceof AuthException) res.setHeader('Cache-Control', 'no-store')
      throw error
    }
  }

  /**
   * Checks the tenant a credential flow resolved.
   *
   * In `observe` mode nothing is refused: a tenant the registry does not hold, one that is suspended
   * and one that is pending deletion are each counted on every lookup and logged once per window and
   * reason, and a registry failure is counted and logged. In `enforce` mode each of those is refused
   * and counted under its own reason. Does nothing in `off` mode.
   *
   * @param tenantId - The id the host's resolver decided.
   * @throws {AuthException} In `enforce` mode only: `auth.tenant_not_found` (404), `auth.tenant_suspended`
   *   (403, `details.status` is `suspended` or `pending_deletion`) or `auth.tenant_registry_unavailable` (503).
   */
  @Pinned()
  async assertUsable(tenantId: string): Promise<void> {
    if (this.cache === null) return
    const enforcing = this.options.tenants.mode === 'enforce'
    let found: GateTenant | null
    try {
      found = await pinned(this.cache.findById(tenantId))
      await pinned(this.noteDue(this.cache, found))
    } catch (error: unknown) {
      this.tally?.tenantRefusal('registry_unavailable')
      if (!enforcing) {
        logStore(this.logger, 'AUTH_STORE_DEGRADED', 'tenant_registry_observe', error)
        return
      }
      logStore(this.logger, 'AUTH_STORE_FAILED', 'tenant_registry_lookup', error)
      throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, undefined, {
        cause: error
      })
    }
    if (enforcing) await pinned(this.refuseUnusable(tenantId, found))
    else await pinned(this.report(tenantId, observedReason(found)))
  }

  /** Counts, logs and throws for a tenant that enforce mode refuses; returns for an active one. */
  private async refuseUnusable(tenantId: string, tenant: GateTenant | null): Promise<void> {
    if (tenant === null) {
      await pinned(this.report(tenantId, 'not_found'))
      throw new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
    }
    const { status } = tenant
    if (status === 'active') return
    await pinned(this.report(tenantId, status))
    throw new AuthException(AUTH_ERROR_CODES.TENANT_SUSPENDED, { status })
  }

  /** Counts a tenant the gate saw as unusable, then logs it once per window; a failed log changes nothing. */
  private async report(tenantId: string, reason: ReportedReason | null): Promise<void> {
    if (reason === null) return
    // The registry answered, so the lookup is counted whatever happens to the log below.
    this.tally?.tenantRefusal(reason)
    try {
      await pinned(this.logOncePerWindow(tenantId, reason))
    } catch (error: unknown) {
      logStore(this.logger, 'AUTH_STORE_DEGRADED', 'tenant_registry_observe', error)
    }
  }

  private async logOncePerWindow(tenantId: string, reason: ReportedReason): Promise<void> {
    const ttl = Math.max(1, this.options.tenants.cacheTtlSeconds)
    const key = `tn:${isUnregistered(reason) ? 'unreg' : reason}:${sha256(tenantId)}`
    const first = await pinned(this.redis.setIfAbsent(key, '1', ttl))
    if (!first) return
    this.writeObserved(tenantId.slice(0, 128), reason)
  }

  /** Writes the event for a tenant id the flow decided, already cut to 128 characters. */
  private writeObserved(tenantId: string, reason: ReportedReason): void {
    if (isUnregistered(reason)) logEvent(this.logger, 'AUTH_TENANT_UNREGISTERED', { tenantId })
    else logEvent(this.logger, 'AUTH_TENANT_UNUSABLE', { tenantId, reason })
  }
}
