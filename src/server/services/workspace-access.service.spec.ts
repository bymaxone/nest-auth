/**
 * @fileoverview Tests for the workspace access service: the versioned membership cache, the
 * repository fallback and the invalidation counters.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { resolveOptions } from '../config/resolved-options'
import {
  BUMP_VERSION_SCRIPT,
  FILL_MEMBERSHIP_SCRIPT,
  READ_MEMBERSHIP_SCRIPT
} from '../constants/workspace-access-scripts'
import {
  WORKSPACE_VERSION_RETENTION_SECONDS,
  membershipCacheKeyBase,
  membershipVersionKey,
  workspaceVersionKey
} from '../constants/workspace-keys'
import { ANY_WORKSPACE_MEMBER } from '../constants/workspace-roles'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import type {
  AuthMembership,
  IMembershipRepository
} from '../interfaces/membership-repository.interface'
import type {
  AuthWorkspace,
  IWorkspaceRepository
} from '../interfaces/workspace-repository.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { WorkspaceAccessRefusal } from '../errors/workspace-access-refusal'
import { assertWorkspaceAccess } from '../utils/workspace-access-decision'
import { expectEvent } from '../__tests__/log-events'
import { WorkspaceAccessService } from './workspace-access.service'

const SECRET = 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B'
const REF = { tenantId: 't1', workspaceId: 'w1', userId: 'u1' }
const WORKSPACE_REF = { tenantId: 't1', workspaceId: 'w1' }

/** Valid module options; each case changes the cache TTL or drops the workspace group. */
function moduleOptions(cacheTtl: number | null = 60, withGroup = true): BymaxAuthModuleOptions {
  return {
    jwt: { secret: SECRET },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    ...(withGroup
      ? {
          workspaces: {
            enabled: true,
            roles: { hierarchy: { owner: ['editor'], editor: [] }, ownerRole: 'owner' },
            ...(cacheTtl === null ? {} : { membershipCacheTtlSeconds: cacheTtl })
          }
        }
      : {})
  }
}

const WORKSPACE: AuthWorkspace = {
  id: 'w1',
  tenantId: 't1',
  name: 'W',
  status: 'active',
  createdAt: new Date(0),
  deletionScheduledAt: null
}

const MEMBERSHIP: AuthMembership = {
  ...REF,
  role: 'editor',
  status: 'active',
  invitedByUserId: null,
  createdAt: new Date(0),
  updatedAt: new Date(0)
}

interface Harness {
  service: WorkspaceAccessService
  redis: { eval: jest.Mock }
  workspaces: { findById: jest.Mock }
  memberships: { find: jest.Mock }
  hmacKey: string
}

/** Builds the service over mocks; the cache misses at versions 0/0 unless a case says otherwise. */
function build(cacheTtl: number | null = 60): Harness {
  const options = resolveOptions(moduleOptions(cacheTtl))
  const redis = { eval: jest.fn().mockResolvedValue(['0', '0', '']) }
  const workspaces = { findById: jest.fn().mockResolvedValue(WORKSPACE) }
  const memberships = { find: jest.fn().mockResolvedValue(MEMBERSHIP) }
  const service = new WorkspaceAccessService(
    redis as Partial<AuthRedisService> as AuthRedisService,
    workspaces as Partial<IWorkspaceRepository> as IWorkspaceRepository,
    memberships as Partial<IMembershipRepository> as IMembershipRepository,
    options
  )
  return { service, redis, workspaces, memberships, hmacKey: options.hmacKey }
}

/** The arguments of every cache fill the service sent: keys, then values. */
function fills(redis: { eval: jest.Mock }): unknown[][] {
  return redis.eval.mock.calls
    .filter(([script]) => script === FILL_MEMBERSHIP_SCRIPT)
    .map(([, keys, args]) => [keys, args])
}

/** How the membership cache behaves while a refusal is resolved. */
type CacheMode = 'cache on' | 'cache off' | 'cache unreachable'

/** Everything a refused caller or an observer of the work could compare between two causes. */
interface RefusalTrace {
  status: number
  body: string
  repositoryCalls: string[]
  evals: unknown[][]
  fills: unknown[][]
}

/**
 * Resolves the access of `REF` against the given rows, turns it into the answer a route sends, and
 * records the work it took: the repository calls in the order they were made and every Redis eval.
 */
