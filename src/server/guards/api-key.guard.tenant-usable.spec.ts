/**
 * @fileoverview The tenant gate's verdict on the tenant that owns a service key: asked of every
 * tenant-owned key, with or without a `tenantIdResolver`, after the ownership check and before the
 * scope check. A refusal audits `denied` with `tenant_unusable`, naming the key; an outage audits
 * `store_error` and answers 503; the observe mode counts and admits.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { stubOf } from '../__tests__/stub-of'
import { ApiKeyScopes } from '../decorators/api-key-scopes.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { ApiKeyAccessEvent } from '../interfaces/auth-hooks.interface'
import {
  brokenRegistry,
  gateOptions,
  realGate,
  TENANT_ID
} from '../oauth/__tests__/real-tenant-gate'
import type { TenantStatus } from '../oauth/__tests__/real-tenant-gate'
import type { TenantRefusalReason } from '../observability/auth-metrics-tally'
import {
  KEY_ID,
  FakeClock,
  MemoryApiKeyRepository,
  makeOptions,
  makeRow,
  sentinelKey
} from '../services/__tests__/api-key-fixtures'
import { ApiKeyVerifierService } from '../services/api-key-verifier.service'
import type { TenantGateService } from '../services/tenant-gate.service'
import { ApiKeyGuard } from './api-key.guard'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

type Mode = 'observe' | 'enforce'

class Routes {
  @ApiKeyScopes('read')
  read(): void {}

  @ApiKeyScopes('admin')
  admin(): void {}
}

function contextFor(method: keyof Routes): ExecutionContext {
  const req = {
    method: 'GET',
    route: { path: '/videos/:id' },
    ip: '10.0.0.7',
    hostname: 'acme.app.example.com',
    headers: { 'x-api-key': sentinelKey() }
  }
  return stubOf<ExecutionContext>({
    getHandler: () => Routes.prototype[method],
    getClass: jest.fn().mockReturnValue(Routes),
    switchToHttp: jest.fn().mockReturnValue({ getRequest: () => req })
  })
}

interface Built {
  readonly guard: ApiKeyGuard
  readonly events: ApiKeyAccessEvent[]
}

function build(
  gateSide: ReturnType<typeof gateOptions>,
  gate: TenantGateService | null,
  row: ReturnType<typeof makeRow>
): Built {
  const options = { ...makeOptions(), ...gateSide }
  const verifier = new ApiKeyVerifierService(
    new MemoryApiKeyRepository([row]),
    new FakeClock(),
    options,
    stubOf<ConstructorParameters<typeof ApiKeyVerifierService>[3]>({ record: jest.fn() })
  )
  const events: ApiKeyAccessEvent[] = []
  const guard = new ApiKeyGuard(
    new Reflector(),
    verifier,
    options,
    hooksRefOf({
      onApiKeyRequest: (event) => {
        events.push(event)
      }
    }),
    gate
  )
  return { guard, events }
}

async function outcome(promise: Promise<unknown>): Promise<string | true> {
  try {
    await promise
    return true
  } catch (error) {
    const body = (error as { getResponse(): { error: { code: string } } }).getResponse()
    return body.error.code
  }
}

const owned = (scopes: string[] = ['read']): ReturnType<typeof makeRow> =>
  makeRow({ tenantId: TENANT_ID, scopes })

/** How many AUTH_STORE_FAILED lines a run wrote, read from the logger the library writes to. */
function storeFailures(spy: jest.SpyInstance): string[] {
  return spy.mock.calls
    .map(([line]) => line as { event?: string; operation?: string })
    .filter((line) => line.event === 'AUTH_STORE_FAILED')
    .map((line) => String(line.operation))
}

