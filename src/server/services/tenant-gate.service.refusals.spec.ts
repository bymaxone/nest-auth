/**
 * @fileoverview What the tenant gate refuses under `enforce`, what its probe answers for an unusable tenant and
 * that `observe` goes on when the registry throws.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import type { ITenantRegistry } from '../interfaces/tenant-registry.interface'
import { registryTenantResolver } from '../utils/registry-tenant-resolver'
import { AuthException } from '../errors/auth-exception'
import { TenantGateService } from './tenant-gate.service'
import { gateOf, OBSERVE, optionsOf, requestFor, seeded } from './__tests__/tenant-gate-harness'

const ENFORCE = { mode: 'enforce', cacheTtlSeconds: 30 }

describe('TenantGateService under enforce', () => {
  async function enforcing(
    registry: ITenantRegistry,
    probe = false
  ): Promise<{
    gate: TenantGateService
    resolver: ReturnType<typeof registryTenantResolver>
  }> {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const { gate } = gateOf(
      optionsOf(ENFORCE, { tenantIdResolver: resolver }),
      registry,
      undefined,
      probe
    )
    gate.onModuleInit()
    return { gate, resolver }
  }

  // Scenario: the tenant is active, suspended, pending deletion, unknown, or the registry fails.
  // Expected: only the active tenant passes; the others answer 403, 403, 404 and 503.
  it.each([
    ['active', 'active', undefined],
    ['suspended', 'suspended', 403],
    ['pending deletion', 'pending_deletion', 403]
  ] as const)('a %s tenant: assertUsable answers %s', async (_label, status, expected) => {
    const { gate } = await enforcing(await seeded(status))

    const outcome = await gate.assertUsable('acme-id').then(
      () => undefined,
      (e: unknown) => e
    )

    if (expected === undefined) expect(outcome).toBeUndefined()
    else {
      expect((outcome as AuthException).getStatus()).toBe(expected)
      expect(outcome).toMatchObject({ response: { error: { code: 'auth.tenant_suspended' } } })
    }
  })

  it('an unregistered tenant: assertUsable answers 404 auth.tenant_not_found', async () => {
    const { gate } = await enforcing(await seeded())

    const failure = await gate.assertUsable('ghost-id').catch((e: unknown) => e)

    expect((failure as AuthException).getStatus()).toBe(404)
    expect(failure).toMatchObject({ response: { error: { code: 'auth.tenant_not_found' } } })
  })

  it('a registry that cannot answer: assertUsable answers 503', async () => {
    const registry = await seeded()
    jest.spyOn(registry, 'findById').mockRejectedValue(new Error('db down'))
    const { gate } = await enforcing(registry)

    const failure = await gate.assertUsable('acme-id').catch((e: unknown) => e)

    expect((failure as AuthException).getStatus()).toBe(503)
    expect(failure).toMatchObject({
      response: { error: { code: 'auth.tenant_registry_unavailable' } }
    })
  })

  // Scenario: the resolver is asked for a host under enforce. Expected: 404 for an unknown host and a
  // 503 for a failing registry, exactly as under observe.
  it('the resolver answers 404 for an unknown host', async () => {
    const { resolver } = await enforcing(await seeded())

    await expect(resolver(requestFor('ghost.app.example.com'))).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_not_found' } }
    })
  })

  it('the resolver answers 404 for a host that is not under the base domain and no domain owns', async () => {
    const { resolver } = await enforcing(await seeded())

    await expect(resolver(requestFor('nobody.example'))).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_not_found' } }
    })
  })

  it('the resolver answers 503 when the registry fails', async () => {
    const registry = await seeded()
    jest.spyOn(registry, 'findByHostLabel').mockRejectedValue(new Error('db down'))
    const { resolver } = await enforcing(registry)

    await expect(resolver(requestFor('acme.app.example.com'))).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_registry_unavailable' } }
    })
  })

  it('boots with the probe and registryTenantResolver', async () => {
    const { gate } = gateOf(
      optionsOf(ENFORCE, {
        tenantIdResolver: registryTenantResolver({ baseDomain: 'app.example.com' })
      }),
      await seeded(),
      undefined,
      true
    )

    expect(() => gate.onModuleInit()).not.toThrow()
  })

  it('refuses to boot with no registry', () => {
    const { gate } = gateOf(optionsOf(ENFORCE), undefined)

    expect(() => gate.onModuleInit()).toThrow()
  })
})

describe('TenantGateService.probe of an unusable tenant', () => {
  // Scenario: the tenant is suspended or pending deletion. Expected: the probe says the host is owned,
  // the same as the resolver does, so a sign-up page never offers a taken host.
  it.each(['suspended', 'pending_deletion'] as const)(
    'answers true for a %s tenant',
    async (status) => {
      const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
      const { gate } = gateOf(
        optionsOf(OBSERVE, { tenantIdResolver: resolver }),
        await seeded(status),
        undefined,
        true
      )
      gate.onModuleInit()

      await expect(gate.probe('acme.app.example.com')).resolves.toBe(true)
      await expect(gate.probe('shop.acme.example')).resolves.toBe(true)
    }
  )
})

describe('TenantGateService.assertUsable under observe with a registry that throws', () => {
  it('lets each lookup go on and never throws', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const registry = await seeded()
    jest.spyOn(registry, 'findById').mockRejectedValue(new Error('db down'))
    const { gate } = gateOf(optionsOf(OBSERVE), registry)

    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()
    await expect(gate.assertUsable('other-id')).resolves.toBeUndefined()
    warn.mockRestore()
  })
})
