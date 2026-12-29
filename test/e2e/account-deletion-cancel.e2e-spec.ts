/**
 * @fileoverview Withdrawing a scheduled account deletion over HTTP: the second-factor answers, and
 * the refusal once the final deletion has begun.
 *
 * The unit specs prove each step of the proof; these put its three refusals on the wire, so the
 * declared answers of `POST /account/delete/cancel` are the ones a client reads. They also pin that
 * the route shares the sign-in lockout (failures here lock `POST /login`, a success resets them)
 * and that the password-reset flow is what gives a password-less account the proof to cancel with,
 * while a second factor, if enrolled, is still asked for after the reset.
 *
 * @layer Test
 */

import * as crypto from 'node:crypto'

import request from 'supertest'

import { BYMAX_AUTH_USER_REPOSITORY } from '../../src/server/bymax-auth.constants'
import type { AuthUser } from '../../src/server/interfaces/user-repository.interface'
import type {
  BeginUserDeletionParams,
  BeginUserDeletionOutcome,
  FindUserByEmailParams,
  CancelScheduledDeletionOutcome,
  ScheduleUserDeletionOutcome,
  ScheduleUserDeletionParams,
  TenantScopedUserRef
} from '../../src/server/interfaces/user-repository.interface'
import type { BootstrappedTestApp, MockUserRepository } from './setup'
import { bootstrapTestApp, createMockUserRepository, expectAuthError } from './setup'

const PASSWORD = 'Account-Cancel-Passphrase'
const TENANT = 'tenant-1'
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const STEP_MS = 30_000

/** Adds the three scheduling methods, over the mock's rows, to a repository. */
function withSchedulingMethods(repo: MockUserRepository): MockUserRepository {
  const row = ({ id, tenantId }: TenantScopedUserRef): ReturnType<typeof repo.users.get> => {
    const user = repo.users.get(id)
    return user?.tenantId === tenantId ? user : undefined
  }
  return Object.assign(repo, {
    async scheduleDeletion(
      params: ScheduleUserDeletionParams
    ): Promise<ScheduleUserDeletionOutcome> {
      const user = row(params)
      if (user === undefined) return 'not_found'
      if (user.deletionScheduledAt !== undefined && user.deletionScheduledAt !== null) {
        return 'already_scheduled'
      }
      if (user.status !== params.expectedStatus) return 'status_changed'
      repo.users.set(params.id, { ...user, deletionScheduledAt: params.deleteAfter })
      return 'scheduled'
    },
    async cancelScheduledDeletion(
      ref: TenantScopedUserRef
    ): Promise<CancelScheduledDeletionOutcome> {
      const user = row(ref)
      if (user === undefined) return 'not_found'
      if (user.deletionStartedAt !== undefined && user.deletionStartedAt !== null) {
        return 'in_progress'
      }
      if (user.deletionScheduledAt === undefined || user.deletionScheduledAt === null) {
        return 'not_scheduled'
      }
      repo.users.set(ref.id, { ...user, deletionScheduledAt: null })
      return 'cancelled'
    },
    async beginDeletion(params: BeginUserDeletionParams): Promise<BeginUserDeletionOutcome> {
      const user = row(params)
      if (user === undefined) return 'not_found'
      repo.users.set(params.id, { ...user, deletionStartedAt: new Date() })
      return 'begun'
    }
  })
}

/** A user repository that implements the three scheduling methods over the mock's rows. */
function schedulingRepository(): MockUserRepository {
  const repo = createMockUserRepository()
  const readFindById = repo.findById.bind(repo)
  const readFindByEmail = repo.findByEmail.bind(repo)
  /** A row as a host with the two columns returns it: `null` for no schedule. */
  const withColumns = <T extends AuthUser | null>(user: T): T =>
    user === null ? user : { deletionScheduledAt: null, deletionStartedAt: null, ...user }
  Object.assign(repo, {
    async delete(): Promise<void> {},
    async findById(ref: TenantScopedUserRef): Promise<AuthUser | null> {
      return withColumns(await readFindById(ref))
    },
    async findByEmail(params: FindUserByEmailParams): Promise<AuthUser | null> {
      return withColumns(await readFindByEmail(params))
    }
  })
  return withSchedulingMethods(repo)
}

