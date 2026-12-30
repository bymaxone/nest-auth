/**
 * @fileoverview The tenant a ticket was minted for, asked of the tenant gate by {@link WsTicketService.redeem}
 * whether or not `enforceTenantBinding` is on.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { stubOf } from '../__tests__/stub-of'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import type { WsTicketSnapshot } from '../interfaces/ws-ticket.interface'
import {
  brokenRegistry,
  gateOptions,
  realGate,
  TENANT_ID
} from '../oauth/__tests__/real-tenant-gate'
import type { TenantStatus } from '../oauth/__tests__/real-tenant-gate'
import type { TenantRefusalReason } from '../observability/auth-metrics-tally'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { AccountStatusService } from './account-status.service'
import type { AuthRevocationService } from './auth-revocation.service'
import type { TenantGateService } from './tenant-gate.service'
import { WsTicketService } from './ws-ticket.service'

type Mode = 'observe' | 'enforce'

function snapshot(): WsTicketSnapshot {
  return {
    sub: 'user-1',
    tenantId: TENANT_ID,
    role: 'MEMBER',
    status: 'ACTIVE',
    mfaEnabled: false,
    mfaVerified: false,
    jti: 'jti-1',
    epoch: 0
  }
}

interface Built {
  readonly service: WsTicketService
  readonly sessionChecks: jest.Mock
}

function build(
  options: Pick<ResolvedOptions, 'tenants' | 'tenantIdResolver'> &
    Partial<Pick<ResolvedOptions, 'enforceTenantBinding'>>,
  gate: TenantGateService | null,
  held: WsTicketSnapshot = snapshot()
): Built {
  const redis = stubOf<AuthRedisService>({ redeemWsTicket: jest.fn().mockResolvedValue(held) })
  const sessionChecks = jest.fn().mockResolvedValue(false)
  const revocation = stubOf<AuthRevocationService>({ isAccessTokenRevoked: sessionChecks })
  const status = stubOf<AccountStatusService>({
    assertDashboardAccountUsable: jest.fn().mockResolvedValue(undefined),
    assertPlatformAccountUsable: jest.fn().mockResolvedValue(undefined)
  })
  const full = stubOf<ResolvedOptions>({
    ...options,
    blockedStatuses: [],
    platform: stubOf<ResolvedOptions['platform']>({ mfa: 'optional' })
  })
  const users = stubOf<IUserRepository>({
    findById: jest.fn().mockResolvedValue({ id: 'user-1', status: 'ACTIVE' })
  })
  return {
    service: new WsTicketService(redis, full, users, revocation, status, gate),
    sessionChecks
  }
}

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (error) {
    if (!(error instanceof AuthException)) throw error
    return (error.getResponse() as { error?: { code?: string } }).error?.code ?? null
  }
}

/** How many AUTH_STORE_FAILED lines a run wrote, read from the logger the library writes to. */
function storeFailures(spy: jest.SpyInstance): string[] {
  return spy.mock.calls
    .map(([line]) => line as { event?: string; operation?: string })
    .filter((line) => line.event === 'AUTH_STORE_FAILED')
    .map((line) => String(line.operation))
}

/** The AUTH_WS_TICKET_REFUSED lines a run wrote to either logger level. */
function refusals(...spies: jest.SpyInstance[]): unknown[] {
  return spies
    .flatMap((spy) => spy.mock.calls.map(([line]) => line as { event?: string }))
    .filter((line) => line.event === 'AUTH_WS_TICKET_REFUSED')
}

