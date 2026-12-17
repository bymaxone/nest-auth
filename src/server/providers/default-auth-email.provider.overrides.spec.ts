/**
 * @fileoverview A product's own copy: overriding part of the catalogue, and the locale reaching
 * the renderers.
 */

import {
  DefaultAuthEmailProvider,
  type AuthEmailCatalogue,
  type AuthEmailSink
} from './default-auth-email.provider'

type Sent = Parameters<AuthEmailSink['send']>[0]

/** Escapes exactly as the provider does, so expected HTML is computed independently. */
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Renders the minimal HTML the provider is expected to produce for a plain-text body. */
function html(text: string): string {
  return text
    .split('\n\n')
    .map((paragraph) => `<p>${esc(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n')
}

/** The single argument passed to the sink on the most recent send. */
function lastSend(sink: { send: jest.Mock<Promise<unknown>, [Sent]> }): Sent {
  const call = sink.send.mock.calls.at(-1)
  if (!call) throw new Error('sink.send was not called')
  return call[0]
}

describe('DefaultAuthEmailProvider — overrides', () => {
  let sink: { send: jest.Mock<Promise<unknown>, [Sent]> }

  beforeEach(() => {
    sink = { send: jest.fn<Promise<unknown>, [Sent]>().mockResolvedValue(undefined) }
  })

  // A product replaces any subset of the copy; an overridden event uses the product's wording while
  // every other event keeps its default.
  it('uses an overridden renderer for its event and defaults for the rest', async () => {
    const messages: Partial<AuthEmailCatalogue> = {
      mfaEnabled: () => ({ subject: 'Custom MFA on', text: 'Branded body.' })
    }
    const custom = new DefaultAuthEmailProvider(sink, { messages })

    await custom.sendMfaEnabledNotification('tenant-1', 'user@example.com')
    expect(lastSend(sink)).toEqual({
      tenantId: 'tenant-1',
      to: 'user@example.com',
      subject: 'Custom MFA on',
      html: html('Branded body.'),
      text: 'Branded body.',
      // Overriding the copy does not change WHICH message this is, and the credential fact is
      // taken from the kind rather than from the rendered words — a consumer rewriting a notice
      // cannot make the provider misdeclare what the body carries, in either direction.
      kind: 'mfaEnabled',
      containsCredential: false
    })

    // A non-overridden event still uses the built-in copy.
    await custom.sendMfaDisabledNotification('tenant-1', 'user@example.com')
    expect(lastSend(sink).subject).toBe('Two-factor authentication is off')
  })

  // An options object with no `messages` key falls back to the full default catalogue — the spread
  // over `options?.messages` must tolerate its absence.
  it('falls back to the defaults when options carry no messages', async () => {
    const custom = new DefaultAuthEmailProvider(sink, {})
    await custom.sendMfaEnabledNotification('tenant-1', 'user@example.com')
    expect(lastSend(sink).subject).toBe('Two-factor authentication is on')
  })

  // The locale the port carries is threaded to the renderer, so an override can localize.
  it('passes the locale through to the renderer', async () => {
    const seen: Array<string | undefined> = []
    const messages: Partial<AuthEmailCatalogue> = {
      passwordResetOtp: ({ otp, locale }) => {
        seen.push(locale)
        return { subject: 's', text: otp }
      }
    }
    const custom = new DefaultAuthEmailProvider(sink, { messages })
    await custom.sendPasswordResetOtp('tenant-1', 'user@example.com', '000000', 'pt-BR')
    expect(seen).toEqual(['pt-BR'])
  })

  // The three notices whose only renderer input is the locale must still thread it — their default
  // copy ignores the payload, so nothing but an override proves the locale reaches the renderer at
  // all rather than being dropped on the way.
  it('threads the locale to the payload-free notices', async () => {
    const seen: Record<string, string | undefined> = {}
    const messages: Partial<AuthEmailCatalogue> = {
      passwordChanged: ({ locale }) => {
        seen['passwordChanged'] = locale
        return { subject: 's', text: 't' }
      },
      mfaEnabled: ({ locale }) => {
        seen['mfaEnabled'] = locale
        return { subject: 's', text: 't' }
      },
      mfaDisabled: ({ locale }) => {
        seen['mfaDisabled'] = locale
        return { subject: 's', text: 't' }
      }
    }
    const custom = new DefaultAuthEmailProvider(sink, { messages })
    await custom.sendPasswordChangedNotification('tenant-1', 'user@example.com', 'pt-BR')
    await custom.sendMfaEnabledNotification('tenant-1', 'user@example.com', 'es-ES')
    await custom.sendMfaDisabledNotification('tenant-1', 'user@example.com', 'fr-FR')
    expect(seen).toEqual({
      passwordChanged: 'pt-BR',
      mfaEnabled: 'es-ES',
      mfaDisabled: 'fr-FR'
    })
  })
})
