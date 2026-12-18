/**
 * @fileoverview The rule "every administrative write goes through the audit runner", as a test.
 *
 * `unauditedWrites` runs each write an administrative service declares against a runner whose hook records
 * what it is given, and names the writes that acted without a `requested` event first. It judges a
 * list that is empty as a failure, so a service that stops declaring its writes cannot make the rule pass by
 * having nothing to check. The services of the subpath are checked here as they arrive; the fixtures below
 * prove the detector tells an audited write from one that bypasses the runner.
 *
 * The second rule is the role ceiling: a write whose input carries a `role` must refuse a role above the
 * dashboard actor's own before the audit trail and the provisioner are reached. `ceilingBypasses` attempts
 * each such write with a role above the actor's and names the ones that did not refuse it first.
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

/** What a role-setting write is allowed to have touched by the time it refused. */
interface Touched {
  /** Events the audit runner's hook recorded. */
  events: () => AdminAuditEvent[]
  /** Calls the provisioner received. */
  provisions: () => number
}

/** One role-setting write, attempted with a role above the dashboard actor's own. */
type CeilingCase = [name: string, attempt: () => Promise<unknown>]

/**
 * The role-setting writes that did not refuse a role above the actor's before acting: they resolved, or they
 * recorded an event, or they reached the provisioner.
 *
 * @throws when no write is declared, which would make the rule vacuous.
 */
async function ceilingBypasses(cases: CeilingCase[], touched: Touched): Promise<string[]> {
  if (cases.length === 0)
    throw new Error('No role-setting write was declared, so none was checked.')
  const bypassed: string[] = []
  for (const [name, attempt] of cases) {
    const refused = await attempt().then(
      () => false,
      () => true
    )
    if (!refused || touched.events().length > 0 || touched.provisions() > 0) bypassed.push(name)
  }
  return bypassed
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

describe('the role ceiling rule for administrative writes', () => {
  const touchedBy = (events: AdminAuditEvent[], provisions: { n: number }): Touched => ({
    events: () => events,
    provisions: () => provisions.n
  })

  // Scenario: a write that refuses before it acts. Expected: nothing is reported.
  it('reports nothing when every write refuses first', async () => {
    const touched = touchedBy([], { n: 0 })

    const bypassed = await ceilingBypasses(
      [['createUser', () => Promise.reject(new Error('forbidden'))]],
      touched
    )

    expect(bypassed).toEqual([])
  })

  // Scenario: a write that resolves, one that audits before refusing, and one that provisions before
  // refusing. Expected: each is named, and the one that refused cleanly is not.
  it('names a write that acts, audits or provisions before it refuses', async () => {
    const events: AdminAuditEvent[] = []
    const provisions = { n: 0 }
    const touched = touchedBy(events, provisions)

    const resolved = await ceilingBypasses([['updateRole', async () => 1]], touched)
    const audited = await ceilingBypasses(
      [
        [
          'updateRole',
          async () => {
            events.push({ outcome: 'requested' } as AdminAuditEvent)
            throw new Error('forbidden')
          }
        ]
      ],
      touched
    )
    events.length = 0
    const provisioned = await ceilingBypasses(
      [
        [
          'updateRole',
          async () => {
            provisions.n += 1
            throw new Error('forbidden')
          }
        ]
      ],
      touched
    )

    expect([resolved, audited, provisioned]).toEqual([
      ['updateRole'],
      ['updateRole'],
      ['updateRole']
    ])
  })

  // Scenario: no write declared. Expected: the rule fails rather than passing on nothing.
  it('fails when no role-setting write is declared', async () => {
    await expect(ceilingBypasses([], touchedBy([], { n: 0 }))).rejects.toThrow(
      'No role-setting write was declared'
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

describe('the role ceiling rule, applied to the services of the subpath', () => {
  const HIERARCHY = { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] }
  const ACTOR = { plane: 'dashboard', userId: 'a1', role: 'MEMBER', tenantId: 't1' } as const

  /**
   * Every public method that sets a role, with an attempt that names a role above the actor's own. A new
   * method that carries a `role` in its input must be added here or to `WITHOUT_ROLE`, or the test below fails.
   */
  const ROLE_WRITES: Record<string, (service: AuthAdminService) => Promise<unknown>> = {
    createUser: (service) =>
      service.createUser({ email: 'a@example.com', name: 'Someone', role: 'OWNER' }, ACTOR, 't1')
  }
  /** The public methods whose input carries no role. */
  const WITHOUT_ROLE: string[] = []

  const methodsOf = (type: { prototype: object }): string[] =>
    Object.getOwnPropertyNames(type.prototype).filter(
      (name) => name !== 'constructor' && !name.startsWith('_')
    )

  // Scenario: every public method of the service. Expected: each is classified as role-setting or not, and
  // every role-setting one refuses a role above the actor's before the audit trail and the provisioner.
  it('classifies every public method, and each role-setting one refuses above the ceiling first', async () => {
    const events: AdminAuditEvent[] = []
    const provisions = { n: 0 }
    const service = new AuthAdminService(
      new AdminAuditRunner({
        onAdminAction: (event: AdminAuditEvent): void => {
          events.push(event)
        }
      }),
      {
        provisionAccount: () => {
          provisions.n += 1
          return Promise.resolve({ user: { id: 'u1' } as never })
        }
      },
      { roles: { hierarchy: HIERARCHY } }
    )

    expect([...Object.keys(ROLE_WRITES), ...WITHOUT_ROLE].sort()).toEqual(
      methodsOf(AuthAdminService).sort()
    )
    const bypassed = await ceilingBypasses(
      Object.entries(ROLE_WRITES).map(([name, attempt]): CeilingCase => [
        name,
        () => attempt(service)
      ]),
      { events: () => events, provisions: () => provisions.n }
    )

    expect(bypassed).toEqual([])
  })
})
