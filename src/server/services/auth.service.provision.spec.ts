/**
 * @fileoverview Tests for the account provisioner of `AuthService`: an account created with no request.
 *
 * @layer Test
 */

import { AuthService } from './auth.service'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { provisionerOf } from '../utils/account-creator'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const INPUT = { email: ' New@Example.com ', name: 'New User', tenantId: 't1' }

/** What the repository stores: the input, plus an id and a creation date. */
function stored(data: Record<string, unknown>): Record<string, unknown> {
  return { id: 'u1', status: 'pending', mfaEnabled: false, createdAt: new Date(0), ...data }
}

/** An `AuthService` whose collaborators are mocks, under the given options. */
function build(
  options: { registration?: string; required?: boolean; hooks?: Record<string, jest.Mock> } = {}
) {
  const userRepo = {
    findByEmail: jest.fn().mockResolvedValue(null),
    create: jest.fn((data: Record<string, unknown>) => Promise.resolve(stored(data)))
  }
  const hooks = options.hooks ?? {
    beforeRegister: jest.fn().mockResolvedValue({ allowed: true }),
    afterRegister: jest.fn().mockResolvedValue(undefined)
  }
  const passwords = {
    compareDummy: jest.fn().mockResolvedValue(false),
    assertAcceptable: jest.fn().mockResolvedValue(undefined),
    hash: jest.fn().mockResolvedValue('hashed')
  }
  const tokens = { issueTokens: jest.fn() }
  const otp = {
    generate: jest.fn().mockReturnValue('123456'),
    store: jest.fn().mockResolvedValue(undefined)
  }
  const redis = { setnx: jest.fn().mockResolvedValue(true), ttl: jest.fn().mockResolvedValue(30) }
  const resolved = {
    registration: options.registration ?? 'open',
    hmacKey: 'a'.repeat(64),
    previousHmacKeys: [],
    roles: { hierarchy: { MEMBER: [], ADMIN: ['MEMBER'] } },
    emailVerification: { required: options.required === true, otpTtlSeconds: 600 }
  } as Partial<ResolvedOptions> as ResolvedOptions
  const service = new AuthService(
    resolved,
    userRepo as never,
    null,
    hooksRefOf(hooks),
    passwords as never,
    tokens as never,
    {} as never,
    redis as never,
    otp as never,
    {} as never,
    {} as never
  )
  return { service, userRepo, hooks, passwords, tokens, otp, redis }
}

/** The code a rejected promise carries. */
async function codeOf(call: Promise<unknown>): Promise<unknown> {
  const error: unknown = await call.catch((e: unknown) => e)
  return error instanceof AuthException
    ? (error.getResponse() as { error: { code: string } }).error.code
    : error
}

