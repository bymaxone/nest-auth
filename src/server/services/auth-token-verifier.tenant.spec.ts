/**
 * @fileoverview The tenant the token names, checked by `AuthTokenVerifierService` once the binding has
 * matched it to the host, and, through it, by `WsJwtGuard`.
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
import { WsJwtGuard } from '../guards/ws-jwt.guard'
import {
  brokenRegistry,
  gateOptions,
  realGate,
  TENANT_ID
} from '../oauth/__tests__/real-tenant-gate'
import type { TenantStatus } from '../oauth/__tests__/real-tenant-gate'
import type { TenantRefusalReason } from '../observability/auth-metrics-tally'
import type { AccountStatusService } from './account-status.service'
import type { AuthRevocationService } from './auth-revocation.service'
import { AuthTokenVerifierService } from './auth-token-verifier.service'
import type { TenantGateService } from './tenant-gate.service'
import type { WsTicketService } from './ws-ticket.service'

type Mode = 'observe' | 'enforce'

const HANDSHAKE = { headers: { host: 'acme.app.example.com' }, url: '/' }

const PAYLOAD = {
  jti: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  sub: 'user-1',
  tenantId: TENANT_ID,
  role: 'member',
  type: 'dashboard',
  status: 'active',
  mfaEnabled: false,
  mfaVerified: false,
  epoch: 1,
  iat: 1,
  exp: 2
}

function build(
  options: Pick<ResolvedOptions, 'tenants' | 'tenantIdResolver'>,
  gate: TenantGateService | null,
  tokenTenant: string = TENANT_ID,
  enforceTenantBinding = true
): AuthTokenVerifierService {
  const jwt = stubOf<JwtService>({
    verify: jest.fn().mockReturnValue({ ...PAYLOAD, tenantId: tokenTenant })
  })
  const revocation = stubOf<AuthRevocationService>({
    isAccessTokenRevoked: jest.fn(() => Promise.resolve(false))
  })
  const status = stubOf<AccountStatusService>({
    assertDashboardAccountUsable: jest.fn(() => Promise.resolve())
  })
  const full = stubOf<ResolvedOptions>({
    ...options,
    enforceTenantBinding,
    jwt: stubOf<ResolvedOptions['jwt']>({
      algorithm: 'HS256',
      issuer: 'iss',
      audience: 'aud',
      previousSecrets: []
    })
  })
  return new AuthTokenVerifierService(jwt, full, revocation, status, null, null, gate)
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

const verify = (verifier: AuthTokenVerifierService): Promise<unknown> =>
  verifier.verifyAccessToken('tok', { plane: 'dashboard', request: HANDSHAKE })

/** How many AUTH_STORE_FAILED lines a run wrote, read from the logger the library writes to. */
function storeFailures(spy: jest.SpyInstance): string[] {
  return spy.mock.calls
    .map(([line]) => line as { event?: string; operation?: string })
    .filter((line) => line.event === 'AUTH_STORE_FAILED')
    .map((line) => String(line.operation))
}

