/**
 * @fileoverview The platform-only scopes of the platform administration against a tenant id planted on
 * `Object.prototype`.
 *
 * `assertActor` reads `scope.tenantId` as a plain property, so a planted key equal to a dashboard
 * administrator's own tenant passes the tenant condition; only `platformOnly` still refuses the caller.
 *
 * @layer Test
 */

import { AdminAuditRunner } from './admin-audit-runner'
import { PlatformAdminActions } from './platform-admin-actions'
import { PlatformAdminCredentials } from './platform-admin-credentials'
import { PlatformAdminService } from './platform-admin.service'

const DASHBOARD = { plane: 'dashboard', userId: 'd1', role: 'ADMIN', tenantId: 't1' } as const
const STATUSES = { active: 'active', suspended: 'suspended' }
const OPTIONS = {
  roles: { hierarchy: {}, platformHierarchy: { SUPER: ['SUPPORT'], SUPPORT: [] as string[] } },
  platform: { enabled: true, mfa: 'optional', checkStatus: true },
  blockedStatuses: ['suspended']
} as never

/** Every method of the repository, each a spy that must stay untouched. */
function repository() {
  return {
    findById: jest.fn(),
    findByEmail: jest.fn(),
    list: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    updateRole: jest.fn(),
    updateStatusGuarded: jest.fn(),
    updateMfa: jest.fn(),
    updatePassword: jest.fn()
  }
}

async function refusal(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call()
  } catch (error) {
    return (error as { getResponse: () => unknown }).getResponse()
  }
  return undefined
}

const FORBIDDEN = { error: { code: 'auth.forbidden' } }

/** Plants the dashboard administrator's tenant on `Object.prototype` for the length of `run`. */
async function withPlantedTenant(run: () => Promise<void>): Promise<void> {
  Object.assign(Object.prototype, { tenantId: DASHBOARD.tenantId })
  try {
    await run()
  } finally {
    Reflect.deleteProperty(Object.prototype, 'tenantId')
  }
}

describe('the platform-only scopes with a tenant id planted on Object.prototype', () => {
  // Scenario: `tenantId` planted on Object.prototype equal to the dashboard administrator's own tenant.
  // Expected: every read and the create of the service still answer `auth.forbidden`, and the repository is
  // not touched, because the scope itself says platform only.
  it('refuses a dashboard administrator on the reads and the create of the service', async () => {
    const repo = repository()
    const runner = new AdminAuditRunner({})
    const passwords = { prepare: jest.fn() }
    const service = new PlatformAdminService(
      runner,
      OPTIONS,
      STATUSES,
      passwords,
      {} as never,
      {} as never,
      repo as never,
      'SUPER'
    )
    await withPlantedTenant(async () => {
      for (const call of [
        () => service.listAdministrators({}, DASHBOARD),
        () => service.countAdministrators(DASHBOARD),
        () => service.getAdministrator({ id: 'p1' }, DASHBOARD),
        () =>
          service.createAdministrator(
            { email: 'a@example.com', name: 'Ann', password: 'x', role: 'SUPPORT' },
            DASHBOARD
          )
      ]) {
        expect(await refusal(call)).toMatchObject(FORBIDDEN)
      }
    })
    for (const spy of Object.values(repo)) expect(spy).not.toHaveBeenCalled()
    expect(passwords.prepare).not.toHaveBeenCalled()
  })

  // Scenario: the same planted key, on the four actions and the two credential calls.
  // Expected: each answers `auth.forbidden` and neither the repository nor a session is touched.
  it('refuses a dashboard administrator on the actions and the credential calls', async () => {
    const repo = repository()
    const runner = new AdminAuditRunner({})
    const auth = {
      revokeAllPlatformSessions: jest.fn(),
      invalidatePlatformAccessTokens: jest.fn(),
      revokeOtherPlatformSessions: jest.fn()
    }
    const passwords = { prepare: jest.fn() }
    const actions = new PlatformAdminActions(
      runner,
      OPTIONS,
      STATUSES,
      repo as never,
      'SUPER',
      auth as never
    )
    const credentials = new PlatformAdminCredentials(
      runner,
      OPTIONS,
      passwords,
      repo as never,
      { resetMfa: jest.fn() } as never,
      auth as never,
      { assertReauthenticated: jest.fn() } as never
    )
    await withPlantedTenant(async () => {
      for (const call of [
        () => actions.changeRole({ id: 'p1', role: 'SUPPORT' }, DASHBOARD),
        () => actions.suspend({ id: 'p1' }, DASHBOARD),
        () => actions.reactivate({ id: 'p1' }, DASHBOARD),
        () => actions.revokeSessions({ id: 'p1' }, DASHBOARD),
        () => credentials.resetMfa({ id: 'p1' }, DASHBOARD),
        () => credentials.setPassword({ id: 'p1', password: 'x' }, DASHBOARD)
      ]) {
        expect(await refusal(call)).toMatchObject(FORBIDDEN)
      }
    })
    for (const spy of Object.values(repo)) expect(spy).not.toHaveBeenCalled()
    for (const spy of Object.values(auth)) expect(spy).not.toHaveBeenCalled()
    expect(passwords.prepare).not.toHaveBeenCalled()
  })
})