describe('ApiKeyGuard asks the tenant gate about a tenant it cannot resolve', () => {
  it.each<[Mode, string | true, TenantRefusalReason]>([
    ['enforce', 'auth.tenant_not_found', 'not_found'],
    ['observe', true, 'unregistered_observed']
  ])('%s: a key of an unregistered tenant answers %s', async (mode, answer, reason) => {
    const side = gateOptions(mode, false)
    const { gate, tally } = await realGate(side)
    const { guard, events } = build(side, gate, makeRow({ tenantId: 'ghost', scopes: ['read'] }))

    await expect(outcome(guard.canActivate(contextFor('read')))).resolves.toBe(answer)

    expect(tally.snapshot().tenantRefusals[reason]).toBe(1)
    expect(events[0]?.reason).toBe(answer === true ? null : 'tenant_unusable')
  })

  it.each<[Mode, string | true]>([
    ['enforce', 'auth.tenant_registry_unavailable'],
    ['observe', true]
  ])('%s: a registry outage answers %s', async (mode, answer) => {
    const side = gateOptions(mode, false)
    const { gate, tally } = await realGate(side, 'active', await brokenRegistry())
    const { guard, events } = build(side, gate, owned())
    const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    await expect(outcome(guard.canActivate(contextFor('read')))).resolves.toBe(answer)

    expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
    expect(storeFailures(failures)).toEqual(mode === 'enforce' ? ['tenant_registry_lookup'] : [])
    failures.mockRestore()
    expect(events[0]?.reason).toBe(answer === true ? null : 'store_error')
  })

  it.each<Mode>(['observe', 'enforce'])(
    '%s: an outage of the registry resolver is written once, by the gate, and audited store_error',
    async (mode) => {
      const side = gateOptions(mode, true)
      const { gate, tally } = await realGate(side, 'active', await brokenRegistry())
      const { guard, events } = build(side, gate, owned())
      const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

      await expect(outcome(guard.canActivate(contextFor('read')))).resolves.toBe(
        'auth.tenant_registry_unavailable'
      )

      expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
      expect(storeFailures(failures)).toEqual(['tenant_host_lookup'])
      failures.mockRestore()
      expect(events.map((event) => event.reason)).toEqual(['store_error'])
    }
  )

  it.each([AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, AUTH_ERROR_CODES.SERVICE_UNAVAILABLE])(
    'writes one key line for a resolver of the host that raises %s, and audits store_error',
    async (code) => {
      const side = {
        ...gateOptions('enforce', false),
        tenantIdResolver: () => Promise.reject(new AuthException(code))
      }
      const { guard, events } = build(side, null, owned())
      const failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

      await expect(outcome(guard.canActivate(contextFor('read')))).resolves.toBe(code)

      expect(storeFailures(failures)).toEqual(['api_key_tenant'])
      failures.mockRestore()
      expect(events.map((event) => event.reason)).toEqual(['store_error'])
    }
  )

  it('asks the gate nothing about a key that belongs to another tenant than the request', async () => {
    const side = gateOptions('enforce', true)
    const { gate, tally } = await realGate(side)
    const { guard, events } = build(
      side,
      gate,
      makeRow({ tenantId: 'someone-else', scopes: ['read'] })
    )

    await expect(outcome(guard.canActivate(contextFor('read')))).resolves.toBe(
      AUTH_ERROR_CODES.API_KEY_INVALID
    )
    expect(events.map((event) => event.reason)).toEqual(['tenant_mismatch'])
    expect(tally.snapshot().tenantRefusals.not_found).toBe(0)
  })

  it.each<[Mode, string | true]>([
    ['enforce', 'auth.feature_not_configured'],
    ['observe', true]
  ])('%s: a guard with no gate answers %s', async (mode, answer) => {
    const { guard, events } = build(gateOptions(mode, false), null, owned())

    await expect(outcome(guard.canActivate(contextFor('read')))).resolves.toBe(answer)
    expect(events[0]?.reason).toBe(answer === true ? null : 'tenant_unusable')
  })

  describe.each([false, true])('ApiKeyGuard asks the tenant gate (resolver %s)', (bound) => {
    it.each<[Mode, TenantStatus, string | true, TenantRefusalReason]>([
      ['enforce', 'suspended', 'auth.tenant_suspended', 'suspended'],
      ['enforce', 'pending_deletion', 'auth.tenant_suspended', 'pending_deletion'],
      ['observe', 'suspended', true, 'suspended_observed'],
      ['observe', 'pending_deletion', true, 'pending_deletion_observed']
    ])(
      '%s: a key of a %s tenant answers %s and counts %s',
      async (mode, status, answer, reason) => {
        const side = gateOptions(mode, bound)
        const { gate, tally } = await realGate(side, status)
        const { guard, events } = build(side, gate, owned())

        await expect(outcome(guard.canActivate(contextFor('read')))).resolves.toBe(answer)

        expect(tally.snapshot().tenantRefusals[reason]).toBe(1)
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject(
          answer === true
            ? { outcome: 'allowed', reason: null }
            : { outcome: 'denied', reason: 'tenant_unusable', keyId: KEY_ID, tenantId: TENANT_ID }
        )
      }
    )

    it('refuses a suspended tenant before it reads the scopes of the key', async () => {
      const side = gateOptions('enforce', bound)
      const { gate } = await realGate(side, 'suspended')
      const { guard, events } = build(side, gate, owned(['read']))

      await expect(outcome(guard.canActivate(contextFor('admin')))).resolves.toBe(
        'auth.tenant_suspended'
      )
      expect(events[0]?.reason).toBe('tenant_unusable')
    })

    it('asks nothing about an installation-level key', async () => {
      const side = gateOptions('enforce', bound)
      const { gate, tally } = await realGate(side, 'suspended')
      const { guard } = build(side, gate, makeRow({ scopes: ['read'] }))

      await expect(outcome(guard.canActivate(contextFor('read')))).resolves.toBe(true)
      expect(tally.snapshot().tenantRefusals.suspended).toBe(0)
    })
  })
})
