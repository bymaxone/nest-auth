/**
 * @fileoverview Tests for `WorkspaceAuditService.reads`: which optional reads the host's repository
 * offers, reported without handing the repository out.
 *
 * @layer Test
 */

import { workspaceOptions } from './__tests__/workspace-service-harness'
import { WorkspaceAuditService } from './workspace-audit.service'

const page = () => jest.fn().mockResolvedValue({ items: [], nextCursor: null })

function serviceOver(repository: Record<string, jest.Mock>): WorkspaceAuditService {
  return new WorkspaceAuditService(
    repository as never,
    { findById: jest.fn() } as never,
    workspaceOptions()
  )
}

describe('WorkspaceAuditService.reads', () => {
  it.each([
    ['both reads', { list: page(), listForTenant: page(), listAcrossTenants: page() }, true, true],
    ['only the tenant read', { list: page(), listForTenant: page() }, true, false],
    ['only the platform read', { list: page(), listAcrossTenants: page() }, false, true],
    ['neither read', { list: page() }, false, false]
  ])('should report %s', (_name, repository, tenant, platform) => {
    expect(serviceOver(repository).reads()).toEqual({ tenant, platform })
  })

  it('should not hand the repository out', () => {
    const repository = { list: page(), listForTenant: page() }

    expect(Object.values(serviceOver(repository).reads())).toEqual([true, false])
  })
})
