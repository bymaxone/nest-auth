/**
 * Unit tests for {@link EmailChangeService}.
 *
 * The address is the account's recovery credential — whoever controls it can drive a password
 * reset to a mailbox the owner does not read. Every test here is about one of the three things
 * that makes moving it safe: the password is re-proved, the new address is proved before it is
 * adopted, and the old address is told.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { userSubject } from '../constants/user-subject'
import { hmacSha256, sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { EmailChangeService } from './email-change.service'
import { BruteForceService } from './brute-force.service'
import { ReauthenticationService } from './reauthentication.service'
import { PasswordService } from './password.service'
import { eventsReceived, expectEvent } from '../__tests__/log-events'
import { expectNothingQuotes, relayRejection } from '../__tests__/relay-rejection'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'

const USER = {
  id: 'user-1',
  email: 'old@example.com',
  name: 'Test User',
  passwordHash: 'scrypt:salt:hash',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const TOKEN = 'a'.repeat(64)
const NEW_EMAIL = 'new@example.com'
const INVALID = { response: { error: { code: AUTH_ERROR_CODES.INVALID_CREDENTIALS } } }
const LOCKED = { response: { error: { code: AUTH_ERROR_CODES.ACCOUNT_LOCKED } } }

const mockUserRepo = {
  findById: jest.fn(),
  findByEmail: jest.fn(),
  updateEmail: jest.fn(),
  getLocale: jest.fn()
}

const mockEmailProvider = {
  sendEmailChangeVerification: jest.fn(),
  sendEmailChangedNotification: jest.fn()
}

const mockReauth = { assertReauthenticated: jest.fn() }
const mockPasswordService = {
  compare: jest.fn()
}

const mockRedis = { get: jest.fn(), del: jest.fn(), eval: jest.fn() }

/** The password re-proof is counted like a login; unlocked and quiet unless a case says otherwise. */
const mockBruteForce = {
  isLockedOut: jest.fn().mockResolvedValue(false),
  ...settleMocks()
}

const mockOptions = {
  // The re-proof counter keys on an HMAC of the account id, so the fixture needs the key.
  hmacKey: 'test-hmac-key',
  emailChange: { tokenTtlSeconds: 3600 },
  // The confirmation re-reads the account's standing, so the service needs the same blocked
  // set every other status gate reads.
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED']
}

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

