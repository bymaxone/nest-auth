/**
 * @fileoverview Tests for resolving the workspaces an account solely owns while it is deleted: the
 * body names each one, every entry is judged before anything is written, and a retry after a partial
 * failure completes.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import { AccountDeletionService } from './account-deletion.service'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' }
const CONTEXT = { plane: 'dashboard', userId: 'user-1', tenantId: 'tenant-1' } as HookContext
const OWNER = { userId: 'user-1', role: 'owner' }

type WorkspaceResolutionList = Parameters<AccountDeletionService['deleteAccount']>[3]
/** What the sole-owner read answers: the rows, and whether it reached the store's last page. */
function scan<T>(rows: T[], complete = true): { rows: T[]; complete: boolean } {
  return { rows, complete }
}

const W1 = { id: 'w1', name: 'Acme', status: 'active' }
const W2 = { id: 'w2', name: 'Beta', status: 'active' }

const calls: string[] = []

let memberships: Record<string, jest.Mock>
let workspaces: { scheduleDeletion: jest.Mock }
let hooks: { beforeAccountDeletion: jest.Mock }
let deleteRow: jest.Mock
let deleteList: string[]

function build(without?: 'memberships' | 'workspaces'): AccountDeletionService {
  const options = {
    hmacKey: 'k',
    workspaces: {
      roles: { ownerRole: 'owner', hierarchy: { owner: ['admin'], admin: ['member'], member: [] } },
      permissions: { deleteWorkspace: deleteList }
    }
  }
  return new AccountDeletionService(
    options as never,
    {
      findById: jest.fn(async () => ({ id: 'user-1', email: 'a@b.c', passwordHash: 'h' })),
      delete: deleteRow
    } as never,
    {
      revokeSessionsAndBumpEpoch: jest.fn(async () => undefined),
      bumpUserTokenEpoch: jest.fn(async () => 1),
      del: jest.fn(async () => true)
    } as never,
    {
      assertReauthenticated: jest.fn(async () => {
        calls.push('reauth')
      })
    } as never,
    { invalidate: jest.fn(async () => undefined) } as never,
    { invalidate: jest.fn(async () => undefined) } as never,
    hooksRefOf(hooks),
    (without === 'memberships' ? undefined : memberships) as never,
    undefined,
    (without === 'workspaces' ? undefined : workspaces) as never,
    { settle: jest.fn(async () => undefined) } as never
  )
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return ((err as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

async function bodyOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return (err as AuthException).getResponse()
  }
  return undefined
}

describe('AccountDeletionService workspace resolutions', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    calls.length = 0
    deleteList = ['owner']
    deleteRow = jest.fn(async () => {
      calls.push('deleteRow')
    })
    hooks = {
      beforeAccountDeletion: jest.fn(async () => {
        calls.push('hook')
        return { allowed: true }
      })
    }
    memberships = {
      soleOwnedBlocking: jest.fn(async () => scan([W1, W2])),
      assertMayTransfer: jest.fn(),
      assertTransferTarget: jest.fn(async () => undefined),
      transferOwnership: jest.fn(async (ref: { workspaceId: string }) => {
        calls.push(`transfer ${ref.workspaceId}`)
      }),
      removeAllForUser: jest.fn(async () => {
        calls.push('removeAll')
        return []
      })
    }
    workspaces = {
      scheduleDeletion: jest.fn(async (ref: { workspaceId: string }) => {
        calls.push(`schedule ${ref.workspaceId}`)
        return { status: 'pending_deletion', deletionScheduledAt: null }
      })
    }
  })

  it('transfers one workspace and schedules the other, as the caller, before removing the memberships', async () => {
    await build().deleteAccount(CALLER, 'pw', CONTEXT, [
      { workspaceId: 'w1', action: 'transfer', toUserId: 'user-2' },
      { workspaceId: 'w2', action: 'delete' }
    ])

    expect(calls).toEqual([
      'reauth',
      'hook',
      'transfer w1',
      'schedule w2',
      'removeAll',
      'deleteRow'
    ])
    expect(memberships['transferOwnership']).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', workspaceId: 'w1' },
      OWNER,
      'user-2',
      null,
      CONTEXT
    )
    expect(workspaces.scheduleDeletion).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', workspaceId: 'w2' },
      OWNER,
      CONTEXT
    )
  })

  it('judges a transfer target as an active member of that workspace before anything is written', async () => {
    memberships['assertTransferTarget']?.mockRejectedValueOnce(
      new AuthException(AUTH_ERROR_CODES.VALIDATION, [{ field: 'userId', message: 'no' }])
    )

    const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
      { workspaceId: 'w1', action: 'transfer', toUserId: 'user-2' },
      { workspaceId: 'w2', action: 'delete' }
    ])

    await expect(codeOf(failure)).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(memberships['assertTransferTarget']).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', workspaceId: 'w1' },
      'user-2'
    )
    expect(calls).toEqual(['reauth'])
  })

  it('refuses with last_owner, naming the unnamed workspace, and writes nothing', async () => {
    const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
      { workspaceId: 'w1', action: 'transfer', toUserId: 'user-2' }
    ])

    await expect(bodyOf(failure)).resolves.toMatchObject({
      error: { code: AUTH_ERROR_CODES.LAST_OWNER, details: { workspaces: [W2] } }
    })
    expect(memberships['transferOwnership']).not.toHaveBeenCalled()
    expect(workspaces.scheduleDeletion).not.toHaveBeenCalled()
    expect(memberships['removeAllForUser']).not.toHaveBeenCalled()
    expect(deleteRow).not.toHaveBeenCalled()
  })

  it('refuses a delete the caller may not perform, before anything is written', async () => {
    deleteList = ['admin-only']
    memberships['soleOwnedBlocking']?.mockResolvedValue(scan([W1]))
    const build2 = build()
    // The configured list names a role the owner does not include.
    const failure = build2.deleteAccount(CALLER, 'pw', CONTEXT, [
      { workspaceId: 'w1', action: 'delete' }
    ])

    await expect(codeOf(failure)).resolves.toBe(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    expect(workspaces.scheduleDeletion).not.toHaveBeenCalled()
  })

  it('refuses to schedule a suspended workspace before the first write, so no entry is left half applied', async () => {
    memberships['soleOwnedBlocking']?.mockResolvedValue(scan([W1, { ...W2, status: 'suspended' }]))

    const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
      { workspaceId: 'w1', action: 'delete' },
      { workspaceId: 'w2', action: 'delete' }
    ])

    await expect(codeOf(failure)).resolves.toBe(AUTH_ERROR_CODES.WORKSPACE_SUSPENDED)
    expect(workspaces.scheduleDeletion).not.toHaveBeenCalled()
    expect(calls).toEqual(['reauth'])
  })

  describe('a refusal on the second entry leaves the first unwritten', () => {
    const failures: Array<[string, () => void, WorkspaceResolutionList, string]> = [
      [
        'a transfer target that is not an active member',
        () =>
          memberships['assertTransferTarget']?.mockRejectedValueOnce(
            new AuthException(AUTH_ERROR_CODES.VALIDATION)
          ),
        [
          { workspaceId: 'w1', action: 'delete' },
          { workspaceId: 'w2', action: 'transfer', toUserId: 'user-2' }
        ],
        AUTH_ERROR_CODES.VALIDATION
      ],
      [
        'a transfer to oneself',
        () =>
          memberships['assertMayTransfer']
            ?.mockImplementationOnce(() => undefined)
            .mockImplementationOnce(() => {
              throw new AuthException(AUTH_ERROR_CODES.VALIDATION)
            }),
        [
          { workspaceId: 'w1', action: 'transfer', toUserId: 'user-2' },
          { workspaceId: 'w2', action: 'transfer', toUserId: 'user-1' }
        ],
        AUTH_ERROR_CODES.VALIDATION
      ],
      [
        'a suspended workspace named for deletion after a transfer',
        () =>
          memberships['soleOwnedBlocking']?.mockResolvedValue(
            scan([W1, { ...W2, status: 'suspended' }])
          ),
        [
          { workspaceId: 'w1', action: 'transfer', toUserId: 'user-2' },
          { workspaceId: 'w2', action: 'delete' }
        ],
        AUTH_ERROR_CODES.WORKSPACE_SUSPENDED
      ]
    ]

    it.each(failures)('%s', async (_name, arrange, entries, code) => {
      arrange()

      await expect(codeOf(build().deleteAccount(CALLER, 'pw', CONTEXT, entries))).resolves.toBe(
        code
      )

      expect(memberships['transferOwnership']).not.toHaveBeenCalled()
      expect(workspaces.scheduleDeletion).not.toHaveBeenCalled()
      expect(calls).not.toContain('deleteRow')
    })
  })

  it('still lets a suspended workspace be handed over, so the account is not stuck', async () => {
    memberships['soleOwnedBlocking']?.mockResolvedValue(scan([{ ...W1, status: 'suspended' }]))

    await build().deleteAccount(CALLER, 'pw', CONTEXT, [
      { workspaceId: 'w1', action: 'transfer', toUserId: 'user-2' }
    ])

    expect(memberships['transferOwnership']).toHaveBeenCalledTimes(1)
    expect(calls).toContain('deleteRow')
  })

  it('accepts a delete when the configured list names a role the owner includes', async () => {
    deleteList = ['admin']
    memberships['soleOwnedBlocking']?.mockResolvedValue(scan([W1]))

    await build().deleteAccount(CALLER, 'pw', CONTEXT, [{ workspaceId: 'w1', action: 'delete' }])

    expect(workspaces.scheduleDeletion).toHaveBeenCalledTimes(1)
  })

  it('skips an entry that no longer blocks, so a retry completes', async () => {
    memberships['soleOwnedBlocking']?.mockResolvedValue(scan([W2]))

    await build().deleteAccount(CALLER, 'pw', CONTEXT, [
      { workspaceId: 'w1', action: 'transfer', toUserId: 'user-2' },
      { workspaceId: 'w2', action: 'delete' },
      { workspaceId: 'unknown', action: 'delete' }
    ])

    expect(memberships['transferOwnership']).not.toHaveBeenCalled()
    expect(workspaces.scheduleDeletion).toHaveBeenCalledTimes(1)
    expect(calls).toContain('deleteRow')
  })

  it('does not run the host hook when an entry is refused', async () => {
    memberships['assertMayTransfer']?.mockImplementationOnce(() => {
      throw new AuthException(AUTH_ERROR_CODES.VALIDATION)
    })

    await codeOf(
      build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'w1', action: 'transfer', toUserId: 'user-2' },
        { workspaceId: 'w2', action: 'delete' }
      ])
    )

    expect(hooks.beforeAccountDeletion).not.toHaveBeenCalled()
  })

  it('keeps the unchanged path when no entries are named', async () => {
    memberships['soleOwnedBlocking']?.mockResolvedValue(scan([W1]))

    await build().deleteAccount(CALLER, 'pw', CONTEXT)

    expect(memberships['soleOwnedBlocking']).not.toHaveBeenCalled()
    expect(calls).toEqual(['reauth', 'hook', 'removeAll', 'deleteRow'])
  })

  it('treats an empty list as no entries', async () => {
    await build().deleteAccount(CALLER, 'pw', CONTEXT, [])

    expect(memberships['soleOwnedBlocking']).not.toHaveBeenCalled()
  })

  // `@IsOptional()` lets a JSON null through to the service, where it has to mean "not given".
  describe('an account that solely owns more workspaces than one page lists', () => {
    const OWNED = Array.from({ length: 101 }, (_, index) => ({
      id: `w${index + 1}`,
      name: `Workspace ${index + 1}`,
      status: 'active'
    }))

    it('refuses before any write when the first 100 are named and a 101st is not', async () => {
      memberships['soleOwnedBlocking']?.mockResolvedValue(scan(OWNED))
      const named = OWNED.slice(0, 100).map((workspace) => ({
        workspaceId: workspace.id,
        action: 'delete' as const
      }))

      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, named)

      await expect(bodyOf(failure)).resolves.toMatchObject({
        error: {
          code: AUTH_ERROR_CODES.LAST_OWNER,
          details: { workspaces: [{ id: 'w101' }], more: true }
        }
      })
      expect(workspaces.scheduleDeletion).not.toHaveBeenCalled()
      expect(memberships['transferOwnership']).not.toHaveBeenCalled()
      expect(memberships['removeAllForUser']).not.toHaveBeenCalled()
      expect(deleteRow).not.toHaveBeenCalled()
      expect(calls).toEqual(['reauth'])
    })

    it('lists the first 100 that are not named and says more exist', async () => {
      memberships['soleOwnedBlocking']?.mockResolvedValue(scan(OWNED))

      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'w101', action: 'delete' }
      ])

      const body = (await bodyOf(failure)) as {
        error: { details: { workspaces: { id: string }[]; more: boolean } }
      }
      expect(body.error.details.workspaces.map((workspace) => workspace.id)).toEqual(
        OWNED.slice(0, 100).map((workspace) => workspace.id)
      )
      expect(body.error.details.more).toBe(true)
      expect(calls).toEqual(['reauth'])
    })

    it('names at most 100 when the request names none of the 101 the account owns', async () => {
      memberships['soleOwnedBlocking']?.mockResolvedValue(scan(OWNED))

      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'not-owned', action: 'delete' }
      ])

      const body = (await bodyOf(failure)) as {
        error: { details: { workspaces: unknown[]; more: boolean } }
      }
      expect(body.error.details.workspaces).toHaveLength(100)
      expect(body.error.details.more).toBe(true)
    })

    it('refuses before any write when the read ended with a page still to come', async () => {
      memberships['soleOwnedBlocking']?.mockResolvedValue(scan([W1], false))

      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'w1', action: 'delete' }
      ])

      const body = (await bodyOf(failure)) as { error: { code: string; details: unknown } }
      expect(body.error.code).toBe(AUTH_ERROR_CODES.LAST_OWNER)
      expect(body.error.details).toEqual({ workspaces: [], more: true })
      expect(workspaces.scheduleDeletion).not.toHaveBeenCalled()
      expect(memberships.transferOwnership).not.toHaveBeenCalled()
      expect(memberships.removeAllForUser).not.toHaveBeenCalled()
    })

    it('treats exactly 100 owned workspaces as a complete set: no `more`, and all named applies', async () => {
      const exactly = OWNED.slice(0, 100)
      memberships['soleOwnedBlocking']?.mockResolvedValue(scan(exactly))

      const refused = build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'w1', action: 'delete' }
      ])
      const body = (await bodyOf(refused)) as { error: { details: Record<string, unknown> } }
      expect(body.error.details).not.toHaveProperty('more')
      expect(body.error.details.workspaces).toHaveLength(99)

      await build().deleteAccount(
        CALLER,
        'pw',
        CONTEXT,
        exactly.map((workspace) => ({ workspaceId: workspace.id, action: 'delete' as const }))
      )
      expect(workspaces.scheduleDeletion).toHaveBeenCalledTimes(100)
    })

    it('does not mark the refusal as having more when the unnamed ones fit in one page', async () => {
      memberships['soleOwnedBlocking']?.mockResolvedValue(scan([W1, W2]))

      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'w1', action: 'delete' }
      ])

      const body = (await bodyOf(failure)) as { error: { details: Record<string, unknown> } }
      expect(body.error.details).toEqual({ workspaces: [W2] })
    })
  })

  describe('a null where a value is optional', () => {
    const NULL = null as never

    it('reads a null resolution list as an absent one', async () => {
      await build().deleteAccount(CALLER, 'pw', CONTEXT, undefined)
      const absent = [...calls]
      calls.length = 0

      await build().deleteAccount(CALLER, 'pw', CONTEXT, NULL)

      expect(calls).toEqual(absent)
    })

    it('refuses a transfer whose receiver is null, as one that has none', async () => {
      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'w1', action: 'transfer', toUserId: NULL }
      ])

      await expect(bodyOf(failure)).resolves.toMatchObject({
        error: {
          code: AUTH_ERROR_CODES.VALIDATION,
          details: [
            { field: 'workspaces.0.toUserId', message: 'toUserId is required for a transfer' }
          ]
        }
      })
    })

    it('accepts a delete whose receiver is null, as one that has none', async () => {
      await build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'w1', action: 'delete', toUserId: NULL },
        { workspaceId: 'w2', action: 'delete' }
      ])

      expect(calls).toContain('schedule w1')
    })
  })

  describe('shape refusals, before the password is checked', () => {
    it.each([
      [
        'a repeated workspace',
        [
          { workspaceId: 'w1', action: 'delete' },
          { workspaceId: 'w1', action: 'delete' }
        ]
      ],
      ['a transfer without a receiver', [{ workspaceId: 'w1', action: 'transfer' }]],
      ['a delete that names a receiver', [{ workspaceId: 'w1', action: 'delete', toUserId: 'u2' }]],
      ['a transfer to the caller', [{ workspaceId: 'w1', action: 'transfer', toUserId: 'user-1' }]]
    ] as const)('refuses %s', async (_label, entries) => {
      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, entries)

      await expect(codeOf(failure)).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(calls).toEqual([])
    })

    it('names the field that is wrong', async () => {
      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, [
        { workspaceId: 'w1', action: 'delete' },
        { workspaceId: 'w1', action: 'delete' }
      ])

      await expect(bodyOf(failure)).resolves.toMatchObject({
        error: { details: [{ field: 'workspaces.1.workspaceId' }] }
      })
    })

    // Each refusal names its entry and says what is wrong with it, and an entry is refused once
    // for each rule it breaks, so a delete naming the caller is not also called a self-transfer.
    it.each([
      [
        [
          { workspaceId: 'w1', action: 'delete' },
          { workspaceId: 'w1', action: 'delete' }
        ],
        [{ field: 'workspaces.1.workspaceId', message: 'workspaceId is named more than once' }]
      ],
      [
        [{ workspaceId: 'w1', action: 'delete', toUserId: 'user-1' }],
        [{ field: 'workspaces.0.toUserId', message: 'toUserId applies to a transfer only' }]
      ],
      [
        [{ workspaceId: 'w1', action: 'transfer' }],
        [{ field: 'workspaces.0.toUserId', message: 'toUserId is required for a transfer' }]
      ],
      [
        [{ workspaceId: 'w1', action: 'transfer', toUserId: 'user-1' }],
        [{ field: 'workspaces.0.toUserId', message: 'ownership cannot be handed to oneself' }]
      ]
    ] as const)('states the problem with %j', async (entries, problems) => {
      const failure = build().deleteAccount(CALLER, 'pw', CONTEXT, entries)

      await expect(bodyOf(failure)).resolves.toMatchObject({ error: { details: problems } })
    })
  })

  it('does nothing about workspaces when memberships are not registered', async () => {
    const service = new AccountDeletionService(
      { hmacKey: 'k' } as never,
      {
        findById: jest.fn(async () => ({ id: 'user-1', email: 'a@b.c' })),
        delete: deleteRow
      } as never,
      {
        revokeSessionsAndBumpEpoch: jest.fn(),
        bumpUserTokenEpoch: jest.fn(async () => 1),
        del: jest.fn()
      } as never,
      { assertReauthenticated: jest.fn() } as never,
      { invalidate: jest.fn() } as never,
      { invalidate: jest.fn() } as never,
      hooksRefOf(null),
      undefined,
      undefined,
      undefined,
      { settle: jest.fn(async () => undefined) } as never
    )

    await service.deleteAccount(CALLER, 'pw', CONTEXT, [{ workspaceId: 'w1', action: 'delete' }])

    expect(deleteRow).toHaveBeenCalledTimes(1)
  })

  it.each(['memberships', 'workspaces'] as const)(
    'resolves nothing when the %s are not registered, whatever the body names',
    async (without) => {
      const service = build(without)

      await service.deleteAccount(CALLER, 'pw', CONTEXT, [{ workspaceId: 'w1', action: 'delete' }])

      expect(workspaces.scheduleDeletion).not.toHaveBeenCalled()
      expect(memberships.transferOwnership).not.toHaveBeenCalled()
      expect(deleteRow).toHaveBeenCalledTimes(1)
    }
  )
})
