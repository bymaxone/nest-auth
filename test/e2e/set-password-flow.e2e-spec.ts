/**
 * @fileoverview Creating a password for an account that has none, over HTTP.
 *
 * An account that signed up through a provider holds no password. `POST /password/set` gives it
 * one without a reset mail: the caller must hold a live session whose sign-in is recent, and the
 * write succeeds only while no password is stored. The chain is driven as a user meets it: sign
 * in on two devices, set the password from one, then sign in with the address and the password.
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_BREACH_CHECKER,
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { AuthService } from '../../src/server/services/auth.service'
import type { MockUserRepository } from './setup'
import {
  bootstrapTestApp,
  createMockEmailProvider,
  createMockUserRepository,
  expectAuthError
} from './setup'

const TENANT = 'tenant-1'
const EMAIL = 'provider-only@example.com'
const NEW_PASSWORD = 'Set-Password-Flow-Passphrase'

describe('set password flow (E2E)', () => {
  let app: INestApplication
  let repo: MockUserRepository
  const sendEmailChangeVerification = jest.fn(async (): Promise<void> => undefined)

  beforeEach(async () => {
    sendEmailChangeVerification.mockClear()
    const boot = await bootstrapTestApp(
      {},
      {
        controllers: { auth: true, passwordReset: true, sessions: true, emailChange: true },
        extraModuleProviders: [
          {
            provide: BYMAX_AUTH_EMAIL_PROVIDER,
            useValue: {
              ...createMockEmailProvider(),
              sendEmailChangeVerification,
              sendEmailChangedNotification: async (): Promise<void> => undefined
            }
          }
        ]
      }
    )
    app = boot.app
    repo = boot.repo
  })

  afterEach(async () => {
    await app?.close()
  })

  /** Registers the account, signs in a second device, then removes the stored password. */
  async function passwordlessAccountOnTwoDevices(): Promise<{
    here: { accessToken: string; refreshToken: string }
    there: { accessToken: string; refreshToken: string }
    id: string
  }> {
    const registered = await request(app.getHttpServer()).post('/register').send({
      email: EMAIL,
      password: 'Throwaway-Password-1',
      name: 'Provider Only',
      tenantId: TENANT
    })
    expect(registered.status).toBe(201)
    const second = await request(app.getHttpServer())
      .post('/login')
      .send({ email: EMAIL, password: 'Throwaway-Password-1', tenantId: TENANT })
    expect(second.status).toBe(200)
    const id = (registered.body.user as { id: string }).id
    const row = repo.users.get(id)!
    repo.users.set(id, { ...row, passwordHash: null })
    return {
      here: registered.body as { accessToken: string; refreshToken: string },
      there: second.body as { accessToken: string; refreshToken: string },
      id
    }
  }

  // Scenario: the account has no password and its caller signed in recently. Expected: 204, the
  // account now signs in with the password, the other device is signed out, this one is not.
  it('creates the password, signs in with it, and ends only the other session', async () => {
    const { here, there, id } = await passwordlessAccountOnTwoDevices()

    const res = await request(app.getHttpServer())
      .post('/password/set')
      .set('Authorization', `Bearer ${here.accessToken}`)
      .send({ newPassword: NEW_PASSWORD, refreshToken: here.refreshToken })

    expect(res.status).toBe(204)
    expect(repo.users.get(id)!.passwordHash).toEqual(expect.any(String))
    const login = await request(app.getHttpServer())
      .post('/login')
      .send({ email: EMAIL, password: NEW_PASSWORD, tenantId: TENANT })
    expect(login.status).toBe(200)
    expect(login.body.user).toMatchObject({ hasPassword: true })
    const other = await request(app.getHttpServer())
      .post('/refresh')
      .send({ refreshToken: there.refreshToken })
    expect(other.status).toBe(401)
    const kept = await request(app.getHttpServer())
      .post('/refresh')
      .send({ refreshToken: here.refreshToken })
    expect(kept.status).toBe(200)
  })

  // Scenario: the account already has a password. Expected: 409 and the stored hash is untouched,
  // so a stolen session cannot replace the credential it does not know.
  it('refuses an account that already has a password with auth.password_already_set', async () => {
    const registered = await request(app.getHttpServer()).post('/register').send({
      email: EMAIL,
      password: 'Original-Password-1',
      name: 'Has Password',
      tenantId: TENANT
    })
    const body = registered.body as {
      accessToken: string
      refreshToken: string
      user: { id: string }
    }
    const stored = repo.users.get(body.user.id)!.passwordHash

    const res = await request(app.getHttpServer())
      .post('/password/set')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .send({ newPassword: NEW_PASSWORD, refreshToken: body.refreshToken })

    expectAuthError(res, 'auth.password_already_set')
    expect(repo.users.get(body.user.id)!.passwordHash).toBe(stored)
  })

  // Scenario: a body the DTO refuses. Expected: 400 auth.validation, nothing stored.
  it('refuses a password the structural floor rejects with auth.validation', async () => {
    const { here, id } = await passwordlessAccountOnTwoDevices()

    const res = await request(app.getHttpServer())
      .post('/password/set')
      .set('Authorization', `Bearer ${here.accessToken}`)
      .send({ newPassword: 'short' })

    expectAuthError(res, 'auth.validation')
    expect(repo.users.get(id)!.passwordHash).toBeNull()
  })

  // Scenario: the refresh token names no live session. Expected: 404 auth.session_not_found, and
  // nothing is stored, so a caller cannot choose which session survives by guessing.
  it('refuses a refresh token that names no live session', async () => {
    const { here, id } = await passwordlessAccountOnTwoDevices()

    const res = await request(app.getHttpServer())
      .post('/password/set')
      .set('Authorization', `Bearer ${here.accessToken}`)
      .send({ newPassword: NEW_PASSWORD, refreshToken: 'not-a-live-refresh-token' })

    expectAuthError(res, 'auth.session_not_found')
    expect(repo.users.get(id)!.passwordHash).toBeNull()
  })

  // Scenario: a session minted without presenting a credential. Expected: 403
  // auth.reauthentication_required, because that session vouches for no one.
  it('refuses a session that came from no sign-in with auth.reauthentication_required', async () => {
    const { id } = await passwordlessAccountOnTwoDevices()
    const minted = await app.get(AuthService).issueTokensForUserId(id, TENANT, '127.0.0.1', 'jest')

    const res = await request(app.getHttpServer())
      .post('/password/set')
      .set('Authorization', `Bearer ${minted.accessToken}`)
      .send({ newPassword: NEW_PASSWORD })

    expectAuthError(res, 'auth.reauthentication_required')
    expect(repo.users.get(id)!.passwordHash).toBeNull()
  })

  // Scenario: an account with no password asks to change its address from a session minted without
  // a sign-in. Expected: 403 auth.reauthentication_required and no change recorded. Why: with no
  // password to present, the recent sign-in is the only proof, and this session has none.
  it('refuses an address change from a session that came from no sign-in', async () => {
    const { id } = await passwordlessAccountOnTwoDevices()
    const minted = await app.get(AuthService).issueTokensForUserId(id, TENANT, '127.0.0.1', 'jest')

    const res = await request(app.getHttpServer())
      .post('/email/change')
      .set('Authorization', `Bearer ${minted.accessToken}`)
      .send({ newEmail: 'moved@example.com' })

    expectAuthError(res, 'auth.reauthentication_required')
    const pending = await request(app.getHttpServer())
      .get('/email/change')
      .set('Authorization', `Bearer ${minted.accessToken}`)
    expect(pending.body).toEqual({ pending: null })
    expect(sendEmailChangeVerification).not.toHaveBeenCalled()
    expect(repo.users.get(id)!.email).toBe(EMAIL)
  })

  describe('with a breach checker that knows the password', () => {
    // Scenario: the new password is on a breach list. Expected: 400 auth.password_compromised.
    it('refuses it with auth.password_compromised', async () => {
      await app.close()
      // Quiet while the account is registered, then it knows every password.
      let breached = false
      const boot = await bootstrapTestApp(
        {},
        {
          controllers: { auth: true, passwordReset: true, sessions: true },
          extraModuleProviders: [
            { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: createMockEmailProvider() },
            { provide: BYMAX_AUTH_BREACH_CHECKER, useValue: { isBreached: async () => breached } }
          ]
        }
      )
      app = boot.app
      repo = boot.repo
      const { here, id } = await passwordlessAccountOnTwoDevices()
      breached = true

      const res = await request(app.getHttpServer())
        .post('/password/set')
        .set('Authorization', `Bearer ${here.accessToken}`)
        .send({ newPassword: NEW_PASSWORD, refreshToken: here.refreshToken })

      expectAuthError(res, 'auth.password_compromised')
      expect(repo.users.get(id)!.passwordHash).toBeNull()
    })
  })

  describe('with a repository that has no compare-and-set', () => {
    // Scenario: the host's repository lacks `setPasswordIfAbsent`. Expected: 501
    // auth.feature_not_configured, whatever the account.
    it('answers 501 auth.feature_not_configured', async () => {
      await app.close()
      const bare = createMockUserRepository()
      Reflect.deleteProperty(bare, 'setPasswordIfAbsent')
      const boot = await bootstrapTestApp(
        {},
        {
          controllers: { auth: true, passwordReset: true, sessions: true },
          extraModuleProviders: [
            { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: createMockEmailProvider() },
            { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: bare }
          ]
        }
      )
      app = boot.app
      repo = bare
      const { here } = await passwordlessAccountOnTwoDevices()

      const res = await request(app.getHttpServer())
        .post('/password/set')
        .set('Authorization', `Bearer ${here.accessToken}`)
        .send({ newPassword: NEW_PASSWORD, refreshToken: here.refreshToken })

      expectAuthError(res, 'auth.feature_not_configured')
    })
  })

  // Scenario: no credential. Expected: refused before any service runs.
  it('refuses a caller with no session', async () => {
    const res = await request(app.getHttpServer())
      .post('/password/set')
      .send({ newPassword: NEW_PASSWORD })

    expect(res.status).toBe(401)
  })
})
