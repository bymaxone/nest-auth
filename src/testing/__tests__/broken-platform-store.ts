/**
 * @fileoverview A platform user store that is sound except in the one way a defect names: a keyset on the
 * time alone, a lock apart for each write method, a pair compared outside the atomic step, a unique
 * index that tells letter cases apart, a guard that reads only the first blocked status, full rows on a
 * filtered read, and a filter applied after the page is cut. `handWritten` is the control: every hand-written
 * method in place and no defect, which must pass every case, so that a failure of a wrong store is its
 * defect's and not a second bug in this file. Every defect is a real way a store breaks
 * the rules of the port, written down so that the kit's cases can be shown to reject it. Spec-only.
 *
 * @layer Testing
 */

import { AUTH_ERROR_CODES } from '../../server/errors/auth-error-codes'
import { AuthException } from '../../server/errors/auth-exception'
import type {
  AuthPlatformUser,
  IPlatformUserRepository,
  ListPlatformUsersParams,
  PlatformUserPage,
  SafeAuthPlatformUser,
  UpdatePlatformRoleParams,
  UpdatePlatformStatusGuardedParams
} from '../../server/interfaces/platform-user-repository.interface'
import {
  buildPlatformUserStore,
  type InMemoryPlatformUserStore,
  type PlatformStoreBehavior
} from '../in-memory-platform-user-store'

/** The ways the store can be broken. */
export type Defect =
  | 'handWritten'
  | 'keysetOnTimeOnly'
  | 'separateLocks'
  | 'pairOutsideTheStep'
  | 'caseSensitiveIndex'
  | 'firstBlockedStatusOnly'
  | 'fullRowsWhenFiltered'
  | 'filterAfterTheLimit'

/** UUIDs ordered by their bytes, what the shipped store does. */
const BYTES: PlatformStoreBehavior = {
  newId: () => crypto.randomUUID(),
  compareIds: (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))
}

/** Lets every write already started reach its next step: the gap a non-atomic store leaves open. */
const gap = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve()
}

/** Runs one job at a time, in the order they were queued. */
function queue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job)
    tail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }
}

const blockedIn = (status: string, blocked: readonly string[] | undefined): boolean =>
  blocked?.some((b) => b.toLowerCase() === status.toLowerCase()) ?? false

const holdsElsewhere = (
  rows: Map<string, AuthPlatformUser>,
  row: AuthPlatformUser,
  blocked: readonly string[] | undefined
): boolean =>
  [...rows.values()].some(
    (other) => other.id !== row.id && other.role === row.role && !blockedIn(other.status, blocked)
  )

/** The safe projection, by name. */
function safe(row: AuthPlatformUser): SafeAuthPlatformUser {
  const { passwordHash: _hash, mfaSecret: _secret, mfaRecoveryCodes: _codes, ...rest } = row
  return rest
}

/** A read keyed on `(time, id)` or, with the defect, on the time alone; it filters before or after the page. */
function brokenList(
  rows: Map<string, AuthPlatformUser>,
  defects: ReadonlySet<Defect>,
  compareIds: PlatformStoreBehavior['compareIds']
): (params: ListPlatformUsersParams) => Promise<PlatformUserPage> {
  const newestFirst = (a: AuthPlatformUser, b: AuthPlatformUser): number =>
    b.createdAt.getTime() - a.createdAt.getTime() || compareIds(b.id, a.id)
  return async (params) => {
    const sorted = [...rows.values()].sort(newestFirst)
    const [time, id] = String(params.cursor).split('|')
    const at = Number(time)
    const started =
      params.cursor === undefined || Number.isNaN(at)
        ? sorted
        : sorted.filter((row) =>
            defects.has('keysetOnTimeOnly')
              ? row.createdAt.getTime() < at
              : newestFirst(row, { ...row, createdAt: new Date(at), id: id ?? '' }) > 0
          )
    const needle = params.query?.toLowerCase()
    const matches = (row: AuthPlatformUser): boolean =>
      (needle === undefined ||
        row.name.toLowerCase().includes(needle) ||
        row.email.toLowerCase().includes(needle)) &&
      (params.statuses === undefined || params.statuses.includes(row.status))
    const window = defects.has('filterAfterTheLimit')
      ? started.slice(0, params.limit)
      : started.filter(matches)
    const page = (defects.has('filterAfterTheLimit') ? window.filter(matches) : window).slice(
      0,
      params.limit
    )
    const last = window.slice(0, params.limit).at(-1)
    const more = (defects.has('filterAfterTheLimit') ? started : window).length > params.limit
    const filtered = params.query !== undefined || params.statuses !== undefined
    return {
      items: page.map((row) =>
        defects.has('fullRowsWhenFiltered') && filtered
          ? ({ ...row } as SafeAuthPlatformUser)
          : safe(row)
      ),
      nextCursor:
        more && last !== undefined ? `${String(last.createdAt.getTime())}|${last.id}` : null
    }
  }
}

/** What the hand-written methods share: the rows, the defects and the way ids are given out. */
interface Ctx {
  rows: Map<string, AuthPlatformUser>
  broken: ReadonlySet<Defect>
  behavior: PlatformStoreBehavior
  emailTaken: () => Error
}

