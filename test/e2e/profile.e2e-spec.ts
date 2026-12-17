/**
 * @fileoverview Renaming an account over HTTP: what the caller gets back, what the store and the
 * hook see, and what the route refuses.
 *
 * The unit specs prove the service's steps with a mocked repository; these prove the route is
 * reachable, guarded and validated as mounted.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BYMAX_AUTH_HOOKS, BYMAX_AUTH_USER_REPOSITORY } from '../../src/server/bymax-auth.constants'
import type { IAuthHooks } from '../../src/server/interfaces/auth-hooks.interface'
import type { UpdateProfileParams } from '../../src/server/interfaces/user-repository.interface'
import type { BootstrappedTestApp, MockUserRepository } from './setup'
import { bootstrapTestApp, createMockUserRepository, expectAuthError } from './setup'

const PASSWORD = 'Profile-Rename-Passphrase'
const TENANT = 'tenant-1'

interface Account {
  id: string
  accessToken: string
}

/** An in-memory repository that implements `updateProfile`, recording each write it is given. */
function renamingRepository(): MockUserRepository & { writes: UpdateProfileParams[] } {
  const repo = createMockUserRepository()
  const writes: UpdateProfileParams[] = []
  return Object.assign(repo, {
    writes,
    async updateProfile(params: UpdateProfileParams): Promise<void> {
      writes.push(params)
      const user = repo.users.get(params.id)
      if (user?.tenantId !== params.tenantId) return
      repo.users.set(params.id, { ...user, name: params.name })
    }
  })
}

async function boot(
  repo: object,
  hooks?: IAuthHooks,
  rateLimit?: { enabled: true; clientIpSource: 'peer' }
): Promise<BootstrappedTestApp> {
  return bootstrapTestApp(rateLimit === undefined ? {} : { rateLimit }, {
    controllers: { auth: true, profile: true },
    extraModuleProviders: [
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
      ...(hooks === undefined ? [] : [{ provide: BYMAX_AUTH_HOOKS, useValue: hooks }])
    ]
  })
}

async function signUp(app: INestApplication): Promise<Account> {
  const res = await request(app.getHttpServer())
    .post('/register')
    .send({ email: 'rename@example.com', password: PASSWORD, name: 'First Name', tenantId: TENANT })
  expect(res.status).toBe(201)
  const body = res.body as { accessToken: string; user: { id: string } }
  return { id: body.user.id, accessToken: body.accessToken }
}

function rename(app: INestApplication, account: Account, body: object): request.Test {
  return request(app.getHttpServer())
    .patch('/me')
    .set('Authorization', `Bearer ${account.accessToken}`)
    .send(body)
}

describe('profile (E2E)', () => {
  let repo: ReturnType<typeof renamingRepository>
  let hook: jest.Mock
  let target: BootstrappedTestApp
  let account: Account

  beforeEach(async () => {
    repo = renamingRepository()
    hook = jest.fn()
    target = await boot(repo, { afterProfileUpdated: hook })
    account = await signUp(target.app)
  })

  afterEach(async () => {
    await target.app.close()
  })

  it('stores the name, answers the updated account and tells the hook the previous name', async () => {
    const res = await rename(target.app, account, { name: 'Second Name' })
    await new Promise((resolve) => setImmediate(resolve))

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ id: account.id, name: 'Second Name' })
    expect(res.body).not.toHaveProperty('passwordHash')
    expect(repo.users.get(account.id)?.name).toBe('Second Name')
    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook.mock.calls[0]?.[1]).toEqual({ name: 'First Name' })
  })

  it('answers GET /me with the new name afterwards', async () => {
    await rename(target.app, account, { name: 'Second Name' })

    const res = await request(target.app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${account.accessToken}`)

    expect(res.body).toMatchObject({ name: 'Second Name' })
  })

  it('succeeds without a write or a hook when the name is the current one', async () => {
    const res = await rename(target.app, account, { name: 'First Name' })
    await new Promise((resolve) => setImmediate(resolve))

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ name: 'First Name' })
    expect(repo.writes).toEqual([])
    expect(hook).not.toHaveBeenCalled()
  })

  it.each([
    ['a one-character name', { name: 'J' }],
    ['a name over 128 characters', { name: 'a'.repeat(129) }],
    ['a missing name', {}],
    ['a field the route does not know', { name: 'Second Name', role: 'admin' }]
  ])('refuses %s with auth.validation and writes nothing', async (_label, body) => {
    expectAuthError(await rename(target.app, account, body), 'auth.validation')
    expect(repo.writes).toEqual([])
  })

  it('refuses a request without a token', async () => {
    const res = await request(target.app.getHttpServer()).patch('/me').send({ name: 'Second Name' })

    expectAuthError(res, 'auth.token_invalid')
    expect(repo.writes).toEqual([])
  })
})

describe('profile (E2E) — not mounted', () => {
  it('answers 404 when controllers.profile is off', async () => {
    const target = await bootstrapTestApp(
      {},
      { controllers: { auth: true }, extraModuleProviders: [] }
    )
    try {
      const account = await signUp(target.app)

      const res = await rename(target.app, account, { name: 'Second Name' })

      expect(res.status).toBe(404)
    } finally {
      await target.app.close()
    }
  })
})

describe('profile (E2E) — rate limit', () => {
  // The per-IP limiter is off unless the host turns it on, so this boots with it on.
  it('answers 429 once the profileUpdate budget of 10 a minute is spent', async () => {
    const target = await boot(renamingRepository(), undefined, {
      enabled: true,
      clientIpSource: 'peer'
    })
    try {
      const account = await signUp(target.app)
      const statuses: number[] = []
      for (let i = 0; i < 10; i += 1) {
        statuses.push((await rename(target.app, account, { name: `Name ${i}` })).status)
      }

      const refused = await rename(target.app, account, { name: 'One More' })

      expect(statuses).toEqual(Array<number>(10).fill(200))
      expectAuthError(refused, 'auth.too_many_requests')
    } finally {
      await target.app.close()
    }
  })
})