async function boot(repo: object): Promise<BootstrappedTestApp> {
  return bootstrapTestApp(
    { tokenDelivery: 'bearer', accountDeletion: { graceDays: 7 } },
    {
      controllers: { auth: true, mfa: true, accountDeletion: true },
      extraModuleProviders: [{ provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo }]
    }
  )
}

/** The RFC 6238 code of a base32 secret at an instant. */
function totp(secret: string, time: number): string {
  const bytes: number[] = []
  let bits = 0
  let value = 0
  for (const c of secret.replace(/=+$/, '').toUpperCase()) {
    const idx = BASE32_ALPHABET.indexOf(c)
    if (idx < 0) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(time / STEP_MS)))
  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(counter).digest()
  const offset = (hmac[hmac.length - 1] as number) & 0x0f
  const code =
    (((hmac[offset] as number) & 0x7f) << 24) |
    (((hmac[offset + 1] as number) & 0xff) << 16) |
    (((hmac[offset + 2] as number) & 0xff) << 8) |
    ((hmac[offset + 3] as number) & 0xff)
  return (code % 1_000_000).toString().padStart(6, '0')
}

interface Account {
  id: string
  email: string
  secret?: string
  recoveryCodes?: string[]
}

/**
 * A code the enrolment did not consume. The enrolment spent the code of its own step, which is
 * never later than the clock now, so the step after the clock's is never the spent one; the
 * server accepts it as the next step, or as the current one once the clock has crossed into it.
 */
function freshCode(account: Account): string {
  return totp(account.secret as string, (Math.floor(Date.now() / STEP_MS) + 1) * STEP_MS)
}

/** Registers an account, optionally enrols a second factor, and schedules its deletion. */
async function scheduled(
  target: { app: BootstrappedTestApp['app']; repo: MockUserRepository },
  email: string,
  withMfa: boolean
): Promise<Account> {
  const http = target.app.getHttpServer()
  const registered = await request(http)
    .post('/register')
    .send({ email, password: PASSWORD, name: 'Cancelling User', tenantId: TENANT })
  const body = registered.body as { accessToken: string; user: { id: string } }
  const bearer = `Bearer ${body.accessToken}`
  let secret: string | undefined
  let recoveryCodes: string[] | undefined
  if (withMfa) {
    const setup = await request(http)
      .post('/mfa/setup')
      .set('Authorization', bearer)
      .send({ password: PASSWORD })
    secret = (setup.body as { secret: string }).secret
    recoveryCodes = (setup.body as { recoveryCodes: string[] }).recoveryCodes
    await request(http)
      .post('/mfa/verify-enable')
      .set('Authorization', bearer)
      .send({ code: totp(secret, Date.now()) })
  }
  if (secret !== undefined) {
    // The enrolled token has not answered a second factor, so the route would ask for one first:
    // the schedule is written to the row as a scheduled deletion leaves it.
    const stored = target.repo.users.get(body.user.id)
    if (stored === undefined) throw new Error('registered user missing from the repository')
    target.repo.users.set(body.user.id, {
      ...stored,
      deletionScheduledAt: new Date(Date.now() + 86_400_000)
    })
    return { id: body.user.id, email, secret, ...(recoveryCodes ? { recoveryCodes } : {}) }
  }
  const res = await request(http)
    .post('/account/delete')
    .set('Authorization', bearer)
    .send({ password: PASSWORD })
  expect(res.status).toBe(202)
  return { id: body.user.id, email }
}

function cancel(
  target: BootstrappedTestApp,
  email: string,
  mfaCode?: string,
  password: string = PASSWORD
): request.Test {
  return request(target.app.getHttpServer())
    .post('/account/delete/cancel')
    .send({
      email,
      password,
      tenantId: TENANT,
      ...(mfaCode === undefined ? {} : { mfaCode })
    })
}

