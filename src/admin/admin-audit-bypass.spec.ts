/**
 * @fileoverview The rule "every administrative write goes through the audit runner", as a test.
 *
 * `unauditedWrites` runs each write an administrative service declares against a runner whose hook records
 * what it is given, and names the writes that acted without a `requested` event first. It judges a
 * list that is empty as a failure, so a service that stops declaring its writes cannot make the rule pass by
 * having nothing to check. The services of the subpath are checked here as they arrive; the fixtures below
 * prove the detector tells an audited write from one that bypasses the runner.
 *
 * @layer Test
 */

import type { AdminAuditEvent } from '@bymax-one/nest-auth'

import { AdminAuditRunner } from './admin-audit-runner'
import { AuthAdminService } from './auth-admin.service'

/** One write method, and a call that exercises it. */
type WriteCase = [name: string, call: () => Promise<unknown>]

/**
 * The names of the writes that ran without a `requested` event before them.
 *
 * @throws when no write is declared, which would make the rule vacuous.
 */
async function unauditedWrites(
  writes: (runner: AdminAuditRunner) => WriteCase[],
  seen: () => AdminAuditEvent[],
  reset: () => void,
  runner: AdminAuditRunner
): Promise<string[]> {
  const cases = writes(runner)
  if (cases.length === 0)
    throw new Error('No administrative write was declared, so none was checked.')
  const bypassed: string[] = []
  for (const [name, call] of cases) {
    reset()
    await call()
    if (seen()[0]?.outcome !== 'requested') bypassed.push(name)
  }
  return bypassed
}

/** A runner and the events its hook recorded. */
function recording(): {
  runner: AdminAuditRunner
  seen: () => AdminAuditEvent[]
  reset: () => void
} {
  let events: AdminAuditEvent[] = []
  const runner = new AdminAuditRunner({
    onAdminAction: (event: AdminAuditEvent): void => {
      events.push(event)
    }
  })
  return {
    runner,
    seen: () => events,
    reset: () => {
      events = []
    }
  }
}

const AUDITED = { action: 'auth.user.created', actor: { id: 'u1' }, target: { type: 'user' } }

describe('the audit rule for administrative writes', () => {
  // Scenario: a service whose writes both go through the runner. Expected: nothing is reported.
  it('reports nothing when every write goes through the runner', async () => {
    const { runner, seen, reset } = recording()

    const bypassed = await unauditedWrites(
      (r) => [
        ['createUser', () => r.run(AUDITED, async () => 1)],
        ['deleteUser', () => r.run({ ...AUDITED, action: 'auth.user.deleted' }, async () => 2)]
      ],
      seen,
      reset,
      runner
    )

    expect(bypassed).toEqual([])
  })

  // Scenario: one write that acts without asking the runner. Expected: it, and only it, is named.
  it('names a write that bypasses the runner', async () => {
    const { runner, seen, reset } = recording()

    const bypassed = await unauditedWrites(
      (r) => [
        ['createUser', () => r.run(AUDITED, async () => 1)],
        ['purgeUsers', async () => 2]
      ],
      seen,
      reset,
      runner
    )

    expect(bypassed).toEqual(['purgeUsers'])
  })

  // Scenario: a service that declares no writes. Expected: the rule fails rather than passing on nothing.
  it('fails when no write is declared', async () => {
    const { runner, seen, reset } = recording()

    await expect(unauditedWrites(() => [], seen, reset, runner)).rejects.toThrow(
      'No administrative write was declared'
    )
  })
})

describe('the audit rule, applied to the services of the subpath', () => {
  /** One call per public method of `AuthAdminService`. A new method must be added here, or the test below fails. */
  const CALLS: Record<string, (service: AuthAdminService) => Promise<unknown>> = {
    createUser: (service) =>
      service.createUser(
        { email: 'a@example.com', name: 'Someone' },
        { system: true, name: 'seed' },
        't1'
      )
  }

  /** The public methods a class declares. */
  function publicMethods(type: { prototype: object }): string[] {
    return Object.getOwnPropertyNames(type.prototype).filter(
      (name) => name !== 'constructor' && !name.startsWith('_')
    )
  }

  // Scenario: every public method of the service. Expected: each has a declared call here, and none acts
  // before its `requested` event.
  it('has a declared call for every public method, and each is audited first', async () => {
    const { runner, seen, reset } = recording()
    // The provisioner records whether `requested` was already recorded when the write began, so a write
    // moved ahead of `audit.run` is caught here and not only by the order of the events afterwards.
    const startedAfter: boolean[] = []
    const service = new AuthAdminService(
      runner,
      {
        provisionAccount: () => {
          startedAfter.push(seen()[0]?.outcome === 'requested')
          return Promise.resolve({ user: { id: 'u1' } as never })
        }
      },
      { roles: { hierarchy: {} } }
    )
    const methods = publicMethods(AuthAdminService)

    expect(methods).toEqual(Object.keys(CALLS))
    const bypassed = await unauditedWrites(
      () =>
        methods.map((name): WriteCase => [
          name,
          () => (CALLS[name] as (s: AuthAdminService) => Promise<unknown>)(service)
        ]),
      seen,
      reset,
      runner
    )

    expect(bypassed).toEqual([])
    expect(startedAfter).toEqual([true])
  })
})
