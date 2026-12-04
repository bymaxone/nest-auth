import { Test } from '@nestjs/testing'

import type {
  BeforeRegisterResult,
  HookContext,
  IAuthHooks,
  OAuthLoginResult
} from '../interfaces/auth-hooks.interface'
import type { OAuthProfile } from '../interfaces/oauth-provider.interface'
import type { SafeAuthUser } from '../interfaces/user-repository.interface'
import { NoOpAuthHooks } from './no-op-auth.hooks'

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const CONTEXT: HookContext = {
  ip: '127.0.0.1',
  userAgent: 'TestAgent',
  sanitizedHeaders: {}
}

const PROFILE: OAuthProfile = {
  provider: 'google',
  providerId: 'google-uid-123',
  emailVerified: true,
  email: 'user@example.com',
  name: 'Test User'
}

const EXISTING_USER: SafeAuthUser = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('NoOpAuthHooks', () => {
  let hooks: NoOpAuthHooks

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [NoOpAuthHooks]
    }).compile()

    hooks = module.get(NoOpAuthHooks)
  })

  // ---------------------------------------------------------------------------
  // beforeRegister
  // ---------------------------------------------------------------------------

  describe('beforeRegister', () => {
    // Verifies that the no-op implementation always allows registration by returning { allowed: true }.
    it('should always return { allowed: true }', () => {
      const result = hooks.beforeRegister(
        { email: 'user@example.com', name: 'Test', tenantId: 'tenant-1' },
        CONTEXT
      )
      expect(result).toEqual({ allowed: true })
    })

    // Verifies that the no-op hook does not reject any registration regardless of the input data.
    it('should return { allowed: true } regardless of input', async () => {
      const result = await hooks.beforeRegister(
        { email: 'blocked@blacklist.com', name: 'Attacker', tenantId: 'tenant-x' },
        CONTEXT
      )
      expect(result.allowed).toBe(true)
    })
  })

  // ---------------------------------------------------------------------------
  // onOAuthLogin
  // ---------------------------------------------------------------------------

  describe('onOAuthLogin', () => {
    // Verifies that when no existing user is found, the no-op hook returns { action: 'create' }.
    it('should return { action: "create" } when no existing user is found', () => {
      const result = hooks.onOAuthLogin(PROFILE, null, CONTEXT)
      expect(result).toEqual({ action: 'create' })
    })

    // Verifies that when the existing user email matches the profile email, the hook returns { action: 'link' }.
    it('should return { action: "link" } when existing user email matches profile email', () => {
      const result = hooks.onOAuthLogin(PROFILE, EXISTING_USER, CONTEXT)
      expect(result).toEqual({ action: 'link' })
    })

    // A provider that does not vouch for the address never links, whatever else matches: the
    // address is what a link would be trusted on, so an unverified one is refused outright. The
    // existing user here is found by provider id today, which makes this belt and braces, and it
    // is exactly what keeps a future lookup by email from inheriting an unverified link.
    it.each([false, undefined, null, 'true', 1])(
      'should reject a link when the profile email is not verified (%s)',
      (emailVerified) => {
        const profile = { ...PROFILE, emailVerified } as unknown as OAuthProfile
        const result = hooks.onOAuthLogin(profile, EXISTING_USER, CONTEXT)
        expect(result).toEqual({ action: 'reject', reason: 'Email not verified' })
      }
    )

    // An unverified address still creates nothing special here: with no existing user the hook
    // answers `create`, and the service records what the provider asserted.
    it('should still answer create for an unverified profile when there is no existing user', () => {
      const result = hooks.onOAuthLogin({ ...PROFILE, emailVerified: false }, null, CONTEXT)
      expect(result).toEqual({ action: 'create' })
    })

    // Verifies that when the existing user email does not match the profile email, the hook returns { action: 'reject' }.
    it('should return { action: "reject" } when existing user email does not match profile email', async () => {
      const mismatchedUser: SafeAuthUser = { ...EXISTING_USER, email: 'other@example.com' }
      const result = await hooks.onOAuthLogin(PROFILE, mismatchedUser, CONTEXT)
      expect(result.action).toBe('reject')
      // Assert the exact reason text — `toBeDefined()` alone passes for an empty
      // string and lets a `reason: '' ` mutation survive.
      expect(result.reason).toBe('Email mismatch')
    })
  })

  // Scenario: the stored address and the provider's differ only in case or surrounding whitespace.
  // Expected: they are the same address, so the link is kept; a different address is still refused.
  it.each([
    ['a stored address with capitals', 'User@Example.com', 'user@example.com'],
    ['an address of the provider with capitals', 'user@example.com', ' User@Example.COM ']
  ])('keeps the link for %s', async (_name, stored, provided) => {
    const result = await hooks.onOAuthLogin(
      { ...PROFILE, email: provided },
      { ...EXISTING_USER, email: stored },
      CONTEXT
    )

    expect(result).toEqual({ action: 'link' })
  })

  describe('onOAuthLogin, by how the account was found', () => {
    const NO_CLAIM = { ...PROFILE, provider: 'apple', email: '', emailVerified: false }
    const login = (linkedBySubject: boolean, emailClaimed: boolean): HookContext => ({
      ...CONTEXT,
      oauthLogin: { linkedBySubject, emailClaimed }
    })

    // Row 1. Scenario: the account is the one linked to the subject, and the token carried no email
    // claim at all. Expected: the link is kept.
    it('keeps a subject link when the token carries no email claim', () => {
      expect(hooks.onOAuthLogin(NO_CLAIM, EXISTING_USER, login(true, false))).toEqual({
        action: 'link'
      })
    })

    // Row 1, the refusals it leaves as they were. Scenario: an empty address that is a claim, a
    // missing flag, a present address that differs, a present address the provider did not verify.
    // Expected: refused with today's reasons; nothing is inferred from the addresses.
    it.each([
      ['an empty email that is a claim', NO_CLAIM, login(true, true), 'Email mismatch'],
      ['a context without the flags', NO_CLAIM, CONTEXT, 'Email mismatch'],
      [
        'a different email',
        { ...PROFILE, email: 'other@example.com' },
        login(true, true),
        'Email mismatch'
      ],
      [
        'an unverified email',
        { ...PROFILE, emailVerified: false },
        login(true, true),
        'Email not verified'
      ]
    ])('refuses %s', (_case, profile, context, reason) => {
      expect(hooks.onOAuthLogin(profile, EXISTING_USER, context)).toEqual({
        action: 'reject',
        reason
      })
    })

    // Row 2. Scenario: no subject link and no email claim. Expected: refused, never `create`.
    it('never creates an account from a token without an email claim', () => {
      expect(hooks.onOAuthLogin(NO_CLAIM, null, login(false, false))).toEqual({
        action: 'reject',
        reason: 'No email'
      })
    })

    // Row 2, the redirect flow. Scenario: a redirect-shaped first sign-in — no account, and the
    // context the redirect callback passes when no account holds the subject (`linkedBySubject`
    // false, `emailClaimed` true). Expected: `create`, as today. Why: the refusal of an account
    // found by address must not reach a first sign-in, which has no account at all.
    it('still creates on a redirect-shaped first sign-in', () => {
      expect(hooks.onOAuthLogin(PROFILE, null, login(false, true))).toEqual({ action: 'create' })
    })

    // Row 3. Scenario: an account offered because it owns the token's address, not because it holds
    // the subject — with a verified matching address, and without any address claim. Expected:
    // refused. Why: the default never links by address; a host hook may choose to.
    it.each([
      ['a verified matching address', PROFILE, login(false, true)],
      ['no address claim', NO_CLAIM, login(false, false)]
    ])('never links an account found by its address (%s)', (_case, profile, context) => {
      expect(hooks.onOAuthLogin(profile, EXISTING_USER, context)).toEqual({
        action: 'reject',
        reason: 'Not linked by subject'
      })
    })

    // Row 3, the overwrite. Scenario: the account at the address already holds a Google link to
    // another subject, and a token for a new subject arrives. Expected: refused. Why: linking would
    // replace the old subject, which is the account takeover of a reassigned address.
    it('never moves an existing provider link to a new subject', () => {
      const linked: SafeAuthUser = {
        ...EXISTING_USER,
        oauthProvider: 'google',
        oauthProviderId: 'old-sub'
      }
      expect(hooks.onOAuthLogin(PROFILE, linked, login(false, true))).toEqual({
        action: 'reject',
        reason: 'Not linked by subject'
      })
    })
  })

  // ---------------------------------------------------------------------------
  // Optional hooks — NoOpAuthHooks only implements beforeRegister and onOAuthLogin;
  // all other hooks are undefined (not present on the class).
  // ---------------------------------------------------------------------------

  describe('optional hooks', () => {
    // Verifies that afterRegister is not implemented on NoOpAuthHooks (no-op by omission).
    it('should not implement afterRegister (no-op by omission)', () => {
      const hooksAsInterface = hooks as IAuthHooks
      expect(hooksAsInterface.afterRegister).toBeUndefined()
    })

    // Verifies that afterLogin is not implemented on NoOpAuthHooks (no-op by omission).
    it('should not implement afterLogin (no-op by omission)', () => {
      const hooksAsInterface = hooks as IAuthHooks
      expect(hooksAsInterface.afterLogin).toBeUndefined()
    })

    // Verifies that afterLogout is not implemented on NoOpAuthHooks (no-op by omission).
    it('should not implement afterLogout (no-op by omission)', () => {
      const hooksAsInterface = hooks as IAuthHooks
      expect(hooksAsInterface.afterLogout).toBeUndefined()
    })
  })
})

describe('NoOpAuthHooks as a base class', () => {
  // The compilation is the point: `pnpm typecheck` fails when a subclass may not be async.
  it('lets a subclass override its methods with async ones', async () => {
    class Remote extends NoOpAuthHooks {
      override async beforeRegister(): Promise<BeforeRegisterResult> {
        return { allowed: false }
      }

      override async onOAuthLogin(): Promise<OAuthLoginResult> {
        return { action: 'reject' }
      }
    }
    const hooks: IAuthHooks = new Remote()

    await expect(
      hooks.beforeRegister?.({ email: 'a@b.c', name: 'A', tenantId: 't1' }, CONTEXT)
    ).resolves.toEqual({ allowed: false })
    await expect(hooks.onOAuthLogin?.(PROFILE, null, CONTEXT)).resolves.toEqual({
      action: 'reject'
    })
  })
})
