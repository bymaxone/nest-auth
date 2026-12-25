/**
 * @fileoverview What the create and update cases of the tenant registry kit share: racing calls, the
 * comparison of a stored row with the one given, and fresh values for a patch.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  NewAuthTenant,
  TenantPatch
} from '../server/interfaces/tenant-registry.interface'
import { isTenantConflict, type TenantConflictField } from '../shared/utils/tenant-conflict'
import { expectThat, must, timeOf, type TenantKit } from './tenant-registry-case-kit'

/** Starts a call now and turns its rejection into an answer, so two calls can run side by side with no unhandled rejection. */
export async function settle<T>(call: Promise<T>): Promise<T | 'rejected'> {
  try {
    return await call
  } catch {
    return 'rejected'
  }
}

/** Starts a call now and keeps what it rejected with, or `null` when it resolved, so a race can be read afterwards. */
async function rejectedWith(call: Promise<unknown>): Promise<unknown> {
  try {
    await call
    return null
  } catch (error) {
    return error
  }
}

/**
 * Runs calls side by side that all take one value only one of them may hold, and asserts that exactly one
 * wins and every loser rejects with a `tenantConflict` naming the field. A race that offers a value
 * the registry may refuse for another reason, such as a domain that is not lower case, passes
 * `conflictRequired` as `false`: the loser then may reject with any error.
 */
export async function expectOneWinner(
  calls: readonly Promise<unknown>[],
  field: TenantConflictField,
  conflictRequired = true
): Promise<void> {
  const watched = calls.map(rejectedWith)
  const errors: unknown[] = []
  for (const outcome of watched) errors.push(await outcome)
  const winners = errors.filter((error) => error === null).length
  expectThat(
    winners === 1,
    `concurrent writes that take one ${field} must have exactly one winner, not ${winners}`
  )
  const loser = errors.find((error) => error !== null)
  expectThat(
    !conflictRequired || (isTenantConflict(loser) && loser.field === field),
    `the loser of a race for one ${field} must reject with tenantConflict naming \`${field}\``
  )
}

/** The patch that renames a tenant; every case that only needs some applied change builds it here. */
export const renamed = (displayName: string): TenantPatch => ({ displayName })

/** A list of the given values; a case builds its lists here so none is written out as a literal a mutation could empty. */
export const listOf = (...values: string[]): string[] => values

/** A metadata map of one entry, built without a literal a mutation could empty or blank. */
export const mapOf = (key: string, value: string): Record<string, string> =>
  Object.fromEntries(new Map<string, string>().set(key, value))

/** A text no other fresh tenant holds, to give a field a value a case can tell from every other. */
export const tag = (kit: TenantKit): string => String(kit.fresh().hostLabel)

/** The upper-case form of a text, which must differ from the text, so a case about case never compares a text with itself. */
export function shouted(text: string): string {
  const upper = text.toUpperCase()
  expectThat(
    upper !== text,
    `a text used to test case folding must hold a lower-case letter: ${text}`
  )
  return upper
}

/** A domain no other fresh tenant holds. */
export const freshDomain = (kit: TenantKit): string => String(kit.fresh().domains[0])

/** How each stored field is read for a comparison: instants as epoch milliseconds, lists and maps in a fixed order. */
const COMPARED: Record<keyof NewAuthTenant, (row: NewAuthTenant) => unknown> = {
  id: (row) => row.id,
  hostLabel: (row) => row.hostLabel,
  domains: (row) => [...row.domains].sort(),
  displayName: (row) => row.displayName,
  status: (row) => row.status,
  createdAt: (row) => timeOf(row.createdAt),
  suspendedAt: (row) => timeOf(row.suspendedAt),
  deletionScheduledFor: (row) => timeOf(row.deletionScheduledFor),
  metadata: (row) => Object.entries(row.metadata).sort()
}

/** The names of the fields in which two rows differ. */
export function differingFields(a: NewAuthTenant, b: NewAuthTenant): string[] {
  return Object.entries(COMPARED)
    .filter(([, read]) => JSON.stringify(read(a)) !== JSON.stringify(read(b)))
    .map(([field]) => field)
}

/** Fails, naming the fields, unless a row holds every field of the one it should equal. */
export function expectSameRow(
  found: AuthTenant | null,
  wanted: NewAuthTenant,
  what: string
): AuthTenant {
  const row = must(found)
  const wrong = differingFields(row, wanted)
  expectThat(
    wrong.length === 0,
    `${what} must hold every field as given, but differs in ${wrong.join()}`
  )
  return row
}

/**
 * Asserts that the loser of a create race left nothing: of the two tenants offered, the one whose row is
 * stored is the winner, and the loser's id, label and domains resolve to nothing unless the winner holds them.
 */
export async function expectLoserLeftNothing(
  kit: TenantKit,
  offered: readonly [NewAuthTenant, NewAuthTenant]
): Promise<void> {
  const { registry } = kit
  const [stored0, stored1] = [
    await registry.findById(offered[0].id),
    await registry.findById(offered[1].id)
  ]
  const won = (input: NewAuthTenant, row: AuthTenant | null): boolean =>
    row !== null && row.displayName === input.displayName
  const [winner, loser] = won(offered[0], stored0)
    ? [offered[0], offered[1]]
    : [offered[1], offered[0]]
  expectThat(
    won(winner, won(offered[0], stored0) ? stored0 : stored1),
    'a create race must store its winner'
  )
  const held = new Set(winner.domains.map((domain) => domain.toLowerCase()))
  const message = 'the loser of a create race must leave its id, label and domains free'
  expectThat(loser.id === winner.id || (await registry.findById(loser.id)) === null, message)
  expectThat(
    loser.hostLabel === null ||
      loser.hostLabel.toLowerCase() === winner.hostLabel?.toLowerCase() ||
      (await registry.findByHostLabel(loser.hostLabel)) === null,
    message
  )
  for (const domain of loser.domains)
    expectThat(
      held.has(domain.toLowerCase()) || (await registry.findByDomain(domain)) === null,
      message
    )
}
