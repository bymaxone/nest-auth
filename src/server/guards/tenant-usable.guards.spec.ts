/**
 * @fileoverview The tenant the token itself names, checked by `JwtAuthGuard` and `OptionalAuthGuard` once
 * the tenant the host resolves to has matched it.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { JwtService } from '@nestjs/jwt'

import { stubOf } from '../__tests__/stub-of'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import {
  brokenRegistry,
  gateOptions,
  realGate,
  TENANT_ID
} from '../oauth/__tests__/real-tenant-gate'
import type { RealGate, TenantStatus } from '../oauth/__tests__/real-tenant-gate'
import type { TenantRefusalReason } from '../observability/auth-metrics-tally'
import type { AuthRevocationService } from '../services/auth-revocation.service'
import type { TokenDeliveryService } from '../services/token-delivery.service'
import { JwtAuthGuard } from './jwt-auth.guard'
import { OptionalAuthGuard } from './optional-auth.guard'

type Mode = 'observe' | 'enforce'
type Guard = JwtAuthGuard | OptionalAuthGuard
type GuardClass = typeof JwtAuthGuard | typeof OptionalAuthGuard

const PAYLOAD = {
  jti: '11111111-2222-4333-8444-555555555555',
  sub: 'user-1',
  tenantId: TENANT_ID,
  role: 'member',
  type: 'dashboard',
  status: 'active',
  mfaEnabled: false,
  mfaVerified: false,
  iat: 1_000_000,
  exp: 9_999_999_999
}

/** How many AUTH_STORE_FAILED lines a run wrote, read from the logger the library writes to. */
function storeFailures(spy: jest.SpyInstance): string[] {
  return spy.mock.calls
    .map(([line]) => line as { event?: string; operation?: string })
    .filter((line) => line.event === 'AUTH_STORE_FAILED')
    .map((line) => String(line.operation))
}

/** A host guard written the usual Nest way, with a logger field of its own. It has to compile against the exported guard. */
class HostGuard extends JwtAuthGuard {
  private readonly logger = new Logger(HostGuard.name)

  /** The name its own logger carries. */
  loggerContext(): string {
    return String(Reflect.get(this.logger, 'context'))
  }
}

function contextFor(host: string): ExecutionContext {
  const request = { hostname: host }
  return stubOf<ExecutionContext>({
    getHandler: jest.fn().mockReturnValue(jest.fn()),
    getClass: jest.fn().mockReturnValue(jest.fn()),
    switchToHttp: jest.fn().mockReturnValue({ getRequest: () => request })
  })
}

function build(
  Guard: GuardClass,
  options: Pick<ResolvedOptions, 'tenants' | 'tenantIdResolver'>,
  gate: RealGate['gate'] | null,
  tokenTenant: string
): Guard {
  const jwt = stubOf<JwtService>({
    verify: jest.fn().mockReturnValue({ ...PAYLOAD, tenantId: tokenTenant })
  })
  const delivery = stubOf<TokenDeliveryService>({ extractAccessToken: jest.fn(() => 'token') })
  const revocation = stubOf<AuthRevocationService>({
    isAccessTokenRevoked: jest.fn(() => Promise.resolve(false))
  })
  const full = stubOf<ResolvedOptions>({
    ...options,
    enforceTenantBinding: true,
    jwt: stubOf<ResolvedOptions['jwt']>({ algorithm: 'HS256' })
  })
  return new Guard(jwt, delivery, revocation, new Reflector(), full, gate)
}

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (error) {
    if (!(error instanceof AuthException)) throw error
    const body = error.getResponse() as { error?: { code?: string } }
    return body.error?.code ?? null
  }
}

