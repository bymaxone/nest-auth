/**
 * @fileoverview Every optional dependency of an admin service reaches it through the real modules when
 * the host configured it.
 *
 * An `@Optional()` parameter that the container cannot resolve is `undefined` and the service quietly
 * answers as if the feature were off, so a unit spec that passes the dependency by hand cannot see it.
 * This one boots `BymaxAuthModule` with workspaces, MFA and a directory beside `BymaxAuthAdminModule`
 * and names, for each admin class, the fields that must be there.
 *
 * @layer Test
 */

/// <reference path="../../test/e2e/ioredis-mock.d.ts" />

import type { Type } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import RedisMock from 'ioredis-mock'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'
import type { BymaxAuthModuleOptions } from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { AccountActions } from './account-actions'
import { AccountDeletionActions } from './account-deletion-actions'
import { AccountSecurityActions } from './account-security-actions'
import { AuthAccountAdminService } from './account-admin.service'
import { AuthAuditExportService } from './audit-export.service'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'

const OPTIONS: BymaxAuthModuleOptions = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' },
  mfa: { encryptionKey: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=', issuer: 'TestApp' },
  workspaces: {
    enabled: true,
    roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
  }
}

/** The optional fields each admin class declares, which a configured host must see filled. */
const OPTIONAL_FIELDS: ReadonlyArray<[Type<object>, readonly string[]]> = [
  [AccountActions, ['directory']],
  [AuthAccountAdminService, ['directory', 'memberships']],
  [AccountDeletionActions, ['hooks', 'memberships', 'mfa', 'directory']],
  [AccountSecurityActions, ['mfa', 'directory']],
  [AuthAuditExportService, ['trail', 'access']]
]

async function boot() {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => OPTIONS,
    controllers: { workspaces: true, mfa: true },
    extraProviders: [
      {
        provide: BYMAX_AUTH_USER_REPOSITORY,
        useValue: { findById: jest.fn(), findByEmail: jest.fn() }
      },
      {
        provide: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
        useValue: { list: jest.fn(), count: jest.fn() }
      },
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_HOOKS, useValue: {} },
      { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: {} },
      {
        provide: BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
        useValue: { append: jest.fn(), list: jest.fn() }
      }
    ]
  })
  return Test.createTestingModule({
    imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
  }).compile()
}

describe('the optional dependencies of the admin services, through the real modules', () => {
  // Scenario: a host that configured workspaces, MFA, a directory and the audit repository.
  // Expected: no optional field of any admin class is undefined.
  it.each(OPTIONAL_FIELDS)('%p receives every optional dependency', async (type, fields) => {
    const moduleRef = await boot()
    const service = moduleRef.get(type, { strict: false })

    const missing = fields.filter((name) => Reflect.get(service, name) === undefined)

    expect(missing).toEqual([])
  })
})
