/**
 * @fileoverview What every platform user conformance case is written with: the skip signal, the
 * assertion, and the kit that arranges accounts through the adapter.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type {
  AuthPlatformUser,
  IPlatformUserRepository,
  ListPlatformUsersParams,
  PlatformUserPage,
  SafeAuthPlatformUser
} from '../server/interfaces/platform-user-repository.interface'
import type { PlatformUserPortAdapter, PlatformUserSeed } from './platform-user-conformance.types'

/** The upper bound on the pages one collection follows, so an adapter whose cursor never ends fails instead of hanging. */
const MAX_PAGES = 200

/** The code of the error a taken e-mail address is refused with. */
export const EMAIL_TAKEN = 'auth.email_already_exists'

/**
 * Thrown by a case that needs an optional method the adapter does not provide, while `requireAll` is
 * off. `runPlatformUserPortConformance` reports it as skipped.
 */
export class PlatformUserCaseSkipped extends Error {
  /** @param method - The optional method the case needs. */
  constructor(method: string) {
    super(`needs the optional \`${method}\``)
    this.name = 'PlatformUserCaseSkipped'
  }
}

/** Rejects with a message naming the rule when the condition does not hold. */
export function expectThat(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/** The code an `AuthException` carries, read from its body, or `undefined` for any other error. */
export function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const getResponse: unknown = Reflect.get(error, 'getResponse')
  if (typeof getResponse !== 'function') return undefined
  const body: unknown = Reflect.apply(getResponse, error, [])
  const inner: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : null
  const code: unknown =
    typeof inner === 'object' && inner !== null ? Reflect.get(inner, 'code') : null
  return typeof code === 'string' ? code : undefined
}

/** The filters of a collected read: every list parameter but the paging ones. */
export type CollectQuery = Omit<ListPlatformUsersParams, 'cursor' | 'limit'> & { limit?: number }

/** What a case arranges with and asserts through. */
export interface PlatformKit {
  /** The adapter under test. */
  adapter: PlatformUserPortAdapter
  /** The port under test. */
  repository: IPlatformUserRepository
  /** Stores a fresh account, with the given fields over defaults, and returns its row. */
  seed: (over?: Partial<PlatformUserSeed>) => Promise<AuthPlatformUser>
  /** Every row a query returns, following the cursor to the end. */
  collect: (query?: CollectQuery) => Promise<SafeAuthPlatformUser[]>
  /** The row of one account as the port lists it; the case fails when the port does not list it. */
  rowOf: (id: string) => Promise<SafeAuthPlatformUser>
  /** The ids of the accounts that hold the admin role in a status that is not blocked. */
  admins: () => Promise<string[]>
  /** The optional `list`, or the skip. */
  list: () => NonNullable<IPlatformUserRepository['list']>
  /** The optional `count`, or the skip. */
  count: () => NonNullable<IPlatformUserRepository['count']>
  /** The optional `create`, or the skip. */
  create: () => NonNullable<IPlatformUserRepository['create']>
  /** The optional role write, or the skip. */
  roleWrite: () => NonNullable<IPlatformUserRepository['updateRole']>
  /** The optional guarded status write, or the skip. */
  statusWrite: () => NonNullable<IPlatformUserRepository['updateStatusGuarded']>
}

/** The ids of rows, sorted. */
export const sortedIds = (rows: readonly { id: string }[]): string[] =>
  rows.map((row) => row.id).sort()

/** Every row a paged read returns, following the cursor to the end. */
async function collectPages(
  read: (cursor: string | undefined) => Promise<PlatformUserPage>
): Promise<SafeAuthPlatformUser[]> {
  const rows: SafeAuthPlatformUser[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < MAX_PAGES; pages += 1) {
    const answer = await read(cursor)
    rows.push(...answer.items)
    if (answer.nextCursor === null) return rows
    cursor = answer.nextCursor
  }
  throw new Error(`the cursor did not end within ${MAX_PAGES} pages`)
}

/** The optional method the adapter has, or the skip (a failure under `requireAll`). */
function needMethod<T>(requireAll: boolean, method: string, found: T | undefined): T {
  if (found !== undefined) return found
  if (requireAll) throw new Error(`the adapter has no \`${method}\`, and requireAll is set`)
  throw new PlatformUserCaseSkipped(method)
}

/** Stores a fresh account through the adapter, numbered and created a second after the last. */
function seedFactory(adapter: PlatformUserPortAdapter): PlatformKit['seed'] {
  const { vocabulary } = adapter
  let sequence = 0
  return async (over = {}) => {
    sequence += 1
    return await adapter.seed({
      email: `staff-${randomUUID()}@conformance.test`,
      name: `Staff ${sequence}`,
      role: vocabulary.memberRole,
      status: vocabulary.activeStatus,
      mfaEnabled: false,
      createdAt: new Date(Date.UTC(2030, 0, 1, 0, 0, sequence)),
      passwordHash: `hash-${randomUUID()}`,
      ...over
    })
  }
}

/** Builds the kit of one case over the adapter. */
export function makePlatformKit(
  adapter: PlatformUserPortAdapter,
  requireAll: boolean
): PlatformKit {
  const { repository, vocabulary } = adapter
  const needs = <T>(method: string, found: T | undefined): T =>
    needMethod(requireAll, method, found)
  const list = (): NonNullable<IPlatformUserRepository['list']> =>
    needs('list', repository.list?.bind(repository))
  const collect: PlatformKit['collect'] = async (query = {}) =>
    await collectPages(
      async (cursor) =>
        await list()({ limit: 100, ...query, ...(cursor === undefined ? {} : { cursor }) })
    )
  return {
    adapter,
    repository,
    seed: seedFactory(adapter),
    collect,
    rowOf: async (id): Promise<SafeAuthPlatformUser> => {
      const found = (await collect()).find((row) => row.id === id)
      expectThat(found !== undefined, 'list must return an account that was seeded')
      return found
    },
    admins: async () =>
      sortedIds(
        (await collect()).filter(
          (row) => row.role === vocabulary.adminRole && row.status !== vocabulary.blockedStatus
        )
      ),
    list,
    count: () => needs('count', repository.count?.bind(repository)),
    create: () => needs('create', repository.create?.bind(repository)),
    roleWrite: () => needs('updateRole', repository.updateRole?.bind(repository)),
    statusWrite: () =>
      needs('updateStatusGuarded', repository.updateStatusGuarded?.bind(repository))
  }
}

/** A case of the kit. */
export type PlatformKitCase = { name: string; run: (kit: PlatformKit) => Promise<void> }

/** How a started operation ended. */
export type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** Waits for the operation and reports how it ended, so a late rejection is never left unhandled. */
async function settle<T>(operation: Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await operation }
  } catch (error) {
    return { ok: false, error }
  }
}

/**
 * Waits for operations that are already running, one after the other. All are started before the
 * first is awaited, which is what makes them race. The kit reads no static of the global `Promise`,
 * which a test runner may have replaced.
 *
 * @param started - The running operations.
 * @returns How each ended, in the order given.
 */
export async function settleAll<T>(started: readonly Promise<T>[]): Promise<Outcome<T>[]> {
  const settled = started.map(settle)
  const outcomes: Outcome<T>[] = []
  for (const outcome of settled) outcomes.push(await outcome)
  return outcomes
}
