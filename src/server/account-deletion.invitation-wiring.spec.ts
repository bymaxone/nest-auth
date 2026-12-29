/**
 * @fileoverview Wiring of the invitation withdrawal into an account's own deletion: with
 * `controllers.invitations` on, the deletion service holds the module's invitation service and the
 * library's records step reaches it for the account's tenant and address.
 *
 * @layer Test
 */

import { Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_REDIS_CLIENT, BYMAX_AUTH_USER_REPOSITORY } from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import { AccountDeletionService } from './services/account-deletion.service'
import { InvitationService } from './services/invitation.service'

const OPTIONS = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' as const },
  invitations: { enabled: true }
}
const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn().mockResolvedValue(1),
    ping: jest.fn().mockResolvedValue('PONG')
  }
}
const USERS = { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: { delete: jest.fn() } }

function compile(controllers: object) {
  @Module({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => OPTIONS as never,
        controllers: controllers as never,
        extraProviders: [REDIS, USERS] as never
      })
    ]
  })
  class Host {}
  return Test.createTestingModule({ imports: [Host] }).compile()
}

describe('BymaxAuthModule — invitation withdrawal on an account deletion', () => {
  // Scenario: invitations and the account deletion are both mounted. Expected: the records step of the
  // deletion withdraws the tenant's invitation of the account's address through the module's own service.
  // Why: the service injects the invitation service as optional, so a lost injection withdraws nothing
  // and says nothing.
  it('withdraws the tenant invitation addressed to the account through the module', async () => {
    const module = await compile({ accountDeletion: true, invitations: true })
    const invitations = module.get(InvitationService, { strict: false })
    const withdraw = jest.spyOn(invitations, 'withdrawInvitationFor').mockResolvedValue(true)
    const deletion = module.get(AccountDeletionService, { strict: false })

    const dropLibraryRecords = Reflect.get(deletion, 'dropLibraryRecords') as (
      user: object,
      tenantId: string
    ) => Promise<void>
    await dropLibraryRecords.call(deletion, { id: 'u1', tenantId: 't1', email: 'a@b.test' }, 't1')

    expect(withdraw).toHaveBeenCalledTimes(1)
    expect(withdraw).toHaveBeenCalledWith('t1', 'a@b.test')
  })

  // Scenario: the account deletion is mounted without invitations. Expected: no invitation service is
  // held, so the deletion withdraws nothing and does not fail.
  it('holds no invitation service when invitations are not mounted', async () => {
    const module = await compile({ accountDeletion: true })
    const deletion = module.get(AccountDeletionService, { strict: false })

    expect(Reflect.get(deletion, 'invitations')).toBeUndefined()
  })
})
