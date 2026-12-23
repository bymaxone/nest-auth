/**
 * @fileoverview Compiles the two controller examples the README shows for the account surface and proves the
 * README carries their text, so the documented code is the code that type-checks.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Body, Controller, Param, Patch, UseGuards } from '@nestjs/common'

import {
  CurrentUser,
  JwtAuthGuard,
  JwtPlatformGuard,
  PlatformRoles,
  PlatformRolesGuard,
  Roles,
  RolesGuard
} from '@bymax-one/nest-auth'
import type { DashboardJwtPayload, PlatformJwtPayload } from '@bymax-one/nest-auth'

import { AuthAccountAdminService } from '@bymax-one/nest-auth/admin'

/** The dashboard controller printed in the README: it calls the account surface for the caller's own tenant. */
// readme:dashboard-controller:start
@Controller('back-office/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class BackOfficeUsersController {
  constructor(private readonly accounts: AuthAccountAdminService) {}

  // The tenant and the actor come from the verified token, never from the path or the body.
  @Patch(':userId/role')
  changeRole(
    @CurrentUser() caller: DashboardJwtPayload,
    @Param('userId') userId: string,
    @Body() body: { role: string }
  ) {
    const actor = {
      plane: 'dashboard',
      userId: caller.sub,
      role: caller.role,
      tenantId: caller.tenantId
    } as const
    return this.accounts.changeUserRole({ tenantId: caller.tenantId, userId }, actor, body)
  }
}
// readme:dashboard-controller:end

/** The platform controller printed in the README: it takes the tenant from the path, since a platform actor has none. */
// readme:platform-controller:start
@Controller('platform/tenants/:tenantId/users')
@UseGuards(JwtPlatformGuard, PlatformRolesGuard)
@PlatformRoles('super_admin')
export class PlatformUsersController {
  constructor(private readonly accounts: AuthAccountAdminService) {}

  // A platform actor names the tenant it acts in; it carries none of its own.
  @Patch(':userId/suspend')
  suspend(
    @CurrentUser() caller: PlatformJwtPayload,
    @Param('tenantId') tenantId: string,
    @Param('userId') userId: string
  ) {
    const actor = { plane: 'platform', userId: caller.sub, role: caller.role } as const
    return this.accounts.suspendUser({ tenantId, userId }, actor)
  }
}
// readme:platform-controller:end

const SOURCE = readFileSync(join(__dirname, 'readme-controllers.spec.ts'), 'utf8')
const README = readFileSync(join(__dirname, '../../README.md'), 'utf8')

/** The lines between two markers of this file, as the README carries them. */
function example(name: string): string {
  const start = `// readme:${name}:start\n`
  const from = SOURCE.indexOf(start) + start.length
  return SOURCE.slice(from, SOURCE.indexOf(`// readme:${name}:end`, from))
}

describe('the README account controllers', () => {
  // Scenario: each example compiled above is printed in the README. Expected: its text appears there verbatim.
  it.each(['dashboard-controller', 'platform-controller'])(
    'prints the compiled %s example verbatim',
    (name) => {
      expect(README).toContain(example(name))
    }
  )

  // Scenario: the dashboard example runs against the service. Expected: the caller's tenant and role reach it.
  it('passes the caller from the token to the service, not from the request', () => {
    const changeUserRole = jest.fn().mockResolvedValue({})
    const controller = new BackOfficeUsersController({ changeUserRole } as never)
    const caller = { sub: 'a1', role: 'ADMIN', tenantId: 't1' } as DashboardJwtPayload

    void controller.changeRole(caller, 'u9', { role: 'MEMBER' })

    expect(changeUserRole).toHaveBeenCalledWith(
      { tenantId: 't1', userId: 'u9' },
      { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' },
      { role: 'MEMBER' }
    )
  })

  // Scenario: the platform example runs against the service. Expected: the actor carries no tenant.
  it('passes a platform actor with no tenant of its own', () => {
    const suspendUser = jest.fn().mockResolvedValue({})
    const controller = new PlatformUsersController({ suspendUser } as never)
    const caller = { sub: 'p1', role: 'super_admin', type: 'platform' } as PlatformJwtPayload

    void controller.suspend(caller, 't7', 'u9')

    expect(suspendUser).toHaveBeenCalledWith(
      { tenantId: 't7', userId: 'u9' },
      { plane: 'platform', userId: 'p1', role: 'super_admin' }
    )
  })
})
