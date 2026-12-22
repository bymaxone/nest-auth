/**
 * @fileoverview Deleting an account over HTTP: what a deleted account can no longer do, and what
 * every refusal leaves untouched.
 *
 * The unit specs prove the order of the steps; these prove the outcome a user and a host see. A
 * deletion that ran every step but left one credential working would pass the unit specs, so each
 * credential the account held is presented again after the deletion.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import type { IAuthHooks } from '../../src/server/interfaces/auth-hooks.interface'
import type { TenantScopedUserRef } from '../../src/server/interfaces/user-repository.interface'
import type { BootstrappedTestApp, MockUserRepository } from './setup'
import { bootstrapTestApp, createMockUserRepository, expectAuthError } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

const PASSWORD = 'Account-Deletion-Passphrase'
const EMAIL = 'leaving@example.com'
const TENANT = 'tenant-1'

/** What the host does with the row: drop it, or keep it with the address still reserved. */
type DeleteMode = 'hard' | 'anonymise'

interface Account {
  id: string
  accessToken: string
  refreshToken: string
}

/**
 * An in-memory repository that implements `delete` in the way the host chose.
 *
 * `hard` frees the address the way a dropped row frees its unique index entry. The mock keeps its
 * address index private, so the row's address is first moved to one nobody registers, which
 * removes the original from the index, and the row is then dropped.
 *
 * `anonymise` keeps the row and its address, and strips what could sign in.
 */
function deletingRepository(mode: DeleteMode): MockUserRepository {
  const repo = createMockUserRepository()
  return Object.assign(repo, {
    async delete({ id, tenantId }: TenantScopedUserRef): Promise<void> {
      const user = repo.users.get(id)
      if (user?.tenantId !== tenantId) return
      if (mode === 'hard') {
        await repo.updateEmail({ id, tenantId, email: `${id}@deleted.invalid` })
        repo.users.delete(id)
        return
      }
      repo.users.set(id, {
        ...user,
        name: 'Deleted account',
        passwordHash: null,
        status: 'deleted'
      })
    }
  })
}

interface BootOptions {
  hooks?: IAuthHooks
  workspaces?: boolean
  /** Issues password resets as one-time codes, the kind deletion must drop. */
  otpReset?: boolean
}

