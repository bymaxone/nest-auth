import { DefaultAuthEmailProvider, type AuthEmailSink } from './default-auth-email.provider'

type Sent = Parameters<AuthEmailSink['send']>[0]

const UNEXPECTED =
  'If this was not you, secure your account immediately: change your password and sign out of every session.'

/** A sink whose single `send` is a spy. */
function makeSink(): { send: jest.Mock<Promise<unknown>, [Sent]> } {
  return { send: jest.fn<Promise<unknown>, [Sent]>().mockResolvedValue(undefined) }
}

describe('DefaultAuthEmailProvider — cancelled address-change notice', () => {
  // Scenario: a pending change was withdrawn. Rule: the notice goes to the CURRENT address, names
  // the address that was proposed, carries no credential and says how to react.
  it('sends the notice to the current address and names the proposed one', async () => {
    const sink = makeSink()
    const provider = new DefaultAuthEmailProvider(sink)

    await provider.sendEmailChangeCancelledNotification(
      'tenant-1',
      'old@example.com',
      'new@example.com'
    )

    const text = `The pending change of the email address on your account to new@example.com was cancelled, and this address stays in use.\n\n${UNEXPECTED}`
    expect(sink.send).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      to: 'old@example.com',
      subject: 'A change of your email address was cancelled',
      html: text
        .split('\n\n')
        .map((paragraph) => `<p>${paragraph}</p>`)
        .join('\n'),
      text,
      kind: 'emailChangeCancelled',
      containsCredential: false
    })
  })

  // Rule: the proposed address is caller-chosen text, so the HTML body escapes it.
  it('escapes the proposed address in the HTML body', async () => {
    const sink = makeSink()
    const provider = new DefaultAuthEmailProvider(sink)

    await provider.sendEmailChangeCancelledNotification(
      't',
      'old@example.com',
      '<b>x</b>@example.com'
    )

    expect(sink.send.mock.calls[0]![0].html).toContain('&lt;b&gt;x&lt;/b&gt;@example.com')
    expect(sink.send.mock.calls[0]![0].html).not.toContain('<b>')
  })

  // Rule: under the default policy a failing channel never fails the cancel that triggered it, and
  // under a bare 'rethrow' the notice rejects like every other message.
  it('swallows a delivery failure by default and rethrows under the bare policy', async () => {
    const failure = new Error('channel down')
    const sink = { send: jest.fn().mockRejectedValue(failure) }
    const quiet = new DefaultAuthEmailProvider(sink, { onDeliveryError: 'swallow' })
    const loud = new DefaultAuthEmailProvider(sink, { onDeliveryError: 'rethrow' })

    await expect(
      quiet.sendEmailChangeCancelledNotification('t', 'a@example.com', 'b@example.com')
    ).resolves.toBeUndefined()
    await expect(
      loud.sendEmailChangeCancelledNotification('t', 'a@example.com', 'b@example.com')
    ).rejects.toBe(failure)
  })
})
