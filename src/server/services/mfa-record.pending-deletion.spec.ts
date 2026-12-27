/**
 * @fileoverview The account fetch behind every MFA operation refuses a dashboard account whose
 * deletion is scheduled, with its own code.
 *
 * @layer Test
 */

import { MfaRecordService } from './mfa-record.service'

const OPTIONS = { hmacKey: 'k'.repeat(48), blockedStatuses: ['BANNED'] } as never

describe('MfaRecordService.loadAccount and a scheduled deletion', () => {
  it('refuses a dashboard account pending deletion', async () => {
    const repo = {
      findById: jest.fn().mockResolvedValue({
        id: 'u1',
        tenantId: 't1',
        status: 'ACTIVE',
        deletionScheduledAt: new Date('2030-01-01T00:00:00.000Z')
      })
    }
    const service = new MfaRecordService(OPTIONS, repo as never, null, {} as never)

    await expect(service.loadAccount('dashboard', 'u1', 't1')).rejects.toMatchObject({
      response: { error: { code: 'auth.account_pending_deletion' } }
    })
  })
})
