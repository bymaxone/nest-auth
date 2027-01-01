/**
 * The central callback's record and the redemption of it: who may redeem, and which failures read as a refusal.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { Request } from 'express'

import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { ResolvedCentralCallback } from '../config/oauth-central-callback-options'
import type { ResolvedOptions } from '../config/resolved-options'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import {
  handoffLocation,
  handoffRecord,
  isAccountRefusal,
  redeemHandoffSignIn,
  type RedeemDeps
} from './oauth-central'
import { partial } from './__tests__/partial'
import type { SignInDeps } from './oauth-sign-in'
import type { HandoffRecord } from './oauth-handoff-record'

const STATE = 's'.repeat(64)
const CODE = 'c'.repeat(64)
const ORIGIN = 'https://app.example.com'
const RECORD: HandoffRecord = {
  v: 1,
  userId: 'u1',
  tenantId: 't1',
  provider: 'google',
  originHost: ORIGIN,
  stateHash: sha256(STATE),
  epoch: 4,
  created: false,
  oauthLogin: { linkedBySubject: true, emailClaimed: true }
}
const USER = {
  id: 'u1',
  email: 'u@example.com',
  tenantId: 't1',
  status: 'active',
  emailVerified: true,
  mfaEnabled: true
}
const CLIENT = { ip: '1.1.1.1', userAgent: 'UA' }

function codeOf(error: unknown): string {
  return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
}

function optionsOf(
  central: Record<string, unknown> | undefined,
  resolver: (() => string | Promise<string>) | undefined
): ResolvedOptions {
  return partial<ResolvedOptions>({
    tenants: partial<ResolvedOptions['tenants']>({ mode: 'off' }),
    secureCookies: true,
    ...(central === undefined
      ? {}
      : {
          oauth: partial<NonNullable<ResolvedOptions['oauth']>>({
            centralCallback: partial<ResolvedCentralCallback>(central)
          })
        }),
    ...(resolver === undefined ? {} : { tenantIdResolver: resolver })
  })
}

function centralOf(given: Record<string, unknown> | null | undefined) {
  return given === null
    ? undefined
    : { enabled: true, allowedHosts: ['app.example.com'], handoffTtlSeconds: 60, ...given }
}

function build(overrides: {
  record?: unknown
  user?: Record<string, unknown> | null
  central?: Record<string, unknown> | null
  resolver?: () => string | Promise<string>
  emailRequired?: boolean
  findById?: jest.Mock
  epoch?: number
  invitations?: RedeemDeps['invitations']
  events?: SignInDeps['events']
}) {
  const getdel = jest
    .fn()
    .mockResolvedValue(
      overrides.record === null ? null : JSON.stringify(overrides.record ?? RECORD)
    )
  const findById =
    overrides.findById ??
    jest.fn().mockResolvedValue(overrides.user === undefined ? USER : overrides.user)
  const issueMfaTempToken = jest.fn().mockResolvedValue('temp-token')
  const readEpoch = jest.fn().mockResolvedValue(overrides.epoch ?? 4)
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
  const central = centralOf(overrides.central)
  const deps: RedeemDeps = {
    sign: partial<SignInDeps>({
      hooks: null,
      events: overrides.events ?? null,
      userRepo: partial<IUserRepository>({ findById }),
      tokenManager: partial<SignInDeps['tokenManager']>({ issueMfaTempToken, readEpoch }),
      sessionService: partial<SignInDeps['sessionService']>({}),
      options: partial<SignInDeps['options']>({
        blockedStatuses: ['BANNED'],
        emailVerification: { required: overrides.emailRequired === true }
      }),
      logger: new Logger('t')
    }),
    options: optionsOf(central, overrides.resolver),
    invitations: overrides.invitations ?? null,
    redis: partial<RedeemDeps['redis']>({ getdel }),
    logger: new Logger('t'),
    tenantGate: null
  }
  return { deps, getdel, findById, issueMfaTempToken, readEpoch, warn }
}

const req = (host = 'app.example.com'): Request =>
  partial<Request>({ protocol: 'https', host, headers: { 'x-a': '1' } })

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a refusal')
    },
    (error: unknown) => error
  )
}

function reasons(warn: jest.SpyInstance): string {
  return JSON.stringify(warn.mock.calls)
}

describe('isAccountRefusal', () => {
  it.each([
    AUTH_ERROR_CODES.ACCOUNT_BANNED,
    AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
    AUTH_ERROR_CODES.ACCOUNT_INACTIVE,
    AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION,
    AUTH_ERROR_CODES.PENDING_APPROVAL,
    AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED,
    AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN,
    AUTH_ERROR_CODES.INVITATION_EMAIL_MISMATCH,
    AUTH_ERROR_CODES.WORKSPACE_LIMIT_REACHED,
    AUTH_ERROR_CODES.FORBIDDEN
  ])('names %s a refusal of the account', (code) => {
    expect(isAccountRefusal(new AuthException(code))).toBe(true)
  })

  it.each([
    AUTH_ERROR_CODES.SERVICE_UNAVAILABLE,
    AUTH_ERROR_CODES.TENANT_SUSPENDED,
    AUTH_ERROR_CODES.OAUTH_FAILED,
    AUTH_ERROR_CODES.VALIDATION
  ])('does not name %s one', (code) => {
    expect(isAccountRefusal(new AuthException(code))).toBe(false)
  })

  it('does not name a plain error, a string or nothing one', () => {
    expect(isAccountRefusal(new Error('auth.account_banned'))).toBe(false)
    expect(isAccountRefusal('auth.account_banned')).toBe(false)
    expect(isAccountRefusal(undefined)).toBe(false)
  })

  it('does not trust an exception whose code is not text', () => {
    const odd = new AuthException(AUTH_ERROR_CODES.ACCOUNT_BANNED)
    jest.spyOn(odd, 'getResponse').mockReturnValue({ error: { code: 7 } })
    expect(isAccountRefusal(odd)).toBe(false)
  })
})

describe('handoffRecord', () => {
  const resolved = {
    authUser: { id: 'u1', tenantId: 't1' },
    epoch: 4,
    created: true
  } as never

  it('names the account and holds no address, token or credential', () => {
    const record = handoffRecord(
      resolved,
      {
        provider: 'google',
        originHost: ORIGIN,
        state: STATE,
        oauthLogin: { linkedBySubject: false, emailClaimed: true }
      },
      null
    )
    expect(record).toEqual({
      v: 1,
      userId: 'u1',
      tenantId: 't1',
      provider: 'google',
      originHost: ORIGIN,
      stateHash: sha256(STATE),
      epoch: 4,
      created: true,
      oauthLogin: { linkedBySubject: false, emailClaimed: true }
    })
    expect(JSON.stringify(record)).not.toContain(STATE)
  })

  it('carries what the invitation hands over', () => {
    const record = handoffRecord(
      resolved,
      { provider: 'google', originHost: ORIGIN, state: STATE, oauthLogin: RECORD.oauthLogin },
      { state: () => ({ hash: 'h'.repeat(64), hostAsked: true }) } as never
    )
    expect(record.invitation).toEqual({ hash: 'h'.repeat(64), hostAsked: true })
  })
})

describe('handoffLocation', () => {
  it('puts the code on the resolved handoff path of the origin', () => {
    expect(handoffLocation(ORIGIN, '/auth/oauth/handoff', CODE)).toBe(
      `${ORIGIN}/auth/oauth/handoff?code=${CODE}`
    )
    expect(handoffLocation(ORIGIN, '/api/v1/auth/oauth/handoff', CODE)).toBe(
      `${ORIGIN}/api/v1/auth/oauth/handoff?code=${CODE}`
    )
  })
})

describe('redeemHandoffSignIn', () => {
  afterEach(() => jest.restoreAllMocks())

  it('signs the account in when the code, the host and the browser agree', async () => {
    const { deps, getdel, issueMfaTempToken } = build({})
    const result = await redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT)
    expect(result).toEqual({ mfaRequired: true, mfaTempToken: 'temp-token' })
    expect(getdel).toHaveBeenCalledWith(`oh:${sha256(CODE)}`)
    expect(issueMfaTempToken).toHaveBeenCalledWith('u1', 'dashboard', 4, 't1')
  })

  it('refuses, without reading the store, when the mode is off', async () => {
    const { deps, getdel, warn } = build({ central: null })
    const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    expect(getdel).not.toHaveBeenCalled()
    expect(reasons(warn)).toContain('not_enabled')
  })

  it('refuses when the mode is configured but not enabled', async () => {
    const { deps, getdel } = build({ central: { enabled: false } })
    const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    expect(getdel).not.toHaveBeenCalled()
  })

  it('refuses a host that is not the one the flow started on', async () => {
    const { deps, warn } = build({
      central: { allowedHosts: ['app.example.com', 'b.example.com'] }
    })
    const error = await failure(
      redeemHandoffSignIn(deps, CODE, req('b.example.com'), STATE, CLIENT)
    )
    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    expect(reasons(warn)).toContain('host_mismatch')
  })

  it('refuses a host the list no longer allows', async () => {
    const { deps, warn } = build({ central: { allowedHosts: ['other.example.com'] } })
    const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    expect(reasons(warn)).toContain('host_mismatch')
  })

  it('refuses a request without a cookie, and one with another cookie', async () => {
    for (const cookie of [undefined, 'x'.repeat(64)]) {
      const { deps, warn } = build({})
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), cookie, CLIENT))
      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(reasons(warn)).toContain('cookie_mismatch')
    }
  })

  it('refuses a request the tenant resolver places in another tenant', async () => {
    const { deps, warn } = build({ resolver: () => 't2' })
    const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    expect(reasons(warn)).toContain('tenant_mismatch')
  })

  it('accepts a request the tenant resolver places in the record tenant', async () => {
    const { deps } = build({ resolver: () => Promise.resolve('t1') })
    await expect(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT)).resolves.toBeDefined()
  })

  it('spends the code before the host check, so a refused host cannot retry it', async () => {
    const { deps, getdel } = build({})
    await failure(redeemHandoffSignIn(deps, CODE, req('evil.example.net'), STATE, CLIENT))
    expect(getdel).toHaveBeenCalledTimes(1)
  })

  it('refuses a code that holds nothing', async () => {
    const { deps } = build({ record: null })
    const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
  })

  describe('the refusal boundary', () => {
    it('answers oauth_failed for a blocked account and logs the reason, not the code', async () => {
      const { deps, warn } = build({ user: { ...USER, status: 'BANNED' } })
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(reasons(warn)).toContain('account_refused')
      expect(reasons(warn)).not.toContain('account_banned')
    })

    it('answers oauth_failed for an address that is no longer verified', async () => {
      const { deps } = build({ user: { ...USER, emailVerified: false }, emailRequired: true })
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    })

    it('answers oauth_failed for an invitation that workspaces can no longer complete', async () => {
      const { deps } = build({
        record: { ...RECORD, invitation: { hash: 'h'.repeat(64), hostAsked: false } }
      })
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    })

    it('lets a store outage through as service_unavailable, and the code stays spent', async () => {
      const outage = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      const { deps, getdel } = build({ findById: jest.fn().mockRejectedValue(outage) })
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(error).toBe(outage)
      expect(getdel).toHaveBeenCalledTimes(1)
    })

    it('lets an internal error through unchanged', async () => {
      const broken = new Error('boom')
      const { deps } = build({ findById: jest.fn().mockRejectedValue(broken) })
      expect(await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))).toBe(broken)
    })

    it('lets a suspended tenant through as it is', async () => {
      const suspended = new AuthException(AUTH_ERROR_CODES.TENANT_SUSPENDED)
      const { deps } = build({ findById: jest.fn().mockRejectedValue(suspended) })
      expect(await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))).toBe(suspended)
    })

    it('answers oauth_failed when the account is gone, logging one refusal', async () => {
      const { deps, warn } = build({ user: null })
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(reasons(warn).match(/account_refused/g)).toHaveLength(1)
    })

    it('answers oauth_failed for an account of another tenant, logging one refusal', async () => {
      const { deps, warn } = build({ user: { ...USER, tenantId: 't2' } })
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(reasons(warn).match(/account_refused/g)).toHaveLength(1)
    })

    it('logs one refusal for a blocked account, whose code is an account code', async () => {
      const { deps, warn } = build({ user: { ...USER, status: 'BANNED' } })
      await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(reasons(warn).match(/account_refused/g)).toHaveLength(1)
    })
  })

  describe('a revocation between the callback and the handoff', () => {
    it('refuses before the second-factor challenge is issued', async () => {
      const { deps, issueMfaTempToken, readEpoch, warn } = build({ epoch: 5 })
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(readEpoch).toHaveBeenCalledWith('u1', 't1', 'dashboard')
      expect(issueMfaTempToken).not.toHaveBeenCalled()
      expect(reasons(warn).match(/account_refused/g)).toHaveLength(1)
    })

    it('completes no invitation and writes no event row', async () => {
      const completeOAuth = jest.fn().mockResolvedValue(undefined)
      const settle = jest.fn().mockResolvedValue(undefined)
      const { deps } = build({
        epoch: 5,
        user: { ...USER, mfaEnabled: false },
        record: { ...RECORD, invitation: { hash: 'a'.repeat(64), hostAsked: false } },
        invitations: partial<NonNullable<RedeemDeps['invitations']>>({ completeOAuth }),
        events: partial<NonNullable<SignInDeps['events']>>({ settle })
      })
      const error = await failure(redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT))
      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(completeOAuth).not.toHaveBeenCalled()
      expect(settle).not.toHaveBeenCalled()
    })

    it('still hands the record epoch to the second-factor challenge when nothing changed', async () => {
      const { deps, issueMfaTempToken } = build({ epoch: 4 })
      await redeemHandoffSignIn(deps, CODE, req(), STATE, CLIENT)
      expect(issueMfaTempToken).toHaveBeenCalledWith('u1', 'dashboard', 4, 't1')
    })
  })
})
