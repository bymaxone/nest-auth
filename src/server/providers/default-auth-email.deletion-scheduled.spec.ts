/**
 * @fileoverview The default notice that an account's deletion was scheduled: it goes to the
 * account's own address, names the due date, carries no credential and never fails the schedule.
 *
 * @layer Test
 */

import { DefaultAuthEmailProvider, type AuthEmailSink } from './default-auth-email.provider'

type Sent = Parameters<AuthEmailSink['send']>[0]

const DUE = new Date('2027-01-10T00:00:00.000Z')

describe('DefaultAuthEmailProvider: account deletion scheduled notice', () => {
  // Scenario: a deletion was scheduled. Rule: the notice goes to the account's address, names the
  // instant the deletion runs and carries no credential.
  it('sends the notice to the account address and names the due date', async () => {
    const sink = { send: jest.fn<Promise<unknown>, [Sent]>().mockResolvedValue(undefined) }
    const provider = new DefaultAuthEmailProvider(sink)

    await provider.sendAccountDeletionScheduledNotification('tenant-1', 'user@example.com', DUE)

    expect(sink.send).toHaveBeenCalledTimes(1)
    const sent = sink.send.mock.calls[0]![0]
    expect(sent).toMatchObject({
      tenantId: 'tenant-1',
      to: 'user@example.com',
      subject: 'Your account is scheduled for deletion',
      kind: 'accountDeletionScheduled',
      containsCredential: false
    })
    expect(sent.text).toContain('2027-01-10T00:00:00.000Z')
    expect(sent.html).toContain('2027-01-10T00:00:00.000Z')
  })

  // Rule: a failing channel never fails the schedule under the default policy, and rejects under a
  // bare 'rethrow'.
  it('swallows a delivery failure by default and rethrows under the bare policy', async () => {
    const failure = new Error('channel down')
    const sink = { send: jest.fn().mockRejectedValue(failure) }
    const quiet = new DefaultAuthEmailProvider(sink, { onDeliveryError: 'swallow' })
    const loud = new DefaultAuthEmailProvider(sink, { onDeliveryError: 'rethrow' })

    await expect(
      quiet.sendAccountDeletionScheduledNotification('t', 'a@example.com', DUE)
    ).resolves.toBeUndefined()
    await expect(
      loud.sendAccountDeletionScheduledNotification('t', 'a@example.com', DUE)
    ).rejects.toBe(failure)
  })

  // Rule: the account cannot sign in while the deletion is pending, so the notice must not tell
  // the reader to sign out or change a password; it says the account is unusable, how to cancel
  // and what to do when the deletion was not theirs.
  it('states what is true of a scheduled account and omits the shared closing', async () => {
    const sink = { send: jest.fn<Promise<unknown>, [Sent]>().mockResolvedValue(undefined) }
    await new DefaultAuthEmailProvider(sink).sendAccountDeletionScheduledNotification(
      't',
      'a@example.com',
      DUE
    )

    const text = sink.send.mock.calls[0]![0].text
    expect(text).toContain('falls due on 2027-01-10T00:00:00.000Z')
    expect(text).toContain('the account cannot be used')
    expect(text).toContain("cancel the deletion with the account's password")
    expect(text).toContain('a password reset still works')
    expect(text).toContain('If this was not you, reset your password, then cancel the deletion.')
    expect(text).not.toContain('will run on')
    expect(text).not.toContain('stays as it is')
    expect(text).not.toContain('sign out of every session')
  })
})