describe('provisionerOf(AuthService).provisionAccount', () => {
  // Scenario: a password and a role. Expected: the row carries the hash, the normalized address and the
  // role; nothing is issued, so no session and no token exist.
  it('creates the account with a hashed password and a role, and issues no token', async () => {
    const { service, userRepo, passwords, tokens } = build()

    const { user } = await provisionerOf(service).provisionAccount({
      ...INPUT,
      password: 'SecureP@ss1',
      role: 'ADMIN'
    })

    expect(passwords.assertAcceptable).toHaveBeenCalledWith('SecureP@ss1', 'password')
    expect(userRepo.create).toHaveBeenCalledWith({
      email: 'new@example.com',
      name: 'New User',
      passwordHash: 'hashed',
      tenantId: 't1',
      role: 'ADMIN'
    })
    expect(user).not.toHaveProperty('passwordHash')
    expect(tokens.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: no password. Expected: no policy check and no hash; the row has a null hash.
  it('creates an account with no password and no hash', async () => {
    const { service, userRepo, passwords } = build()

    await provisionerOf(service).provisionAccount(INPUT)

    expect(passwords.assertAcceptable).not.toHaveBeenCalled()
    expect(passwords.hash).not.toHaveBeenCalled()
    expect(userRepo.create).toHaveBeenCalledWith(expect.objectContaining({ passwordHash: null }))
  })

  // Scenario: a password the policy refuses. Expected: its refusal passes through and nothing is stored.
  it('keeps the password policy', async () => {
    const { service, userRepo, passwords } = build()
    passwords.assertAcceptable.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.VALIDATION))

    const code = await codeOf(
      provisionerOf(service).provisionAccount({ ...INPUT, password: 'weak' })
    )

    expect(code).toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(userRepo.create).not.toHaveBeenCalled()
  })

  // Scenario: a role outside `roles.hierarchy`, including a name inherited from Object.prototype.
  // Expected: 400, with no hook and no lookup.
  it.each(['OWNER', 'constructor', '__proto__', 'toString'])(
    'refuses the unknown role %s before any hook or lookup',
    async (role) => {
      const { service, userRepo, hooks } = build()

      const code = await codeOf(provisionerOf(service).provisionAccount({ ...INPUT, role }))

      expect(code).toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(hooks.beforeRegister).not.toHaveBeenCalled()
      expect(userRepo.findByEmail).not.toHaveBeenCalled()
    }
  )

  // Scenario: a taken address, with and without a password. Expected: the conflict; the dummy derivation is
  // paid only when a password was given.
  it.each([
    ['with a password', 'SecureP@ss1', 1],
    ['without a password', undefined, 0]
  ])('refuses a taken address %s', async (_name, password, derivations) => {
    const { service, userRepo, passwords } = build()
    userRepo.findByEmail.mockResolvedValue({ id: 'other' })

    const code = await codeOf(
      provisionerOf(service).provisionAccount({ ...INPUT, ...(password && { password }) })
    )

    expect(code).toBe(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    expect(passwords.compareDummy).toHaveBeenCalledTimes(derivations)
    expect(userRepo.create).not.toHaveBeenCalled()
  })

  // Scenario: `beforeRegister` refuses. Expected: 403 and nothing stored.
  it('lets beforeRegister refuse', async () => {
    const { service, userRepo, hooks } = build()
    hooks.beforeRegister?.mockResolvedValue({ allowed: false })

    const code = await codeOf(provisionerOf(service).provisionAccount(INPUT))

    expect(code).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(userRepo.create).not.toHaveBeenCalled()
  })

  // Scenario: the hook sees the request-less context. Expected: dashboard plane, tenant, no address.
  it('runs the hooks with a context that names the tenant and no request', async () => {
    const { service, hooks } = build()

    await provisionerOf(service).provisionAccount(INPUT)

    const context = {
      plane: 'dashboard',
      tenantId: 't1',
      ip: '',
      userAgent: '',
      sanitizedHeaders: {}
    }
    expect(hooks.beforeRegister).toHaveBeenCalledWith(
      { email: 'new@example.com', name: 'New User', tenantId: 't1' },
      context
    )
    expect(hooks.afterRegister).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), context)
  })

  // Scenario: the hook chooses a role and a status; the caller chose a role. Expected: the caller's role
  // wins, the hook's status stands.
  it('lets the caller override the hook role, and keeps the hook status', async () => {
    const { service, userRepo, hooks } = build()
    hooks.beforeRegister?.mockResolvedValue({
      allowed: true,
      modifiedData: { role: 'ADMIN', status: 'active' }
    })

    await provisionerOf(service).provisionAccount({ ...INPUT, role: 'MEMBER' })

    expect(userRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'MEMBER', status: 'active' })
    )
  })

  // Scenario: no hooks registered at all. Expected: the account is still made.
  it('works with no hook registered', async () => {
    const service = new AuthService(
      {
        registration: 'open',
        roles: { hierarchy: { MEMBER: [] } },
        emailVerification: { required: false, otpTtlSeconds: 600 }
      } as Partial<ResolvedOptions> as ResolvedOptions,
      {
        findByEmail: jest.fn().mockResolvedValue(null),
        create: jest.fn((d) => Promise.resolve(stored(d)))
      } as never,
      null,
      hooksRefOf(null),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never
    )

    await expect(provisionerOf(service).provisionAccount(INPUT)).resolves.toMatchObject({
      user: { email: 'new@example.com' }
    })
  })

  // Scenario: an `invitation-only` deployment. Expected: the admin path still creates the account.
  it('is not closed by registration: invitation-only', async () => {
    const { service } = build({ registration: 'invitation-only' })

    await expect(provisionerOf(service).provisionAccount(INPUT)).resolves.toMatchObject({
      user: { id: 'u1' }
    })
  })

  // Scenario: verification required, with each choice of the caller. Expected: unverified with a code unless
  // the caller marked the address verified; then verified with no code.
  it.each([
    ['sends a code and stores false when nothing is said', undefined, false, true],
    ['sends a code when told false', false, false, true],
    ['sends no code when told true', true, true, false]
  ])('when verification is required it %s', async (_name, asked, stored, sends) => {
    const { service, userRepo, redis } = build({ required: true })

    const result = await provisionerOf(service).provisionAccount({
      ...INPUT,
      ...(asked !== undefined && { emailVerified: asked })
    })

    expect(userRepo.create).toHaveBeenCalledWith(expect.objectContaining({ emailVerified: stored }))
    expect(redis.setnx).toHaveBeenCalledTimes(sends ? 1 : 0)
    expect(result.emailVerification !== undefined).toBe(sends)
  })

  // Scenario: verification not required. Expected: the caller's choice is stored; with none, the field is
  // left out so the repository's default applies; a hook's choice is used when the caller made none.
  it.each([
    [true, undefined, { emailVerified: true }],
    [false, undefined, { emailVerified: false }],
    [undefined, true, { emailVerified: true }],
    [undefined, undefined, {}]
  ])('when verification is not required: asked %s, hook %s', async (asked, hook, expected) => {
    const { service, userRepo, hooks } = build()
    hooks.beforeRegister?.mockResolvedValue({
      allowed: true,
      ...(hook !== undefined && { modifiedData: { emailVerified: hook } })
    })

    await provisionerOf(service).provisionAccount({
      ...INPUT,
      ...(asked !== undefined && { emailVerified: asked })
    })

    const row = userRepo.create.mock.calls[0]?.[0] as Record<string, unknown>
    expect(row.emailVerified).toBe((expected as { emailVerified?: boolean }).emailVerified)
    expect('emailVerified' in row).toBe('emailVerified' in expected)
  })
})

describe('provisionerOf', () => {
  it('refuses an owner that no creator was bound to', () => {
    expect(() => provisionerOf({})).toThrow('No account creator is bound to this owner')
  })
})