/** Boots the application with the deletion route and the given user repository. */
async function boot(repo: object, options: BootOptions = {}): Promise<BootstrappedTestApp> {
  const repositories = memoryRepositories()
  const workspaces = options.workspaces === true
  return bootstrapTestApp(
    {
      ...(workspaces
        ? {
            workspaces: {
              enabled: true,
              roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
            }
          }
        : {}),
      ...(options.otpReset === true ? { passwordReset: { method: 'otp' as const } } : {})
    },
    {
      controllers: { auth: true, accountDeletion: true, ...(workspaces ? { workspaces } : {}) },
      extraModuleProviders: [
        // Declared after the harness's own repository, so this one is the one injected.
        { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
        ...(options.hooks === undefined
          ? []
          : [{ provide: BYMAX_AUTH_HOOKS, useValue: options.hooks }]),
        ...(workspaces
          ? [
              { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
              { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
            ]
          : [])
      ]
    }
  )
}

/** Registers the account a scenario deletes. */
async function register(app: INestApplication, email = EMAIL): Promise<request.Response> {
  return request(app.getHttpServer())
    .post('/register')
    .send({ email, password: PASSWORD, name: 'Leaving User', tenantId: TENANT })
}

/** Registers the account and returns its credentials. */
async function signUp(app: INestApplication): Promise<Account> {
  const res = await register(app)
  expect(res.status).toBe(201)
  const body = res.body as { accessToken: string; refreshToken: string; user: { id: string } }
  return { id: body.user.id, accessToken: body.accessToken, refreshToken: body.refreshToken }
}

function deleteAccount(app: INestApplication, account: Account, body: object): request.Test {
  return request(app.getHttpServer())
    .post('/account/delete')
    .set('Authorization', `Bearer ${account.accessToken}`)
    .send(body)
}

function login(app: INestApplication, email = EMAIL): request.Test {
  return request(app.getHttpServer())
    .post('/login')
    .send({ email, password: PASSWORD, tenantId: TENANT })
}

function me(app: INestApplication, account: Account): request.Test {
  return request(app.getHttpServer())
    .get('/me')
    .set('Authorization', `Bearer ${account.accessToken}`)
}

function refresh(app: INestApplication, account: Account): request.Test {
  return request(app.getHttpServer()).post('/refresh').send({ refreshToken: account.refreshToken })
}

/** Forgets every recent-authentication marker, as if the sign-in were long past. */
async function forgetRecentSignIn(target: BootstrappedTestApp): Promise<void> {
  const marks = await target.redis.keys('*ra:*')
  if (marks.length > 0) await target.redis.del(...marks)
}

/** Strips the account's local password, leaving it as an account that signs in through a provider. */
function stripPassword(repo: MockUserRepository, id: string): void {
  const stored = repo.users.get(id)
  if (stored === undefined) throw new Error('registered user missing from the repository')
  repo.users.set(id, { ...stored, passwordHash: null })
}

describe('account deletion (E2E)', () => {
  describe('after a hard delete', () => {
    let target: BootstrappedTestApp
    let account: Account

    beforeAll(async () => {
      target = await boot(deletingRepository('hard'))
      account = await signUp(target.app)
      const res = await deleteAccount(target.app, account, { password: PASSWORD })
      expect(res.status).toBe(204)
    })

    afterAll(async () => {
      await target.app.close()
    })

    // The refusal must read exactly like an unknown address, or login becomes a way to learn
    // which addresses once had an account.
    it('refuses the old credentials with the same answer as an unknown address', async () => {
      const deleted = await login(target.app)
      const unknown = await login(target.app, 'never-registered@example.com')

      expectAuthError(deleted, 'auth.invalid_credentials')
      expect(deleted.body).toEqual(unknown.body)
    })

    it('refuses the access token issued before the deletion on GET /me', async () => {
      expectAuthError(await me(target.app, account), 'auth.token_invalid')
    })

    it('refuses the refresh token issued before the deletion', async () => {
      const res = await refresh(target.app, account)

      expect(res.status).toBe(401)
    })

    // Runs last in this block: the new registration would otherwise answer the logins above.
    it('lets the same address register again', async () => {
      expect((await register(target.app)).status).toBe(201)
    })
  })

  // Scenario: events.mode is required and the store refuses the account_deleted append. Expected: the row is gone
  // when 503 is answered and a retry with the same access token is refused as invalid.
  describe('when a required event store refuses the account_deleted append', () => {
    let target: BootstrappedTestApp
    let repo: MockUserRepository
    let account: Account
    let response: request.Response
    const stored: string[] = []

    beforeAll(async () => {
      repo = deletingRepository('hard')
      const events = {
        append: async (record: { type: string }): Promise<void> => {
          if (record.type === 'account_deleted') throw new Error('event store down')
          stored.push(record.type)
        }
      }
      target = await bootstrapTestApp(
        { events: { enabled: true, mode: 'required' } },
        {
          controllers: { auth: true, accountDeletion: true },
          extraModuleProviders: [
            { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
            { provide: BYMAX_AUTH_EVENT_REPOSITORY, useValue: events }
          ]
        }
      )
      account = await signUp(target.app)
      response = await deleteAccount(target.app, account, { password: PASSWORD })
    })

    afterAll(async () => {
      await target.app.close()
    })

    it('answers 503 for a row that is already gone', () => {
      expectAuthError(response, 'auth.service_unavailable')
      expect(repo.users.has(account.id)).toBe(false)
      expect(stored).toContain('register')
    })

    it('refuses a retry with the same access token as invalid', async () => {
      expectAuthError(
        await deleteAccount(target.app, account, { password: PASSWORD }),
        'auth.token_invalid'
      )
    })
  })

  // Scenario: the host keeps the row and its address. Expected: the address stays taken.
  it('keeps the address reserved when the host anonymises the row', async () => {
    const target = await boot(deletingRepository('anonymise'))
    const account = await signUp(target.app)

    const deleted = await deleteAccount(target.app, account, { password: PASSWORD })
    const again = await register(target.app)
    await target.app.close()

    expect(deleted.status).toBe(204)
    expectAuthError(again, 'auth.email_already_exists')
  })

  // The codes are issued under the lower-cased address. A host may store the address with
  // capitals, and deletion must still reach the key the issuer wrote, not a key of its own.
  it('drops a pending reset code of an address stored with capitals', async () => {
    const repo = deletingRepository('hard')
    const target = await boot(repo, { otpReset: true })
    const account = await signUp(target.app)
    const forgot = await request(target.app.getHttpServer())
      .post('/password/forgot-password')
      .send({ email: EMAIL, tenantId: TENANT })
    const stored = repo.users.get(account.id)
    if (stored === undefined) throw new Error('registered user missing from the repository')
    repo.users.set(account.id, { ...stored, email: 'Leaving@Example.COM' })
    const pending = await target.redis.keys('*otp:password_reset:*')

    const res = await deleteAccount(target.app, account, { password: PASSWORD })
    const left = await target.redis.keys('*otp:*')
    await target.app.close()

    expect(forgot.status).toBe(200)
    expect(pending).toHaveLength(1)
    expect(res.status).toBe(204)
    expect(left).toEqual([])
  })

  describe('re-proof', () => {
    let target: BootstrappedTestApp
    let repo: MockUserRepository

    beforeEach(async () => {
      repo = deletingRepository('hard')
      target = await boot(repo)
    })

    afterEach(async () => {
      await target.app.close()
    })

    it('refuses a wrong password and keeps the account', async () => {
      const account = await signUp(target.app)

      const res = await deleteAccount(target.app, account, { password: `${PASSWORD}-wrong` })

      expectAuthError(res, 'auth.invalid_credentials')
      expect(repo.users.has(account.id)).toBe(true)
      expect((await me(target.app, account)).status).toBe(200)
    })

    // Each wrong password counts toward the re-proof lockout, so a stolen access token cannot
    // guess the password here without limit. The right password is refused once the budget is spent.
    it('locks the re-proof after repeated wrong passwords and keeps the account', async () => {
      const account = await signUp(target.app)
      for (let attempt = 0; attempt < 5; attempt++) {
        const wrong = await deleteAccount(target.app, account, { password: `${PASSWORD}-wrong` })
        expectAuthError(wrong, 'auth.invalid_credentials')
      }

      const res = await deleteAccount(target.app, account, { password: PASSWORD })

      expectAuthError(res, 'auth.account_locked')
      expect(repo.users.has(account.id)).toBe(true)
    })

    it('refuses a body that is not a password and keeps the account', async () => {
      const account = await signUp(target.app)

      const res = await deleteAccount(target.app, account, { password: '' })

      expectAuthError(res, 'auth.validation')
      expect(repo.users.has(account.id)).toBe(true)
    })

    it('refuses a request without an access token and keeps the account', async () => {
      const account = await signUp(target.app)

      const res = await request(target.app.getHttpServer())
        .post('/account/delete')
        .send({ password: PASSWORD })

      expect(res.status).toBe(401)
      expect(repo.users.has(account.id)).toBe(true)
    })

    // An account with no password proves itself by having signed in moments ago.
    it('deletes an account without a password after a recent sign-in', async () => {
      const account = await signUp(target.app)
      stripPassword(repo, account.id)

      const res = await deleteAccount(target.app, account, {})

      expect(res.status).toBe(204)
      expect(repo.users.has(account.id)).toBe(false)
    })

    it('asks an account without a password to sign in again when the sign-in is not recent', async () => {
      const account = await signUp(target.app)
      stripPassword(repo, account.id)
      await forgetRecentSignIn(target)

      const res = await deleteAccount(target.app, account, {})

      expectAuthError(res, 'auth.reauthentication_required')
      expect(repo.users.has(account.id)).toBe(true)
      expect((await me(target.app, account)).status).toBe(200)
    })
  })

  // Scenario: the account is the only owner of a workspace. Expected: 409, and the account, its
  // session and its membership are all still there.
  it('refuses the last owner of a workspace and changes nothing', async () => {
    const repo = deletingRepository('hard')
    const target = await boot(repo, { workspaces: true })
    const account = await signUp(target.app)
    const created = await request(target.app.getHttpServer())
      .post('/workspaces')
      .set('Authorization', `Bearer ${account.accessToken}`)
      .send({ name: 'Team' })
    const workspaceId = (created.body as { id: string }).id

    const res = await deleteAccount(target.app, account, { password: PASSWORD })
    const access = await request(target.app.getHttpServer())
      .get(`/workspaces/${workspaceId}/access`)
      .set('Authorization', `Bearer ${account.accessToken}`)
    const session = await me(target.app, account)
    await target.app.close()

    expect(created.status).toBe(201)
    expectAuthError(res, 'auth.last_owner')
    expect(repo.users.has(account.id)).toBe(true)
    expect(session.status).toBe(200)
    expect(access.status).toBe(200)
    expect(access.body).toMatchObject({ role: 'owner' })
  })

  // Scenario: the host's hook refuses. Expected: 403 with the host's reason, and the account and
  // both of its tokens still work.
  it('changes nothing when beforeAccountDeletion refuses', async () => {
    const repo = deletingRepository('hard')
    const hooks: IAuthHooks = {
      beforeAccountDeletion: () => ({ allowed: false, reason: 'Open invoices' })
    }
    const target = await boot(repo, { hooks })
    const account = await signUp(target.app)

    const res = await deleteAccount(target.app, account, { password: PASSWORD })
    const session = await me(target.app, account)
    const rotated = await refresh(target.app, account)
    await target.app.close()

    expectAuthError(res, 'auth.forbidden')
    expect((res.body as { error: { details: unknown } }).error.details).toContainEqual(
      expect.objectContaining({ field: 'account', message: 'Open invoices' })
    )
    expect(repo.users.has(account.id)).toBe(true)
    expect(session.status).toBe(200)
    expect(rotated.status).toBe(200)
  })

  // Driven through the whole bootstrap: the check is the framework calling onModuleInit, and it
  // must fail before any request is served.
  it('refuses to boot when the repository implements no delete', async () => {
    await expect(boot(createMockUserRepository())).rejects.toThrow(/implements no delete/)
  })
})
