/**
 * @fileoverview Compiles the two controller examples the README shows for reading the authentication event log, proves the README
 * carries their text, and proves the vocabulary table of the README lists exactly the types and reasons the library records.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Body, Controller, Post, UseGuards } from '@nestjs/common'

import {
  AUTH_EVENT_VOCABULARY,
  CurrentUser,
  JwtAuthGuard,
  JwtPlatformGuard,
  PlatformRoles,
  PlatformRolesGuard,
  Roles,
  RolesGuard
} from '@bymax-one/nest-auth'
import type { DashboardJwtPayload, PlatformJwtPayload } from '@bymax-one/nest-auth'

import { AuthEventsAdminService } from '@bymax-one/nest-auth/admin'
import type {
  AdminActorInput,
  ListAuthEventsAcrossTenantsInput,
  ListAuthEventsInput
} from '@bymax-one/nest-auth/admin'

/** The dashboard controller printed in the README: the tenant and the actor come from the token. */
// readme:dashboard-events-controller:start
@Controller('back-office/auth-events')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class BackOfficeAuthEventsController {
  constructor(private readonly events: AuthEventsAdminService) {}

  // The tenant and the actor come from the verified token; a tenant in the body is replaced.
  @Post('search')
  search(
    @CurrentUser() caller: DashboardJwtPayload,
    @Body() body: Omit<ListAuthEventsInput, 'tenantId'>
  ) {
    const actor: AdminActorInput = {
      plane: 'dashboard',
      userId: caller.sub,
      role: caller.role,
      tenantId: caller.tenantId
    }
    return this.events.listEvents({ ...body, tenantId: caller.tenantId }, actor)
  }
}
// readme:dashboard-events-controller:end

/** The platform controller printed in the README. */
// readme:platform-events-controller:start
@Controller('platform/auth-events')
@UseGuards(JwtPlatformGuard, PlatformRolesGuard)
@PlatformRoles('super_admin')
export class PlatformAuthEventsController {
  constructor(private readonly events: AuthEventsAdminService) {}

  @Post('search')
  search(
    @CurrentUser() caller: PlatformJwtPayload,
    @Body() body: ListAuthEventsAcrossTenantsInput
  ) {
    const actor: AdminActorInput = { plane: 'platform', userId: caller.sub, role: caller.role }
    return this.events.listEventsAcrossTenants(body, actor)
  }
}
// readme:platform-events-controller:end

const SOURCE = readFileSync(join(__dirname, 'readme-auth-events.spec.ts'), 'utf8')
const README = readFileSync(join(__dirname, '../../README.md'), 'utf8')

/** The lines between two markers of this file, as the README carries them. */
function example(name: string): string {
  const start = `// readme:${name}:start\n`
  const from = SOURCE.indexOf(start) + start.length
  return SOURCE.slice(from, SOURCE.indexOf(`// readme:${name}:end`, from))
}

/** The rows of the vocabulary table: the type, and the reasons named in the second column. */
function tableRows(): Map<string, string[]> {
  const from = README.indexOf('<!-- auth-event-vocabulary:start -->')
  const to = README.indexOf('<!-- auth-event-vocabulary:end -->')
  const rows = new Map<string, string[]>()
  for (const line of README.slice(from, to).split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim())
    const type = /^`([a-z_]+)`$/.exec(cells[1] ?? '')?.[1]
    if (type === undefined) continue
    rows.set(
      type,
      [...(cells[2] ?? '').matchAll(/`([a-z_]+)`/g)].map((match) => match[1] ?? '')
    )
  }
  return rows
}

describe('the README event log examples', () => {
  // Scenario: each example compiled above is printed in the README. Expected: its text appears there verbatim.
  it.each(['dashboard-events-controller', 'platform-events-controller'])(
    'prints the compiled %s example verbatim',
    (name) => {
      expect(README).toContain(example(name))
    }
  )

  // Scenario: the dashboard example runs against the service. Expected: the tenant of the token reaches it, whatever the body says.
  it('reads the tenant and the actor from the token, not from the body', () => {
    const listEvents = jest.fn().mockResolvedValue({})
    const controller = new BackOfficeAuthEventsController({ listEvents } as never)
    const caller = { sub: 'a1', role: 'ADMIN', tenantId: 't1' } as DashboardJwtPayload
    const body = { tenantId: 'other', from: 'f', to: 't' } as ListAuthEventsInput

    void controller.search(caller, body)

    expect(listEvents).toHaveBeenCalledWith(
      { from: 'f', to: 't', tenantId: 't1' },
      { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' }
    )
  })

  // Scenario: the platform example runs against the service. Expected: the actor carries no tenant.
  it('passes a platform actor with no tenant of its own', () => {
    const listEventsAcrossTenants = jest.fn().mockResolvedValue({})
    const controller = new PlatformAuthEventsController({ listEventsAcrossTenants } as never)
    const caller = { sub: 'p1', role: 'super_admin' } as PlatformJwtPayload

    void controller.search(caller, { from: 'f', to: 't' })

    expect(listEventsAcrossTenants).toHaveBeenCalledWith(
      { from: 'f', to: 't' },
      { plane: 'platform', userId: 'p1', role: 'super_admin' }
    )
  })
})

describe('the README vocabulary table', () => {
  // Scenario: a type is added to the library or to the table alone. Expected: the two lists differ and this fails.
  it('lists exactly the event types of the library', () => {
    expect([...tableRows().keys()].sort()).toEqual(Object.keys(AUTH_EVENT_VOCABULARY).sort())
  })

  it.each(Object.entries(AUTH_EVENT_VOCABULARY))('lists the reasons of %s', (type, reasons) => {
    expect(tableRows().get(type)).toEqual([...reasons])
  })
})
