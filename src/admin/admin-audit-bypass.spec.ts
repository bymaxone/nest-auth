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