describe('WsTicketService.redeem asks the tenant gate about the tenant of the ticket', () => {
  it.each<[Mode, TenantStatus, string | null, TenantRefusalReason]>([
    ['enforce', 'suspended', 'auth.tenant_suspended', 'suspended'],
    ['enforce', 'pending_deletion', 'auth.tenant_suspended', 'pending_deletion'],
    ['observe', 'suspended', null, 'suspended_observed'],
    ['observe', 'pending_deletion', null, 'pending_deletion_observed']
  ])(
    '%s, binding off: a %s tenant answers %s and counts %s',
    async (mode, status, code, reason) => {
      const options = gateOptions(mode, false)
      const { gate, tally } = await realGate(options, status)
      const { service } = build(options, gate)

      await expect(codeOf(service.redeem('ticket'))).resolves.toBe(code)
      expect(tally.snapshot().tenantRefusals[reason]).toBe(1)
    }
  )

  it.each<[Mode, string | null, TenantRefusalReason]>([
    ['enforce', 'auth.tenant_not_found', 'not_found'],
    ['observe', null, 'unregistered_observed']
  ])('%s: a tenant the registry does not hold answers %s', async (mode, code, reason) => {
    const options = gateOptions(mode, false)
    const { gate, tally } = await realGate(options)
    const { service } = build(options, gate, { ...snapshot(), tenantId: 'ghost' })

    await expect(codeOf(service.redeem('ticket'))).resolves.toBe(code)
    expect(tally.snapshot().tenantRefusals[reason]).toBe(1)
  })

  it.each<[Mode, string | null]>([
    ['enforce', 'auth.tenant_registry_unavailable'],
    ['observe', null]
  ])('%s: a registry that cannot answer yields %s', async (mode, code) => {
    const options = gateOptions(mode, false)
    const { gate, tally } = await realGate(options, 'active', await brokenRegistry())
    const { service } = build(options, gate)
    const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    await expect(codeOf(service.redeem('ticket'))).resolves.toBe(code)
    expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
    expect(storeFailures(failures)).toEqual(mode === 'enforce' ? ['tenant_registry_lookup'] : [])
    failures.mockRestore()
  })

  it.each<Mode>(['observe', 'enforce'])(
    '%s: an outage of the registry resolver is written once, by the gate, and is no refusal',
    async (mode) => {
      const options = gateOptions(mode, true)
      const { gate, tally } = await realGate(options, 'active', await brokenRegistry())
      const { service } = build({ ...options, enforceTenantBinding: true }, gate)
      const lines = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const notes = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      const request = { headers: { host: 'acme.app.example.com' }, url: '/' }

      await expect(codeOf(service.redeem('ticket', undefined, { request }))).resolves.toBe(
        'auth.tenant_registry_unavailable'
      )
      expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
      expect(storeFailures(lines)).toEqual(['tenant_host_lookup'])
      expect(refusals(lines, notes)).toEqual([])
      lines.mockRestore()
      notes.mockRestore()
    }
  )

  it.each([AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, AUTH_ERROR_CODES.SERVICE_UNAVAILABLE])(
    'writes one binding line for a resolver of the host that raises %s, and no refusal',
    async (code) => {
      const options = {
        ...gateOptions('enforce', false),
        tenantIdResolver: () => Promise.reject(new AuthException(code)),
        enforceTenantBinding: true
      }
      const { service } = build(options, null)
      const lines = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const notes = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      const request = { headers: { host: 'acme.app.example.com' }, url: '/' }

      await expect(codeOf(service.redeem('ticket', undefined, { request }))).resolves.toBe(code)
      expect(storeFailures(lines)).toEqual(['tenant_binding_lookup'])
      expect(refusals(lines, notes)).toEqual([])
      lines.mockRestore()
      notes.mockRestore()
    }
  )

  it('refuses before it reads the session the ticket was minted from', async () => {
    const options = gateOptions('enforce', false)
    const { gate } = await realGate(options, 'suspended')
    const { service, sessionChecks } = build(options, gate)

    await expect(codeOf(service.redeem('ticket'))).resolves.toBe('auth.tenant_suspended')
    expect(sessionChecks).not.toHaveBeenCalled()
  })

  it('leaves a ticket of another host to the binding, which refuses it first', async () => {
    const options = gateOptions('enforce', true)
    const { gate, tally } = await realGate(options, 'suspended')
    const { service } = build({ ...options, enforceTenantBinding: true }, gate, {
      ...snapshot(),
      tenantId: 'other-tenant'
    })
    const full = { headers: { host: 'acme.app.example.com' }, url: '/' }

    await expect(codeOf(service.redeem('ticket', undefined, { request: full }))).resolves.toBe(
      'auth.token_invalid'
    )
    expect(tally.snapshot().tenantRefusals.suspended).toBe(0)
  })

  it.each<[Mode, string | null]>([
    ['enforce', 'auth.feature_not_configured'],
    ['observe', null]
  ])('%s: a service with no gate answers %s', async (mode, code) => {
    const { service } = build(gateOptions(mode, false), null)

    await expect(codeOf(service.redeem('ticket'))).resolves.toBe(code)
  })

  it('asks nothing of the gate for a ticket that names no tenant', async () => {
    const options = gateOptions('enforce', false)
    const { gate, tally } = await realGate(options, 'suspended')
    const { tenantId: _tenantId, ...bare } = snapshot()
    const { service } = build(options, gate, { ...bare, plane: 'platform' })

    await expect(
      codeOf(service.redeem('ticket', undefined, { plane: 'platform' }))
    ).resolves.toBeNull()
    expect(tally.snapshot().tenantRefusals.suspended).toBe(0)
  })
})