/** The blocked statuses as the store reads them: all of them, or only the first with that defect. */
const blockedOf = (c: Ctx, listed: readonly string[] | undefined): readonly string[] | undefined =>
  c.broken.has('firstBlockedStatusOnly') ? listed?.slice(0, 1) : listed

/** `updateRole`, with its atomic step moved or split by the defects. */
async function roleWrite(
  c: Ctx,
  p: UpdatePlatformRoleParams
): Promise<'ok' | 'not_found' | 'role_changed' | 'last_admin'> {
  const row = c.rows.get(p.userId)
  if (row === undefined) return 'not_found'
  if (row.role !== p.expectedRole || row.status !== p.expectedStatus) return 'role_changed'
  const check = (): boolean =>
    row.role === p.protectedRole &&
    p.role !== p.protectedRole &&
    !holdsElsewhere(c.rows, row, blockedOf(c, p.blockedStatuses))
  if (c.broken.has('pairOutsideTheStep')) await gap()
  if (check()) return 'last_admin'
  if (c.broken.has('separateLocks')) await gap()
  row.role = p.role
  return 'ok'
}

/** `updateStatusGuarded`, with its atomic step moved or split by the defects. */
async function statusWrite(
  c: Ctx,
  p: UpdatePlatformStatusGuardedParams
): Promise<'ok' | 'not_found' | 'status_changed' | 'last_admin'> {
  const row = c.rows.get(p.userId)
  if (row === undefined) return 'not_found'
  if (row.status !== p.expectedStatus || row.role !== p.expectedRole) return 'status_changed'
  const check = (): boolean =>
    row.role === p.protectedRole &&
    blockedIn(p.status, blockedOf(c, p.blockedStatuses)) &&
    !holdsElsewhere(c.rows, row, blockedOf(c, p.blockedStatuses))
  if (c.broken.has('pairOutsideTheStep')) await gap()
  if (check()) return 'last_admin'
  if (c.broken.has('separateLocks')) await gap()
  row.status = p.status
  return 'ok'
}

/** `create`: a pre-check, a gap, then the check that stores, exact or ignoring case with the defect. */
async function createRow(
  c: Ctx,
  data: Parameters<NonNullable<IPlatformUserRepository['create']>>[0]
): Promise<AuthPlatformUser> {
  const lower = data.email.toLowerCase()
  if ([...c.rows.values()].some((row) => row.email.toLowerCase() === lower)) throw c.emailTaken()
  await gap()
  const exact = c.broken.has('caseSensitiveIndex')
  if (
    [...c.rows.values()].some((row) =>
      exact ? row.email === data.email : row.email.toLowerCase() === lower
    )
  ) {
    throw c.emailTaken()
  }
  const now = new Date()
  const row: AuthPlatformUser = {
    id: c.behavior.newId(),
    email: data.email,
    name: data.name,
    passwordHash: data.passwordHash,
    role: data.role,
    status: data.status,
    mfaEnabled: false,
    lastLoginAt: null,
    updatedAt: now,
    createdAt: now
  }
  c.rows.set(row.id, row)
  return { ...row }
}

/** The write methods, each behind its own queue with `separateLocks`, and alone otherwise. */
function brokenWrites(c: Ctx): Pick<IPlatformUserRepository, 'updateRole' | 'updateStatusGuarded'> {
  const roleLock = queue()
  const statusLock = queue()
  const split = c.broken.has('separateLocks')
  const methods: Pick<IPlatformUserRepository, 'updateRole' | 'updateStatusGuarded'> = {
    updateRole: async (p) =>
      await (split ? roleLock(async () => await roleWrite(c, p)) : roleWrite(c, p)),
    updateStatusGuarded: async (p) =>
      await (split ? statusLock(async () => await statusWrite(c, p)) : statusWrite(c, p))
  }
  return methods
}

/** Whether any of `names` is among the defects. */
const hasAny = (c: Ctx, names: readonly Defect[]): boolean => names.some((n) => c.broken.has(n))

/** A store of the same rules as the shipped one, broken in the ways `defects` names. */
export function brokenStore(
  defects: readonly Defect[],
  behavior: PlatformStoreBehavior = BYTES
): InMemoryPlatformUserStore {
  const rows = new Map<string, AuthPlatformUser>()
  const emailTaken = (): Error => new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
  const c: Ctx = { rows, broken: new Set(defects), behavior, emailTaken }
  const control = c.broken.has('handWritten')
  const list =
    control || hasAny(c, ['keysetOnTimeOnly', 'fullRowsWhenFiltered', 'filterAfterTheLimit'])
  const writes =
    control || hasAny(c, ['separateLocks', 'pairOutsideTheStep', 'firstBlockedStatusOnly'])
  return {
    ...buildPlatformUserStore({ emailTaken }, behavior, rows),
    ...(control || c.broken.has('caseSensitiveIndex')
      ? { create: async (d) => await createRow(c, d) }
      : {}),
    ...(list ? { list: brokenList(rows, c.broken, behavior.compareIds) } : {}),
    ...(writes ? brokenWrites(c) : {})
  }
}
