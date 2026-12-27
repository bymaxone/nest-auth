/**
 * DefaultAuthEmailProvider — a bare `onDeliveryError` policy reaches every message.
 *
 * Kept apart from `default-auth-email.provider.spec.ts`, which is already over the size limit.
 */

import { Logger } from '@nestjs/common'

import type { InviteData, SessionAlertInfo } from '../interfaces/email-provider.interface'
import {
  AUTH_EMAIL_KINDS,
  DefaultAuthEmailProvider,
  type AuthEmailSink
} from './default-auth-email.provider'
import { WORKSPACE_INVITE } from './__tests__/workspace-invite.fixture'

const INVITE: InviteData = {
  inviterName: 'Ada',
  tenantName: 'Acme',
  inviteToken: 'a'.repeat(64),
  expiresAt: new Date('2026-12-31T23:59:59.000Z')
}

const SESSION: SessionAlertInfo = {
  device: 'Chrome on macOS',
  ip: '203.0.113.7',
  sessionHash: 'deadbeef'
}

describe('DefaultAuthEmailProvider bare delivery policy', () => {
  let sink: { send: jest.Mock<Promise<unknown>, [Parameters<AuthEmailSink['send']>[0]]> }

  beforeEach(() => {
    sink = { send: jest.fn<Promise<unknown>, [Parameters<AuthEmailSink['send']>[0]]>() }
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // The bare policy reaches every method. The compiler proves the kind list complete; what a type
  // cannot show is that expanding it covers each send path, asserted here one call per method.
  it('applies a bare policy to every message', async () => {
    const everywhere = new DefaultAuthEmailProvider(sink, { onDeliveryError: 'rethrow' })
    sink.send.mockRejectedValue(new Error('550 rejected'))

    const sends: readonly Promise<void>[] = [
      everywhere.sendPasswordResetToken('t', 'u@e.com', 'tok'),
      everywhere.sendPasswordResetOtp('t', 'u@e.com', '424242'),
      everywhere.sendEmailVerificationOtp('t', 'u@e.com', '424242'),
      everywhere.sendPasswordChangedNotification('t', 'u@e.com'),
      everywhere.sendEmailChangeVerification('t', 'u@e.com', 'tok'),
      everywhere.sendEmailChangedNotification('t', 'old@e.com', 'new@e.com'),
      everywhere.sendEmailChangeCancelledNotification('t', 'u@e.com', 'new@e.com'),
      everywhere.sendAccountDeletionScheduledNotification('t', 'u@e.com', new Date(0)),
      everywhere.sendMfaEnabledNotification('t', 'u@e.com'),
      everywhere.sendMfaDisabledNotification('t', 'u@e.com'),
      everywhere.sendNewSessionAlert('t', 'u@e.com', SESSION),
      everywhere.sendInvitation('t', 'u@e.com', INVITE),
      everywhere.sendWorkspaceInvitation('t', 'u@e.com', WORKSPACE_INVITE)
    ]

    // One send per catalogue entry: a method added without a line here leaves the count short.
    expect(sends).toHaveLength(AUTH_EMAIL_KINDS.length)
    const settled = await Promise.allSettled(sends)
    expect(settled.every((r) => r.status === 'rejected')).toBe(true)
  })
})
