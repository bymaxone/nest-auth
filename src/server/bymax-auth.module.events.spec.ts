/**
 * @fileoverview Wiring of the authentication event log in BymaxAuthModule: the recorder is always
 * there, and the flag and the repository provider must agree at startup.
 *
 * @layer Test
 */

import { Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import type { IAuthEventRepository } from './interfaces/auth-event-repository.interface'
import { OAuthService } from './oauth/oauth.service'
import { AuthEventsRecorder } from './services/auth-events.recorder'
import { InvitationService } from './services/invitation.service'
import { MfaChallengeService } from './services/mfa-challenge.service'

const BASE = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' as const }
}
const ON = { ...BASE, events: { enabled: true } }
const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: { get: jest.fn(), set: jest.fn(), ping: jest.fn().mockResolvedValue('PONG') }
}
const USERS = { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} }
const append = jest.fn().mockResolvedValue(undefined)
const REPOSITORY: Pick<IAuthEventRepository, 'append'> = { append }
const EVENTS = { provide: BYMAX_AUTH_EVENT_REPOSITORY, useValue: REPOSITORY }

function compile(options: object, extraProviders: object[], controllers: object = {}) {
  @Module({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => options as never,
        controllers: controllers as never,
        extraProviders: [REDIS, USERS, ...extraProviders] as never
      })
    ]
  })
  class Host {}
  return Test.createTestingModule({ imports: [Host] }).compile()
}

describe('BymaxAuthModule — authentication events', () => {
  // Scenario: events are on and the port is provided. Expected: the recorder reaches the port.
  it('records through the host repository when enabled and provided', async () => {
    const module = await compile(ON, [EVENTS])
    const recorder = module.get(AuthEventsRecorder, { strict: false })
    await recorder.record({
      type: 'login',
      plane: 'dashboard',
      tenantId: 't1',
      ip: '203.0.113.7',
      userAgent: 'ua'
    })
    expect(append).toHaveBeenCalledTimes(1)
    expect(append.mock.calls[0]?.[0]).toMatchObject({ type: 'login', tenantId: 't1' })
  })

  // Scenario: neither is configured. Expected: the recorder exists and records nothing.
  it('provides an inert recorder when neither is configured', async () => {
    append.mockClear()
    const module = await compile(BASE, [])
    const recorder = module.get(AuthEventsRecorder, { strict: false })
    expect(recorder.wants('login')).toBe(false)
    await recorder.record({
      type: 'login',
      plane: 'dashboard',
      tenantId: 't1',
      ip: 'x',
      userAgent: 'ua'
    })
    expect(append).not.toHaveBeenCalled()
  })

  // Scenario: events are on and the OAuth, invitation and MFA flows are configured. Expected: each service that
  // records a sign-in holds the module's recorder. Why: all three inject it as optional, so a wiring
  // mistake would record nothing and say nothing.
  it('hands the recorder to every service that records a sign-in', async () => {
    const module = await compile(
      {
        ...ON,
        mfa: { encryptionKey: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=', issuer: 'T' },
        invitations: { enabled: true },
        oauth: {
          google: { clientId: 'id', clientSecret: 's', callbackUrl: 'https://app.example.com/cb' }
        }
      },
      [EVENTS],
      { oauth: true, invitations: true, mfa: true }
    )
    const recorder = module.get(AuthEventsRecorder, { strict: false })

    for (const service of [OAuthService, InvitationService, MfaChallengeService]) {
      expect(Reflect.get(module.get(service, { strict: false }), 'events')).toBe(recorder)
    }
  })

  it('refuses enabled without the repository', async () => {
    await expect(compile(ON, [])).rejects.toThrow(
      /events\.enabled: true requires BYMAX_AUTH_EVENT_REPOSITORY in extraProviders\. Provide your IAuthEventRepository implementation\./
    )
  })

  it('refuses the repository without enabled', async () => {
    await expect(compile(BASE, [EVENTS])).rejects.toThrow(
      /BYMAX_AUTH_EVENT_REPOSITORY is provided but events\.enabled is not true/
    )
  })

  it('refuses a repository with the log switched off explicitly', async () => {
    await expect(compile({ ...BASE, events: { enabled: false } }, [EVENTS])).rejects.toThrow(
      /BYMAX_AUTH_EVENT_REPOSITORY is provided but events\.enabled is not true/
    )
  })
})