async function traceRefusal(
  mode: CacheMode,
  workspace: AuthWorkspace | null,
  membership: AuthMembership | null
): Promise<RefusalTrace> {
  const { service, redis, workspaces, memberships } = build(mode === 'cache off' ? 0 : 60)
  if (mode === 'cache unreachable') redis.eval.mockRejectedValue(new Error('ECONNREFUSED'))
  const repositoryCalls: string[] = []
  workspaces.findById.mockImplementation((ref: unknown) => {
    repositoryCalls.push(`findById ${JSON.stringify(ref)}`)
    return Promise.resolve(workspace)
  })
  memberships.find.mockImplementation((ref: unknown) => {
    repositoryCalls.push(`find ${JSON.stringify(ref)}`)
    return Promise.resolve(membership)
  })
  const access = await service.resolveAccess(REF)
  const hierarchy = { owner: ['editor'], editor: [] }
  const refusal = catchRefusal(() =>
    assertWorkspaceAccess(access, [ANY_WORKSPACE_MEMBER], hierarchy, false)
  )
  return {
    status: refusal.getStatus(),
    body: JSON.stringify(refusal.getResponse()),
    repositoryCalls,
    evals: redis.eval.mock.calls,
    fills: fills(redis)
  }
}

/** The refusal `decide` throws; a decision that admits the caller fails the test. */
function catchRefusal(decide: () => unknown): WorkspaceAccessRefusal {
  try {
    decide()
  } catch (error: unknown) {
    if (error instanceof WorkspaceAccessRefusal) return error
    throw error
  }
  throw new Error('the decision admitted a caller it should have refused')
}

