/**
 * @fileoverview The providers of the workspace administration: the service exists only where workspaces do.
 *
 * @layer Test
 */

import { WorkspaceAdminService } from './workspace-admin.service'
import { workspaceAdminProviders } from './workspace-admin-providers'

interface FactoryProvider {
  provide: unknown
  useFactory: (...args: unknown[]) => unknown
}

const [guarded, service] = workspaceAdminProviders() as FactoryProvider[]
const OPTIONS = { workspaces: { deletionGraceDays: 30, roles: { ownerRole: 'OWNER' } } }

describe('workspaceAdminProviders', () => {
  // Scenario: no host workspace repository. Expected: the guarded binding is `undefined`.
  it('binds nothing without a host repository', () => {
    expect(guarded?.useFactory(undefined)).toBeUndefined()
  })

  // Scenario: a host repository. Expected: the binding is a guarded copy, not the host's object.
  it('binds a guarded repository', () => {
    const host = { findById: jest.fn() }

    const bound = guarded?.useFactory(host)

    expect(bound).toBeDefined()
    expect(bound).not.toBe(host)
  })

  // Scenario: workspaces off, or a collaborator missing. Expected: no service, not a service that throws.
  it.each([
    ['workspaces off', [{}, {}, {}, {}, {}, {}, {}, undefined]],
    ['no repository', [OPTIONS, undefined, {}, {}, {}, {}, {}, undefined]],
    ['no member service', [OPTIONS, {}, {}, {}, undefined, {}, {}, undefined]],
    ['no workspace service', [OPTIONS, {}, {}, {}, {}, undefined, {}, undefined]],
    ['no access service', [OPTIONS, {}, {}, {}, {}, {}, undefined, undefined]]
  ])('provides no service with %s', (_name, args) => {
    expect(service?.useFactory(...(args as unknown[]))).toBeUndefined()
  })

  // Scenario: everything present, with and without invitations. Expected: the service.
  it('provides the service', () => {
    expect(service?.useFactory(OPTIONS, {}, {}, {}, {}, {}, {}, undefined)).toBeInstanceOf(
      WorkspaceAdminService
    )
    expect(service?.useFactory(OPTIONS, {}, {}, {}, {}, {}, {}, {})).toBeInstanceOf(
      WorkspaceAdminService
    )
  })
})
