/**
 * @fileoverview The audit export through the two real modules: every dependency the export service
 * declares as optional reaches it when the host configured it, so an export drains to its last row
 * and refuses with `feature_not_configured` only when the repository truly lacks the read.
 *
 * The unit specs build the service by hand and so cannot see a provider the main module never
 * exports; this one boots `BymaxAuthModule` and `BymaxAuthAdminModule` and takes the service from
 * the container.
 *
 * @layer Test
 */

/// <reference path="../../test/e2e/ioredis-mock.d.ts" />

import { Test } from '@nestjs/testing'
import RedisMock from 'ioredis-mock'

import {
  AUTH_ERROR_CODES,
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'
import type { BymaxAuthModuleOptions } from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { AuthAuditExportService } from './audit-export.service'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'
import { MEMBER, NOW, PLATFORM, WS, codeOf, drain, row, store } from './audit-export.rig.spec'
import type { StoredWorkspaceAuditEvent } from '@bymax-one/nest-auth'

const OPTIONS: BymaxAuthModuleOptions = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' },
  workspaces: {
    enabled: true,
    roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
  }
}

/** More rows than one page holds, so a drain crosses a page boundary. */
const ROWS: StoredWorkspaceAuditEvent[] = Array.from({ length: 130 }, (_, n) => row(n))

type Registration = 'forRoot' | 'forRootAsync'

/** An active account, as the user repository answers for a member of the workspace. */
const ACCOUNT = {
  id: 'u-admin',
  tenantId: 't1',
  name: 'Admin',
  email: 'admin@example.com',
  passwordHash: null,
  role: 'MEMBER',
  status: 'ACTIVE',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date(0)
}

/** The repositories a workspace export reads to authorize its caller, with one active owner. */
const MEMBERSHIP = {
  tenantId: 't1',
  workspaceId: 'w1',
  userId: 'u-admin',
  role: 'owner',
  status: 'active',
  invitedByUserId: null,
  createdAt: new Date(0),
  updatedAt: new Date(0)
}
const WORKSPACE = {
  id: 'w1',
  tenantId: 't1',
  name: 'Acme',
  status: 'active',
  createdAt: new Date(0),
  deletionScheduledAt: null
}

/** Boots both modules with the given audit repository, the admin module through the given form. */
async function boot(form: Registration, repository: Record<string, unknown>, members = false) {
  const extraProviders = [
    {
      provide: BYMAX_AUTH_USER_REPOSITORY,
      useValue: {
        findById: jest.fn().mockResolvedValue(members ? ACCOUNT : null),
        findByEmail: jest.fn()
      }
    },
    { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
    { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
    {
      provide: BYMAX_AUTH_HOOKS,
      useValue: { onAdminAction: jest.fn().mockResolvedValue(undefined) }
    },
    {
      provide: BYMAX_AUTH_WORKSPACE_REPOSITORY,
      useValue: members ? { findById: jest.fn().mockResolvedValue(WORKSPACE) } : {}
    },
    {
      provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
      useValue: members ? { find: jest.fn().mockResolvedValue(MEMBERSHIP) } : {}
    },
    { provide: BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY, useValue: repository }
  ]
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => OPTIONS,
    controllers: { workspaces: true },
    extraProviders
  })
  const admin =
    form === 'forRoot'
      ? BymaxAuthAdminModule.forRoot({ auth })
      : BymaxAuthAdminModule.forRootAsync({ auth, useFactory: () => ({}) })
  const moduleRef = await Test.createTestingModule({ imports: [auth, admin] }).compile()
  return moduleRef.get(AuthAuditExportService, { strict: false })
}

/** The repository without one of the two reads. */
function without(name: 'listForTenant' | 'listAcrossTenants'): Record<string, unknown> {
  const { [name]: _dropped, ...rest } = store(ROWS)
  return rest
}

describe.each<Registration>(['forRoot', 'forRootAsync'])(
  'the audit export through the real modules (%s)',
  (form) => {
    beforeEach(() => {
      jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
    })
    afterEach(() => {
      jest.useRealTimers()
    })

    // Scenario: the host configured the audit repository. Expected: a tenant export reads it to the
    // last row, across pages.
    it('drains a tenant export to its last row', async () => {
      const service = await boot(form, store(ROWS))

      const { rows, result } = await drain(
        service.exportTenantAudit({ tenantId: 't1', actor: PLATFORM })
      )

      expect(rows).toHaveLength(ROWS.length)
      expect(result).toEqual({ rows: ROWS.length, truncated: false })
    })

    // Scenario: an active owner of the workspace exports its trail. Expected: the real access check
    // authorizes before every page and the walk crosses the page boundary to the last row.
    it('drains a workspace export across a page boundary', async () => {
      const service = await boot(form, store(ROWS), true)

      const { rows, result } = await drain(service.exportWorkspaceAudit({ ...WS, actor: MEMBER }))

      expect(rows).toHaveLength(ROWS.length)
      expect(result).toEqual({ rows: ROWS.length, truncated: false })
    })

    // Scenario: the caller is not a member. Expected: refused before any row, by the real check.
    it('refuses a workspace export for a caller the repositories do not know', async () => {
      const service = await boot(form, store(ROWS))

      expect(await codeOf(() => service.exportWorkspaceAudit({ ...WS, actor: MEMBER }))).toBe(
        AUTH_ERROR_CODES.TOKEN_INVALID
      )
    })

    // Scenario: the same, for the platform read. Expected: every row of every tenant.
    it('drains a platform export to its last row', async () => {
      const service = await boot(form, store(ROWS))

      const { rows, result } = await drain(service.exportPlatformAudit({ actor: PLATFORM }))

      expect(rows).toHaveLength(ROWS.length)
      expect(result).toEqual({ rows: ROWS.length, truncated: false })
    })

    // Scenario: the repository has no tenant list. Expected: 501 before anything is recorded or read.
    it('answers feature_not_configured when the repository lacks the tenant list', async () => {
      const service = await boot(form, without('listForTenant'))

      expect(
        await codeOf(() => service.exportTenantAudit({ tenantId: 't1', actor: PLATFORM }))
      ).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    })

    // Scenario: the repository has no platform list, but has the tenant list. Expected: the platform
    // export is refused and the tenant export still runs.
    it('answers feature_not_configured when the repository lacks the platform list', async () => {
      const service = await boot(form, without('listAcrossTenants'))

      expect(await codeOf(() => service.exportPlatformAudit({ actor: PLATFORM }))).toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )
      const { rows } = await drain(service.exportTenantAudit({ tenantId: 't1', actor: PLATFORM }))
      expect(rows).toHaveLength(ROWS.length)
    })
  }
)