describe('AuthTokenVerifierService checks the tenant of the token', () => {
  it.each<[Mode, TenantStatus, string | null, TenantRefusalReason]>([
    ['enforce', 'suspended', 'auth.tenant_suspended', 'suspended'],
    ['enforce', 'pending_deletion', 'auth.tenant_suspended', 'pending_deletion'],
    ['observe', 'suspended', null, 'suspended_observed'],
    ['observe', 'pending_deletion', null, 'pending_deletion_observed']
  ])('%s: a %s tenant answers %s and counts %s', async (mode, status, code, reason) => {
    const options = gateOptions(mode, true)
    const { gate, tally } = await realGate(options, status)

    await expect(codeOf(verify(build(options, gate)))).resolves.toBe(code)
    expect(tally.snapshot().tenantRefusals[reason]).toBe(1)
  })

  it.each<[Mode, string | null, TenantRefusalReason]>([
    ['enforce', 'auth.tenant_not_found', 'not_found'],
    ['observe', null, 'unregistered_observed']
  ])('%s: a tenant the registry does not hold answers %s', async (mode, code, reason) => {
    const options = {
      ...gateOptions(mode, false),
      tenantIdResolver: () => Promise.resolve('ghost')
    }
    const { gate, tally } = await realGate(options)

    await expect(codeOf(verify(build(options, gate, 'ghost')))).resolves.toBe(code)
    expect(tally.snapshot().tenantRefusals[reason]).toBe(1)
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
    const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    await expect(codeOf(verify(build(options, gate)))).resolves.toBe(code)
    expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
    expect(storeFailures(failures)).toEqual(mode === 'enforce' ? ['tenant_registry_lookup'] : [])
    failures.mockRestore()
  })

  it.each<[Mode, string | null]>([
    ['enforce', 'auth.feature_not_configured'],
    ['observe', null]
  ])('%s: a verifier with no gate answers %s', async (mode, code) => {
    const options = {
      ...gateOptions(mode, false),
      tenantIdResolver: () => Promise.resolve(TENANT_ID)
    }

    await expect(codeOf(verify(build(options, null)))).resolves.toBe(code)
  })

  it.each<Mode>(['observe', 'enforce'])(
    '%s: an outage of the registry resolver is written once, by the gate',
    async (mode) => {
      const options = gateOptions(mode, true)
      const { gate, tally } = await realGate(options, 'active', await brokenRegistry())
      const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

      await expect(codeOf(verify(build(options, gate)))).resolves.toBe(
        'auth.tenant_registry_unavailable'
      )
      expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
      expect(storeFailures(failures)).toEqual(['tenant_host_lookup'])
      failures.mockRestore()
    }
  )

  it.each([AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, AUTH_ERROR_CODES.SERVICE_UNAVAILABLE])(
    'writes one binding line for a resolver of the host that raises %s',
    async (code) => {
      const options = {
        ...gateOptions('enforce', false),
        tenantIdResolver: () => Promise.reject(new AuthException(code))
      }
      const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

      await expect(codeOf(verify(build(options, null)))).resolves.toBe(code)
      expect(storeFailures(failures)).toEqual(['tenant_binding_lookup'])
      failures.mockRestore()
    }
  )

  it('asks nothing of the gate when the binding is off, whatever request was passed', async () => {
    const options = gateOptions('enforce', true)
    const { gate, tally } = await realGate(options, 'suspended')
    const verifier = build(options, gate, TENANT_ID, false)

    await expect(codeOf(verify(verifier))).resolves.toBeNull()
    expect(tally.snapshot().tenantRefusals.suspended).toBe(0)
  })

  it('asks nothing of the gate when no request was passed', async () => {
    const options = gateOptions('enforce', true)
    const { gate, tally } = await realGate(options, 'suspended')

    await expect(
      codeOf(build(options, gate).verifyAccessToken('tok', { plane: 'dashboard' }))
    ).resolves.toBeNull()
    expect(tally.snapshot().tenantRefusals.suspended).toBe(0)
  })
})

describe('WsJwtGuard, through the verifier, checks the tenant of the token', () => {
  it('refuses a handshake whose tenant is suspended', async () => {
    const options = gateOptions('enforce', true)
    const { gate } = await realGate(options, 'suspended')
    const verifier = build(options, gate)
    const guard = new WsJwtGuard(
      verifier,
      stubOf<WsTicketService>({}),
      stubOf<ResolvedOptions>(options),
      new Reflector()
    )
    const client = {
      handshake: {
        headers: { authorization: 'Bearer tok', host: 'acme.app.example.com' },
        url: '/'
      },
      data: {}
    }
    const context = stubOf<ExecutionContext>({
      switchToWs: jest.fn().mockReturnValue({ getClient: () => client }),
      getHandler: jest.fn().mockReturnValue(jest.fn()),
      getClass: jest.fn().mockReturnValue(jest.fn())
    })

    await expect(codeOf(guard.canActivate(context))).resolves.toBe('auth.tenant_suspended')
    expect(client.data).toEqual({})
  })
})
