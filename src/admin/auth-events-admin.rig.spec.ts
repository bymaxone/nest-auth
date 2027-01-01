/**
 * @fileoverview The rig the event log administration specs share: a store that records what it is asked, a hook that
 * records the audit trail, and the service on top of both.
 *
 * @layer Test
 */

import { AuthException } from '@bymax-one/nest-auth'
import type {
  AdminAuditEvent,
  AuthEventRecord,
  IAuthEventRepository,
  IAuthHooks,
  CountAuthEventsParams,
  ListAuthEventsParams
} from '@bymax-one/nest-auth'

import { AdminAuditRunner } from './admin-audit-runner'
import { AuthEventsAdminService } from './auth-events-admin.service'
import type { ListAuthEventsInput } from './auth-events-admin.types'

/** The key every spec derives handles and seals under. */
export const KEY = 'k'.repeat(64)

/** A dashboard administrator of tenant `t1`. */
export const MEMBER = {
  plane: 'dashboard' as const,
  userId: 'u-admin',
  role: 'admin',
  tenantId: 't1'
}
/** A dashboard administrator of tenant `t2`. */
export const OTHER = {
  plane: 'dashboard' as const,
  userId: 'u-other',
  role: 'admin',
  tenantId: 't2'
}
/** A platform administrator. */
export const PLATFORM = { plane: 'platform' as const, userId: 'p1', role: 'root' }
/** The host's own code acting with no user. */
export const SYSTEM = { system: true as const, name: 'import-job' }

/** A read of tenant `t1` over two days. */
export const QUERY: ListAuthEventsInput = {
  tenantId: 't1',
  from: '2026-12-19T00:00:00.000Z',
  to: '2026-12-21T00:00:00.000Z'
}

/** The `events` options a spec may override. */
export interface EventsOverride {
  enabled?: boolean
  storeIp?: 'full' | 'masked'
  storeEmail?: 'full' | 'none'
  timeoutMs?: number
  maxLimit?: number
  maxWindowMs?: number
  defaultLimit?: number
  types?: string[]
}

/** One stored event of tenant `t1`; `n` makes the id, the account and the address distinct. */
export function record(n: number, over: Partial<AuthEventRecord> = {}): AuthEventRecord {
  return {
    id: `e${n}`,
    at: '2026-12-20T10:00:00.000Z',
    type: 'login_failed',
    plane: 'dashboard',
    tenantId: 't1',
    userId: `u${n}`,
    email: `user${n}@example.com`,
    reason: 'invalid_credentials',
    ip: `198.51.100.${n}`,
    userAgent: 'agent',
    sessionFamily: null,
    via: null,
    ...over
  }
}

/** The rig: the service, the calls the store saw, and the audit events the hook saw. */
export interface Rig {
  service: AuthEventsAdminService
  calls: ListAuthEventsParams[]
  signals: (AbortSignal | undefined)[]
  seen: AdminAuditEvent[]
  /** What the store answers next. */
  answer: { value: unknown | (() => Promise<unknown>) }
  /** The parameters of every count the store saw, by reason and by address. */
  counted: CountAuthEventsParams[]
  /** What the store answers to the next count. */
  countAnswer: { value: unknown | (() => Promise<unknown>) }
}

/** A repository whose `list` and counts record what they were asked and answer what the rig says; `append` and `purge` fail the test. */
function eventStore(
  calls: ListAuthEventsParams[],
  signals: (AbortSignal | undefined)[],
  answer: Rig['answer'],
  counts: Pick<Rig, 'counted' | 'countAnswer'>
): IAuthEventRepository {
  const count = async (
    params: CountAuthEventsParams,
    options?: { signal?: AbortSignal }
  ): Promise<never> => {
    counts.counted.push(params)
    signals.push(options?.signal)
    const value = counts.countAnswer.value
    return (
      typeof value === 'function' ? await (value as () => Promise<unknown>)() : value
    ) as never
  }
  const never = (name: string) => (): never => {
    throw new Error(`the event read called ${name}`)
  }
  return {
    append: never('append'),
    countByReason: count,
    countByIp: count,
    purge: never('purge'),
    list: jest.fn(async (params: ListAuthEventsParams, options?: { signal?: AbortSignal }) => {
      calls.push(params)
      signals.push(options?.signal)
      const value = answer.value
      return (typeof value === 'function' ? await (value as () => Promise<unknown>)() : value) as {
        items: AuthEventRecord[]
        nextCursor: string | null
      }
    })
  }
}

