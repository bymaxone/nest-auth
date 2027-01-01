/**
 * @fileoverview EmailChangeService stores `email_changed`: what the event carries, that a refused
 * token or a blocked account stores nothing, and that in `events.mode: 'required'` a refused append
 * reaches the caller only after the address was written and the old address was told.
 *
 * Built over the real recorder, so a site that passed no recorder shows up as a missing record.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { sha256 } from '../crypto/secure-token'
import { AuthException } from '../errors/auth-exception'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { pendingAppend } from './__tests__/pending-append'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { ReauthenticationService } from './reauthentication.service'
import { EmailChangeService } from './email-change.service'
import { PasswordService } from './password.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const USER = {
  id: 'user-1',
  email: 'old@example.com',
  passwordHash: 'scrypt:salt:hash',
  status: 'active',
  tenantId: 'tenant-1'
}
const TOKEN = 'a'.repeat(64)
const NEW_EMAIL = 'new@example.com'
const CLIENT = { ip: '1.2.3.4', userAgent: 'TestBrowser' } as never

const mockUserRepo = {
  findById: jest.fn(),
  findByEmail: jest.fn(),
  updateEmail: jest.fn(),
  getLocale: jest.fn()
}
const mockEmail = {
  sendEmailChangeVerification: jest.fn(),
  sendEmailChangedNotification: jest.fn()
}
const mockRedis = { get: jest.fn(), del: jest.fn(), eval: jest.fn() }

/** The stored record a valid token resolves to. */
function storedContext(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    userId: 'user-1',
    newEmail: NEW_EMAIL,
    tenantId: 'tenant-1',
    passwordFingerprint: sha256(USER.passwordHash),
    ...overrides
  })
}

/** A recorder over `append` in the given mode. */
function recorderOver(append: jest.Mock, mode: 'required' | 'best-effort'): AuthEventsRecorder {
  const options = { events: resolveEvents({ enabled: true, mode }) } as ResolvedOptions
  const port = {
    append,
    list: jest.fn(),
    countByReason: jest.fn(),
    countByIp: jest.fn(),
    purge: jest.fn()
  }
  return new AuthEventsRecorder(port as never, options)
}

const refusing = (): jest.Mock => jest.fn().mockRejectedValue(new Error('store down'))
const accepting = (): jest.Mock => jest.fn().mockResolvedValue(undefined)
const recorded = (append: jest.Mock): AuthEventRecord[] =>
  append.mock.calls.map((call) => call[0] as AuthEventRecord)

/** What a rejected call answers with, or `undefined` when it resolved. */
async function failureOf(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => undefined,
    (rejected: unknown) => rejected
  )
}

/** A service over the shared doubles and the recorder given. */
async function buildService(recorder: AuthEventsRecorder | null): Promise<EmailChangeService> {
  const module = await Test.createTestingModule({
    providers: [
      hooksRefProvider(null),
      EmailChangeService,
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: {
          hmacKey: 'test-hmac-key',
          tenants: { mode: 'off' },
          emailChange: { tokenTtlSeconds: 3600 },
          blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED']
        }
      },
      { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mockEmail },
      { provide: PasswordService, useValue: { compare: jest.fn() } },
      { provide: AuthRedisService, useValue: mockRedis },
      { provide: BruteForceService, useValue: {} },
      { provide: ReauthenticationService, useValue: { assertReauthenticated: jest.fn() } },
      { provide: AuthEventsRecorder, useValue: recorder }
    ]
  }).compile()
  return module.get(EmailChangeService)
}

