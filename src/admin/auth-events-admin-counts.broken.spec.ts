/**
 * @fileoverview The count by address over a store that breaks the `topN` rule: the service asks for one address more than
 * it shows, cuts the answer itself and says whether the list is complete, so a store that returns too many or too few
 * addresses still gives the caller a list of the right length.
 *
 * @layer Test
 */

import { brokenAuthEventAdapter } from '../testing/__tests__/broken-auth-event-store'
import { AdminAuditRunner } from './admin-audit-runner'
import { AuthEventsAdminService } from './auth-events-admin.service'
import { KEY, MEMBER, QUERY, record } from './auth-events-admin.rig.spec'

/** The service over a store with `defects`, holding failures from `n` distinct addresses. */
async function serviceOver(
  defects: Parameters<typeof brokenAuthEventAdapter>[0],
  n: number
): Promise<AuthEventsAdminService> {
  const { repository } = brokenAuthEventAdapter(defects)
  for (let i = 1; i <= n; i += 1) {
    for (let k = 0; k < i; k += 1) {
      await repository.append(
        record(i * 100 + k, { type: 'login_failed', ip: `198.51.100.${i}`, tenantId: 't1' })
      )
    }
  }
  const events = {
    enabled: true,
    mode: 'best-effort',
    types: ['login_failed', 'lockout'],
    storeEmail: 'full',
    storeIp: 'full',
    maxWindowMs: 31 * 86_400_000,
    maxLimit: 200,
    defaultLimit: 50,
    maxExportRows: 10_000,
    timeoutMs: 5000,
    retentionDays: 90
  } as never
  return new AuthEventsAdminService(
    { events, hmacKey: KEY },
    repository,
    new AdminAuditRunner({ onAdminAction: () => undefined })
  )
}

describe('countByIp over a store that breaks the topN rule', () => {
  it.each([[[]], [['ipIgnoresTopN']], [['ipTopNOneMore']]] as const)(
    'returns the busiest 3 of 5 addresses and says the list is not complete (defects %j)',
    async (defects) => {
      const service = await serviceOver(defects, 5)
      const result = await service.countByIp({ ...QUERY, topN: 3 }, MEMBER)
      expect(result.items.map((i) => i.count)).toEqual([5, 4, 3])
      expect(result.isComplete).toBe(false)
    }
  )

  it.each([[[]], [['ipIgnoresTopN']], [['ipTopNOneMore']]] as const)(
    'says the list is complete when the store holds exactly topN addresses (defects %j)',
    async (defects) => {
      const service = await serviceOver(defects, 3)
      const result = await service.countByIp({ ...QUERY, topN: 3 }, MEMBER)
      expect(result.items).toHaveLength(3)
      expect(result.isComplete).toBe(true)
    }
  )
})
