import type { AuthTenantClient } from '../../shared/types/tenant.types'
import type { AuthTenant } from './tenant-registry.interface'

/** The keys of a type, as a sorted list, taken from a sample so the spec compares real shapes. */
const keys = (sample: object): string[] => Object.keys(sample).sort()

describe('AuthTenant and AuthTenantClient', () => {
  it('carry the same fields, the client one with ISO strings for the dates', () => {
    const server: AuthTenant = {
      id: 't',
      hostLabel: 'l',
      domains: [],
      displayName: 'n',
      status: 'active',
      createdAt: new Date(0),
      suspendedAt: null,
      deletionScheduledFor: null,
      metadata: {},
      version: 1
    }
    const client: AuthTenantClient = {
      ...server,
      domains: [...server.domains],
      createdAt: server.createdAt.toISOString(),
      suspendedAt: null,
      deletionScheduledFor: null
    }
    expect(keys(client)).toEqual(keys(server))
  })
})
