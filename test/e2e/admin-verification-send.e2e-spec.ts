/**
 * @fileoverview The verification send of the admin actions through the real module: it answers `true`
 * only when a provider that can deliver received the code, and `false` for the built-in no-operation
 * provider the module binds when the host supplies none.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import { NoOpEmailProvider } from '../../src/server/providers/no-op-email.provider'
import {
  BYMAX_AUTH_VERIFICATION_SEND,
  type VerificationSend
} from '../../src/server/utils/verification-send'
import {
  JWT_SECRET,
  createMockEmailProvider,
  createMockRedis,
  createMockUserRepository
} from './setup'

/** A host provider that extends the built-in one and really sends. */
class DeliveringProvider extends NoOpEmailProvider {
  readonly delivered: string[] = []

  override async sendEmailVerificationOtp(
    _tenantId: string,
    email: string,
    _otp: string
  ): Promise<void> {
    this.delivered.push(email)
    await Promise.resolve()
  }
}

async function bootstrap(provider: object | undefined): Promise<{
  send: VerificationSend
  close: () => Promise<void>
}> {
  const repo = createMockUserRepository()
  await repo.create({
    email: 'ann@example.com',
    name: 'Ann',
    passwordHash: 'x',
    tenantId: 't1',
    emailVerified: false
  })
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => ({
          jwt: { secret: JWT_SECRET },
          roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
          rateLimit: { enabled: false },
          environment: 'test',
          secureCookies: false
        }),
        extraProviders: [
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: createMockRedis() },
          ...(provider === undefined
            ? []
            : [{ provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: provider }])
        ]
      })
    ]
  })
    .setLogger({
      log: () => undefined,
      error: () => undefined,
      warn: () => undefined,
      debug: () => undefined,
      verbose: () => undefined
    })
    .compile()
  const app = moduleRef.createNestApplication()
  await app.init()
  return {
    send: moduleRef.get<VerificationSend>(BYMAX_AUTH_VERIFICATION_SEND, { strict: false }),
    close: () => app.close()
  }
}

describe('admin verification send (E2E)', () => {
  // Scenario: the host binds no email provider, so the module binds the no-operation one. Expected: the
  // send answers false, because the message was only logged.
  it('answers false when only the built-in no-operation provider is bound', async () => {
    const fixture = await bootstrap(undefined)
    try {
      expect(await fixture.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(false)
    } finally {
      await fixture.close()
    }
  })

  // Scenario: the host provider extends the built-in one and really sends. Expected: true, and the
  // provider received the address.
  it('answers true for a subclass of the built-in provider that delivers', async () => {
    const provider = new DeliveringProvider()
    const fixture = await bootstrap(provider)
    try {
      expect(await fixture.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(true)
      expect(provider.delivered).toEqual(['ann@example.com'])
    } finally {
      await fixture.close()
    }
  })

  // Scenario: the host binds its own provider. Expected: true.
  it('answers true for a host provider', async () => {
    const fixture = await bootstrap(createMockEmailProvider())
    try {
      expect(await fixture.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(true)
    } finally {
      await fixture.close()
    }
  })
})