describe('EmailChangeService', () => {
  let service: EmailChangeService

  beforeEach(async () => {
    jest.resetAllMocks()
    settleDefaults(mockBruteForce)
    mockUserRepo.findById.mockResolvedValue(USER)
    mockUserRepo.findByEmail.mockResolvedValue(null)
    mockUserRepo.updateEmail.mockResolvedValue(undefined)
    mockPasswordService.compare.mockResolvedValue(true)
    mockRedis.get.mockResolvedValue(null)
    mockRedis.eval.mockResolvedValue(1)
    mockEmailProvider.sendEmailChangeVerification.mockResolvedValue(undefined)
    mockEmailProvider.sendEmailChangedNotification.mockResolvedValue(undefined)

    const module = await Test.createTestingModule({
      providers: [
        EmailChangeService,
        { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions },
        { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mockEmailProvider },
        { provide: PasswordService, useValue: mockPasswordService },
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: BruteForceService, useValue: mockBruteForce },
        { provide: ReauthenticationService, useValue: mockReauth }
      ]
    }).compile()

    service = module.get(EmailChangeService)
  })

  // ---------------------------------------------------------------------------
  // onModuleInit
  // ---------------------------------------------------------------------------

  describe('onModuleInit', () => {
    // A deployment that enables the flow without a way to deliver the token would mint `ec:`
    // keys nobody ever receives — a failure that looks like success from every side, and that
    // a user experiences as a verification email that simply never arrives.
    it('refuses to boot when the provider cannot deliver the verification', () => {
      const providerWithout = {} as never
      const withoutSender = new EmailChangeService(
        mockOptions as never,
        mockUserRepo as never,
        providerWithout,
        mockPasswordService as never,
        mockRedis as never,
        mockBruteForce as never,
        { assertReauthenticated: jest.fn() } as never
      )

      // Both halves of the message: it has to name the flag that turned the flow on AND the
      // method that is missing, or an operator reading a startup crash has to go and find out
      // which of the two the library meant.
      expect(() => withoutSender.onModuleInit()).toThrow(/controllers\.emailChange is enabled/)
      expect(() => withoutSender.onModuleInit()).toThrow(/sendEmailChangeVerification/)
      expect(() => withoutSender.onModuleInit()).toThrow(/cannot deliver/)
      // …including the closing half, which is the part that says the flow is dead rather than
      // degraded. Truncated to "cannot deliver" it reads as a warning about one address.
      expect(() => withoutSender.onModuleInit()).toThrow(/its token without it/)
    })

    // A class or factory provider is not inspected before the application is built, so this is the
    // only place a value that is present but not callable is seen. Truthiness lets it through, and
    // the first address change then fails inside the flow instead of at boot.
    it.each([
      ['a string', 'yes'],
      ['an object', {}],
      ['a number', 1]
    ])('refuses to boot when the sender is %s and not a function', (_label, sender) => {
      const withNonCallable = new EmailChangeService(
        mockOptions as never,
        mockUserRepo as never,
        { sendEmailChangeVerification: sender } as never,
        mockPasswordService as never,
        mockRedis as never,
        mockBruteForce as never,
        { assertReauthenticated: jest.fn() } as never
      )

      expect(() => withNonCallable.onModuleInit()).toThrow(/sendEmailChangeVerification/)
    })

    it('boots when the provider can deliver it', () => {
      expect(() => service.onModuleInit()).not.toThrow()
    })
  })

  // ---------------------------------------------------------------------------
  // requestChange
  // ---------------------------------------------------------------------------

  describe('requestChange', () => {
    const dto = { newEmail: NEW_EMAIL, currentPassword: 'right' }

    // This send is AWAITED, so a rejection leaves the service and reaches `AuthExceptionFilter`,
    // which logs an unknown exception. A relay that rejects by quoting the body puts the raw
    // change token into that error — so propagating the provider's error unchanged would publish
    // the credential through this library's own filter, with no consumer able to intervene. What
    // escapes is redacted, and the assertion is that the token the provider was handed is absent.
    it('does not let a quoted token escape in the error it propagates', async () => {
      mockEmailProvider.sendEmailChangeVerification.mockImplementation(
        (_t: string, _e: string, token: string) =>
          Promise.reject(relayRejection(`Confirm with ${token}.`))
      )

      // One call, and the error from THAT call — a second `requestChange` would mint a different
      // token, so comparing the first token against the second error could pass by accident.
      const thrown = (await service
        .requestChange('user-1', 'tenant-1', dto)
        .catch((e: unknown) => e)) as Error
      const sent = mockEmailProvider.sendEmailChangeVerification.mock.calls[0]?.[2] as string

      expect(sent).toMatch(/^[0-9a-f]{64}$/)
      expectNothingQuotes(thrown, sent)
      // On a credential path nothing the relay wrote reaches the message at all. Asserted as a
      // VALUE rather than as two absences: `new Error('')` would satisfy "does not contain the
      // token" and "does not contain 550" while destroying the diagnosis the comment claims to
      // protect. The absences stay because they name what the fixture actually put in the error.
      expect(thrown.message).not.toContain('Confirm with')
      expect(thrown.message).not.toContain('550')
      expect(thrown.message).toBe('<error> <- <error>')
    })

    it('hands the account language to the verification mail as its last argument', async () => {
      // Arrange
      mockUserRepo.getLocale.mockResolvedValue('pt-BR')

      // Act
      await service.requestChange('user-1', 'tenant-1', dto)

      // Assert
      expect(mockEmailProvider.sendEmailChangeVerification).toHaveBeenCalledWith(
        'tenant-1',
        NEW_EMAIL,
        expect.stringMatching(/^[0-9a-f]{64}$/),
        'pt-BR'
      )
    })

    // The happy path, and every property of the stored record that the confirmation relies on.
    it('mails a token to the new address and stores the pending change', async () => {
      await service.requestChange('user-1', 'tenant-1', dto)

      expect(mockEmailProvider.sendEmailChangeVerification).toHaveBeenCalledTimes(1)
      const [tenant, addressed, token] = mockEmailProvider.sendEmailChangeVerification.mock
        .calls[0] as [string, string, string]
      expect(tenant).toBe('tenant-1')
      // The token goes to the NEW address and nowhere else — receiving it is the proof.
      expect(addressed).toBe(NEW_EMAIL)
      expect(token).toMatch(/^[0-9a-f]{64}$/)

      // …stored under the hash of that token, never the token itself.
      const [, [, key] = [], [, value = '', , ttl = '0'] = []] = mockRedis.eval.mock
        .calls[0] as string[][]
      expect(key).toBe(`ec:${sha256(token)}`)
      expect(Number(ttl)).toBe(3600)
      expect(JSON.parse(value)).toEqual({
        userId: 'user-1',
        newEmail: NEW_EMAIL,
        tenantId: 'tenant-1',
        // Bound to the password in force right now, so a planted request dies the moment the
        // victim changes their password.
        passwordFingerprint: sha256(USER.passwordHash)
      })
    })

    // Nothing about the account changes at request time. A flow that wrote the address here
    // and verified afterwards would hand an attacker the account for the length of the TTL.
    it('changes nothing about the account', async () => {
      await service.requestChange('user-1', 'tenant-1', dto)

      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    // The password re-prove is the gate that stops a stolen access token from moving the
    // recovery address. Without it, a thief with a token takes the account outright.
    it('refuses a wrong current password and mints nothing', async () => {
      mockPasswordService.compare.mockResolvedValue(false)

      await expect(service.requestChange('user-1', 'tenant-1', dto)).rejects.toMatchObject(INVALID)
      expect(mockRedis.eval).not.toHaveBeenCalled()
      expect(mockEmailProvider.sendEmailChangeVerification).not.toHaveBeenCalled()
    })

    // `login` refuses an account after N wrong passwords. This door asks for the SAME secret
    // and used to refuse nothing, so a caller holding a stolen access token but not the
    // password could guess it here without limit — and winning it moves the address the account
    // recovers through, which is persistence rather than a single theft. The per-route IP limit
    // is not that control: a distributed caller sidesteps it, and it is not keyed to the
    // account under attack.
    it('refuses once the re-proof failure budget for this account is spent', async () => {
      mockBruteForce.isLockedOut.mockResolvedValueOnce(true)

      await expect(service.requestChange('user-1', 'tenant-1', dto)).rejects.toMatchObject(LOCKED)
      // Refused before the KDF, so a locked account is not an amplifier either.
      expect(mockPasswordService.compare).not.toHaveBeenCalled()
      expect(mockRedis.eval).not.toHaveBeenCalled()
    })

    // The budget is keyed to THIS account and THIS flow, which is the whole reason it is a
    // separate counter. Three failures are possible here and all are severe: a key that drops the
    // user id gives every account one shared counter, so any caller's failures lock out every user
    // in the deployment; a key that drops the flow prefix merges this budget with `login`'s, so
    // guessing here locks the owner out of signing in; and a key that drops the TENANT makes two
    // tenants' user `1` share one budget, which is a cross-tenant lockout with no credential.
    //
    // The expectation is DERIVED from `userSubject` rather than pinned as a digest. A pinned hex
    // string passes for any preimage that produced it, including the tenant-blind one this arm
    // now exists to refuse — the constant was updated, the rule was not, and nothing noticed.
    it('keys the failure budget to the account, the flow and the tenant', async () => {
      await service.requestChange('user-1', 'tenant-1', dto)

      expect(mockBruteForce.isLockedOut).toHaveBeenCalledWith(
        hmacSha256(
          `reauth:email-change:${userSubject('dashboard', 'user-1', 'tenant-1')}`,
          'test-hmac-key'
        )
      )
    })

    // The tenant arm, stated as its own failure. Same user id, two tenants: the identifiers must
    // differ, or failures against one tenant's account lock the other's out of changing its own
    // address. `userSubject` is injective, so this holds for a tenant id containing the delimiter
    // as much as for a plain one.
    //
    // Each identifier is asserted by VALUE, then the inequality on top. `toBeDefined()` would have
    // been satisfied by any two strings, so a mutation that changed the derivation still produced
    // two defined, different values and survived it.
    it('gives the same id in two tenants two different budgets', async () => {
      await service.requestChange('user-1', 'tenant-1', dto)
      const first = mockBruteForce.isLockedOut.mock.calls[0]?.[0]

      mockBruteForce.isLockedOut.mockClear()
      await service.requestChange('user-1', 'tenant-2', dto)
      const second = mockBruteForce.isLockedOut.mock.calls[0]?.[0]

      expect(first).toBe(
        hmacSha256(
          `reauth:email-change:${userSubject('dashboard', 'user-1', 'tenant-1')}`,
          'test-hmac-key'
        )
      )
      expect(second).toBe(
        hmacSha256(
          `reauth:email-change:${userSubject('dashboard', 'user-1', 'tenant-2')}`,
          'test-hmac-key'
        )
      )
      expect(first).not.toBe(second)
    })

    // The control for the test above: two accounts must not share one counter, or a single
    // caller's failures lock out every user in the deployment.
    it('gives two accounts two different budgets', async () => {
      await service.requestChange('user-1', 'tenant-1', dto)
      const first = mockBruteForce.isLockedOut.mock.calls[0]?.[0]
      mockBruteForce.isLockedOut.mockClear()
      mockUserRepo.findById.mockResolvedValue({ ...USER, id: 'user-2' })

      await service.requestChange('user-2', 'tenant-1', dto)

      expect(mockBruteForce.isLockedOut.mock.calls[0]?.[0]).not.toBe(first)
    })

    // The lockout is answered with `account_locked`, which says nothing about why, so this event is the
    // record that a re-proof budget ran out in the email-change flow — the signal that someone holding a
    // token is guessing at the password behind it, not who. It names no account.
    it('records the lockout as an event that names no account', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      mockBruteForce.isLockedOut.mockResolvedValueOnce(true)

      await expect(service.requestChange('user-1', 'tenant-1', dto)).rejects.toMatchObject(LOCKED)

      expectEvent(warnSpy, 'AUTH_ACCOUNT_LOCKED', { flow: 'email_change' }, ['user-1'])
      warnSpy.mockRestore()
    })

    it('counts a wrong current password against that budget', async () => {
      mockPasswordService.compare.mockResolvedValue(false)

      await expect(service.requestChange('user-1', 'tenant-1', dto)).rejects.toMatchObject(INVALID)

      expect(mockBruteForce.settleFailure).toHaveBeenCalledTimes(1)
    })

    it('clears the budget once the current password is proved', async () => {
      await service.requestChange('user-1', 'tenant-1', dto)

      expect(mockBruteForce.settleSuccess).toHaveBeenCalledTimes(1)
      expect(mockBruteForce.settleSuccess).toHaveBeenCalledWith(expect.any(String), { reset: true })
    })

    // An account that cannot prove a password it does not have, and a subject that no longer
    // exists, answer identically — the caller learns nothing either way.
    it('refuses when the account no longer exists', async () => {
      mockUserRepo.findById.mockResolvedValue(null)

      await expect(service.requestChange('user-1', 'tenant-1', dto)).rejects.toMatchObject(INVALID)
      expect(mockRedis.eval).not.toHaveBeenCalled()
      expect(mockReauth.assertReauthenticated).not.toHaveBeenCalled()
    })

    // An account with a password that leaves the field out is answered like one that got it wrong:
    // it pays the same derivation, counts the same failure and says the same thing.
    it.each([[undefined], ['']])(
      'treats a current password of %p as a wrong one on an account with a password',
      async (currentPassword) => {
        mockPasswordService.compare.mockResolvedValue(false)

        await expect(
          service.requestChange('user-1', 'tenant-1', {
            newEmail: NEW_EMAIL,
            ...(currentPassword === undefined ? {} : { currentPassword })
          })
        ).rejects.toMatchObject(INVALID)

        expect(mockPasswordService.compare).toHaveBeenCalledWith('', USER.passwordHash)
        expect(mockBruteForce.settleFailure).toHaveBeenCalledTimes(1)
        expect(mockReauth.assertReauthenticated).not.toHaveBeenCalled()
        expect(mockRedis.eval).not.toHaveBeenCalled()
      }
    )

    describe('an account with no password', () => {
      beforeEach(() => {
        mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: null })
        mockReauth.assertReauthenticated.mockResolvedValue(undefined)
      })

      // Scenario: a recent real sign-in stands in for the password. Expected: the request is stored
      // with an empty fingerprint, no password is compared and no failure is counted.
      it('stores the request with an empty fingerprint after a recent sign-in', async () => {
        await service.requestChange(
          'user-1',
          'tenant-1',
          { newEmail: NEW_EMAIL },
          undefined,
          'sid-1'
        )

        expect(mockReauth.assertReauthenticated).toHaveBeenCalledWith(
          'dashboard',
          'user-1',
          null,
          undefined,
          'tenant-1',
          'sid-1'
        )
        const [, , [, value = ''] = []] = mockRedis.eval.mock.calls[0] as string[][]
        expect(JSON.parse(value)).toMatchObject({ passwordFingerprint: '' })
        expect(mockPasswordService.compare).not.toHaveBeenCalled()
        expect(mockBruteForce.settleFailure).not.toHaveBeenCalled()
      })

      // Scenario: an empty stored hash is the same as none. Expected: the same path.
      it.each([[''], [undefined]])('treats a stored hash of %p as no password', async (stored) => {
        mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: stored })

        await service.requestChange('user-1', 'tenant-1', { newEmail: NEW_EMAIL })

        expect(mockReauth.assertReauthenticated).toHaveBeenCalledWith(
          'dashboard',
          'user-1',
          null,
          undefined,
          'tenant-1',
          undefined
        )
      })

      // Scenario: no recent sign-in. Expected: the refusal reaches the caller and nothing is stored.
      it('stores nothing when the sign-in is not recent', async () => {
        mockReauth.assertReauthenticated.mockRejectedValue(
          new AuthException(AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED)
        )

        await expect(
          service.requestChange('user-1', 'tenant-1', { newEmail: NEW_EMAIL })
        ).rejects.toMatchObject({
          response: { error: { code: AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED } }
        })

        expect(mockRedis.eval).not.toHaveBeenCalled()
      })
    })

    // Moving to an address someone else holds would put two accounts on one recovery
    // credential; moving to the account's own is a change that changes nothing and would send
    // a verification for a move that is not happening.
    it.each([
      ['another account in the tenant holds it', { ...USER, id: 'someone-else' }, NEW_EMAIL],
      ['it is the account own address', null, USER.email]
    ])('refuses when %s', async (_label, existing, target) => {
      mockUserRepo.findByEmail.mockResolvedValue(existing)

      await expect(
        service.requestChange('user-1', 'tenant-1', { ...dto, newEmail: target })
      ).rejects.toThrow(AuthException)
      expect(mockRedis.eval).not.toHaveBeenCalled()
    })

    // The uniqueness check runs in the caller's own tenant. Checking globally would refuse an
    // address another tenant legitimately holds; checking the wrong tenant would let a
    // collision through.
    it('checks uniqueness within the caller tenant', async () => {
      await service.requestChange('user-1', 'tenant-1', dto)

      expect(mockUserRepo.findByEmail).toHaveBeenCalledWith({
        email: NEW_EMAIL,
        tenantId: 'tenant-1'
      })
    })

    // Normalized on the way in, so the address is stored, mailed and checked in the one form
    // login resolves an account by. A stored `New@Example.COM` would never match a lookup.
    it('normalizes the target address before doing anything with it', async () => {
      await service.requestChange('user-1', 'tenant-1', { ...dto, newEmail: '  NEW@Example.COM  ' })

      expect(mockUserRepo.findByEmail).toHaveBeenCalledWith({
        email: NEW_EMAIL,
        tenantId: 'tenant-1'
      })
      const [, addressed] = mockEmailProvider.sendEmailChangeVerification.mock.calls[0] as [
        string,
        string
      ]
      expect(addressed).toBe(NEW_EMAIL)
      expect(
        JSON.parse((mockRedis.eval.mock.calls[0] as string[][])[2]?.[1] ?? '{}')
      ).toMatchObject({
        newEmail: NEW_EMAIL
      })
    })

    it('records a rejected password as an event that names no account', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      mockPasswordService.compare.mockResolvedValue(false)

      await expect(service.requestChange('user-1', 'tenant-1', dto)).rejects.toMatchObject(INVALID)

      expectEvent(warnSpy, 'AUTH_PASSWORD_REJECTED', { flow: 'email_change' }, ['user-1'])
      warnSpy.mockRestore()
    })

    // The event names the account and no address. An operator needs to see that a change was requested;
    // they do not need the address, and a log aggregator is not where it should end up.
    it('logs the request with the account and no address', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)

      await service.requestChange('user-1', 'tenant-1', dto)

      expectEvent(logSpy, 'AUTH_EMAIL_CHANGE_REQUESTED', { userId: 'user-1' }, [
        NEW_EMAIL,
        'n***@example.com'
      ])
      logSpy.mockRestore()
    })
  })

  // ---------------------------------------------------------------------------
  // confirmChange
  // ---------------------------------------------------------------------------

  describe('confirmChange', () => {
    beforeEach(() => {
      mockRedis.get.mockResolvedValue(storedContext())
    })

    it('applies the change and notifies the old address', async () => {
      await service.confirmChange({ token: TOKEN })

      expect(mockRedis.get).toHaveBeenCalledWith(`ec:${sha256(TOKEN)}`)
      expect(mockUserRepo.updateEmail).toHaveBeenCalledWith({
        id: 'user-1',
        tenantId: 'tenant-1',
        email: NEW_EMAIL
      })
      // The notice goes to the address the account is LEAVING — the last message the owner can
      // receive somewhere they still control, and what turns a silent takeover into a visible
      // one (NIST SP 800-63B §4.6).
      expect(mockEmailProvider.sendEmailChangedNotification).toHaveBeenCalledWith(
        'tenant-1',
        'old@example.com',
        NEW_EMAIL
      )
    })

    it('hands the account language to the notice as its last argument', async () => {
      // Arrange
      mockUserRepo.getLocale.mockResolvedValue('pt-BR')

      // Act
      await service.confirmChange({ token: TOKEN })

      // Assert
      expect(mockEmailProvider.sendEmailChangedNotification).toHaveBeenCalledWith(
        'tenant-1',
        'old@example.com',
        NEW_EMAIL,
        'pt-BR'
      )
    })

    // A suspension landing between the request and the confirmation stops the change. The two
    // are separated by the whole token TTL, so a link minted while the account was in good
    // standing is still in a mailbox when the suspension happens — and the address it moves is
    // where a password reset is sent, which makes it the one field a blocked account most needs
    // to be unable to change, since changing it is how a suspension gets undone from outside.
    it('refuses the confirmation once the account has been blocked', async () => {
      mockUserRepo.findById.mockResolvedValue({ ...USER, status: 'SUSPENDED' })

      await expect(service.confirmChange({ token: TOKEN })).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.ACCOUNT_SUSPENDED } }
      })
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
      expect(mockEmailProvider.sendEmailChangedNotification).not.toHaveBeenCalled()
    })

    // The SECOND log line the same failure reaches. The provider strips the addresses from its
    // own line, but under `onDeliveryError: 'rethrow'` the original error arrives here and this
    // catch logs it too — and this notification renders the new address into its body, so a relay
    // that rejects by quoting it puts the address into this entry. Containing a value in one place
    // and not the other contains it nowhere, and that applies to the POLICY as much as to the list
    // of values: this line drops the channel's text like the provider's does, because a body
    // quoted back re-encoded walks past redaction on this path exactly as it does on that one.
    it('keeps the addresses out of the notification-failure log', async () => {
      const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      try {
        mockEmailProvider.sendEmailChangedNotification.mockRejectedValue(
          new Error(`550 rejected: "... changed to ${NEW_EMAIL} ..."`)
        )

        await service.confirmChange({ token: TOKEN })

        expectEvent(
          loggerSpy,
          'AUTH_DELIVERY_FAILED',
          { kind: 'email_change_notice', detail: '<error>' },
          [NEW_EMAIL, 'rejected', '550']
        )
      } finally {
        loggerSpy.mockRestore()
      }
    })

    // The old address is read from the ACCOUNT at confirm time, not from the token. A record
    // that outlived an intervening change still notifies wherever the account actually is.
    it('notifies the address the account currently holds, not one the token remembers', async () => {
      mockUserRepo.findById.mockResolvedValue({ ...USER, email: 'moved-since@example.com' })

      await service.confirmChange({ token: TOKEN })

      expect(mockEmailProvider.sendEmailChangedNotification).toHaveBeenCalledWith(
        'tenant-1',
        'moved-since@example.com',
        NEW_EMAIL
      )
    })

    // Single-use: the read and the delete are one operation, so a link that is clicked twice
    // — or raced — applies once.
    it('consumes the token atomically', async () => {
      mockRedis.get.mockResolvedValue(null)

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    // A record that is not one, by every route it can fail: unparseable, the wrong shape, and
    // each field individually absent.
    it.each([
      ['unparseable JSON', 'not-json'],
      ['the wrong shape', '{"nope":true}'],
      ['no userId', JSON.stringify({ newEmail: NEW_EMAIL, tenantId: 't1' })],
      ['no newEmail', JSON.stringify({ userId: 'u', tenantId: 't1' })],
      ['no tenantId', JSON.stringify({ userId: 'u', newEmail: NEW_EMAIL })]
    ])('refuses a stored record with %s', async (_label, raw) => {
      mockRedis.get.mockResolvedValue(raw)

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    // Each of the three fields the record names is a string on its own account: one of them
    // wrong, with the other two and the fingerprint right, is still not a record the service wrote.
    it.each(['userId', 'newEmail', 'tenantId'])(
      'refuses a stored record whose %s is not a string',
      async (field) => {
        mockRedis.get.mockResolvedValue(storedContext({ [field]: 42 }))

        await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
        expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
      }
    )

    // The account was deleted between the request and the confirmation.
    it('refuses when the account named by the token is gone', async () => {
      mockUserRepo.findById.mockResolvedValue(null)

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    // The binding to the password. An attacker who plants a change request and waits loses it
    // the moment the victim changes their password — which is the first thing a victim does.
    it('refuses a token no longer bound to the account password', async () => {
      mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: 'scrypt:new:hash' })

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    // The mirror case: the token was minted against a password the account has since LOST —
    // converted to OAuth-only, say. The binding no longer matches, and it is refused rather
    // than treated as unbound: a token that outlives the credential it was tied to is exactly
    // what the binding exists to catch.
    it('refuses a token whose account no longer has a password at all', async () => {
      mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: null })

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    // An empty fingerprint is the shape an older writer, or another implementation's, gives a
    // token minted for an account with no password. It is bound to that state: refused once the
    // account has a password, as a token whose password changed.
    it('refuses an empty stored fingerprint once the account has a password', async () => {
      mockRedis.get.mockResolvedValue(storedContext({ passwordFingerprint: '' }))
      mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: 'scrypt:brand:new' })

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    it('accepts an empty stored fingerprint while the account still has no password', async () => {
      mockRedis.get.mockResolvedValue(storedContext({ passwordFingerprint: '' }))
      mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: null })

      await expect(service.confirmChange({ token: TOKEN })).resolves.toBeUndefined()
    })

    // A fingerprint of the wrong TYPE is a corrupted record: a value of unknown provenance is
    // the last thing that should decide whether the binding is skipped, and the wire contract
    // makes the field a string in every case (the digest, or `''`).
    it.each([
      ['a number', 42],
      ['an object', { digest: 'x' }],
      ['null, which is a value and not an absence', null]
    ])('refuses a record whose fingerprint is %s', async (_label, fingerprint) => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      mockRedis.get.mockResolvedValue(storedContext({ passwordFingerprint: fingerprint }))

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()

      // Refused as a MALFORMED RECORD, and the difference is not visible in the response —
      // both refusals answer the same `email_change_token_invalid`, deliberately. It is visible
      // here: `assertStillBound` writes the stale-token event, which asserts something specific
      // and false about a corrupted record — that the user changed their password. A shape check
      // that lets the value through reaches that event and files the wrong diagnosis, sending
      // whoever reads it after a password change that never happened.
      expect(eventsReceived(warnSpy)).not.toContain('AUTH_EMAIL_CHANGE_TOKEN_STALE')
      warnSpy.mockRestore()
    })

    // A record with no fingerprint field at all. The wire contract makes the field required, so
    // a record without it escapes the binding by omission and is refused exactly like an unknown
    // token — as a malformed record, not as a stale one.
    it('refuses a record with no fingerprint field', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      mockRedis.get.mockResolvedValue(
        JSON.stringify({ userId: 'user-1', newEmail: NEW_EMAIL, tenantId: 'tenant-1' })
      )

      await expect(service.confirmChange({ token: TOKEN })).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID } }
      })
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
      expect(eventsReceived(warnSpy)).not.toContain('AUTH_EMAIL_CHANGE_TOKEN_STALE')
      warnSpy.mockRestore()
    })

    // Re-checked here and not only at request time: the two are separated by the whole TTL,
    // and whoever registered the address in between would otherwise lose it to this change.
    it('refuses when the address was taken between the request and the confirmation', async () => {
      mockUserRepo.findByEmail.mockResolvedValue({ ...USER, id: 'someone-else' })

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    // A delivery failure does not roll back a change the user asked for and has proven — but
    // it is logged, because that notice is the owner's last chance to see a takeover.
    it('still applies the change when the notification cannot be delivered', async () => {
      mockEmailProvider.sendEmailChangedNotification.mockRejectedValue(new Error('smtp down'))
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

      await expect(service.confirmChange({ token: TOKEN })).resolves.toBeUndefined()

      expect(mockUserRepo.updateEmail).toHaveBeenCalled()
      expectEvent(errorSpy, 'AUTH_DELIVERY_FAILED', {
        kind: 'email_change_notice',
        detail: '<error>'
      })
      errorSpy.mockRestore()
    })

    // …and a provider that implements no notification at all is not an error either: the
    // method is optional on the interface, so the change still lands.
    // …but a notification that is present and not callable is a misconfiguration, not an absence:
    // it is logged as a failed delivery, the same as a relay that rejects, and not skipped quietly.
    it('logs a failed delivery when the notification is not callable', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const odd = new EmailChangeService(
        mockOptions as never,
        mockUserRepo as never,
        { sendEmailChangeVerification: jest.fn(), sendEmailChangedNotification: 'yes' } as never,
        mockPasswordService as never,
        mockRedis as never,
        mockBruteForce as never,
        { assertReauthenticated: jest.fn() } as never
      )

      await expect(odd.confirmChange({ token: TOKEN })).resolves.toBeUndefined()

      expectEvent(errorSpy, 'AUTH_DELIVERY_FAILED', {
        kind: 'email_change_notice',
        detail: '<error>'
      })
      errorSpy.mockRestore()
    })

    it('applies the change when the provider implements no notification', async () => {
      const silent = new EmailChangeService(
        mockOptions as never,
        mockUserRepo as never,
        { sendEmailChangeVerification: jest.fn() } as never,
        mockPasswordService as never,
        mockRedis as never,
        mockBruteForce as never,
        { assertReauthenticated: jest.fn() } as never
      )

      await expect(silent.confirmChange({ token: TOKEN })).resolves.toBeUndefined()
      expect(mockUserRepo.updateEmail).toHaveBeenCalledWith({
        id: 'user-1',
        tenantId: 'tenant-1',
        email: NEW_EMAIL
      })
      // No notice to send, so no reason to read the account's language.
      expect(mockUserRepo.getLocale).not.toHaveBeenCalled()
    })

    // A stored `null` is the one non-object JSON value that reaches the type guard: it parses
    // fine and `typeof null === 'object'`, so without the explicit null test it would fall
    // through to a property read on nothing.
    it('refuses a stored record that is JSON null', async () => {
      mockRedis.get.mockResolvedValue('null')

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)
      expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    })

    // The refusal is recorded as the stale-token event, which says the token stopped matching the
    // password and names no account.
    it('records a token that no longer matches the password, without naming the account', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: 'scrypt:new:hash' })

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow(AuthException)

      expectEvent(warnSpy, 'AUTH_EMAIL_CHANGE_TOKEN_STALE', {}, ['user-1'])
      warnSpy.mockRestore()
    })

    // No address appears in the event, old or new: it names the account whose address changed.
    it('logs the change with the account and no address', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)

      await service.confirmChange({ token: TOKEN })

      expectEvent(logSpy, 'AUTH_EMAIL_CHANGED', { userId: 'user-1' }, [
        'old@example.com',
        'o***@example.com',
        NEW_EMAIL
      ])
      logSpy.mockRestore()
    })
  })
})
