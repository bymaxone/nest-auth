/**
 * @fileoverview `OAuthService`: an account the flow creates is registered while its epoch is already
 * being read, so a revocation that finishes during the append is refused at the session write.
 *
 * The token manager here keeps one epoch and refuses the session write when the epoch it was given
 * is no longer the stored one, which is the contract of `issueTokens`. A fake that only records the
 * order of calls could not tell a read that happens before the append from one that happens after.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { OAUTH_ID_TOKEN_VERIFIERS, OAUTH_PLUGINS } from './oauth.constants'
import { OAuthService } from './oauth.service'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_AUTH_EVENT_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { resolveEvents } from '../config/events-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthEventsRecorder } from '../services/auth-events.recorder'
import { SessionService } from '../services/session.service'
import { TokenManagerService } from '../services/token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const ACCOUNT = {
  id: 'user-1',
  email: 'User@Example.com',
  name: 'Person',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  passwordHash: 'scrypt:salt:hash',
  mfaSecret: null,
  mfaRecoveryCodes: null,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const PROFILE = {
  provider: 'google',
  providerId: 'g-123',
  email: 'user@example.com',
  emailVerified: true,
  name: 'Person'
}

const STORED_STATE = JSON.stringify({
  provider: 'google',
  tenantId: 'tenant-1',
  codeVerifier: 'verifier-xyz'
})

/** What the stores answered and what they were asked, in order. */
const world = { epoch: 5, sessions: [] as number[], calls: [] as string[] }

const userRepo = {
  updateLastLogin: jest.fn(),
  findByOAuthId: jest.fn(),
  findByEmail: jest.fn(),
  createWithOAuth: jest.fn(),
  linkOAuth: jest.fn(),
  findById: jest.fn()
}
const hooks = { onOAuthLogin: jest.fn() }
const redis = { set: jest.fn(), getdel: jest.fn() }
const plugin = {
  name: 'google',
  authorizeUrl: jest.fn(),
  exchangeCode: jest.fn(),
  fetchProfile: jest.fn()
}
const verifier = { name: 'google', verifyIdToken: jest.fn() }
const append = jest.fn()
const readEpoch = jest.fn()

/** Reads the stored epoch, and refuses the session write when it has moved since. */
const tokenManager = {
  readEpoch,
  issueMfaTempToken: jest.fn(),
  issueTokens: jest.fn(
    async (
      _user: unknown,
      _ip: string,
      _userAgent: string,
      expectedEpoch: number,
      overrides?: { refusedWith?: string }
    ) => {
      world.calls.push('issueTokens')
      if (expectedEpoch !== world.epoch) {
        throw new AuthException((overrides?.refusedWith ?? AUTH_ERROR_CODES.TOKEN_INVALID) as never)
      }
      world.sessions.push(expectedEpoch)
      return { user: { id: ACCOUNT.id }, accessToken: 'a', rawRefreshToken: 'r' }
    }
  )
}

const OPTIONS = {
  tenants: { mode: 'off' },
  oauth: { idTokenNonce: 'client' },
  sessions: { enabled: false },
  secureCookies: true,
  blockedStatuses: ['BANNED'],
  emailVerification: { required: false },
  events: resolveEvents({ enabled: true, mode: 'required', timeoutMs: 500 })
}

/** The type of every event the store accepted, in order. */
const storedTypes = (): string[] => append.mock.calls.map(([record]) => record.type as string)

/** The code an awaited call rejected with, or the error itself when it is not an `AuthException`. */
async function failureOf(run: Promise<unknown>): Promise<unknown> {
  try {
    await run
  } catch (error: unknown) {
    return error instanceof AuthException
      ? (error.getResponse() as { error: { code: string } }).error.code
      : error
  }
  return undefined
}

