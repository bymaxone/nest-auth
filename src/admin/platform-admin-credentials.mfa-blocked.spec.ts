/**
 * @fileoverview `PlatformAdminCredentials.resetMfa` over the real second-factor service, on an
 * administrator whose status the sign-in gate blocks.
 *
 * The service loads the account first and refuses a blocked one, so the factor stays and no session
 * ends. The documented recovery order (suspend, set the password, reactivate, then reset the factor)
 * rests on this behaviour; a double for the service could not show it.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

import { Test } from '@nestjs/testing'

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IPlatformUserRepository } from '@bymax-one/nest-auth'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../server/bymax-auth.constants'
import { AuthRedisService } from '../server/redis/auth-redis.service'
import { AuthEventsRecorder } from '../server/services/auth-events.recorder'
import { MFA_COLLABORATORS } from '../server/services/__tests__/mfa-collaborators'
import { MfaService } from '../server/services/mfa.service'
import { createInMemoryPlatformUserStore } from '../testing/in-memory-platform-user-store'
import { AdminAuditRunner } from './admin-audit-runner'
import { PlatformAdminCredentials } from './platform-admin-credentials'
import { hooksRefProvider } from '../server/__tests__/hooks-ref-of'

const SYSTEM = { system: true, name: 'bootstrap' } as const
const OPTIONS = {
  roles: { hierarchy: {}, platformHierarchy: { SUPER: ['SUPPORT'], SUPPORT: [] as string[] } },
  platform: { enabled: true, mfa: 'optional', checkStatus: true },
  blockedStatuses: ['SUSPENDED']
}

/** TEST FIXTURE ONLY: a structurally valid 32-byte key, not a credential. */
const KEY = Buffer.from('nest-auth-test-encryption-key-32').toString('base64')

/** TEST FIXTURE ONLY: not a real JWT secret. */
const SECRET = 'nest-auth-test-jwt-secret-32chars+'
const HMAC_KEY = createHash('sha256')
  .update(`bymax-auth:hmac-key:v1:${SECRET}`, 'utf8')
  .digest('hex')

async function world() {
  const events: AdminAuditEvent[] = []
  const store = createInMemoryPlatformUserStore({ emailTaken: () => new Error('taken') })
  const redis = {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    eval: jest.fn().mockResolvedValue(1),
    setIfAbsent: jest.fn().mockResolvedValue(true),
    revokeSessionsAndBumpEpoch: jest.fn().mockResolvedValue(undefined)
  }
  const hooks = { onMfaDisabled: jest.fn() }
  const mfaOptions = {
    ...OPTIONS,
    jwt: { secret: SECRET },
    hmacKey: HMAC_KEY,
    previousHmacKeys: [],
    mfa: { encryptionKey: KEY, issuer: 'T' },
    sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
  }
  const module = await Test.createTestingModule({
    providers: [
      MfaService,
      ...MFA_COLLABORATORS,
      { provide: BYMAX_AUTH_OPTIONS, useValue: mfaOptions },
      { provide: GUARDED_USER_REPOSITORY, useValue: {} },
      { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: store },
      { provide: AuthRedisService, useValue: redis },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: { sendMfaDisabledNotification: jest.fn() } },
      { provide: BYMAX_AUTH_HOOKS, useValue: hooks },
      hooksRefProvider(hooks as never),
      { provide: AuthEventsRecorder, useValue: null }
    ]
  })
    .useMocker(() => ({}))
    .compile()
  const credentials = new PlatformAdminCredentials(
    new AdminAuditRunner({ onAdminAction: (e: AdminAuditEvent): void => void events.push(e) }),
    OPTIONS as never,
    { prepare: jest.fn() },
    store as IPlatformUserRepository,
    module.get(MfaService)
  )
  return { credentials, store, redis, hooks, events }
}

describe('PlatformAdminCredentials.resetMfa on a blocked administrator', () => {
  // Scenario: the target's status is in blockedStatuses and it has a factor. Expected: the real
  // service refuses with the account's blocked-status code; the factor stays, no session ends and
  // the audit trail records the failure. Why: the README's recovery order depends on it.
  it('refuses, keeps the factor and ends no session', async () => {
    const w = await world()
    const row = await w.store.seed({
      email: 'blocked@example.com',
      name: 'Blocked',
      role: 'SUPPORT',
      status: 'SUSPENDED',
      mfaEnabled: true,
      createdAt: new Date(Date.UTC(2030, 0, 1)),
      passwordHash: 'HASH'
    })

    let thrown: unknown
    try {
      await w.credentials.resetMfa({ id: row.id }, SYSTEM)
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(AuthException)
    expect((thrown as AuthException).getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.ACCOUNT_SUSPENDED }
    })
    expect((await w.store.findById(row.id))?.mfaEnabled).toBe(true)
    expect(w.redis.set).not.toHaveBeenCalled()
    expect(w.redis.revokeSessionsAndBumpEpoch).not.toHaveBeenCalled()
    expect(w.hooks.onMfaDisabled).not.toHaveBeenCalled()
    expect(w.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })

  // Scenario: the same account once reactivated. Expected: the reset goes through and clears the factor.
  it('resets the factor once the account is active', async () => {
    const w = await world()
    const row = await w.store.seed({
      email: 'active@example.com',
      name: 'Active',
      role: 'SUPPORT',
      status: 'active',
      mfaEnabled: true,
      createdAt: new Date(Date.UTC(2030, 0, 2)),
      passwordHash: 'HASH'
    })

    await w.credentials.resetMfa({ id: row.id }, SYSTEM)

    expect((await w.store.findById(row.id))?.mfaEnabled).toBe(false)
    expect(w.redis.revokeSessionsAndBumpEpoch).toHaveBeenCalled()
  })
})