describe.each<[string, GuardClass]>([
  ['JwtAuthGuard', JwtAuthGuard],
  ['OptionalAuthGuard', OptionalAuthGuard]
])('%s checks the tenant of the token', (_name, Guard) => {
  const HOST = 'acme.app.example.com'

  it.each<[Mode, TenantStatus, string | null, TenantRefusalReason]>([
    ['enforce', 'suspended', 'auth.tenant_suspended', 'suspended'],
    ['enforce', 'pending_deletion', 'auth.tenant_suspended', 'pending_deletion'],
    ['observe', 'suspended', null, 'suspended_observed'],
    ['observe', 'pending_deletion', null, 'pending_deletion_observed']
  ])('%s: a %s tenant answers %s and counts %s', async (mode, status, code, reason) => {
    const options = gateOptions(mode, true)
    const { gate, tally } = await realGate(options, status)
    const guard = build(Guard, options, gate, TENANT_ID)

    await expect(codeOf(guard.canActivate(contextFor(HOST)))).resolves.toBe(code)
    expect(tally.snapshot().tenantRefusals[reason]).toBe(1)
  })

  it.each<[Mode, string | null]>([
    ['enforce', 'auth.tenant_not_found'],
    ['observe', null]
  ])('%s: a tenant the registry does not hold answers %s', async (mode, code) => {
    const options = {
      ...gateOptions(mode, false),
      tenantIdResolver: () => Promise.resolve('ghost')
    }
    const { gate, tally } = await realGate(options)
    const guard = build(Guard, options, gate, 'ghost')

    await expect(codeOf(guard.canActivate(contextFor(HOST)))).resolves.toBe(code)
    expect(
      tally.snapshot().tenantRefusals[mode === 'enforce' ? 'not_found' : 'unregistered_observed']
    ).toBe(1)
  })

  it.each<[Mode, string | null]>([
    ['enforce', 'auth.tenant_registry_unavailable'],
    ['observe', null]
  ])('%s: a registry that fails after the host matched answers %s', async (mode, code) => {
    const options = {
      ...gateOptions(mode, false),
      tenantIdResolver: () => Promise.resolve(TENANT_ID)
    }
    const { gate, tally } = await realGate(options, 'active', await brokenRegistry())
    const guard = build(Guard, options, gate, TENANT_ID)
    const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    await expect(codeOf(guard.canActivate(contextFor(HOST)))).resolves.toBe(code)
    expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
    expect(storeFailures(failures)).toEqual(mode === 'enforce' ? ['tenant_registry_lookup'] : [])
    failures.mockRestore()
  })

  it('answers the outage of the resolver as it is, logs it once and counts it once', async () => {
    const options = gateOptions('enforce', true)
    const { gate, tally } = await realGate(options, 'active', await brokenRegistry())
    const guard = build(Guard, options, gate, TENANT_ID)
    const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    await expect(codeOf(guard.canActivate(contextFor(HOST)))).resolves.toBe(
      'auth.tenant_registry_unavailable'
    )

    expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
    expect(storeFailures(failures)).toEqual(['tenant_host_lookup'])
    failures.mockRestore()
  })

  it.each([AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, AUTH_ERROR_CODES.SERVICE_UNAVAILABLE])(
    'writes one binding line for a resolver of the host that raises %s',
    async (code) => {
      const options = {
        ...gateOptions('enforce', false),
        tenantIdResolver: () => Promise.reject(new AuthException(code))
      }
      const guard = build(Guard, options, null, TENANT_ID)
      const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

      await expect(codeOf(guard.canActivate(contextFor(HOST)))).resolves.toBe(code)
      expect(storeFailures(failures)).toEqual(['tenant_binding_lookup'])
      failures.mockRestore()
    }
  )

  it('writes the outage of the binding lookup under the name of the guard', async () => {
    const options = {
      ...gateOptions('enforce', false),
      tenantIdResolver: () =>
        Promise.reject(new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE))
    }
    const guard = build(Guard, options, null, TENANT_ID)
    const names: unknown[] = []
    const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(function (
      this: Logger,
      line: unknown
    ) {
      if ((line as { operation?: string }).operation === 'tenant_binding_lookup') {
        names.push(Reflect.get(this, 'context'))
      }
    })

    await codeOf(guard.canActivate(contextFor(HOST)))

    expect(names).toEqual(['JwtAuthGuard'])
    failures.mockRestore()
  })

  it('writes nothing about a resolver that fails for a reason that is not an outage', async () => {
    const base = gateOptions('enforce', true)
    const options = {
      ...base,
      tenantIdResolver: (): never => {
        throw new Error('resolver bug')
      }
    }
    const { gate } = await realGate(options)
    const guard = build(Guard, options, gate, TENANT_ID)
    const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    await expect(guard.canActivate(contextFor(HOST))).rejects.toThrow('resolver bug')

    expect(storeFailures(failures)).toEqual([])
    failures.mockRestore()
  })

  it('does not ask the gate when the token names another tenant than the host', async () => {
    const options = gateOptions('enforce', true)
    const { gate, tally } = await realGate(options)
    const guard = build(Guard, options, gate, 'other-tenant')

    await expect(codeOf(guard.canActivate(contextFor(HOST)))).resolves.toBe('auth.token_invalid')
    expect(tally.snapshot().tenantRefusals).toEqual(
      expect.objectContaining({ not_found: 0, suspended: 0, registry_unavailable: 0 })
    )
  })

  it.each<[Mode, string | null]>([
    ['enforce', 'auth.feature_not_configured'],
    ['observe', null]
  ])('%s: a guard with no gate answers %s', async (mode, code) => {
    const options = gateOptions(mode, false)
    const guard = build(
      Guard,
      { ...options, tenantIdResolver: () => Promise.resolve(TENANT_ID) },
      null,
      TENANT_ID
    )

    await expect(codeOf(guard.canActivate(contextFor(HOST)))).resolves.toBe(code)
  })

  it('lets a host subclass declare a private logger of its own', () => {
    const options = gateOptions('observe', false)
    const guard = new HostGuard(
      stubOf<JwtService>({}),
      stubOf<TokenDeliveryService>({}),
      stubOf<AuthRevocationService>({}),
      new Reflector(),
      stubOf<ResolvedOptions>(options)
    )

    expect(guard.loggerContext()).toBe('HostGuard')
  })
})