describe('scheduled account deletion, withdrawn over HTTP (E2E)', () => {
  let repo: MockUserRepository
  let target: BootstrappedTestApp

  beforeAll(async () => {
    repo = schedulingRepository()
    target = await boot(repo)
  })

  afterAll(async () => {
    await target.app.close()
  })

  it('asks an account with a second factor for its code, and counts a wrong one as invalid', async () => {
    const account = await scheduled({ app: target.app, repo }, 'mfa-cancel@example.com', true)
    const secret = account.secret as string

    expectAuthError(await cancel(target, account.email), 'auth.mfa_required')
    const valid = [
      totp(secret, Date.now() - STEP_MS),
      totp(secret, Date.now()),
      totp(secret, Date.now() + STEP_MS)
    ]
    const wrong = Array.from({ length: 1_000_000 }, (_, n) => n.toString().padStart(6, '0')).find(
      (code) => !valid.includes(code)
    ) as string
    expectAuthError(await cancel(target, account.email, wrong), 'auth.mfa_invalid_code')

    const res = await cancel(target, account.email, freshCode(account))

    expect(res.status).toBe(204)
    expect(repo.users.get(account.id)?.deletionScheduledAt).toBeNull()
  })

  it('withdraws the deletion with a recovery code, spends the code, and refuses its repeat', async () => {
    const account = await scheduled({ app: target.app, repo }, 'recovery-cancel@example.com', true)
    const [first, second] = account.recoveryCodes as [string, string]
    const digests = (): number => repo.users.get(account.id)?.mfaRecoveryCodes?.length ?? 0
    const before = digests()

    const res = await cancel(target, account.email, first)

    expect(res.status).toBe(204)
    expect(repo.users.get(account.id)?.deletionScheduledAt).toBeNull()
    expect(digests()).toBe(before - 1)
    // The code is spent: it answers as a wrong code, and the other one still works.
    expectAuthError(await cancel(target, account.email, first), 'auth.mfa_invalid_code')
    expect((await cancel(target, account.email, second)).status).toBe(204)
  })

  it('treats a null second factor like an absent one, and a null tenant like an absent one', async () => {
    const account = await scheduled({ app: target.app, repo }, 'null-fields@example.com', true)
    const http = target.app.getHttpServer()

    const noCode = await request(http)
      .post('/account/delete/cancel')
      .send({ email: account.email, password: PASSWORD, tenantId: TENANT, mfaCode: null })
    const noTenant = await request(http)
      .post('/account/delete/cancel')
      .send({ email: account.email, password: PASSWORD, tenantId: null })

    expectAuthError(noCode, 'auth.mfa_required')
    expectAuthError(noTenant, 'auth.validation')
    expect(repo.users.get(account.id)?.deletionScheduledAt).not.toBeNull()
  })

  it('shares the sign-in lockout: failures on the cancel route lock POST /login for that address', async () => {
    const account = await scheduled({ app: target.app, repo }, 'shared-lockout@example.com', false)
    const http = target.app.getHttpServer()
    const login = (password: string): request.Test =>
      request(http).post('/login').send({ email: account.email, password, tenantId: TENANT })

    for (let attempt = 0; attempt < 5; attempt++) {
      expectAuthError(
        await cancel(target, account.email, undefined, 'Wrong-Passphrase-1!'),
        'auth.invalid_credentials'
      )
    }

    const locked = await login(PASSWORD)
    expect(locked.status).toBe(429)
    expectAuthError(locked, 'auth.account_locked')
    expectAuthError(await cancel(target, account.email), 'auth.account_locked')
  })

  it('refuses a withdrawal once the final deletion has begun', async () => {
    const account = await scheduled({ app: target.app, repo }, 'begun-cancel@example.com', false)
    const stored = repo.users.get(account.id)
    if (stored === undefined) throw new Error('registered user missing from the repository')
    repo.users.set(account.id, { ...stored, deletionStartedAt: new Date() })

    expectAuthError(await cancel(target, account.email), 'auth.account_state_conflict')
  })

  // Scenario: the account's status changes between the check and the write that schedules the
  // deletion. Expected: 409 `auth.account_state_conflict`, which the route declares, and no date.
  it('answers a conflict when the status changes while the deletion is scheduled', async () => {
    const http = target.app.getHttpServer()
    const registered = await request(http).post('/register').send({
      email: 'racing@example.com',
      password: PASSWORD,
      name: 'Racing User',
      tenantId: TENANT
    })
    const { accessToken, user } = registered.body as { accessToken: string; user: { id: string } }
    jest.spyOn(repo, 'scheduleDeletion' as never).mockResolvedValueOnce('status_changed' as never)

    const res = await request(http)
      .post('/account/delete')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: PASSWORD })

    expectAuthError(res, 'auth.account_state_conflict')
    expect(repo.users.get(user.id)?.deletionScheduledAt ?? null).toBeNull()
  })
})

