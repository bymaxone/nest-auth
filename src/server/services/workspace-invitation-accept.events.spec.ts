/**
 * @fileoverview `WorkspaceInvitationAcceptService.acceptSignup` records `register` as soon as the
 * account exists and `login` after the membership and before the session, both through
 * `invitation`. Built over the real recorder, so a refused append in `'required'` mode is the 503
 * of the real recorder and the state each refusal leaves is observed, not assumed.
 *
 * @layer Test
 */

import {
  EMAIL,
  REQUEST,
  SIGNUP,
  NOW,
  build,
  code,
  seed
} from './__tests__/workspace-invitation-accept-harness'
import type { Harness } from './__tests__/workspace-invitation-accept-harness'
import { WORKSPACE_REF } from './__tests__/workspace-service-harness'
import { AuthEventsRecorder } from './auth-events.recorder'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'

/** A recorder over `append`, in the given mode. */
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

const accepting = (): jest.Mock => jest.fn().mockResolvedValue(undefined)
const typesOf = (append: jest.Mock): string[] =>
  append.mock.calls.map((call) => (call[0] as AuthEventRecord).type)

/** The service with the recorder over `append`, and an invitation seeded for `EMAIL`. */
async function withEvents(
  append: jest.Mock,
  mode: 'required' | 'best-effort' = 'required'
): Promise<Harness> {
  const h = build(true, {}, {}, recorderOver(append, mode))
  await seed(h)
  return h
}