describe('WorkspaceAccessService', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('refuses to exist without the workspace group', () => {
    const options = resolveOptions(moduleOptions(60, false))

    expect(
      () =>
        new WorkspaceAccessService(
          {} as AuthRedisService,
          {} as IWorkspaceRepository,
          {} as IMembershipRepository,
          options
        )
    ).toThrow('[BymaxAuthModule] WorkspaceAccessService needs workspaces.enabled.')
  })

  describe('resolveMembership', () => {
    it('reads both versions and the entry with one script, over the pinned keys', async () => {
      const { service, redis, hmacKey } = build()

      await service.resolveMembership(REF)

      expect(redis.eval).toHaveBeenCalledWith(
        READ_MEMBERSHIP_SCRIPT,
        [
          workspaceVersionKey('t1', 'w1', hmacKey),
          membershipVersionKey('t1', 'w1', 'u1', hmacKey),
          membershipCacheKeyBase('t1', 'w1', 'u1', hmacKey)
        ],
        []
      )
    })

    it('serves a cached active entry without reading the repositories', async () => {
      const { service, redis, workspaces, memberships } = build()
      redis.eval.mockResolvedValue(['2', '5', JSON.stringify({ role: 'owner', status: 'active' })])

      const member = await service.resolveMembership(REF)

      expect(member).toEqual({ ...REF, role: 'owner' })
      expect(workspaces.findById).not.toHaveBeenCalled()
      expect(memberships.find).not.toHaveBeenCalled()
      expect(fills(redis)).toEqual([])
    })

    it('reads the workspace and the membership by their full keys on a miss', async () => {
      const { service, workspaces, memberships } = build()

      const member = await service.resolveMembership(REF)

      expect(member).toEqual({ ...REF, role: 'editor' })
      expect(workspaces.findById).toHaveBeenCalledWith(WORKSPACE_REF)
      expect(memberships.find).toHaveBeenCalledWith(REF)
      // The empty reply of a plain miss is not JSON: it reads as no entry, silently.
      expect(warn).not.toHaveBeenCalled()
    })

    // The versions come from BEFORE the repository read, so a change that lands in between moves
    // a counter and the refill sits under a key nobody reads.
    it('writes the refill under the versions read before the repositories', async () => {
      const { service, redis, hmacKey } = build()
      redis.eval.mockResolvedValue(['3', '7', ''])

      await service.resolveMembership(REF)

      expect(fills(redis)).toEqual([
        [
          [
            workspaceVersionKey('t1', 'w1', hmacKey),
            membershipVersionKey('t1', 'w1', 'u1', hmacKey),
            `${membershipCacheKeyBase('t1', 'w1', 'u1', hmacKey)}:3:7`
          ],
          [
            JSON.stringify({ role: 'editor', status: 'active' }),
            '60',
            String(WORKSPACE_VERSION_RETENTION_SECONDS),
            '3',
            '7'
          ]
        ]
      ])
    })

    it('writes the refill with the configured cache lifetime', async () => {
      const { service, redis } = build(15)

      await service.resolveMembership(REF)

      expect(fills(redis).map(([, args]) => args)).toEqual([
        [expect.any(String), '15', String(WORKSPACE_VERSION_RETENTION_SECONDS), '0', '0']
      ])
    })

    // Every cause of "no access" costs the same repository work, so the time an answer takes does
    // not say which cause it was: both rows are read, by their full keys, whatever the first says.
    it.each([
      ['a workspace that does not exist', null, MEMBERSHIP],
      ['a pending_deletion workspace', { ...WORKSPACE, status: 'pending_deletion' }, MEMBERSHIP],
      ['a suspended workspace', { ...WORKSPACE, status: 'suspended' }, MEMBERSHIP],
      ['a deleted workspace', { ...WORKSPACE, status: 'deleted' }, MEMBERSHIP],
      ['a caller who is not a member', WORKSPACE, null]
    ])(
      'reads both rows and answers null for %s, caching nothing',
      async (_name, workspace, row) => {
        const { service, redis, workspaces, memberships } = build()
        workspaces.findById.mockResolvedValue(workspace)
        memberships.find.mockResolvedValue(row)

        await expect(service.resolveMembership(REF)).resolves.toBeNull()
        expect(workspaces.findById).toHaveBeenCalledWith(WORKSPACE_REF)
        expect(memberships.find).toHaveBeenCalledWith(REF)
        expect(fills(redis)).toEqual([])
      }
    )

    describe('resolveAccess', () => {
      const OWNER = { ...MEMBERSHIP, role: 'owner' }
      const PENDING = { ...WORKSPACE, status: 'pending_deletion' as const }

      it.each([
        ['an active member of an active workspace', WORKSPACE, MEMBERSHIP, 'member'],
        ['the owner of a workspace pending deletion', PENDING, OWNER, 'pending_deletion'],
        [
          'a non-owner member of a workspace pending deletion',
          PENDING,
          MEMBERSHIP,
          'pending_deletion'
        ],
        [
          'an owner whose membership is suspended, pending deletion',
          PENDING,
          { ...OWNER, status: 'suspended' },
          'denied'
        ],
        [
          'the owner of a suspended workspace',
          { ...WORKSPACE, status: 'suspended' },
          OWNER,
          'suspended'
        ],
        [
          'a member of a suspended workspace',
          { ...WORKSPACE, status: 'suspended' },
          MEMBERSHIP,
          'suspended'
        ],
        ['the owner of a deleted workspace', { ...WORKSPACE, status: 'deleted' }, OWNER, 'denied'],
        ['a member of a missing workspace', null, MEMBERSHIP, 'denied'],
        ['a caller with no membership', WORKSPACE, null, 'denied']
      ])('answers %s', async (_name, workspace, row, kind) => {
        const { service, workspaces, memberships } = build()
        workspaces.findById.mockResolvedValue(workspace)
        memberships.find.mockResolvedValue(row)

        const access = await service.resolveAccess(REF)

        expect(access.kind).toBe(kind)
      })

      // State is told only to an ACTIVE member of the workspace: every other caller, whatever the
      // workspace is, is answered the bare denial with nothing in it.
      it.each([
        ['a caller with no membership of a pending workspace', PENDING, null, { kind: 'denied' }],
        [
          'a removed member of a pending workspace',
          PENDING,
          { ...MEMBERSHIP, status: 'suspended' },
          { kind: 'denied' }
        ],
        [
          'a removed member of a suspended workspace',
          { ...WORKSPACE, status: 'suspended' },
          { ...MEMBERSHIP, status: 'removed' },
          { kind: 'denied' }
        ],
        [
          'a caller with no membership of a suspended workspace',
          { ...WORKSPACE, status: 'suspended' },
          null,
          { kind: 'denied' }
        ],
        ['a member of a missing workspace', null, MEMBERSHIP, { kind: 'denied' }]
      ])('answers %s the bare denial and nothing else', async (_name, workspace, row, answer) => {
        const { service, workspaces, memberships } = build()
        workspaces.findById.mockResolvedValue(workspace)
        memberships.find.mockResolvedValue(row)

        await expect(service.resolveAccess(REF)).resolves.toStrictEqual(answer)
      })

      it('carries the owner as the member of a pending deletion', async () => {
        const { service, workspaces, memberships } = build()
        workspaces.findById.mockResolvedValue(PENDING)
        memberships.find.mockResolvedValue(OWNER)

        await expect(service.resolveAccess(REF)).resolves.toEqual({
          kind: 'pending_deletion',
          member: { ...REF, role: 'owner' },
          ownsIt: true,
          deletionScheduledAt: PENDING.deletionScheduledAt
        })
      })

      it('carries a non-owner as the member of a pending deletion, and the instant it ends', async () => {
        const { service, workspaces, memberships } = build()
        const due = new Date('2026-12-30T10:00:00.000Z')
        workspaces.findById.mockResolvedValue({ ...PENDING, deletionScheduledAt: due })
        memberships.find.mockResolvedValue(MEMBERSHIP)

        await expect(service.resolveAccess(REF)).resolves.toStrictEqual({
          kind: 'pending_deletion',
          member: { ...REF, role: MEMBERSHIP.role },
          ownsIt: false,
          deletionScheduledAt: due
        })
      })

      it('carries a member of a suspended workspace as the member, and nothing more', async () => {
        const { service, workspaces, memberships } = build()
        workspaces.findById.mockResolvedValue({ ...WORKSPACE, status: 'suspended' })
        memberships.find.mockResolvedValue(MEMBERSHIP)

        await expect(service.resolveAccess(REF)).resolves.toStrictEqual({
          kind: 'suspended',
          member: { ...REF, role: MEMBERSHIP.role }
        })
      })

      it('does not cache the pending-deletion answer, and resolveMembership reads it as null', async () => {
        const { service, redis, workspaces, memberships } = build()
        workspaces.findById.mockResolvedValue(PENDING)
        memberships.find.mockResolvedValue(OWNER)

        await expect(service.resolveMembership(REF)).resolves.toBeNull()
        expect(fills(redis)).toEqual([])
      })

      // The 409 for an owner must not be a side channel: every refusal does the same work.
      it('makes the same repository calls with the same arguments for every refusal', async () => {
        const cases = [
          { workspace: WORKSPACE, row: null },
          { workspace: PENDING, row: MEMBERSHIP },
          { workspace: null, row: MEMBERSHIP },
          { workspace: { ...WORKSPACE, status: 'suspended' }, row: MEMBERSHIP },
          { workspace: PENDING, row: OWNER }
        ]
        const seen = []

        for (const { workspace, row } of cases) {
          const { service, redis, workspaces, memberships } = build()
          workspaces.findById.mockResolvedValue(workspace)
          memberships.find.mockResolvedValue(row)
          const access = await service.resolveAccess(REF)
          seen.push({
            kind: access.kind,
            workspaceCalls: workspaces.findById.mock.calls,
            membershipCalls: memberships.find.mock.calls,
            fills: fills(redis)
          })
        }

        expect(seen.map((entry) => entry.kind)).toEqual([
          'denied',
          'pending_deletion',
          'denied',
          'suspended',
          'pending_deletion'
        ])
        for (const entry of seen) {
          expect(entry.workspaceCalls).toEqual([[WORKSPACE_REF]])
          expect(entry.membershipCalls).toEqual([[REF]])
          expect(entry.fills).toEqual([])
        }
      })

      // Scenario: five causes of "no access" (the workspace is absent, it is deleted, the caller is not a
      // member, the membership is suspended, the workspace belongs to another tenant), each resolved with the
      // cache on, with it off (lifetime 0) and with Redis rejecting every eval. Expected: within each mode every
      // cause answers the same status and byte-identical body, calls the repositories in the same order with the
      // same keys, sends the same evals and writes nothing to the cache. Why: anything that differs between
      // causes, in the answer or in the work behind it, tells a caller which cause it met.
      it.each<[CacheMode, string[]]>([
        ['cache on', [READ_MEMBERSHIP_SCRIPT]],
        ['cache off', []],
        ['cache unreachable', [READ_MEMBERSHIP_SCRIPT]]
      ])(
        'gives every cause of refusal the same answer and the same work, %s',
        async (mode, scripts) => {
          const causes: [AuthWorkspace | null, AuthMembership | null][] = [
            [null, MEMBERSHIP],
            [{ ...WORKSPACE, status: 'deleted' }, MEMBERSHIP],
            [WORKSPACE, null],
            [WORKSPACE, { ...MEMBERSHIP, status: 'suspended' }],
            [{ ...WORKSPACE, tenantId: 't2' }, MEMBERSHIP]
          ]

          const traces = []
          for (const [workspace, membership] of causes) {
            traces.push(await traceRefusal(mode, workspace, membership))
          }

          for (const trace of traces) expect(trace).toEqual(traces[0])
          expect(traces[0]?.status).toBe(
            new WorkspaceAccessRefusal(
              AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND,
              'not_member'
            ).getStatus()
          )
          expect(JSON.parse(traces[0]?.body ?? '')).toMatchObject({
            error: { code: AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND }
          })
          expect(traces[0]?.repositoryCalls).toEqual([
            `findById ${JSON.stringify(WORKSPACE_REF)}`,
            `find ${JSON.stringify(REF)}`
          ])
          expect(traces[0]?.evals.map(([script]) => script)).toEqual(scripts)
          expect(traces[0]?.fills).toEqual([])
        }
      )
    })

    it('answers null for a missing membership, and caches nothing', async () => {
      const { service, redis, memberships } = build()
      memberships.find.mockResolvedValue(null)

      await expect(service.resolveMembership(REF)).resolves.toBeNull()
      expect(fills(redis)).toEqual([])
    })

    it('answers null for a suspended membership, and caches nothing', async () => {
      const { service, redis, memberships } = build()
      memberships.find.mockResolvedValue({ ...MEMBERSHIP, status: 'suspended' })

      await expect(service.resolveMembership(REF)).resolves.toBeNull()
      expect(fills(redis)).toEqual([])
    })

    // Scenario: a repository that answers, for the tenant and the workspace asked, a workspace or a membership that
    // belongs to another tenant. Expected: no access and nothing cached. Why: the key the repository was asked for is
    // not a proof of the row it answered with, and access to a workspace of another tenant is the isolation failing;
    // the tenant of a record is a string, so it is compared exactly.
    it.each([
      ['a workspace of another tenant', { workspace: { ...WORKSPACE, tenantId: 't2' } }],
      ['a membership of another tenant', { membership: { ...MEMBERSHIP, tenantId: 't2' } }]
    ])('answers null, and caches nothing, for %s', async (_name, answer) => {
      const { service, redis, workspaces, memberships } = build()
      if ('workspace' in answer) workspaces.findById.mockResolvedValue(answer.workspace)
      if ('membership' in answer) memberships.find.mockResolvedValue(answer.membership)

      await expect(service.resolveMembership(REF)).resolves.toBeNull()
      expect(fills(redis)).toEqual([])
    })

    // Scenario: a repository that answers, for the workspace and the user asked about, a workspace of another id, a
    // membership of another workspace or a membership of another user. Expected: no access and nothing cached. Why: the
    // key a repository is given is no proof of the row it returns, and the ids of the row are strings that are compared
    // exactly, as the tenant is.
    it.each([
      ['a workspace of another id', { workspace: { ...WORKSPACE, id: 'w2' } }],
      ['a membership of another workspace', { membership: { ...MEMBERSHIP, workspaceId: 'w2' } }],
      ['a membership of another user', { membership: { ...MEMBERSHIP, userId: 'u2' } }]
    ])('answers null, and caches nothing, for %s', async (_name, answer) => {
      const { service, redis, workspaces, memberships } = build()
      if ('workspace' in answer) workspaces.findById.mockResolvedValue(answer.workspace)
      if ('membership' in answer) memberships.find.mockResolvedValue(answer.membership)

      await expect(service.resolveMembership(REF)).resolves.toBeNull()
      expect(fills(redis)).toEqual([])
    })

    it('skips the cache entirely when its lifetime is zero', async () => {
      const { service, redis } = build(0)

      await expect(service.resolveMembership(REF)).resolves.toEqual({ ...REF, role: 'editor' })
      expect(redis.eval).not.toHaveBeenCalled()
      expect(fills(redis)).toEqual([])
    })

    it('answers from the repositories, writing nothing, when Redis is unreachable', async () => {
      const { service, redis } = build()
      redis.eval.mockRejectedValue(new Error('ECONNREFUSED'))

      await expect(service.resolveMembership(REF)).resolves.toEqual({ ...REF, role: 'editor' })
      expect(fills(redis)).toEqual([])
      expectEvent(warn, 'AUTH_STORE_DEGRADED', { operation: 'workspace_cache_read' })
    })

    it('still answers when the refill cannot be written', async () => {
      const { service, redis } = build()
      redis.eval.mockImplementation((script: string) =>
        script === FILL_MEMBERSHIP_SCRIPT
          ? Promise.reject(new Error('READONLY'))
          : Promise.resolve(['0', '0', ''])
      )

      await expect(service.resolveMembership(REF)).resolves.toEqual({ ...REF, role: 'editor' })
      expectEvent(warn, 'AUTH_STORE_DEGRADED', { operation: 'workspace_cache_write' })
    })

    // A reply of the wrong shape carries no versions, so there is nothing to write a refill under.
    it.each([
      ['a reply that is not a list', 'oops'],
      ['a list of the wrong length', ['0', '0']],
      ['a list that is too long', ['0', '0', '', '']],
      ['a workspace version that is not text', [0, '0', '']],
      ['a membership version that is not text', ['0', 0, '']]
    ])('answers from the repositories and caches nothing for %s', async (_name, reply) => {
      const { service, redis, memberships } = build()
      redis.eval.mockResolvedValue(reply)

      await expect(service.resolveMembership(REF)).resolves.toEqual({ ...REF, role: 'editor' })
      expect(memberships.find).toHaveBeenCalledWith(REF)
      expect(fills(redis)).toEqual([])
    })

    // The versions are valid, so the repository answer is refilled under them.
    it.each([
      ['an entry that is not JSON', ['0', '0', '{not json']],
      ['an entry that is not text', ['0', '0', 5]],
      ['an entry with a role that is not text', ['0', '0', '{"role":1,"status":"active"}']],
      ['an entry that is not active', ['0', '0', '{"role":"owner","status":"suspended"}']]
    ])('treats %s as a miss', async (_name, reply) => {
      const { service, redis, memberships } = build()
      redis.eval.mockResolvedValue(reply)

      await expect(service.resolveMembership(REF)).resolves.toEqual({ ...REF, role: 'editor' })
      expect(memberships.find).toHaveBeenCalledWith(REF)
      expect(fills(redis).map(([keys]) => (keys as string[])[2])).toEqual([
        expect.stringMatching(/:0:0$/)
      ])
    })

    it.each(['tenantId', 'workspaceId', 'userId'] as const)(
      'rejects a blank %s before touching any store',
      async (part) => {
        const { service, redis, workspaces } = build()

        await expect(service.resolveMembership({ ...REF, [part]: '  ' })).rejects.toThrow(
          `${part} must be a non-empty string`
        )
        expect(redis.eval).not.toHaveBeenCalled()
        expect(workspaces.findById).not.toHaveBeenCalled()
      }
    )
  })

  describe('invalidation', () => {
    it('bumps the membership version with the retention window', async () => {
      const { service, redis, hmacKey } = build()

      await service.invalidateMembership(REF)

      expect(redis.eval).toHaveBeenCalledWith(
        BUMP_VERSION_SCRIPT,
        [membershipVersionKey('t1', 'w1', 'u1', hmacKey)],
        [String(WORKSPACE_VERSION_RETENTION_SECONDS)]
      )
    })

    it('bumps the workspace version, which every member reads', async () => {
      const { service, redis, hmacKey } = build()

      await service.invalidateWorkspace(WORKSPACE_REF)

      expect(redis.eval).toHaveBeenCalledWith(
        BUMP_VERSION_SCRIPT,
        [workspaceVersionKey('t1', 'w1', hmacKey)],
        [String(WORKSPACE_VERSION_RETENTION_SECONDS)]
      )
    })

    it('surfaces a failed bump instead of reporting the change as invalidated', async () => {
      const { service, redis } = build()
      redis.eval.mockRejectedValue(new Error('ECONNREFUSED'))

      await expect(service.invalidateMembership(REF)).rejects.toThrow('ECONNREFUSED')
      await expect(service.invalidateWorkspace(WORKSPACE_REF)).rejects.toThrow('ECONNREFUSED')
    })

    it.each([[undefined], [42], [null]])('rejects a key part that is %p', async (value) => {
      const { service, redis } = build()
      const bad = Object.assign({}, REF, { userId: value })

      await expect(service.resolveMembership(bad)).rejects.toThrow(
        'userId must be a non-empty string'
      )
      expect(redis.eval).not.toHaveBeenCalled()
    })

    it('rejects a blank key part', async () => {
      const { service, redis } = build()

      await expect(service.invalidateMembership({ ...REF, userId: '' })).rejects.toThrow(
        'userId must be a non-empty string'
      )
      await expect(
        service.invalidateWorkspace({ ...WORKSPACE_REF, tenantId: ' ' })
      ).rejects.toThrow('tenantId must be a non-empty string')
      expect(redis.eval).not.toHaveBeenCalled()
    })
  })
})
