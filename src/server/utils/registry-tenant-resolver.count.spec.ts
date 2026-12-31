/**
 * @fileoverview What `registryTenantResolver` counts and logs when it refuses a request itself: an unknown
 * host and a registry outage, each counted once and never again by `assertUsable`.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { Request } from 'express'

import { expectEvent } from '../__tests__/log-events'
import { stubOf } from '../__tests__/stub-of'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import {
  brokenRegistry,
  gateOptions,
  memoryRedis,
  realGate
} from '../oauth/__tests__/real-tenant-gate'
import { resolveTenantId } from './resolve-tenant-id'

const REQ = (hostname: string): Request => ({ hostname }) as Request

/** The error code a rejection carries. */
async function codeOf(attempt: Promise<unknown>): Promise<string> {
  const error: unknown = await attempt.catch((e: unknown) => e)
  return JSON.stringify((error as { getResponse(): unknown }).getResponse())
}

let events: jest.SpyInstance
let failures: jest.SpyInstance

beforeEach(() => {
  events = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
  failures = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
})
afterEach(() => jest.restoreAllMocks())

describe('registryTenantResolver counts what it refuses', () => {
  it.each(['observe', 'enforce'] as const)(
    'counts an unknown host once in %s mode',
    async (mode) => {
      const options = gateOptions(mode, true)
      const { tally } = await realGate(options)

      const code = await codeOf(
        options.tenantIdResolver?.(REQ('ghost.app.example.com')) as Promise<string>
      )

      expect(code).toContain(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
      expect(tally.snapshot().tenantRefusals).toMatchObject({
        not_found: 1,
        unregistered_observed: 0,
        registry_unavailable: 0
      })
    }
  )

  it.each(['', '[::1]', '10.0.0.1', 'app.example.com', 'www.app.example.com'])(
    'counts the host %j that no tenant can own as not_found',
    async (hostname) => {
      const options = gateOptions('enforce', true)
      const { tally } = await realGate(options)

      await codeOf(options.tenantIdResolver?.(REQ(hostname)) as Promise<string>)

      expect(tally.snapshot().tenantRefusals.not_found).toBe(1)
    }
  )

  it('finds the tenant of a host written in capitals with a trailing dot', async () => {
    const options = gateOptions('enforce', true)
    await realGate(options)

    await expect(options.tenantIdResolver?.(REQ('ACME.app.example.com.'))).resolves.toBe('tenant-1')
  })

  it('counts nothing for a host a tenant owns', async () => {
    const options = gateOptions('enforce', true)
    const { tally } = await realGate(options)

    await expect(options.tenantIdResolver?.(REQ('acme.app.example.com'))).resolves.toBe('tenant-1')

    expect(Object.values(tally.snapshot().tenantRefusals).every((n) => n === 0)).toBe(true)
  })

  it('counts every lookup but writes one event per window, with no host in it', async () => {
    const options = gateOptions('enforce', true)
    await realGate(options)
    const ask = (): Promise<string> =>
      options.tenantIdResolver?.(REQ('ghost.app.example.com')) as Promise<string>

    await codeOf(ask())
    await codeOf(ask())
    await codeOf(options.tenantIdResolver?.(REQ('other.example')) as Promise<string>)

    const written = events.mock.calls.map(([entry]) => entry as Record<string, unknown>)
    const unknown = written.filter((entry) => entry.event === 'AUTH_TENANT_HOST_UNKNOWN')
    expect(unknown).toHaveLength(1)
    expect(JSON.stringify(written)).not.toMatch(/ghost|other\.example/u)
    expect(Object.keys(unknown[0] ?? {}).sort()).toEqual(['event', 'message'])
  })

  it('counts every lookup of an unknown host', async () => {
    const options = gateOptions('enforce', true)
    const { tally } = await realGate(options)

    await codeOf(options.tenantIdResolver?.(REQ('ghost.app.example.com')) as Promise<string>)
    await codeOf(options.tenantIdResolver?.(REQ('ghost.app.example.com')) as Promise<string>)

    expect(tally.snapshot().tenantRefusals.not_found).toBe(2)
  })

  it.each([
    [0, 1],
    [30, 30]
  ])(
    'holds the window marker under its own key for the cache window (%d s asked, %d s held)',
    async (asked, held) => {
      const redis = memoryRedis()
      const base = gateOptions('enforce', true)
      const options = {
        ...base,
        tenants: stubOf<typeof base.tenants>({ ...base.tenants, cacheTtlSeconds: asked })
      }
      await realGate(options, 'active', undefined, redis)

      await codeOf(options.tenantIdResolver?.(REQ('ghost.app.example.com')) as Promise<string>)

      expect(redis.setIfAbsent).toHaveBeenCalledWith('tn:host_unknown', '1', held)
    }
  )

  it('answers the same 404 when the event cannot be written, and says the store is degraded', async () => {
    const degraded = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const redis = memoryRedis()
    jest.spyOn(redis, 'setIfAbsent').mockRejectedValue(new Error('redis down'))
    const options = gateOptions('enforce', true)
    const { tally } = await realGate(options, 'active', undefined, redis)

    const code = await codeOf(
      options.tenantIdResolver?.(REQ('ghost.app.example.com')) as Promise<string>
    )

    expect(code).toContain(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
    expect(tally.snapshot().tenantRefusals.not_found).toBe(1)
    expectEvent(degraded, 'AUTH_STORE_DEGRADED', {
      operation: 'tenant_registry_observe',
      detail: '<error>'
    })
  })
})

describe('registryTenantResolver counts an outage', () => {
  it.each(['observe', 'enforce'] as const)(
    'counts it once and logs every failed lookup in %s mode',
    async (mode) => {
      const options = gateOptions(mode, true)
      const { tally } = await realGate(options, 'active', await brokenRegistry())

      const first = await codeOf(
        options.tenantIdResolver?.(REQ('acme.app.example.com')) as Promise<string>
      )
      await codeOf(options.tenantIdResolver?.(REQ('acme.app.example.com')) as Promise<string>)

      expect(first).toContain(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
      expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(2)
      const stored = failures.mock.calls.filter(
        ([entry]) => (entry as { event?: string }).event === 'AUTH_STORE_FAILED'
      )
      expect(stored).toHaveLength(2)
      expect(JSON.stringify(failures.mock.calls)).not.toContain('db down')
    }
  )
})

describe('a refusal of the resolver is not counted again by assertUsable', () => {
  it('counts an unknown host once through resolveTenantId', async () => {
    const options = gateOptions('enforce', true)
    const { gate, tally } = await realGate(options)

    await codeOf(
      resolveTenantId(undefined, REQ('ghost.app.example.com'), options.tenantIdResolver, gate)
    )

    expect(tally.snapshot().tenantRefusals).toMatchObject({ not_found: 1, suspended: 0 })
  })

  it('counts an outage once through resolveTenantId', async () => {
    const options = gateOptions('enforce', true)
    const { gate, tally } = await realGate(options, 'active', await brokenRegistry())

    await codeOf(
      resolveTenantId(undefined, REQ('acme.app.example.com'), options.tenantIdResolver, gate)
    )

    expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
  })

  it('counts a suspended tenant under suspended only', async () => {
    const options = gateOptions('enforce', true)
    const { gate, tally } = await realGate(options, 'suspended')

    await codeOf(
      resolveTenantId(undefined, REQ('acme.app.example.com'), options.tenantIdResolver, gate)
    )

    expect(tally.snapshot().tenantRefusals).toMatchObject({ suspended: 1, not_found: 0 })
  })
})
