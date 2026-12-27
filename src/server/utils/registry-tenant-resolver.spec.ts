/**
 * @fileoverview Behaviour of the registry-backed tenant resolver.
 *
 * @layer Test
 */

import { registrySlotOf, registryTenantResolver } from './registry-tenant-resolver'

const REQ = (hostname: string): never => ({ hostname }) as never

function boundResolver(resolveHost: jest.Mock): ReturnType<typeof registryTenantResolver> {
  const resolver = registryTenantResolver({ baseDomain: 'App.Example.com.' })
  const slot = registrySlotOf(resolver)
  if (slot !== undefined) slot.gate = { resolveHost }
  return resolver
}

describe('registryTenantResolver', () => {
  it('normalises the base domain', () => {
    expect(
      registrySlotOf(registryTenantResolver({ baseDomain: 'App.Example.com.' }))?.baseDomain
    ).toBe('app.example.com')
  })

  it.each([undefined, null, 42, {}])(
    'refuses a base domain that is not a string: %j',
    (baseDomain) => {
      const config = Reflect.apply(Object, undefined, [{ baseDomain }]) as { baseDomain: string }

      expect(() => registryTenantResolver(config)).toThrow(/must be a bare host name/u)
    }
  )

  it.each(['', 'a.com:80', '[::1]', 'a b.com', 'http://a.com'])(
    'refuses the base domain %j',
    (baseDomain) => {
      expect(() => registryTenantResolver({ baseDomain })).toThrow(/must be a bare host name/u)
    }
  )

  it('is not a registry slot when wrapped or when it is another function', () => {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })

    expect(registrySlotOf((req: never) => resolver(req))).toBeUndefined()
    expect(registrySlotOf(undefined)).toBeUndefined()
  })

  it('fails on the first request when no module bound it', async () => {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })

    await expect(resolver(REQ('acme.app.example.com'))).rejects.toMatchObject({
      response: {
        error: {
          code: 'auth.feature_not_configured',
          details: {
            reason:
              'registryTenantResolver is not bound to a started module; pass it to tenantIdResolver directly, never wrapped'
          }
        }
      }
    })
  })

  it('answers the id of the tenant the gate finds, for a normalised host', async () => {
    const resolveHost = jest.fn().mockResolvedValue({ id: 'acme-id' })
    const resolver = boundResolver(resolveHost)

    await expect(resolver(REQ('ACME.app.example.com.'))).resolves.toBe('acme-id')
    expect(resolveHost).toHaveBeenCalledWith('acme.app.example.com', 'app.example.com')
  })

  it.each([
    ['an unknown host', 'nobody.app.example.com', true],
    ['a malformed host', 'a b', false],
    ['an IPv4 host', '127.0.0.1', true],
    ['an IPv6 host', '[::1]', true]
  ])('answers tenant_not_found for %s', async (_name, host, reachesGate) => {
    const resolveHost = jest.fn().mockResolvedValue(null)
    const resolver = boundResolver(resolveHost)

    await expect(resolver(REQ(host))).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_not_found' } }
    })
    expect(resolveHost).toHaveBeenCalledTimes(reachesGate ? 1 : 0)
  })

  it('lets a registry outage through as it is', async () => {
    const outage = new Error('registry unavailable')
    const resolver = boundResolver(jest.fn().mockRejectedValue(outage))

    await expect(resolver(REQ('acme.app.example.com'))).rejects.toBe(outage)
  })
})
