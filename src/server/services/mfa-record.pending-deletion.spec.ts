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

describe('MfaRecordService.loadForDeletionProof', () => {
  const scheduled = {
    id: 'u1',
    tenantId: 't1',
    status: 'BANNED',
    deletionScheduledAt: new Date('2030-01-01T00:00:00.000Z')
  }

  it('reads an account that is scheduled for deletion and banned', async () => {
    const repo = { findById: jest.fn().mockResolvedValue(scheduled) }
    const service = new MfaRecordService(OPTIONS, repo as never, null, {} as never)

    await expect(service.loadForDeletionProof('u1', 't1')).resolves.toEqual(scheduled)
    expect(repo.findById).toHaveBeenCalledWith({ id: 'u1', tenantId: 't1' })
  })

  it('refuses an account that does not exist', async () => {
    const repo = { findById: jest.fn().mockResolvedValue(null) }
    const service = new MfaRecordService(OPTIONS, repo as never, null, {} as never)

    await expect(service.loadForDeletionProof('u1', 't1')).rejects.toMatchObject({
      response: { error: { code: 'auth.token_invalid' } }
    })
  })

  it.each([[''], [undefined]])('refuses a blank tenant (%p) before any read', async (tenant) => {
    const repo = { findById: jest.fn() }
    const service = new MfaRecordService(OPTIONS, repo as never, null, {} as never)

    await expect(service.loadForDeletionProof('u1', tenant as never)).rejects.toMatchObject({
      response: { error: { code: 'auth.validation' } }
    })
    expect(repo.findById).not.toHaveBeenCalled()
  })
})