describe('EmailChangeService account events', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
    mockUserRepo.findById.mockResolvedValue(USER)
    mockUserRepo.findByEmail.mockResolvedValue(null)
    mockUserRepo.updateEmail.mockResolvedValue(undefined)
    mockRedis.get.mockResolvedValue(storedContext())
    mockRedis.eval.mockResolvedValue(1)
    mockEmail.sendEmailChangedNotification.mockResolvedValue(undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  // Scenario: a confirmed change. Expected: one email_changed event for the account with the NEW
  // address, the request's address and agent, after the address was written.
  it('stores email_changed with the new address and the request', async () => {
    const append = accepting()
    const service = await buildService(recorderOver(append, 'required'))

    await service.confirmChange({ token: TOKEN }, CLIENT)

    expect(mockUserRepo.updateEmail).toHaveBeenCalledTimes(1)
    expect(recorded(append)).toEqual([
      expect.objectContaining({
        type: 'email_changed',
        plane: 'dashboard',
        tenantId: 'tenant-1',
        userId: 'user-1',
        email: NEW_EMAIL,
        ip: '1.2.3.4',
        userAgent: 'TestBrowser'
      })
    ])
  })

  // Scenario: a confirmation that arrives with no request metadata. Expected: the event is stored
  // with the recorder's placeholders, not skipped.
  it('stores the event when the confirmation carries no request', async () => {
    const append = accepting()
    const recorder = recorderOver(append, 'required')
    const settle = jest.spyOn(recorder, 'settle')
    const service = await buildService(recorder)

    await service.confirmChange({ token: TOKEN })

    // The recorder replaces an address it cannot read, so the pair is read where it enters it.
    expect(settle).toHaveBeenCalledWith(expect.objectContaining({ ip: '', userAgent: '' }))
    expect(recorded(append)).toEqual([
      expect.objectContaining({ type: 'email_changed', ip: 'unknown', userAgent: '' })
    ])
  })

  // Scenario: an unknown token. Expected: nothing is written and nothing is stored.
  it('stores nothing when the token is unknown', async () => {
    const append = accepting()
    const service = await buildService(recorderOver(append, 'required'))
    mockRedis.get.mockResolvedValue(null)

    const caught = await failureOf(service.confirmChange({ token: TOKEN }, CLIENT))

    expect(caught).toBeInstanceOf(AuthException)
    expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
  })

  // Scenario: the account was suspended after the request. Expected: the address does not move and
  // nothing is stored.
  it('stores nothing when the account is blocked', async () => {
    const append = accepting()
    const service = await buildService(recorderOver(append, 'required'))
    mockUserRepo.findById.mockResolvedValue({ ...USER, status: 'SUSPENDED' })

    const caught = await failureOf(service.confirmChange({ token: TOKEN }, CLIENT))

    expect(caught).toBeInstanceOf(AuthException)
    expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
  })

  // Scenario: required mode and a refused append. Expected: 503 only after the address was written
  // and the old address was told.
  it('answers 503 after the write and the notice when the append is refused', async () => {
    const service = await buildService(recorderOver(refusing(), 'required'))

    const caught = await failureOf(service.confirmChange({ token: TOKEN }, CLIENT))

    expect((caught as AuthException).getStatus()).toBe(503)
    expect(mockUserRepo.updateEmail).toHaveBeenCalledTimes(1)
    expect(mockEmail.sendEmailChangedNotification).toHaveBeenCalledTimes(1)
  })

  // Scenario: the store never answers the append. Expected: the old address is told while it is
  // pending, and the call ends once it settles.
  it('tells the old address without waiting for the append', async () => {
    const pending = pendingAppend()
    const service = await buildService(recorderOver(pending.append, 'required'))

    const call = service.confirmChange({ token: TOKEN }, CLIENT)
    await pending.reached()

    expect(mockEmail.sendEmailChangedNotification).toHaveBeenCalledTimes(1)
    pending.release()
    await expect(call).resolves.toBeUndefined()
  })

  // Scenario: best-effort mode and a refused append. Expected: the change completes.
  it('completes when a best-effort append is refused', async () => {
    const service = await buildService(recorderOver(refusing(), 'best-effort'))

    await expect(service.confirmChange({ token: TOKEN }, CLIENT)).resolves.toBeUndefined()
  })

  // Scenario: no recorder is provided. Expected: the change completes.
  it('completes without a recorder', async () => {
    const service = await buildService(null)

    await expect(service.confirmChange({ token: TOKEN }, CLIENT)).resolves.toBeUndefined()
  })
})
