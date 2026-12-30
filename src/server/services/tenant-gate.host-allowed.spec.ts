/**
 * @fileoverview `TenantGateService.isHostAllowed`: a host belongs to the registry when a tenant of any status
 * owns it, the registry is read only for a gate a `registryTenantResolver` is bound to, and an outage is
 * counted once and raised.
 *
 * @layer Test
 */

import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { gateOptions, realGate, brokenRegistry } from '../oauth/__tests__/real-tenant-gate'

describe('TenantGateService.isHostAllowed', () => {
  it.each(['observe', 'enforce'] as const)(
    'allows the host label of a tenant in %s mode',
    async (mode) => {
      const { gate } = await realGate(gateOptions(mode, true))

      await expect(gate.isHostAllowed('acme.app.example.com')).resolves.toBe(true)
    }
  )

  it.each(['active', 'suspended', 'pending_deletion'] as const)(
    'allows the host of a %s tenant',
    async (status) => {
      const { gate } = await realGate(gateOptions('enforce', true), status)

      await expect(gate.isHostAllowed('acme.app.example.com')).resolves.toBe(true)
    }
  )

  it('allows a custom domain a tenant lists', async () => {
    const { gate } = await realGate(gateOptions('enforce', true))

    await expect(gate.isHostAllowed('login.customer.example')).resolves.toBe(true)
  })

  it.each([
    ['a label no tenant holds', 'ghost.app.example.com'],
    ['a domain no tenant lists', 'other.example'],
    ['the base domain itself', 'app.example.com'],
    ['a reserved label', 'www.app.example.com'],
    ['two labels under the base domain', 'a.acme.app.example.com'],
    ['an IPv4 address', '10.0.0.1']
  ])('refuses %s', async (_name, host) => {
    const { gate } = await realGate(gateOptions('enforce', true))

    await expect(gate.isHostAllowed(host)).resolves.toBe(false)
  })

  it('answers false without reading the registry when no registry resolver is bound', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const reads = jest.spyOn(registry, 'findByDomain')
    const labels = jest.spyOn(registry, 'findByHostLabel')
    const { gate } = await realGate(gateOptions('enforce', false), 'active', registry)

    await expect(gate.isHostAllowed('acme.app.example.com')).resolves.toBe(false)
    await expect(gate.isHostAllowed('login.customer.example')).resolves.toBe(false)

    expect(reads).not.toHaveBeenCalled()
    expect(labels).not.toHaveBeenCalled()
  })

  it.each(['observe', 'enforce'] as const)(
    'raises the outage in %s mode and counts it once',
    async (mode) => {
      const { gate, tally } = await realGate(
        gateOptions(mode, true),
        'active',
        await brokenRegistry()
      )

      const error: unknown = await gate
        .isHostAllowed('acme.app.example.com')
        .catch((e: unknown) => e)

      expect(JSON.stringify((error as { getResponse(): unknown }).getResponse())).toContain(
        AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE
      )
      expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
    }
  )

  it('counts nothing for an answer', async () => {
    const { gate, tally } = await realGate(gateOptions('enforce', true))

    await gate.isHostAllowed('acme.app.example.com')
    await gate.isHostAllowed('ghost.app.example.com')

    expect(Object.values(tally.snapshot().tenantRefusals).every((n) => n === 0)).toBe(true)
  })
})