/** Builds the service over a store that answers `answer`, and a hook that records every audit event. */
export function rig(
  over: {
    events?: EventsOverride
    store?: boolean
    hook?: IAuthHooks['onAdminAction'] | null
    items?: unknown[]
    nextCursor?: string | null
  } = {}
): Rig {
  const calls: ListAuthEventsParams[] = []
  const signals: (AbortSignal | undefined)[] = []
  const seen: AdminAuditEvent[] = []
  const answer: Rig['answer'] = {
    value: { items: over.items ?? [], nextCursor: over.nextCursor ?? null }
  }
  const counts = { counted: [], countAnswer: { value: [] as unknown } }
  const store = eventStore(calls, signals, answer, counts)
  const hooks: IAuthHooks =
    over.hook === null
      ? {}
      : {
          onAdminAction:
            over.hook ??
            ((event: AdminAuditEvent): void => {
              seen.push(event)
            })
        }
  const events = {
    enabled: true,
    mode: 'best-effort',
    types: [],
    storeEmail: 'full',
    storeIp: 'full',
    maxWindowMs: 31 * 86_400_000,
    maxLimit: 200,
    defaultLimit: 50,
    maxExportRows: 10_000,
    timeoutMs: 5000,
    retentionDays: 90,
    ...over.events
  } as never
  const service = new AuthEventsAdminService(
    { events, hmacKey: KEY },
    over.store === false ? undefined : store,
    new AdminAuditRunner(hooks)
  )
  return { service, calls, signals, seen, answer, ...counts }
}

/** The error code of a rejection and its HTTP status; rethrows anything that is not an `AuthException`. */
export async function refusal(
  call: Promise<unknown>
): Promise<{ status: number; code: string; error: AuthException }> {
  try {
    await call
  } catch (error) {
    if (!(error instanceof AuthException)) throw error
    const body = error.getResponse() as { error: { code: string } }
    return { status: error.getStatus(), code: body.error.code, error }
  }
  throw new Error('The call was not refused.')
}

/**
 * A hook that records `requested` at once and holds every later event until `release`, so a spec can tell whether the
 * code under test waits for the closing event.
 */
export function gatedHook(): {
  hook: IAuthHooks
  held: () => number
  release: () => void
} {
  const gates: Array<() => void> = []
  const hook: IAuthHooks = {
    onAdminAction: (event) =>
      event.outcome === 'requested'
        ? undefined
        : new Promise<void>((resolve) => {
            gates.push(resolve)
          })
  }
  return { hook, held: () => gates.length, release: () => gates.splice(0).forEach((g) => g()) }
}

/** Whether `call` has not settled after the other pending work has run. */
export async function stillPending(call: Promise<unknown>): Promise<boolean> {
  let settled = false
  call.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    }
  )
  await new Promise<void>((resolve) => setImmediate(resolve))
  return !settled
}

describe('the event log rig', () => {
  it('names a call that was not refused, and rethrows an error that is not an AuthException', async () => {
    await expect(refusal(Promise.resolve())).rejects.toThrow('The call was not refused.')
    await expect(refusal(Promise.reject(new Error('plain')))).rejects.toThrow('plain')
  })

  it('builds rows that differ in id, account, email and address', () => {
    const [a, b] = [record(1), record(2)]
    expect([a.id, a.userId, a.email, a.ip]).not.toEqual([b.id, b.userId, b.email, b.ip])
  })
})
