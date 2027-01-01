/**
 * Unit tests for {@link resolveFeatureGroups}.
 *
 * Each group is resolved from its own slice of the module options.
 *
 * @layer Config
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { resolveAccountDeletion } from './account-deletion-options'
import { resolveApiKeys } from './api-key-options'
import { resolveEvents } from './events-options'
import { resolveFeatureGroups } from './feature-groups'
import { resolveTenants } from './tenants-options'

const JWT_SECRET = 'k9Jx2mQ7vB4nR8tY1wZ5cL3hF6gD0sAe'
const PEPPER = 'pQ3$rT6&uW9*xZ2!aC5%dF8^gJ1(kM4)nP7+sV0-yB'

const USER: BymaxAuthModuleOptions = {
  jwt: { secret: JWT_SECRET },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' },
  apiKeys: { enabled: true, pepper: PEPPER, scopes: ['read', 'admin'] },
  events: { retentionDays: 7, maxLimit: 50 },
  accountDeletion: { graceDays: 14 },
  tenants: { mode: 'observe', cacheTtlSeconds: 30 }
}

describe('resolveFeatureGroups', () => {
  let groups: ReturnType<typeof resolveFeatureGroups>

  beforeAll(() => {
    groups = resolveFeatureGroups(USER)
  })

  it('resolves the events group from the host events group', () => {
    expect(groups.events).toStrictEqual(resolveEvents(USER.events))
    expect(groups.events.retentionDays).toBe(7)
  })

  it('resolves the account-deletion group from the host account-deletion group', () => {
    expect(groups.accountDeletion).toStrictEqual(resolveAccountDeletion(USER.accountDeletion))
    expect(groups.accountDeletion.graceDays).toBe(14)
  })

  it('resolves the tenants group from the host tenants group', () => {
    expect(groups.tenants).toStrictEqual(resolveTenants(USER.tenants))
    expect(groups.tenants.mode).toBe('observe')
  })

  it('resolves the API-key group from the host API-key group', () => {
    expect(groups.apiKeys).toStrictEqual(resolveApiKeys(USER.apiKeys))
  })
})
