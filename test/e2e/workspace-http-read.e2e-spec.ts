/**
 * End-to-end workspace read routes: the caller's own memberships, one workspace's access, the
 * switch, and the member list.
 *
 * The specs drive the real HTTP stack over in-memory repositories that page by a positional cursor.
 * What they pin is who can learn what: a list answers only data the caller already belongs to, a
 * workspace the caller is not in answers exactly as one that does not exist, and a cursor says
 * where a page starts but never which workspace or whose memberships are read.
 *
 * @layer Test
 */

import { createHmac } from 'node:crypto'

import { Controller, Get, UseGuards } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { JwtAuthGuard } from '../../src/server/guards/jwt-auth.guard'
import { MfaRequiredGuard } from '../../src/server/guards/mfa-required.guard'
import { UserStatusGuard } from '../../src/server/guards/user-status.guard'
import type { SafeAuthUser } from '../../src/server/interfaces/user-repository.interface'
import type { HookContext } from '../../src/server/interfaces/auth-hooks.interface'
import { WorkspaceAccessService } from '../../src/server/services/workspace-access.service'
import { WorkspaceService } from '../../src/server/services/workspace.service'
import { WORKSPACE_CURSOR_MAX_LENGTH } from '../../src/server/utils/workspace-cursor'
import { bootstrapTestApp, expectAuthError, type BootstrappedTestApp } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

const CONTEXT: HookContext = {
  plane: 'dashboard',
  tenantId: 'tenant-1',
  ip: '203.0.113.7',
  userAgent: 'jest',
  sanitizedHeaders: {}
}

interface Account {
  id: string
  user: SafeAuthUser
  authorization: string
}

/** An account that signed in through the second factor, with both of its tokens. */
interface MfaAccount extends Account {
  accessToken: string
  refreshToken: string
}

/** A host route behind `JwtAuthGuard` → `UserStatusGuard` → `MfaRequiredGuard`. */
@Controller('host')
class MfaGatedController {
  @Get('mfa-gated')
  @UseGuards(JwtAuthGuard, UserStatusGuard, MfaRequiredGuard)
  gated(): { admitted: true } {
    return { admitted: true }
  }
}

/** TOTP step length in seconds (RFC 6238 default, the one the library uses). */
const STEP_SECONDS = 30

/** Decodes an RFC 4648 base32 string. */
function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const char of input.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0')
  }
  const bytes: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

/** RFC 6238 TOTP (HMAC-SHA-1, 6 digits) for the step containing `time`, in epoch milliseconds. */
function totp(base32Secret: string, time: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 1000 / STEP_SECONDS)))
  const digest = createHmac('sha1', base32Decode(base32Secret)).update(counter).digest()
  const offset = (digest[digest.length - 1] as number) & 0x0f
  const value = digest.readUInt32BE(offset) & 0x7fffffff
  return (value % 1_000_000).toString().padStart(6, '0')
}

/** The `sid` (refresh family) and `jti` claims of an access token, read without verifying it. */
function sessionClaims(accessToken: string): { sid: unknown; jti: unknown } {
  const payload = JSON.parse(
    Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')
  ) as { sid?: unknown; jti?: unknown }
  return { sid: payload.sid, jti: payload.jti }
}

/**
 * The key families that hold a session, its refresh tokens and its second factor. The workspace
 * families and the account status cache are left out: a switch records the active workspace and
 * reads the account's status, and neither is part of the session.
 */
const SESSION_FAMILIES = new Set([
  'rt',
  'rp',
  'sess',
  'sd',
  'rv',
  'rvs',
  'lp',
  'fam',
  'ep',
  'tu',
  'ra',
  'rcu',
  'reauth',
  'mfa',
  'mfa_setup',
  'mfalock'
])