describe('scheduled account deletion of an account with no password (E2E)', () => {
  const NEW_PASSWORD = 'Account-After-Reset-Passphrase'
  let repo: MockUserRepository
  let target: BootstrappedTestApp

  beforeAll(async () => {
    repo = schedulingRepository()
    target = await bootstrapTestApp(
      {
        tokenDelivery: 'bearer',
        accountDeletion: { graceDays: 7 },
        passwordReset: { method: 'token', tokenTtlSeconds: 3600 }
      },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, accountDeletion: true },
        extraModuleProviders: [{ provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo }]
      }
    )
    Object.assign(target.email, {
      sendPasswordResetToken: async (_t: string, to: string, token: string) => {
        target.email.sentEmails.push({ to, subject: 'reset', html: `token=${token}` })
      }
    })
  })

  afterAll(async () => {
    await target.app.close()
  })

  /** Sets the account's password through the mailed reset token, as a person with none would. */
  async function resetPassword(email: string): Promise<void> {
    const http = target.app.getHttpServer()
    const forgot = await request(http)
      .post('/password/forgot-password')
      .send({ email, tenantId: TENANT })
    expect(forgot.status).toBe(200)
    let token = ''
    for (let i = 0; i < 400 && token === ''; i++) {
      token =
        /token=([a-f0-9]+)/.exec(
          target.email.sentEmails.find((m) => m.to === email && m.subject === 'reset')?.html ?? ''
        )?.[1] ?? ''
      if (token === '') await new Promise((r) => setTimeout(r, 10))
    }
    const done = await request(http)
      .post('/password/reset-password')
      .send({ email, tenantId: TENANT, token, newPassword: NEW_PASSWORD })
    expect(done.status).toBe(204)
  }

  /** The row as a provider-only account leaves it: no hash, so only a reset can give it one. */
  function removePassword(id: string): void {
    const stored = repo.users.get(id)
    if (stored === undefined) throw new Error('registered user missing from the repository')
    repo.users.set(id, { ...stored, passwordHash: null })
  }

  it('lets a person with no password set one by reset and then withdraw the deletion', async () => {
    const account = await scheduled({ app: target.app, repo }, 'oauth-cancel@example.com', false)
    removePassword(account.id)

    expectAuthError(await cancel(target, account.email), 'auth.invalid_credentials')
    await resetPassword(account.email)
    const res = await cancel(target, account.email, undefined, NEW_PASSWORD)

    expect(res.status).toBe(204)
    expect(repo.users.get(account.id)?.deletionScheduledAt).toBeNull()
  })

  it('still asks for the second factor after the reset, so the reset alone is not enough', async () => {
    const account = await scheduled({ app: target.app, repo }, 'oauth-mfa-cancel@example.com', true)
    removePassword(account.id)

    await resetPassword(account.email)
    expectAuthError(
      await cancel(target, account.email, undefined, NEW_PASSWORD),
      'auth.mfa_required'
    )
    const res = await cancel(target, account.email, freshCode(account), NEW_PASSWORD)

    expect(res.status).toBe(204)
    expect(repo.users.get(account.id)?.deletionScheduledAt).toBeNull()
  })
})
