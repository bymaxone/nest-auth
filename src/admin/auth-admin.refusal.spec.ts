/**
 * @fileoverview `AuthAdminService.createUser` when the provisioner keeps the event store's refusal apart from
 * the account's own failures: an account that exists is audited as succeeded whatever the append answered,
 * and the caller still receives the refusal.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, ProvisionedAccount } from '@bymax-one/nest-auth'

import { AdminAuditRunner } from './admin-audit-runner'
import { AuthAdminService } from './auth-admin.service'

const SYSTEM = { system: true, name: 'seed-job' } as const
const INPUT = { email: 'New@Example.com', name: 'New User' }
const ACCOUNT = { user: { id: 'u1' } } as ProvisionedAccount

/** A service over a recording hook, with the given provisioner. */
function build(
  provisioner: object,
  closingWriteFails = false
): { service: AuthAdminService; outcomes: () => string[] } {
  const events: AdminAuditEvent[] = []
  const runner = new AdminAuditRunner({
    onAdminAction: (event: AdminAuditEvent): void => {
      if (closingWriteFails && event.outcome !== 'requested') throw new Error('down')
      events.push(event)
    }
  })
  return {
    service: new AuthAdminService(runner, provisioner as never, { roles: { hierarchy: {} } }),
    outcomes: () => events.map((e) => e.outcome)
  }
}

/** The code of the refusal a call ends in. */
async function codeOf(call: Promise<unknown>): Promise<unknown> {
  const error: unknown = await call.catch((e: unknown) => e)
  return error instanceof AuthException
    ? (error.getResponse() as { error: { code: string } }).error.code
    : error
}

/** A provisioner that answers the way the library's own does. */
function keeping(answer: () => Promise<{ account: ProvisionedAccount; refusal?: unknown }>) {
  return { provisionAccount: jest.fn(), provisionKeepingRefusal: jest.fn(answer) }
}

describe('AuthAdminService.createUser with a refused event append', () => {
  const refusal = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)

  // Scenario: the account was created and only the event append was refused. Expected: the audit trail says
  // requested then succeeded, and the caller gets the 503.
  it('audits succeeded and raises the refusal after the account exists', async () => {
    const { service, outcomes } = build(keeping(async () => ({ account: ACCOUNT, refusal })))

    expect(await codeOf(service.createUser(INPUT, SYSTEM, 't1'))).toBe(
      AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
    )
    expect(outcomes()).toEqual(['requested', 'succeeded'])
  })

  // Scenario: the row could not be created. Expected: the audit trail says failed and the caller gets that failure.
  it('audits failed when the row is not created', async () => {
    const { service, outcomes } = build(
      keeping(async () => {
        throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
      })
    )

    expect(await codeOf(service.createUser(INPUT, SYSTEM, 't1'))).toBe(
      AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS
    )
    expect(outcomes()).toEqual(['requested', 'failed'])
  })

  // Scenario: the row's own creation fails with the same 503 the append refusal uses. Expected: it is a
  // failure of the action, so the trail says failed.
  it('audits failed when the row creation itself answers 503', async () => {
    const { service, outcomes } = build(
      keeping(async () => {
        throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      })
    )

    expect(await codeOf(service.createUser(INPUT, SYSTEM, 't1'))).toBe(
      AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
    )
    expect(outcomes()).toEqual(['requested', 'failed'])
  })

  // Scenario: the append was refused and the closing audit write fails too. Expected: the caller still gets the 503.
  it('raises the refusal when the closing audit write also fails', async () => {
    const { service } = build(
      keeping(async () => ({ account: ACCOUNT, refusal })),
      true
    )

    expect(await codeOf(service.createUser(INPUT, SYSTEM, 't1'))).toBe(
      AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
    )
  })

  // Scenario: a provisioner of the host's own that has only provisionAccount. Expected: the account is provisioned through provisionAccount.
  it('falls back to provisionAccount for a provisioner without the variant', async () => {
    const provisioner = { provisionAccount: jest.fn().mockResolvedValue(ACCOUNT) }
    const { service, outcomes } = build(provisioner)

    await expect(service.createUser(INPUT, SYSTEM, 't1')).resolves.toBe(ACCOUNT)

    expect(provisioner.provisionAccount).toHaveBeenCalledTimes(1)
    expect(outcomes()).toEqual(['requested', 'succeeded'])
  })

  // Scenario: a host provisioner whose `provisionKeepingRefusal` is a value, not a function. Expected: it is
  // not called as one, and the account is created through provisionAccount.
  it('falls back to provisionAccount when provisionKeepingRefusal is not a function', async () => {
    const provisioner = {
      provisionAccount: jest.fn().mockResolvedValue(ACCOUNT),
      provisionKeepingRefusal: 'not a function'
    }
    const { service, outcomes } = build(provisioner)

    await expect(service.createUser(INPUT, SYSTEM, 't1')).resolves.toBe(ACCOUNT)

    expect(provisioner.provisionAccount).toHaveBeenCalledTimes(1)
    expect(outcomes()).toEqual(['requested', 'succeeded'])
  })

  // Scenario: nothing was refused. Expected: the account comes back and provisionAccount is not used.
  it('returns the account when nothing was refused', async () => {
    const provisioner = keeping(async () => ({ account: ACCOUNT }))
    const { service } = build(provisioner)

    await expect(service.createUser(INPUT, SYSTEM, 't1')).resolves.toBe(ACCOUNT)

    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })
})