describe('WorkspaceInvitationAcceptService.acceptSignup — the authentication events', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // Scenario: a valid signup. Expected: register, then the membership write, then login, then the
  // tokens, each once, with the normalized address and the request's address and agent.
  it('records register, then the membership, then login, then the tokens', async () => {
    const append = accepting()
    const h = await withEvents(append)
    const order: string[] = []
    append.mockImplementation(async (event: AuthEventRecord) => void order.push(event.type))
    h.memberships.create.mockImplementation(async () => (order.push('member'), 'ok'))
    h.tokens.issueTokens.mockImplementation(
      async () => (
        order.push('tokens'),
        { user: { id: 'new' }, accessToken: 'a', rawRefreshToken: 'r' }
      )
    )

    await h.service.acceptSignup(SIGNUP, REQUEST)

    expect(order).toEqual(['register', 'member', 'login', 'tokens'])
    expect(append.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({
        type: 'register',
        via: 'invitation',
        plane: 'dashboard',
        tenantId: 't1',
        userId: 'new',
        email: EMAIL,
        ip: REQUEST.ip,
        userAgent: REQUEST.userAgent
      }),
      expect.objectContaining({
        type: 'login',
        via: 'invitation',
        userId: 'new',
        email: EMAIL,
        ip: REQUEST.ip,
        userAgent: REQUEST.userAgent
      })
    ])
  })

  // Scenario: the store refuses the register. Expected: 503, the account exists, the invitation is
  // unspent, no membership was written and no session opened; a retry as the invitee finds the account.
  it('answers 503 and leaves the account and the unspent invitation when register is refused', async () => {
    const append = jest.fn().mockRejectedValue(new Error('store down'))
    const h = await withEvents(append)

    expect(await code(h.service.acceptSignup(SIGNUP, REQUEST))).toBe(
      AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
    )

    expect(typesOf(append)).toEqual(['register'])
    expect(h.users.create).toHaveBeenCalledTimes(1)
    expect(h.memberships.create).not.toHaveBeenCalled()
    expect(await h.store.readByEmail(WORKSPACE_REF, EMAIL)).not.toBeNull()
    expect(h.tokens.issueTokens).not.toHaveBeenCalled()
    expect(h.sessions.createSession).not.toHaveBeenCalled()

    h.users.findByEmail.mockResolvedValue(h.users.create.mock.results[0]?.value ?? {})
    expect(await code(h.service.acceptSignup(SIGNUP, REQUEST))).toBe(
      AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS
    )
  })

  // Scenario: the store accepts register and refuses login. Expected: 503, the membership is written,
  // the invitation is spent and no session opened.
  it('answers 503 with the membership written and the invitation spent when login is refused', async () => {
    const append = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('store down'))
    const h = await withEvents(append)

    expect(await code(h.service.acceptSignup(SIGNUP, REQUEST))).toBe(
      AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
    )

    expect(typesOf(append)).toEqual(['register', 'login'])
    expect(h.memberships.create).toHaveBeenCalledTimes(1)
    expect(await h.store.readByEmail(WORKSPACE_REF, EMAIL)).toBeNull()
    expect(h.tokens.issueTokens).not.toHaveBeenCalled()
    expect(h.sessions.createSession).not.toHaveBeenCalled()
  })

  // Scenario: best-effort mode with a store that never answers. Expected: the signup completes and
  // the session opens without waiting for either append.
  it('does not wait for the store in best-effort mode', async () => {
    const append = jest.fn(() => new Promise<void>(() => undefined))
    const h = await withEvents(append, 'best-effort')

    const answer = await h.service.acceptSignup(SIGNUP, REQUEST)

    expect(typesOf(append)).toEqual(['register', 'login'])
    expect(answer.result).toMatchObject({ accessToken: 'a' })
  })

  // Scenario: no recorder in the deployment. Expected: the signup behaves as before.
  it('records nothing and still signs the account in without a recorder', async () => {
    const h = build(true)
    await seed(h)

    const answer = await h.service.acceptSignup(SIGNUP, REQUEST)

    expect(answer.result).toMatchObject({ accessToken: 'a' })
  })

  // Scenario: a refused signup before the account exists. Expected: nothing is recorded.
  it('records nothing when the invitation names an address that already has an account', async () => {
    const append = accepting()
    const h = await withEvents(append)
    h.users.findByEmail.mockResolvedValue({ id: 'someone' })

    expect(await code(h.service.acceptSignup(SIGNUP, REQUEST))).toBe(
      AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS
    )

    expect(append).not.toHaveBeenCalled()
  })

  // Scenario: the epoch read rejects after the account exists. Expected: the epoch error reaches the
  // caller, `register` is stored, and no sign-in, membership or session follows.
  it('stores register and nothing else when the epoch read rejects', async () => {
    const append = accepting()
    const h = await withEvents(append)
    h.tokens.readEpoch.mockRejectedValue(new Error('epoch down'))

    await expect(h.service.acceptSignup(SIGNUP, REQUEST)).rejects.toThrow('epoch down')

    expect(typesOf(append)).toEqual(['register'])
    expect(h.memberships.create).not.toHaveBeenCalled()
    expect(h.tokens.issueTokens).not.toHaveBeenCalled()
    expect(h.sessions.createSession).not.toHaveBeenCalled()
  })

  // Scenario: a valid signup. Expected: the epoch is asked for before the store is, so a sign-out
  // between the creation and the read cannot go unseen by the session write.
  it('asks for the epoch before it appends register', async () => {
    const append = accepting()
    const h = await withEvents(append)

    await h.service.acceptSignup(SIGNUP, REQUEST)

    expect(h.tokens.readEpoch.mock.invocationCallOrder[0]!).toBeLessThan(
      append.mock.invocationCallOrder[0]!
    )
  })

  // Scenario: the store refuses `register` in required mode while the epoch read rejects too.
  // Expected: the 503, no session, and no rejection left unhandled.
  it('answers 503 with no unhandled rejection when the store and the epoch read both fail', async () => {
    const append = jest.fn().mockRejectedValue(new Error('store down'))
    const h = await withEvents(append)
    h.tokens.readEpoch.mockRejectedValue(new Error('epoch down'))
    const unhandled: unknown[] = []
    const listener = (reason: unknown): number => unhandled.push(reason)
    process.on('unhandledRejection', listener)

    try {
      expect(await code(h.service.acceptSignup(SIGNUP, REQUEST))).toBe(
        AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
      )
      await new Promise((resolve) => setImmediate(resolve))
    } finally {
      process.off('unhandledRejection', listener)
    }

    expect(unhandled).toEqual([])
    expect(h.tokens.issueTokens).not.toHaveBeenCalled()
    expect(h.sessions.createSession).not.toHaveBeenCalled()
  })
})