describe('OAuthService: a created account is registered inside its epoch window', () => {
  let service: OAuthService
  let unhandled: unknown[]
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason)
  }

  beforeEach(async () => {
    jest.clearAllMocks()
    world.epoch = 5
    world.sessions = []
    world.calls = []
    unhandled = []
    process.on('unhandledRejection', onUnhandled)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    readEpoch.mockImplementation(async () => (world.calls.push('readEpoch'), world.epoch))
    append.mockImplementation(async () => {
      world.calls.push('append')
    })
    redis.getdel.mockResolvedValue(STORED_STATE)
    plugin.exchangeCode.mockResolvedValue({ access_token: 'at', token_type: 'Bearer' })
    plugin.fetchProfile.mockResolvedValue(PROFILE)
    verifier.verifyIdToken.mockResolvedValue({ ...PROFILE, providerId: 'g-sub' })
    userRepo.findByOAuthId.mockResolvedValue(null)
    userRepo.findByEmail.mockResolvedValue(null)
    userRepo.createWithOAuth.mockResolvedValue(ACCOUNT)
    userRepo.findById.mockResolvedValue(ACCOUNT)
    userRepo.updateLastLogin.mockResolvedValue(undefined)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
    const module = await Test.createTestingModule({
      providers: [
        OAuthService,
        AuthEventsRecorder,
        { provide: OAUTH_PLUGINS, useValue: [plugin] },
        { provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: [verifier] },
        { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
        { provide: GUARDED_AUTH_EVENT_REPOSITORY, useValue: { append } },
        hooksRefProvider(hooks),
        { provide: AuthRedisService, useValue: redis },
        { provide: TokenManagerService, useValue: tokenManager },
        { provide: SessionService, useValue: { createSession: jest.fn() } },
        { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS }
      ]
    }).compile()
    service = module.get(OAuthService)
  })

  afterEach(() => {
    process.off('unhandledRejection', onUnhandled)
    jest.restoreAllMocks()
  })

  const redirect = (): ReturnType<OAuthService['handleCallback']> =>
    service.handleCallback('google', 'code', 'state', 'state', '1.2.3.4', 'UA/1.0', {})

  const idToken = (): ReturnType<OAuthService['signInWithIdToken']> =>
    service.signInWithIdToken(
      'google',
      { idToken: 'a.b.c', tenantId: 'tenant-1' },
      { ip: '1.2.3.4', headers: { 'user-agent': 'UA/1.0' } } as never,
      '1.2.3.4',
      'UA/1.0'
    )

  /** What a revocation does while the store is still answering: the epoch moves and the account changes. */
  function revokeDuringRegister(change: 'blocked' | 'removed'): void {
    append.mockImplementation(async () => {
      world.calls.push('append')
      world.epoch += 1
      userRepo.findById.mockResolvedValue(
        change === 'removed' ? null : { ...ACCOUNT, status: 'BANNED' }
      )
    })
  }

  const flows = [
    ['the redirect flow', redirect],
    ['the ID-token flow', idToken]
  ] as const

  // Scenario: nothing revokes the account. Expected: the sign-in succeeds on the epoch read at the
  // start, so the refusals below are the fake noticing a moved epoch and not a fake that always refuses.
  it.each(flows)('opens the session when nothing revokes it, through %s', async (_name, run) => {
    await run()

    expect(world.sessions).toEqual([5])
    expect(storedTypes()).toEqual(['register', expect.stringMatching(/login/)])
  })

  // Scenario: the account is blocked, or removed, while `register` is being appended. Expected: the
  // epoch read began before the append, so the session write sees it moved and refuses.
  it.each(
    flows.flatMap(([name, run]) =>
      (['blocked', 'removed'] as const).map((change) => [name, change, run] as const)
    )
  )(
    'opens no session through %s for an account %s during the register append',
    async (_name, change, run) => {
      revokeDuringRegister(change)

      expect(await failureOf(run())).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)

      expect(world.sessions).toEqual([])
      expect(storedTypes()[0]).toBe('register')
      expect(world.calls.indexOf('readEpoch')).toBeLessThan(world.calls.indexOf('append'))
    }
  )

  // Scenario: the epoch read fails. Expected: the registration is still stored, the failure reaches
  // the caller, and no sign-in is recorded and no session opens.
  it.each(flows)(
    'stores register and nothing else when the epoch read fails, through %s',
    async (_name, run) => {
      const failure = new Error('epoch store down')
      readEpoch.mockRejectedValue(failure)

      expect(await failureOf(run())).toBe(failure)

      expect(storedTypes()).toEqual(['register'])
      expect(world.sessions).toEqual([])
    }
  )

  // Scenario: the append is refused and the epoch read fails too. Expected: the caller is told the
  // store is unavailable, and the epoch failure, which nothing awaits, is not left unhandled.
  it.each(flows)(
    'answers 503 with no unhandled rejection when both fail, through %s',
    async (_name, run) => {
      append.mockRejectedValue(new Error('store down'))
      readEpoch.mockRejectedValue(new Error('epoch store down'))

      expect(await failureOf(run())).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      await new Promise<void>((resolve) => setImmediate(resolve))

      expect(unhandled).toEqual([])
      expect(world.sessions).toEqual([])
    }
  )

  // Scenario: the account has no stored address, which the repository contract allows. Expected: both
  // events are stored with email null, in required mode, and the session opens.
  it.each(flows)(
    'stores email null for an account with no address, through %s',
    async (_name, run) => {
      userRepo.createWithOAuth.mockResolvedValue({ ...ACCOUNT, email: null })

      await run()

      expect(append.mock.calls.map(([record]) => record.email)).toEqual([null, null])
      expect(world.sessions).toEqual([5])
    }
  )
})
