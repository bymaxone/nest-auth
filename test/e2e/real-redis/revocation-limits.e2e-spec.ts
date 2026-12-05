/**
 * @fileoverview A revocation a REAL Redis accepts some writes of and refuses others, over its memory
 * limit or by ACL.
 *
 * With `maxmemory` reached and `noeviction`, the server refuses a command that adds data and runs one
 * that frees it, so a revocation can delete a session and be refused the entry that ends its access
 * tokens. A key ACL refuses one key family whatever the command does. The server is this file's own:
 * the memory limit is not separated by key namespace.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

import Redis from 'ioredis'
import request from 'supertest'

import { BYMAX_AUTH_REDIS_CLIENT } from '../../../src/server/bymax-auth.constants'
import { resolveOptions } from '../../../src/server/config/resolved-options'
import type {
  AuthMembership,
  IMembershipRepository
} from '../../../src/server/interfaces/membership-repository.interface'
import type {
  AuthWorkspace,
  IWorkspaceRepository
} from '../../../src/server/interfaces/workspace-repository.interface'
import { AuthRedisService } from '../../../src/server/redis/auth-redis.service'
import { AuthService } from '../../../src/server/services/auth.service'
import { PasswordService } from '../../../src/server/services/password.service'
import { PlatformAuthService } from '../../../src/server/services/platform-auth.service'
import { WorkspaceAccessService } from '../../../src/server/services/workspace-access.service'
import { JWT_SECRET, bootstrapTestApp, type BootstrappedTestApp } from '../setup'
import { FAMILIES } from './key-families'
import { startRedisContainer, type StartedRedis } from './redis-container'

const PASSWORD = 'OomRevoke123!-xyz'
const TENANT = 'tenant-1'
const ACL_USER = 'refused-revoke'
const ACL_PASSWORD = 'refused-revoke-secret'

interface Tokens {
  accessToken: string
  refreshToken: string
}

describe('a revocation the store only partly accepts (real Redis)', () => {
  let store: StartedRedis
  let admin: Redis
  let client: Redis
  let boot: BootstrappedTestApp
  let sequence = 0

  beforeAll(async () => {
    store = await startRedisContainer()
    admin = new Redis(store.url)
  })

  afterAll(async () => {
    admin?.disconnect()
    await store?.container.stop()
  })

  beforeEach(async () => {
    await admin.call(
      'ACL',
      'SETUSER',
      ACL_USER,
      'reset',
      'on',
      `>${ACL_PASSWORD}`,
      '~*',
      '&*',
      '+@all'
    )
    client = new Redis(store.url, { username: ACL_USER, password: ACL_PASSWORD })
    boot = await bootstrapTestApp(
      { platform: { enabled: true }, sessions: { enabled: true, defaultMaxSessions: 2 } },
      {
        controllers: { auth: true, platform: true, passwordReset: true },
        mutateBuilder: (builder) =>
          builder.overrideProvider(BYMAX_AUTH_REDIS_CLIENT).useValue(client)
      }
    )
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await admin.config('SET', 'maxmemory', '0')
    await boot?.app.close()
    client?.disconnect()
  })

  const server = (): ReturnType<BootstrappedTestApp['app']['getHttpServer']> =>
    boot.app.getHttpServer()

  const fillMemory = async (): Promise<void> => {
    await admin.config('SET', 'maxmemory', '1')
    // The row proves nothing unless the server is refusing writes that add data.
    await expect(admin.set('oom-probe', '1')).rejects.toThrow(/^OOM /)
  }

  const freeMemory = async (): Promise<void> => {
    await admin.config('SET', 'maxmemory', '0')
  }

  /** Takes the application's write access to the named key families away. */
  async function refuseWrites(...families: string[]): Promise<void> {
    const namespace = boot.options.redisNamespace as string
    const keys = FAMILIES.map(
      (family) => `${families.includes(family) ? '%R' : ''}~${namespace}:${family}:*`
    )
    await admin.call('ACL', 'SETUSER', ACL_USER, 'resetkeys', ...keys)
  }

  const revokeAll = (userId: string): Promise<void> =>
    boot.app.get(AuthService).revokeAllSessions({ userId, tenantId: TENANT })

  async function register(): Promise<Tokens & { userId: string; email: string }> {
    sequence += 1
    const email = `oom-${sequence}@example.com`
    const res = await request(server())
      .post('/register')
      .send({ email, password: PASSWORD, name: 'Oom', tenantId: TENANT })
    expect(res.status).toBe(201)
    const body = res.body as Tokens & { user: { id: string } }
    return { ...body, userId: body.user.id, email }
  }

  async function login(email: string): Promise<Tokens> {
    const res = await request(server())
      .post('/login')
      .send({ email, password: PASSWORD, tenantId: TENANT })
    expect(res.status).toBe(200)
    return res.body as Tokens
  }

  async function platformLogin(): Promise<Tokens> {
    const passwordHash = await boot.app.get(PasswordService).hash(PASSWORD)
    boot.platformRepo.seed({
      id: 'platform-admin-oom',
      email: 'oom-admin@example.com',
      name: 'Oom Admin',
      passwordHash,
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null
    })
    const res = await request(server())
      .post('/platform/login')
      .send({ email: 'oom-admin@example.com', password: PASSWORD })
    expect(res.status).toBe(200)
    return res.body as Tokens
  }

  /** Presents one refresh token twice inside its grace window: two live sessions of one sign-in. */
  async function siblings(path: string, first: Tokens): Promise<[Tokens, Tokens]> {
    const rotate = async (): Promise<Tokens> => {
      const res = await request(server()).post(path).send({ refreshToken: first.refreshToken })
      expect(res.status).toBe(200)
      return res.body as Tokens
    }
    return [await rotate(), await rotate()]
  }

  async function refreshStatus(path: string, tokens: Tokens): Promise<number> {
    const res = await request(server()).post(path).send({ refreshToken: tokens.refreshToken })
    return res.status
  }

  async function statusOf(path: string, tokens: Tokens): Promise<number> {
    const res = await request(server())
      .get(path)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
    return res.status
  }

  // Scenario: a logout while the store is out of memory. Expected: it succeeds and ends both sessions
  // of the sign-in, access tokens included. Why: the removal frees memory and is applied, so a
  // refused entry leaves access tokens accepted for a session that is gone.
  it.each([
    ['/logout', '/refresh', '/me'],
    ['/platform/logout', '/platform/refresh', '/platform/me']
  ] as const)('%s ends the whole sign-in', async (path, refresh, me) => {
    const first = path === '/logout' ? await register() : await platformLogin()
    const [mine, sibling] = await siblings(refresh, first)

    await fillMemory()
    const res = await request(server())
      .post(path)
      .set('Authorization', `Bearer ${mine.accessToken}`)
      .send({ refreshToken: mine.refreshToken })
    await freeMemory()

    expect(res.status).toBe(204)
    expect(await statusOf(me, mine)).toBe(401)
    expect(await statusOf(me, sibling)).toBe(401)
    expect(await refreshStatus(refresh, mine)).toBe(401)
    expect(await refreshStatus(refresh, sibling)).toBe(401)
  })

  // Scenario: the server runs out of memory between the session a login creates and the eviction the
  // limit then makes. Expected: the evicted sign-in is ended, access tokens included. Why: the login
  // succeeds and nothing repeats an eviction.
  it('ends an evicted sign-in, access tokens included', async () => {
    const account = await register()
    const [one, two] = await siblings('/refresh', account)
    const redis = boot.app.get(AuthRedisService)
    const read = redis.readSessionOwner.bind(redis)
    const evicting = jest.spyOn(redis, 'readSessionOwner').mockImplementationOnce(async (key) => {
      await fillMemory()
      return read(key)
    })

    const kept = await login(account.email)
    await freeMemory()

    expect(evicting).toHaveBeenCalled()
    expect(await refreshStatus('/refresh', one)).toBe(401)
    expect(await refreshStatus('/refresh', two)).toBe(401)
    expect(await statusOf('/me', one)).toBe(401)
    expect(await statusOf('/me', two)).toBe(401)
    expect(await statusOf('/me', kept)).toBe(200)
  })

  // Scenario: every session of an account is revoked while the store is out of memory. Expected: the
  // call succeeds and the access tokens are refused. Why: the sessions are deleted and the epoch that
  // ends the access tokens is a write that adds data.
  it('ends every session of an account, access tokens included', async () => {
    const account = await register()

    await fillMemory()
    await expect(revokeAll(account.userId)).resolves.toBeUndefined()
    await freeMemory()

    expect(await statusOf('/me', account)).toBe(401)
    expect(await refreshStatus('/refresh', account)).toBe(401)
  })

  // Scenario: a member is removed while the store is out of memory, with the membership already
  // cached; the counter is absent on the first removal and alive on a later one. Expected: the
  // removal's invalidation succeeds and the next read asks the repository, which answers that the
  // member is gone. Why: the version bump is a write that adds data, and a refused bump leaves the
  // cached role in place until its lifetime.
  it.each([
    ['an absent counter', false],
    ['a live counter', true]
  ] as const)("ends a removed member's cached access with %s", async (_name, counterAlive) => {
    const ref = { tenantId: TENANT, workspaceId: 'w-oom', userId: 'u-oom' }
    let membership: AuthMembership | null = {
      ...ref,
      role: 'editor',
      status: 'active',
      invitedByUserId: null,
      createdAt: new Date(0),
      updatedAt: new Date(0)
    }
    const workspace: AuthWorkspace = {
      id: ref.workspaceId,
      tenantId: TENANT,
      name: 'W',
      status: 'active',
      createdAt: new Date(0),
      deletionScheduledAt: null
    }
    const options = resolveOptions({
      redisNamespace: boot.options.redisNamespace as string,
      jwt: { secret: JWT_SECRET },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { clientIpSource: 'peer' },
      workspaces: {
        enabled: true,
        roles: { hierarchy: { owner: ['editor'], editor: [] }, ownerRole: 'owner' }
      }
    })
    const workspaces: Partial<IWorkspaceRepository> = { findById: async () => workspace }
    const memberships: Partial<IMembershipRepository> = { find: async () => membership }
    const service = new WorkspaceAccessService(
      new AuthRedisService(client, options),
      workspaces as IWorkspaceRepository,
      memberships as IMembershipRepository,
      options
    )
    if (counterAlive) await service.invalidateMembership(ref)
    await expect(service.resolveMembership(ref)).resolves.toEqual({ ...ref, role: 'editor' })
    membership = null

    await fillMemory()
    await expect(service.invalidateMembership(ref)).resolves.toBeUndefined()
    await freeMemory()

    await expect(service.resolveMembership(ref)).resolves.toBeNull()
  })

  // Scenario: the limit pushes a session out while the store refuses its access entry. Expected: the
  // login succeeds, neither session of the evicted sign-in refreshes, and their access tokens are
  // accepted. Why: the server cannot be made to write a key the application's user may not write.
  it('cannot end the access tokens of an eviction whose entry the ACL refuses', async () => {
    const account = await register()
    const [one, two] = await siblings('/refresh', account)

    await refuseWrites('rvs')
    await login(account.email)

    expect(await refreshStatus('/refresh', one)).toBe(401)
    expect(await refreshStatus('/refresh', two)).toBe(401)
    expect(await statusOf('/me', one)).toBe(200)
    expect(await statusOf('/me', two)).toBe(200)
  })

  // Scenario: the limit pushes a session out while the store refuses its family. Expected: the login
  // succeeds, the chosen session does not refresh, its sibling does, and the access tokens are
  // refused. Why: only the family names the sibling, and the server refuses that key, not the entry.
  it('cannot reach the sibling of an eviction whose family the ACL refuses', async () => {
    const account = await register()
    const [one, two] = await siblings('/refresh', account)

    // A login writes the family of its new session, so the refusal starts with the eviction.
    const redis = boot.app.get(AuthRedisService)
    const read = redis.readSessionOwner.bind(redis)
    jest.spyOn(redis, 'readSessionOwner').mockImplementationOnce(async (key) => {
      await refuseWrites('fam')
      return read(key)
    })
    await login(account.email)

    expect(await statusOf('/me', one)).toBe(401)
    expect(await statusOf('/me', two)).toBe(401)
    await refuseWrites()
    const statuses = [await refreshStatus('/refresh', one), await refreshStatus('/refresh', two)]
    expect(statuses.sort()).toEqual([200, 401])
  })

  // Scenario: every session of an account is revoked while the store refuses the session index.
  // Expected: the call fails, the sessions still refresh, and the access tokens issued before it are
  // refused. Why: the epoch is a key of its own, so a refused sweep must not leave it unwritten.
  it('ends the access tokens when the session sweep is refused', async () => {
    const account = await register()

    await refuseWrites('sess')
    await expect(revokeAll(account.userId)).rejects.toThrow()
    await refuseWrites()

    expect(await statusOf('/me', account)).toBe(401)
    expect(await refreshStatus('/refresh', account)).toBe(200)
  })

  // Scenario: every session of an account is revoked while the store refuses the epoch. Expected: the
  // call fails, refresh is refused, and the access tokens are accepted. Why: the server cannot be made
  // to write a key the application's user may not write.
  it('cannot end the access tokens when the ACL refuses the epoch', async () => {
    const account = await register()

    await refuseWrites('ep')
    await expect(revokeAll(account.userId)).rejects.toThrow()
    await refuseWrites()

    expect(await statusOf('/me', account)).toBe(200)
    expect(await refreshStatus('/refresh', account)).toBe(401)
  })

  // Scenario: a password change ends the other devices while the store refuses the epoch. Expected:
  // the change fails, the other device's refresh answers 401 and the caller's session still works.
  // Why: a store that never accepts the epoch must not leave a stolen refresh token alive.
  it('ends the other devices of a password change when the ACL refuses the epoch', async () => {
    const caller = await register()
    const other = await login(caller.email)

    await refuseWrites('ep')
    const changed = await request(server())
      .post('/password/change')
      .set('Authorization', `Bearer ${caller.accessToken}`)
      .send({
        currentPassword: PASSWORD,
        newPassword: `${PASSWORD}-new`,
        refreshToken: caller.refreshToken
      })
    await refuseWrites()

    expect(changed.status).toBeGreaterThanOrEqual(500)
    expect(await refreshStatus('/refresh', other)).toBe(401)
    expect(await refreshStatus('/refresh', caller)).toBe(200)
  })

  /** Two sessions of one sign-in, and the logout of the first. */
  async function signedInTwice() {
    const [mine, sibling] = await siblings('/refresh', await register())
    const out = async (): Promise<number> => {
      const res = await request(server())
        .post('/logout')
        .set('Authorization', `Bearer ${mine.accessToken}`)
        .send({ refreshToken: mine.refreshToken })
      return res.status
    }
    return { mine, sibling, out }
  }

  // Scenario: a logout the store refuses the family. Expected: it fails, the access token is refused
  // and the presented token still refreshes. Why: the server cannot be made to write a key the user
  // may not write, and the entry is a key of its own.
  it('cannot end the sign-in of a logout whose family the ACL refuses', async () => {
    const { mine, out } = await signedInTwice()

    await refuseWrites('fam')
    expect(await out()).toBeGreaterThanOrEqual(500)
    expect(await statusOf('/me', mine)).toBe(401)
    await refuseWrites()

    expect(await refreshStatus('/refresh', mine)).toBe(200)
  })

  // Scenario: the refresh token is rotated after that refused logout. Expected: while the family is
  // refused the rotation fails; once allowed it succeeds and its access token is refused. Why: the
  // entry names the sign-in, so it covers the tokens a rotation mints.
  it('refuses the access token a rotation mints after a logout refused the family', async () => {
    const { mine, out } = await signedInTwice()
    const rotate = (): request.Test =>
      request(server()).post('/refresh').send({ refreshToken: mine.refreshToken })

    await refuseWrites('fam')
    expect(await out()).toBeGreaterThanOrEqual(500)
    const refused = await rotate()
    await refuseWrites()
    const rotated = await rotate()

    expect(refused.status).toBeGreaterThanOrEqual(500)
    expect(rotated.status).toBe(200)
    expect(await statusOf('/me', rotated.body as Tokens)).toBe(401)
  })

  /** Drops the access entry and the retry marker of that logout, as their lifetimes ending would. */
  async function expireLogout(tokens: Tokens): Promise<void> {
    const payload = Buffer.from(tokens.accessToken.split('.')[1] ?? '', 'base64url').toString()
    const { sid } = JSON.parse(payload) as { sid: string }
    const marker = createHash('sha256').update(tokens.refreshToken).digest('hex')
    const namespace = boot.options.redisNamespace as string
    expect(await admin.del(`${namespace}:rvs:${sid}`, `${namespace}:lp:${marker}`)).toBe(2)
  }

  const logout = (plane: '' | '/platform', tokens: Tokens): request.Test =>
    request(server())
      .post(`${plane}/logout`)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ refreshToken: tokens.refreshToken })

  const consumedKey = (tokens: Tokens): string => {
    const hash = createHash('sha256').update(tokens.refreshToken).digest('hex')
    return `${boot.options.redisNamespace as string}:cf:${hash}`
  }

  const rotation = async (tokens: Tokens): Promise<Tokens> => {
    const res = await request(server()).post('/refresh').send({ refreshToken: tokens.refreshToken })
    expect(res.status).toBe(200)
    return res.body as Tokens
  }

  // Scenario: the client rotates after that refused logout, and the entry and the marker then expire.
  // Expected: the rotated sign-in mints accepted access tokens until a repeat, with the exchanged
  // token, ends it. Why: the consumed-token marker still names the sign-in.
  it('ends a rotated sign-in on a repeat with the exchanged token', async () => {
    const { mine, out } = await signedInTwice()
    await refuseWrites('fam')
    expect(await out()).toBeGreaterThanOrEqual(500)
    await refuseWrites()
    const rotated = await rotation(mine)

    await expireLogout(mine)
    const minted = await rotation(rotated)
    expect(await statusOf('/me', minted)).toBe(200)
    expect(await out()).toBe(204)

    expect(await statusOf('/me', minted)).toBe(401)
    expect(await refreshStatus('/refresh', minted)).toBe(401)
  })

  // Scenario: the same, with the consumed-token marker expired too. Expected: the documented limit:
  // the repeat answers success and ends nothing, and a logout with the current token ends it. Why:
  // nothing traces the exchanged token to its sign-in any more.
  it('ends nothing on a repeat with a token whose trace has expired', async () => {
    const { mine, out } = await signedInTwice()
    await refuseWrites('fam')
    expect(await out()).toBeGreaterThanOrEqual(500)
    await refuseWrites()
    const minted = await rotation(mine)

    await expireLogout(mine)
    expect(await admin.del(consumedKey(mine))).toBe(1)
    expect(await out()).toBe(204)
    expect(await statusOf('/me', minted)).toBe(200)

    expect((await logout('', minted)).status).toBe(204)
    expect(await statusOf('/me', minted)).toBe(401)
    expect(await refreshStatus('/refresh', minted)).toBe(401)
  })

  /** Rewrites the stored session as a release without families wrote it. */
  async function forgetFamily(tokens: Tokens, live = 'rt'): Promise<void> {
    const hash = createHash('sha256').update(tokens.refreshToken).digest('hex')
    const key = `${boot.options.redisNamespace as string}:${live}:${hash}`
    const stored = JSON.parse((await admin.get(key)) ?? '') as Record<string, unknown>
    delete stored['familyId']
    delete stored['familyCreatedAt']
    await admin.set(key, JSON.stringify(stored), 'KEEPTTL')
  }

  // Scenario: a session with no family id is exchanged, and the client signs out with the exchanged
  // token. Expected: the documented limit: success, and the successor still refreshes; a logout with
  // the current token ends it. Why: rotation keeps such a session without a family, so it plants no
  // consumed-token marker.
  it('ends nothing for an exchanged token of a session with no family', async () => {
    const mine = await register()
    await forgetFamily(mine)
    const successor = await rotation(mine)
    expect(await admin.exists(consumedKey(mine))).toBe(0)

    expect((await logout('', mine)).status).toBe(204)
    const next = await rotation(successor)

    expect((await logout('', next)).status).toBe(204)
    expect(await refreshStatus('/refresh', next)).toBe(401)
  })

  // Scenario: every session of the account is revoked while one of them has no family id.
  // Expected: its successor is refused, although the revocation holds none of its tokens.
  // Why: this is the remedy for the limit above, and it reads the account's session index.
  it.each(['', '/platform'] as const)(
    '%s revocation of every session ends a session with no family',
    async (plane) => {
      const account = plane === '' ? await register() : undefined
      const first = account ?? (await platformLogin())
      await forgetFamily(first, plane === '' ? 'rt' : 'prt')
      const res = await request(server())
        .post(`${plane}/refresh`)
        .send({ refreshToken: first.refreshToken })
      expect(res.status).toBe(200)

      await (account === undefined
        ? boot.app.get(PlatformAuthService).revokeAllPlatformSessions('platform-admin-oom')
        : revokeAll(account.userId))

      expect(await refreshStatus(`${plane}/refresh`, res.body as Tokens)).toBe(401)
    }
  )

  // Scenario: a client signs out with a refresh token it has already exchanged. Expected: the
  // successor is refused. Why: the logout is of the sign-in, not of one token of it.
  it.each(['', '/platform'] as const)(
    '%s/logout with an exchanged token ends the sign-in',
    async (plane) => {
      const first = plane === '' ? await register() : await platformLogin()
      const [mine] = await siblings(`${plane}/refresh`, first)
      const exchanged = await request(server())
        .post(`${plane}/refresh`)
        .send({ refreshToken: mine.refreshToken })
      const successor = exchanged.body as Tokens

      expect((await logout(plane, mine)).status).toBe(204)

      expect(await statusOf(`${plane}/me`, successor)).toBe(401)
      expect(await refreshStatus(`${plane}/refresh`, successor)).toBe(401)
    }
  )

  /** Leaves the library's user with no access at all to `lost`, reads included. */
  async function loseAccess(lost: string): Promise<void> {
    const namespace = boot.options.redisNamespace as string
    const keys = FAMILIES.filter((family) => family !== lost).map(
      (family) => `~${namespace}:${family}:*`
    )
    await admin.call('ACL', 'SETUSER', ACL_USER, 'resetkeys', ...keys)
  }

  // Scenario: a logout with an exchanged token while the ACL names no family key, reads included.
  // Expected: it fails, the access tokens of the sign-in are refused, and a repeat ends it once
  // the access is back. Why: the entry needs only the family id, which the consumed marker holds.
  it.each([
    ['', 'fam'],
    ['/platform', 'pfam']
  ] as const)(
    '%s/logout with an exchanged token and an unreadable family ends access',
    async (plane, family) => {
      const first = plane === '' ? await register() : await platformLogin()
      const [mine] = await siblings(`${plane}/refresh`, first)
      const exchanged = await request(server())
        .post(`${plane}/refresh`)
        .send({ refreshToken: mine.refreshToken })
      const successor = exchanged.body as Tokens

      await loseAccess(family)
      expect((await logout(plane, mine)).status).toBeGreaterThanOrEqual(500)
      expect(await statusOf(`${plane}/me`, mine)).toBe(401)
      expect(await statusOf(`${plane}/me`, successor)).toBe(401)
      await refuseWrites()
      expect((await logout(plane, mine)).status).toBe(204)

      expect(await refreshStatus(`${plane}/refresh`, successor)).toBe(401)
    }
  )

  const jtiOf = (accessToken: string): string => {
    const payload = Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString()
    return (JSON.parse(payload) as { jti: string }).jti
  }

  const blacklisted = (accessToken: string): Promise<number> =>
    admin.exists(`${boot.options.redisNamespace as string}:rv:${jtiOf(accessToken)}`)

  /** A logout refused only its blacklist entry, and the repeat presenting `access`, if any. */
  async function refusedBlacklist(plane: '' | '/platform') {
    const first = plane === '' ? await register() : await platformLogin()
    const [mine] = await siblings(`${plane}/refresh`, first)
    const out = async (access?: string): Promise<number> => {
      const call = request(server()).post(`${plane}/logout`)
      if (access !== undefined) call.set('Authorization', `Bearer ${access}`)
      return (await call.send({ refreshToken: mine.refreshToken })).status
    }
    await refuseWrites('rv')
    expect(await out(mine.accessToken)).toBeGreaterThanOrEqual(500)
    await refuseWrites()
    expect(await blacklisted(mine.accessToken)).toBe(0)
    return { first, mine, out }
  }

  // Scenario: that logout repeated with the same access token, after the session is gone. Expected:
  // the repeat writes the entry. Why: the marker is what still names the sign-in.
  it.each(['', '/platform'] as const)(
    '%s/logout writes the refused blacklist entry on the repeat',
    async (plane) => {
      const { mine, out } = await refusedBlacklist(plane)

      expect(await out(mine.accessToken)).toBe(204)

      expect(await blacklisted(mine.accessToken)).toBe(1)
      expect(await statusOf(`${plane}/me`, mine)).toBe(401)
    }
  )

  // Scenario: that logout repeated with no access token, or another one. Expected: the documented
  // limit: the repeat answers success with no blacklist entry for the first token, which the entry of
  // its sign-in refuses. Why: only the token itself carries its id.
  it.each([
    ['', 'no'],
    ['', 'another'],
    ['/platform', 'no'],
    ['/platform', 'another']
  ] as const)('%s/logout repeated with %s access token', async (plane, presented) => {
    const { first, mine, out } = await refusedBlacklist(plane)
    const other = presented === 'no' ? undefined : first.accessToken

    expect(await out(other)).toBe(204)

    expect(await blacklisted(mine.accessToken)).toBe(0)
    expect(await statusOf(`${plane}/me`, mine)).toBe(401)
  })

  // Scenario: a logout refused both its access entry and the marker, then repeated. Expected: the
  // first removes nothing, and the repeat ends the sign-in, access tokens included. Why: a repeat that answers success while the
  // entry was never written reports a revocation that did not happen.
  it('writes the entry on the repeat of a logout refused the entry and the marker', async () => {
    const { mine, sibling, out } = await signedInTwice()
    const hash = createHash('sha256').update(mine.refreshToken).digest('hex')

    await refuseWrites('rvs', 'lp')
    expect(await out()).toBeGreaterThanOrEqual(500)
    expect(await admin.exists(`${boot.options.redisNamespace as string}:rt:${hash}`)).toBe(1)
    expect(await statusOf('/me', sibling)).toBe(200)
    await refuseWrites()
    expect(await out()).toBe(204)

    expect(await statusOf('/me', sibling)).toBe(401)
    expect(await refreshStatus('/refresh', sibling)).toBe(401)
  })
})