describe('workspace read routes (E2E)', () => {
  let boot: BootstrappedTestApp
  let app: INestApplication
  let repositories: ReturnType<typeof memoryRepositories>
  let sequence = 0

  beforeAll(async () => {
    repositories = memoryRepositories()
    boot = await bootstrapTestApp(
      {
        tokenDelivery: 'bearer',
        workspaces: {
          enabled: true,
          roles: {
            hierarchy: { owner: ['editor', 'viewer'], editor: ['viewer'], viewer: [] },
            ownerRole: 'owner'
          }
        }
      },
      {
        controllers: { auth: true, mfa: true, workspaces: true },
        hostControllers: [MfaGatedController],
        extraModuleProviders: [
          { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
          { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
        ]
      }
    )
    app = boot.app
  })

  afterAll(async () => {
    await app?.close()
  })

  function service(): WorkspaceService {
    return app.get(WorkspaceService, { strict: false })
  }

  /** A registered account with a live access token. */
  async function signUp(): Promise<Account> {
    sequence += 1
    const res = await request(app.getHttpServer())
      .post('/register')
      .send({
        email: `reader${sequence}@example.com`,
        password: 'SuperSecret123!',
        name: `Reader ${sequence}`,
        tenantId: 'tenant-1'
      })
    const body = res.body as { accessToken: string; user: { id: string } }
    return {
      id: body.user.id,
      user: {
        id: body.user.id,
        tenantId: 'tenant-1',
        email: `reader${sequence}@example.com`
      } as SafeAuthUser,
      authorization: `Bearer ${body.accessToken}`
    }
  }

  async function createWorkspace(owner: Account, name: string): Promise<string> {
    return (await service().create(owner.user, { name }, CONTEXT)).id
  }

  async function addMember(workspaceId: string, account: Account, role: string): Promise<void> {
    repositories.seedMember(workspaceId, account.id, role)
    await app
      .get(WorkspaceAccessService, { strict: false })
      .invalidateMembership({ tenantId: 'tenant-1', workspaceId, userId: account.id })
  }

  function get(path: string, account: Account): request.Test {
    return request(app.getHttpServer()).get(path).set('Authorization', account.authorization)
  }

  /** A registered account that enabled TOTP and then signed in through the challenge. */
  async function signUpWithMfa(): Promise<MfaAccount> {
    const account = await signUp()
    const server = app.getHttpServer()
    const setup = await request(server)
      .post('/mfa/setup')
      .set('Authorization', account.authorization)
      .send({ password: 'SuperSecret123!' })
    const secret = setup.body.secret as string
    await request(server)
      .post('/mfa/verify-enable')
      .set('Authorization', account.authorization)
      .send({ code: totp(secret, Date.now()) })
      .expect(204)
    // The challenge code is one step ahead of the one spent enabling MFA, whose replay marker is stored.
    const login = await request(server)
      .post('/login')
      .send({ email: account.user.email, password: 'SuperSecret123!', tenantId: 'tenant-1' })
    const challenge = await request(server)
      .post('/mfa/challenge')
      .send({
        mfaTempToken: login.body.mfaTempToken as string,
        code: totp(secret, Date.now() + STEP_SECONDS * 1000)
      })
      .expect(200)
    const { accessToken, refreshToken } = challenge.body as {
      accessToken: string
      refreshToken: string
    }
    return { ...account, authorization: `Bearer ${accessToken}`, accessToken, refreshToken }
  }

  /** Every key of the session, refresh and MFA families, with its value and whether it expires. */
  async function sessionKeys(): Promise<Record<string, unknown>> {
    const namespace = boot.options.redisNamespace ?? 'auth'
    const snapshot: Record<string, unknown> = {}
    for (const key of (await boot.redis.keys(`${namespace}:*`)).sort()) {
      const family = key.slice(namespace.length + 1).split(':')[0] ?? ''
      if (!SESSION_FAMILIES.has(family)) continue
      snapshot[key] = { value: await valueOf(key), expires: (await boot.redis.pttl(key)) > 0 }
    }
    return snapshot
  }

  /** A key's value, read by its type, with set members sorted. */
  async function valueOf(key: string): Promise<unknown> {
    const type = await boot.redis.type(key)
    if (type === 'string') return [type, await boot.redis.get(key)]
    if (type === 'hash') return [type, await boot.redis.hgetall(key)]
    if (type === 'set') return [type, (await boot.redis.smembers(key)).sort()]
    if (type === 'zset') return [type, await boot.redis.zrange(key, 0, '-1', 'WITHSCORES')]
    if (type === 'list') return [type, await boot.redis.lrange(key, 0, -1)]
    return [type]
  }

  /**
   * Switches `account` to `workspaceId` and returns the response, the session keys before and
   * after, and the switch's own answer status.
   */
  async function switchObserved(
    account: MfaAccount,
    workspaceId: string
  ): Promise<{ res: request.Response; before: unknown; after: unknown }> {
    const before = await sessionKeys()
    const res = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/switch`)
      .set('Authorization', account.authorization)
    const after = await sessionKeys()
    return { res, before, after }
  }

  /**
   * After a switch, the pre-switch refresh token still rotates within the same refresh family,
   * and the pre-switch access token still reaches an MFA-gated route.
   */
  async function expectSessionUntouched(account: MfaAccount): Promise<void> {
    const server = app.getHttpServer()
    const gated = await request(server)
      .get('/host/mfa-gated')
      .set('Authorization', account.authorization)
    expect(gated.status).toBe(200)

    const refreshed = await request(server)
      .post('/refresh')
      .send({ refreshToken: account.refreshToken })
    expect(refreshed.status).toBe(200)
    const rotated = refreshed.body as { accessToken: string; refreshToken: string }
    expect(sessionClaims(rotated.accessToken).sid).toBe(sessionClaims(account.accessToken).sid)
    expect(rotated.refreshToken).not.toBe(account.refreshToken)
  }

  describe('GET /workspaces', () => {
    // Scenario: two accounts each own a workspace. Expected: each sees only their own, with the
    // role. Why: the list is the caller's memberships and nothing else.
    it("lists only the caller's own memberships", async () => {
      const alice = await signUp()
      const bob = await signUp()
      const mine = await createWorkspace(alice, 'Alice Co')
      await createWorkspace(bob, 'Bob Co')

      const res = await get('/workspaces', alice)

      expect(res.status).toBe(200)
      const body = res.body as {
        items: { workspace: { id: string; name: string }; role: string }[]
      }
      expect(body.items.map((item) => [item.workspace.id, item.workspace.name, item.role])).toEqual(
        [[mine, 'Alice Co', 'owner']]
      )
    })

    // Scenario: the list asked for member counts, and the same list without. Expected: the count is on
    // each workspace only when asked, and it counts active members only. Why: one count per row is
    // opt-in, and a suspended member is not a member of the headcount.
    it('adds the member count only when asked, active members only', async () => {
      const alice = await signUp()
      const bob = await signUp()
      const carol = await signUp()
      const id = await createWorkspace(alice, 'Counted')
      await addMember(id, bob, 'viewer')
      repositories.seedMember(id, carol.id, 'viewer', 'suspended')

      const plain = await get('/workspaces', alice)
      const counted = await get('/workspaces?include=memberCount', alice)

      type Body = { items: { workspace: { memberCount?: number | null } }[] }
      expect((plain.body as Body).items[0]?.workspace).not.toHaveProperty('memberCount')
      expect((counted.body as Body).items[0]?.workspace.memberCount).toBe(2)
    })

    // Scenario: an expansion the route does not know. Expected: 400 validation.
    it('refuses an include it does not know', async () => {
      const alice = await signUp()

      expectAuthError(await get('/workspaces?include=members', alice), 'auth.validation')
    })

    // Scenario: a workspace was switched to. Expected: the list names it as the last active one.
    it('names the workspace the caller last switched to', async () => {
      const alice = await signUp()
      const id = await createWorkspace(alice, 'First')

      await request(app.getHttpServer())
        .post(`/workspaces/${id}/switch`)
        .set('Authorization', alice.authorization)
        .expect(204)

      const res = await get('/workspaces', alice)
      expect((res.body as { lastActiveWorkspaceId: string }).lastActiveWorkspaceId).toBe(id)
    })

    // Scenario: three workspaces, a page of two. Expected: two items and a cursor, then the rest
    // and no cursor, with no workspace repeated or skipped.
    it('pages by cursor', async () => {
      const alice = await signUp()
      const ids = [
        await createWorkspace(alice, 'A'),
        await createWorkspace(alice, 'B'),
        await createWorkspace(alice, 'C')
      ]

      const first = await get('/workspaces?limit=2', alice)
      const firstBody = first.body as { items: { workspace: { id: string } }[]; nextCursor: string }
      const second = await get(
        `/workspaces?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`,
        alice
      )
      const secondBody = second.body as { items: { workspace: { id: string } }[]; nextCursor: null }

      const seen = [...firstBody.items, ...secondBody.items].map((item) => item.workspace.id)
      expect(firstBody.items).toHaveLength(2)
      expect(secondBody.nextCursor).toBeNull()
      expect([...seen].sort()).toEqual([...ids].sort())
    })

    // Scenario: no token. Expected: 401 before anything is read.
    it('answers 401 without a token', async () => {
      const res = await request(app.getHttpServer()).get('/workspaces')

      expectAuthError(res, 'auth.token_invalid')
    })
  })

  describe('GET /workspaces/:workspaceId/access', () => {
    it('answers a member with the workspace and their role', async () => {
      const alice = await signUp()
      const bob = await signUp()
      const id = await createWorkspace(alice, 'Acme')
      await addMember(id, bob, 'editor')

      const res = await get(`/workspaces/${id}/access`, bob)

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        role: 'editor',
        workspace: { id, name: 'Acme', status: 'active', memberCount: 2 }
      })
    })

    // Scenario: a workspace an operator suspended, read by its owner, by an editor and by a
    // stranger. Expected: the two members get 403 auth.workspace_suspended on every read, and the
    // stranger the body a missing workspace gets. Why: the state is told to a member only.
    it('tells a member of a suspended workspace and keeps a stranger on the not-found', async () => {
      const alice = await signUp()
      const bob = await signUp()
      const outsider = await signUp()
      const id = await createWorkspace(alice, 'Frozen')
      await addMember(id, bob, 'editor')
      await repositories.workspaces.updateStatus({
        tenantId: 'tenant-1',
        workspaceId: id,
        status: 'suspended',
        expectedStatus: 'active',
        deletionScheduledAt: null
      } as never)

      for (const who of [alice, bob]) {
        expectAuthError(await get(`/workspaces/${id}/access`, who), 'auth.workspace_suspended')
        expectAuthError(await get(`/workspaces/${id}/members`, who), 'auth.workspace_suspended')
      }
      const stranger = await get(`/workspaces/${id}/access`, outsider)
      const missing = await get('/workspaces/does-not-exist/access', outsider)
      expectAuthError(stranger, 'auth.workspace_not_found')
      expect(stranger.body).toEqual(missing.body)
    })

    // Scenario: a workspace the caller is not in, and one that does not exist. Expected: the same
    // status and body. Why: the answer must not reveal which workspaces exist.
    it('answers a non-member exactly as it answers a missing workspace', async () => {
      const alice = await signUp()
      const outsider = await signUp()
      const id = await createWorkspace(alice, 'Private')

      const foreign = await get(`/workspaces/${id}/access`, outsider)
      const missing = await get('/workspaces/does-not-exist/access', outsider)

      expectAuthError(foreign, 'auth.workspace_not_found')
      expect(foreign.status).toBe(missing.status)
      expect(foreign.body).toEqual(missing.body)
    })

    // Scenario: the owner of a workspace pending deletion. Expected: 409, so the client can offer
    // the restore, and nobody else can tell the workspace exists.
    it('answers the owner of a workspace pending deletion with 409', async () => {
      const alice = await signUp()
      const id = await createWorkspace(alice, 'Going')
      await service().scheduleDeletion(
        { tenantId: 'tenant-1', workspaceId: id },
        { userId: alice.id, role: 'owner' },
        CONTEXT
      )

      const res = await get(`/workspaces/${id}/access`, alice)

      expectAuthError(res, 'auth.workspace_pending_deletion')
    })
  })

  describe('POST /workspaces/:workspaceId/switch', () => {
    // Scenario: a member who signed in through the second factor switches to a workspace they
    // belong to. Expected: 204 and no Set-Cookie; every session, refresh and MFA key is unchanged
    // byte for byte, with its expiry; the token the caller holds still names the same session and
    // refresh family; the pre-switch refresh token still rotates in that family; and the token
    // still reaches an MFA-gated route. Why: a switch records a preference, and a session it
    // re-issued or dropped would sign the caller out or strip the second factor it was proven with.
    it('leaves the session, its refresh and its second factor untouched on a switch', async () => {
      const member = await signUpWithMfa()
      const id = await createWorkspace(member, 'Switched To')
      const claimsBefore = sessionClaims(member.accessToken)

      const { res, before, after } = await switchObserved(member, id)

      expect(res.status).toBe(204)
      expect(res.headers['set-cookie']).toBeUndefined()
      expect(Object.keys(before as object).length).toBeGreaterThan(0)
      expect(after).toEqual(before)
      expect(typeof claimsBefore.sid).toBe('string')
      expect(sessionClaims(member.accessToken)).toEqual(claimsBefore)
      await expectSessionUntouched(member)
    })

    // Scenario: the same account asks to switch to a workspace it is not a member of. Expected: the
    // refusal a missing workspace gets, and otherwise exactly what a granted switch leaves: no
    // Set-Cookie, the session keys unchanged, the refresh family rotating and the MFA-gated route
    // admitting the token. Why: a refusal must not cost the caller the session they hold.
    it('leaves the session, its refresh and its second factor untouched on a refused switch', async () => {
      const owner = await signUp()
      const outsider = await signUpWithMfa()
      const id = await createWorkspace(owner, 'Not Theirs')
      const claimsBefore = sessionClaims(outsider.accessToken)

      const { res, before, after } = await switchObserved(outsider, id)

      expectAuthError(res, 'auth.workspace_not_found')
      expect(res.headers['set-cookie']).toBeUndefined()
      expect(Object.keys(before as object).length).toBeGreaterThan(0)
      expect(after).toEqual(before)
      expect(typeof claimsBefore.sid).toBe('string')
      expect(sessionClaims(outsider.accessToken)).toEqual(claimsBefore)
      await expectSessionUntouched(outsider)
    })

    it('answers a non-member as a missing workspace and records nothing', async () => {
      const alice = await signUp()
      const outsider = await signUp()
      const id = await createWorkspace(alice, 'Private')

      const res = await request(app.getHttpServer())
        .post(`/workspaces/${id}/switch`)
        .set('Authorization', outsider.authorization)

      expectAuthError(res, 'auth.workspace_not_found')
      const list = await get('/workspaces', outsider)
      expect(
        (list.body as { lastActiveWorkspaceId: string | null }).lastActiveWorkspaceId
      ).toBeNull()
    })
  })

  describe('GET /workspaces/:workspaceId/members', () => {
    it('lists every member to a viewer, with role and status', async () => {
      const alice = await signUp()
      const bob = await signUp()
      const id = await createWorkspace(alice, 'Team')
      await addMember(id, bob, 'viewer')

      const res = await get(`/workspaces/${id}/members`, bob)

      expect(res.status).toBe(200)
      const members = (res.body as { items: { userId: string; role: string; status: string }[] })
        .items
      expect(members.map((m) => [m.userId, m.role, m.status]).sort()).toEqual(
        [
          [alice.id, 'owner', 'active'],
          [bob.id, 'viewer', 'active']
        ].sort()
      )
    })

    // Scenario: a viewer and the owner read the same list. Expected: the viewer sees the names and
    // only their own address, the owner sees every address. Why: an address is shown to the member
    // themself and to whoever manages members, and to no one else.
    it('shows a name to every reader and an address only to its owner and to managers', async () => {
      const alice = await signUp()
      const bob = await signUp()
      const id = await createWorkspace(alice, 'Names')
      await addMember(id, bob, 'viewer')
      type Row = { userId: string; name: string; email: string | null }
      const rows = async (account: Account): Promise<Row[]> =>
        ((await get(`/workspaces/${id}/members`, account)).body as { items: Row[] }).items

      const asViewer = await rows(bob)
      const asOwner = await rows(alice)

      expect(asViewer.map((row) => [row.userId, row.email]).sort()).toEqual(
        [
          [alice.id, null],
          [bob.id, bob.user.email]
        ].sort()
      )
      expect(asViewer.every((row) => row.name.startsWith('Reader '))).toBe(true)
      expect(asOwner.map((row) => row.email).sort()).toEqual(
        [alice.user.email, bob.user.email].sort()
      )
    })

    // Scenario: the member list asked to expand counts. Expected: 400, since only the workspace list
    // takes `include`.
    it('does not take an include on the member list', async () => {
      const alice = await signUp()
      const id = await createWorkspace(alice, 'NoInclude')

      expectAuthError(
        await get(`/workspaces/${id}/members?include=memberCount`, alice),
        'auth.validation'
      )
    })

    // Scenario: a cursor taken from one workspace's member list, replayed on another. Expected:
    // the second list holds only the second workspace's members. Why: the workspace of a list
    // comes from the guarded path, so a cursor cannot widen what is read.
    it('does not let a cursor from another workspace widen the result', async () => {
      const alice = await signUp()
      const bob = await signUp()
      const carol = await signUp()
      const first = await createWorkspace(alice, 'First')
      const second = await createWorkspace(bob, 'Second')
      await addMember(first, carol, 'viewer')

      const page = await get(`/workspaces/${first}/members?limit=1`, alice)
      const cursor = (page.body as { nextCursor: string }).nextCursor
      const replay = await get(
        `/workspaces/${second}/members?cursor=${encodeURIComponent(cursor)}`,
        bob
      )

      const ids = (replay.body as { items: { userId: string }[] }).items.map((m) => m.userId)
      expect(replay.status).toBe(200)
      expect(ids.every((id) => id === bob.id)).toBe(true)
      expect(ids).not.toContain(carol.id)
    })

    // Scenario: a caller that is not in the workspace asks for its members. Expected: a missing
    // workspace's answer, not an empty list.
    it('answers a non-member as a missing workspace', async () => {
      const alice = await signUp()
      const outsider = await signUp()
      const id = await createWorkspace(alice, 'Closed')

      const res = await get(`/workspaces/${id}/members`, outsider)

      expectAuthError(res, 'auth.workspace_not_found')
    })
  })

  describe('malformed page parameters', () => {
    const MALFORMED: [label: string, query: string][] = [
      ['a limit of zero', 'limit=0'],
      ['a limit over the maximum', 'limit=101'],
      ['a limit that is not a number', 'limit=abc'],
      ['a fractional limit', 'limit=1.5'],
      ['an empty limit', 'limit='],
      ['an empty cursor', 'cursor='],
      ['a cursor over the length bound', `cursor=${'a'.repeat(WORKSPACE_CURSOR_MAX_LENGTH + 1)}`],
      ['a cursor with a control character', 'cursor=ab%00cd'],
      ['a parameter the route does not take', 'workspaceId=other']
    ]

    // Scenario: each malformed value on both list routes. Expected: 400 validation before any
    // repository call. Why: the cursor is opaque, so only its shape can be checked here.
    it.each(MALFORMED)('answers %s with 400 on both lists', async (_label, query) => {
      const alice = await signUp()
      const id = await createWorkspace(alice, 'Pages')

      const mine = await get(`/workspaces?${query}`, alice)
      const members = await get(`/workspaces/${id}/members?${query}`, alice)

      expectAuthError(mine, 'auth.validation')
      expectAuthError(members, 'auth.validation')
    })

    it('accepts the bounds of the limit', async () => {
      const alice = await signUp()

      const low = await get('/workspaces?limit=1', alice)
      const high = await get('/workspaces?limit=100', alice)

      expect([low.status, high.status]).toEqual([200, 200])
    })
  })
})
