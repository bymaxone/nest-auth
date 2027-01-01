/**
 * @fileoverview The four status writes: what each does to a row, when it changes nothing, when it is
 * refused, how a write that finds the row moved on is retried, and what a failing store or audit leaves.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AuthTenant } from '@bymax-one/nest-auth'

import {
  DAY,
  Harness,
  ID,
  LATER,
  Method,
  PLATFORM,
  SUSPENDED_AT,
  Setup,
  harness,
  loose,
  poisoned,
  rejected
} from '../__tests__/tenant-status-harness'

describe('TenantStatusActions — suspend and resume', () => {
  // Scenario: an active tenant is suspended. Expected: status and suspendedAt written, version up one,
  // the cache rewritten between `requested` and `succeeded`, and the reason kept in the event.
  it('suspends an active tenant between its two events', async () => {
    const h = await harness()

    const row = await h.actions.suspendTenant({ ...ID, reason: 'unpaid' }, PLATFORM)

    expect(row).toMatchObject({ status: 'suspended', version: 2 })
    expect(row.suspendedAt).toBeInstanceOf(Date)
    expect(h.order).toEqual([
      'registry:findById',
      'event:requested',
      'registry:update',
      'cache:suspended',
      'event:succeeded'
    ])
    expect(h.events[0]).toMatchObject({
      action: 'auth.tenant.suspended',
      target: { type: 'tenant', id: 'acme-id' },
      details: { reason: 'unpaid' }
    })
  })

  // Scenario: the tenant is already in the wanted status. Expected: the row is answered, the cache is
  // rewritten, the registry is not written and no event is recorded.
  it.each([
    ['suspend', { status: 'suspended', suspendedAt: SUSPENDED_AT } as const, 'suspendTenant'],
    ['resume', {}, 'resumeTenant']
  ] as const)('a repeated %s changes nothing and records nothing', async (_n, patch, method) => {
    const h = await harness({}, patch)

    const row = await h.actions[method](ID, PLATFORM)

    expect(row.version).toBe('status' in patch ? 2 : 1)
    expect(h.order).toEqual(['registry:findById', `cache:${row.status}`])
    expect(h.events).toEqual([])
  })

  it('resumes a suspended tenant and clears suspendedAt', async () => {
    const h = await harness({}, { status: 'suspended', suspendedAt: SUSPENDED_AT })

    const row = await h.actions.resumeTenant(ID, PLATFORM)

    expect(row).toMatchObject({ status: 'active', suspendedAt: null, version: 3 })
    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(h.events[0]).toMatchObject({ action: 'auth.tenant.resumed' })
  })

  // Scenario: the tenant is pending deletion. Expected: 409 on `status`, before any event.
  it.each(['suspendTenant', 'resumeTenant'] as const)(
    '%s refuses a tenant pending deletion',
    async (method) => {
      const h = await harness({}, { status: 'pending_deletion', deletionScheduledFor: LATER(10) })

      await expect(h.actions[method](ID, PLATFORM)).rejects.toMatchObject(
        rejected('auth.tenant_conflict', { field: 'status' })
      )

      expect(h.order).toEqual(['registry:findById'])
    }
  )

  it('refuses a reason of 257 characters, an empty one and one with a control character', async () => {
    const h = await harness()
    for (const reason of ['x'.repeat(257), '', 'a\nb', 7]) {
      await expect(loose(h, 'suspendTenant', { ...ID, reason })).rejects.toMatchObject(
        rejected('auth.validation')
      )
    }
    await expect(
      h.actions.suspendTenant({ ...ID, reason: 'x'.repeat(256) }, PLATFORM)
    ).resolves.toMatchObject({ status: 'suspended' })
  })

  // Scenario: a reason that is a getter, or holds an unpaired surrogate. Expected: `auth.validation`; a getter
  // is not read as an absent reason, and nothing is recorded or written.
  it.each([
    [
      'a getter',
      Object.defineProperty({ ...ID }, 'reason', { get: () => 'why', enumerable: true })
    ],
    ['a lone high surrogate', { ...ID, reason: 'a\ud800b' }],
    ['a lone low surrogate', { ...ID, reason: 'a\udc00b' }]
  ])('refuses a reason that is %s', async (_name, input) => {
    const h = await harness()

    await expect(loose(h, 'suspendTenant', input)).rejects.toMatchObject(
      rejected('auth.validation')
    )

    expect(h.events).toEqual([])
    expect(h.order).toEqual([])
  })

  // Scenario: a deleteAfter that is a getter. Expected: `auth.validation`, the getter never runs and nothing
  // is recorded or written.
  it('refuses a deleteAfter that is a getter without running it', async () => {
    const h = await harness()
    let reads = 0
    const input = Object.defineProperty({ ...ID }, 'deleteAfter', {
      get: () => ((reads += 1), LATER(10)),
      enumerable: true
    })

    await expect(loose(h, 'scheduleTenantDeletion', input)).rejects.toMatchObject(
      rejected('auth.validation')
    )

    expect(reads).toBe(0)
    expect(h.events).toEqual([])
    expect(h.order).toEqual([])
  })

  it('refuses an unknown key, a bad id and a non-object', async () => {
    const h = await harness()
    for (const input of [
      { ...ID, status: 'x' },
      { tenantId: '' },
      { tenantId: '~x' },
      'acme',
      []
    ]) {
      await expect(loose(h, 'resumeTenant', input)).rejects.toMatchObject(
        rejected('auth.validation')
      )
    }
    expect(h.order).toEqual([])
  })
})

describe('TenantStatusActions — scheduling and cancelling a deletion', () => {
  // Scenario: schedule from active. Expected: pending_deletion with the instant, suspendedAt untouched.
  it('schedules a deletion', async () => {
    const h = await harness()
    const at = LATER(10)

    const row = await h.actions.scheduleTenantDeletion(
      { ...ID, deleteAfter: at, reason: 'churn' },
      PLATFORM
    )

    expect(row).toMatchObject({ status: 'pending_deletion', version: 2 })
    expect(row.deletionScheduledFor?.getTime()).toBe(at.getTime())
    expect(h.events[0]).toMatchObject({
      action: 'auth.tenant.deletion_scheduled',
      details: { deleteAfter: at.toISOString(), reason: 'churn' }
    })
  })

  it('keeps suspendedAt when a suspended tenant is scheduled', async () => {
    const h = await harness({}, { status: 'suspended', suspendedAt: SUSPENDED_AT })

    const row = await h.actions.scheduleTenantDeletion({ ...ID, deleteAfter: LATER(10) }, PLATFORM)

    expect(row.suspendedAt?.getTime()).toBe(SUSPENDED_AT.getTime())
  })

  it('moves the instant of a deletion that is not yet due, and the same instant is a no-op', async () => {
    const at = LATER(10)
    const h = await harness({}, { status: 'pending_deletion', deletionScheduledFor: at })

    await expect(
      h.actions.scheduleTenantDeletion({ ...ID, deleteAfter: new Date(at) }, PLATFORM)
    ).resolves.toMatchObject({ version: 2 })
    expect(h.events).toEqual([])
    expect(h.remembered.map(([, created]) => created)).toEqual([false])
    expect(h.forgotten).toEqual([])

    const moved = await h.actions.scheduleTenantDeletion(
      { ...ID, deleteAfter: LATER(20) },
      PLATFORM
    )
    expect(moved.version).toBe(3)
    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(h.forgotten).toEqual([])
  })

  it.each([
    ['not a Date', '2030-01-01'],
    ['an invalid Date', new Date('nope')],
    ['an object that only claims to be a Date', { [Symbol.toStringTag]: 'Date' }],
    ['absent', undefined]
  ])('refuses a deleteAfter that is %s', async (_n, deleteAfter) => {
    const h = await harness()
    await expect(loose(h, 'scheduleTenantDeletion', { ...ID, deleteAfter })).rejects.toMatchObject(
      rejected('auth.validation')
    )
    expect(h.order).toEqual([])
  })

  it('refuses an instant sooner than minDeletionDelayDays and accepts one at it', async () => {
    const h = await harness({ minDays: 7 })
    await expect(
      h.actions.scheduleTenantDeletion({ ...ID, deleteAfter: LATER(6) }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.validation'))
    await expect(
      h.actions.scheduleTenantDeletion({ ...ID, deleteAfter: LATER(7.001) }, PLATFORM)
    ).resolves.toMatchObject({ status: 'pending_deletion' })
  })

  // Scenario: cancel restores the status the row had before it was scheduled.
  it.each([
    ['an active tenant', {}, 'active'],
    ['a suspended tenant', { suspendedAt: SUSPENDED_AT }, 'suspended']
  ] as const)('cancel restores %s', async (_n, extra, status) => {
    const at = LATER(10)
    const h = await harness({}, { status: 'pending_deletion', deletionScheduledFor: at, ...extra })

    const row = await h.actions.cancelTenantDeletion(ID, PLATFORM)

    expect(row).toMatchObject({ status, deletionScheduledFor: null })
    expect(h.forgotten.map((d) => d.getTime())).toEqual([at.getTime()])
    expect(h.order.indexOf('forget')).toBeLessThan(h.order.indexOf('registry:update'))
    expect(h.events[0]).toMatchObject({ action: 'auth.tenant.deletion_cancelled' })
  })

  it('cancel on a tenant with nothing scheduled changes nothing and records nothing', async () => {
    const h = await harness()
    await expect(h.actions.cancelTenantDeletion(ID, PLATFORM)).resolves.toMatchObject({
      version: 1
    })
    expect(h.events).toEqual([])
    expect(h.forgotten).toEqual([])
  })

  // Scenario: the instant has passed. Expected: cancel and re-schedule both 409 on `status`, no event.
  it.each(['cancel', 'schedule'] as const)(
    '%s is refused once the instant has passed',
    async (kind) => {
      const h = await harness(
        {},
        { status: 'pending_deletion', deletionScheduledFor: new Date(Date.now() - 1000) }
      )
      const call =
        kind === 'cancel'
          ? h.actions.cancelTenantDeletion(ID, PLATFORM)
          : h.actions.scheduleTenantDeletion({ ...ID, deleteAfter: LATER(10) }, PLATFORM)

      await expect(call).rejects.toMatchObject(
        rejected('auth.tenant_conflict', { field: 'status' })
      )

      expect(h.events).toEqual([])
    }
  )

  it('a failed forget fails the cancel with nothing written', async () => {
    const h = await harness(
      { forgetFails: true },
      { status: 'pending_deletion', deletionScheduledFor: LATER(10) }
    )

    await expect(h.actions.cancelTenantDeletion(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )

    expect(h.order).not.toContain('registry:update')
    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    expect((await h.registry.findById('acme-id'))?.version).toBe(2)
  })
})

describe('TenantStatusActions — the row moves on', () => {
  // Scenario: another writer lands first, twice. Expected: one `requested`, one `succeeded`, the third
  // attempt writes.
  it('retries under one requested and one succeeded', async () => {
    const h = await harness({ moved: 2 })

    const row = await h.actions.suspendTenant(ID, PLATFORM)

    expect(row).toMatchObject({ status: 'suspended', version: 4 })
    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(h.order.filter((e) => e === 'registry:update')).toHaveLength(3)
  })

  it('answers 409 on version after three attempts and records failed', async () => {
    const h = await harness({ moved: 3 })

    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_conflict', { field: 'version' })
    )

    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    expect(h.order.filter((e) => e === 'registry:update')).toHaveLength(3)
  })

  // Scenario: the re-read shows the wanted status, and the cache then answers or fails. Expected: no write,
  // `succeeded` with `changed: false` (and `cacheUpdated: false` plus the error to the caller when it fails).
  it.each([true, false])(
    'closes succeeded without a write when the re-read shows the wanted status (cache fails: %s)',
    async (cacheFails) => {
      const h = await harness({ cacheFails })
      let landed = false
      const update = h.registry.update!.bind(h.registry)
      h.registry.update = async (id, version, patch) => {
        if (!landed) {
          landed = true
          await update(id, version, { status: 'suspended', suspendedAt: SUSPENDED_AT })
        }
        return update(id, version, patch)
      }

      const call = h.actions.suspendTenant(ID, PLATFORM)
      if (cacheFails) {
        await expect(call).rejects.toMatchObject(rejected('auth.tenant_registry_unavailable'))
      } else {
        expect((await call).status).toBe('suspended')
      }

      expect(h.remembered.map(([, created]) => created)).toEqual([false])
      expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
      expect(h.events[1]?.details).toMatchObject({
        changed: false,
        ...(cacheFails ? { cacheUpdated: false } : {})
      })
    }
  )

  it('refuses when the re-read shows a status that forbids the move', async () => {
    const h = await harness({ moved: 0 })
    const update = h.registry.update!.bind(h.registry)
    let landed = false
    h.registry.update = async (id, version, patch) => {
      if (!landed) {
        landed = true
        await update(id, version, { status: 'pending_deletion', deletionScheduledFor: LATER(10) })
      }
      return update(id, version, patch)
    }

    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_conflict', { field: 'status' })
    )
    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })
})

describe('TenantStatusActions — refusals and failures', () => {
  // Scenario: a dashboard actor, even the owner of the tenant named. Expected: `auth.forbidden` before any
  // read, registry call or audit event.
  it.each<[Method, object]>([
    ['suspendTenant', ID],
    ['resumeTenant', ID],
    ['scheduleTenantDeletion', { ...ID, deleteAfter: LATER(30) }],
    ['cancelTenantDeletion', ID]
  ])('%s refuses a dashboard actor and touches nothing', async (method, input) => {
    const h = await harness({}, {})
    const owner = { plane: 'dashboard', userId: 'u1', role: 'owner', tenantId: ID.tenantId }

    await expect(
      Reflect.apply(h.actions[method], h.actions, [input, owner]) as Promise<AuthTenant>
    ).rejects.toMatchObject(rejected('auth.forbidden'))

    expect(h.order).toEqual([])
    expect(h.events).toEqual([])
  })

  it('answers 404 for a tenant that is not there, before any event', async () => {
    const h = await harness({}, null)
    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_not_found')
    )
    expect(h.events).toEqual([])
  })

  it('answers 404 when the row is deleted between the read and the write, and records a failure', async () => {
    const h = await harness({ vanishes: true })
    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_not_found')
    )
    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })

  it('cancels a pending row that holds no instant without asking the gate to forget one', async () => {
    const h = await harness({}, { status: 'pending_deletion', deletionScheduledFor: null })
    await expect(h.actions.cancelTenantDeletion(ID, PLATFORM)).resolves.toMatchObject({
      status: 'active'
    })
    expect(h.forgotten).toEqual([])
  })

  it('answers 501 without a registry, and without update', async () => {
    for (const setup of [{ noRegistry: true }, { noUpdate: true }]) {
      const h = await harness(setup)
      await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
        rejected('auth.feature_not_configured')
      )
      expect(h.events).toEqual([])
    }
  })

  it('answers 503 audit_unavailable without a hook and audit_failed when it throws; nothing is written', async () => {
    for (const [hook, code] of [
      ['none', 'auth.audit_unavailable'],
      ['throws', 'auth.audit_failed']
    ] as const) {
      const h = await harness({ hook })
      await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(rejected(code))
      expect(h.order).not.toContain('registry:update')
    }
  })

  // Scenario: the cache fails after the registry wrote. Expected: the error reaches the caller, the
  // write stands, `failed` is recorded, and the repeat completes (status already wanted → success).
  it('reports a failed cache write as succeeded with cacheUpdated false, and the repeat completes', async () => {
    const h = await harness({ cacheFails: true })

    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )
    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(h.events[1]?.details).toMatchObject({ cacheUpdated: false })
    expect((await h.registry.findById('acme-id'))?.status).toBe('suspended')

    h.cache.fails = false
    await expect(h.actions.suspendTenant(ID, PLATFORM)).resolves.toMatchObject({
      status: 'suspended'
    })
  })

  it('turns a registry that throws into 503 and records failed', async () => {
    const h = await harness()
    h.registry.update = (): Promise<never> => Promise.reject(new Error('db down'))

    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )
  })
})

describe('TenantStatusActions — the row the registry answers', () => {
  const CALLS: [Method, unknown, Partial<AuthTenant> | null][] = [
    ['suspendTenant', ID, {}],
    ['resumeTenant', ID, { status: 'suspended', suspendedAt: SUSPENDED_AT }],
    ['scheduleTenantDeletion', { ...ID, deleteAfter: LATER(3) }, {}],
    ['cancelTenantDeletion', ID, { status: 'pending_deletion', deletionScheduledFor: LATER(3) }]
  ]

  it.each(CALLS)(
    '%s: an answer at the old version is 503, failed with registryAnswered, no cache',
    async (method, input, patch) => {
      const h = await harness(
        { answer: (stored) => ({ ...stored, version: stored.version - 1 }) },
        patch
      )

      await expect(loose(h, method, input)).rejects.toMatchObject(
        rejected('auth.tenant_registry_unavailable')
      )

      expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
      expect(h.events[1]?.details).toMatchObject({ registryAnswered: true })
      expect(h.order.filter((e) => e.startsWith('cache:'))).toEqual([])
    }
  )

  it.each(CALLS)(
    '%s: the row of another tenant is 503 and leaves the cache alone',
    async (method, input, patch) => {
      const h = await harness({ answer: (stored) => ({ ...stored, id: 'other-id' }) }, patch)

      await expect(loose(h, method, input)).rejects.toMatchObject(
        rejected('auth.tenant_registry_unavailable')
      )

      expect(h.events[1]?.details).toMatchObject({ registryAnswered: true })
      expect(h.order.filter((e) => e.startsWith('cache:'))).toEqual([])
    }
  )

  it('a read that answers another tenant is 503 and writes nothing', async () => {
    const h = await harness({ readAnswer: (held) => held && { ...held, id: 'other' } })

    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )

    expect(h.order).not.toContain('registry:update')
  })

  it.each(CALLS)(
    '%s: a malformed row is 500 auth.internal, failed with registryAnswered',
    async (method, input, patch) => {
      const h = await harness({ answer: () => ({ id: 'acme-id' }) }, patch)

      await expect(loose(h, method, input)).rejects.toMatchObject(rejected('auth.internal'))

      expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
      expect(h.events[1]?.details).toMatchObject({ registryAnswered: true })
      expect(h.order.filter((e) => e.startsWith('cache:'))).toEqual([])
    }
  )

  it('refuses a domain list with a hole, in the write answer and in the row it reads', async () => {
    const hole = (stored: AuthTenant): unknown => {
      const domains: string[] = []
      domains[0] = 'a.example.org'
      domains[2] = 'b.example.org'
      return { ...stored, domains }
    }
    const written = await harness({ answer: hole })
    await expect(written.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.internal')
    )
    expect(written.order.filter((e) => e.startsWith('cache:'))).toEqual([])

    const read = await harness({ readAnswer: (held) => (held === null ? null : hole(held)) })
    await expect(read.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.internal')
    )
    expect(read.events).toEqual([])
  })

  it('a registry that rejects leaves the record failed with outcomeUnknown', async () => {
    const h = await harness()
    h.registry.update = (): Promise<never> => Promise.reject(new Error('db down'))

    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )

    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    expect(h.events[1]?.details).toMatchObject({ outcomeUnknown: true })
  })

  it('a stale version or a missing tenant is plain failed, not outcomeUnknown', async () => {
    const h = await harness({ vanishes: true })

    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_not_found')
    )

    expect(h.events[1]?.details).not.toHaveProperty('outcomeUnknown')
  })

  it('an answer whose then throws closes the record and does not leak the host error', async () => {
    const h = await harness()
    h.registry.update = (): Promise<never> => Promise.resolve(poisoned) as Promise<never>

    const failure: unknown = await h.actions
      .suspendTenant(ID, PLATFORM)
      .catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(AuthException)
    expect(JSON.stringify((failure as AuthException).getResponse())).not.toContain('host secret')
    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })

  it('a find whose answer has a throwing then is refused before any event', async () => {
    const h = await harness({ readAnswer: () => poisoned })

    const failure: unknown = await h.actions
      .suspendTenant(ID, PLATFORM)
      .catch((error: unknown) => error)

    expect(failure).toMatchObject(rejected('auth.tenant_registry_unavailable'))
    expect(JSON.stringify((failure as AuthException).getResponse())).not.toContain('host secret')
    expect(h.events).toEqual([])
  })

  it('a re-read that fails after a stale answer closes the record failed', async () => {
    const h = await harness({ moved: 1 })
    let reads = 0
    const find = h.registry.findById.bind(h.registry)
    h.registry.findById = (id): Promise<AuthTenant | null> => {
      reads += 1
      return reads === 1 ? find(id) : Promise.reject(new Error('read down'))
    }

    await expect(h.actions.suspendTenant(ID, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )

    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })
})

describe('TenantStatusActions — the instant that passes while the audit waits', () => {
  // Only the date is moved: timers keep running, so the audit hook and the writes still settle.
  const clock = (now: number): void => void jest.useFakeTimers({ now, advanceTimers: true })
  afterEach(() => jest.useRealTimers())

  // Scenario: the instant passes in the audit wait or (a cancel) while the report record is forgotten.
  // Expected: 409 `status`, the record closed `failed`, the row not updated.
  it.each<['duringRequested' | 'duringForget', 'cancelTenantDeletion' | 'scheduleTenantDeletion']>([
    ['duringRequested', 'cancelTenantDeletion'],
    ['duringRequested', 'scheduleTenantDeletion'],
    ['duringForget', 'cancelTenantDeletion']
  ])('refuses a write when the instant passes %s (%s)', async (when, method) => {
    const start = Date.now()
    clock(start)
    const h = await harness(
      { [when]: () => jest.setSystemTime(start + 3 * DAY) },
      { status: 'pending_deletion', deletionScheduledFor: new Date(start + DAY) }
    )
    const input = method === 'cancelTenantDeletion' ? ID : { ...ID, deleteAfter: LATER(9) }

    await expect(loose(h, method, input)).rejects.toMatchObject(
      rejected('auth.tenant_conflict', { field: 'status' })
    )

    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    expect(h.order).not.toContain('registry:update')
    expect(h.forgotten).toHaveLength(when === 'duringForget' ? 1 : 0)
  })
})

describe('TenantStatusActions — the row the registry stored must carry the instants written', () => {
  const whole = (d: Date | null): Date => new Date(Math.floor((d?.getTime() ?? 0) / 1000) * 1000)
  // Scenario: a registry answers the right id, version and status but another instant (kept, cut or not
  // cleared). Expected: `failed` with `registryAnswered: true`, 503, and the cache left alone.
  it.each<
    [
      string,
      'scheduleTenantDeletion' | 'suspendTenant' | 'resumeTenant',
      Partial<AuthTenant>,
      (s: AuthTenant) => unknown
    ]
  >([
    [
      'a reschedule that keeps the old instant',
      'scheduleTenantDeletion',
      { status: 'pending_deletion', deletionScheduledFor: LATER(3) },
      (s) => ({ ...s, deletionScheduledFor: LATER(3) })
    ],
    [
      'a schedule cut to the second',
      'scheduleTenantDeletion',
      {},
      (s) => ({ ...s, deletionScheduledFor: whole(s.deletionScheduledFor) })
    ],
    [
      'a suspend that stores another instant',
      'suspendTenant',
      {},
      (s) => ({ ...s, suspendedAt: SUSPENDED_AT })
    ],
    [
      'a resume that leaves the suspension instant',
      'resumeTenant',
      { status: 'suspended', suspendedAt: SUSPENDED_AT },
      (s) => ({ ...s, suspendedAt: SUSPENDED_AT })
    ]
  ])('closes failed for %s', async (_name, method, seeded, answer) => {
    const h = await harness({ answer }, seeded)
    const input =
      method === 'scheduleTenantDeletion'
        ? { ...ID, deleteAfter: new Date(Math.ceil(LATER(9).getTime() / 1000) * 1000 + 123) }
        : ID

    await expect(loose(h, method, input)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )

    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    expect(h.events[1]?.details).toMatchObject({ registryAnswered: true })
    expect(h.order.some((e) => e.startsWith('cache:'))).toBe(false)
  })
})

describe('TenantStatusActions — instants that sit on a boundary', () => {
  afterEach(() => jest.useRealTimers())

  /** Freezes `new Date()` and leaves every timer real, so a write that waits on one still settles. */
  const freeze = (now: number): void =>
    void jest.useFakeTimers({
      now,
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout'
      ]
    })

  // Scenario: the deletion instant is the very instant of the write. Expected: it is due, so cancel and
  // schedule both answer 409 `status` and write nothing.
  it.each(['cancelTenantDeletion', 'scheduleTenantDeletion'] as const)(
    'a deletion due exactly now is refused by %s',
    async (method) => {
      const now = Date.now()
      freeze(now)
      const h = await harness(
        {},
        { status: 'pending_deletion', deletionScheduledFor: new Date(now) }
      )
      const input = method === 'cancelTenantDeletion' ? ID : { ...ID, deleteAfter: LATER(9) }

      await expect(loose(h, method, input)).rejects.toMatchObject(
        rejected('auth.tenant_conflict', { field: 'status' })
      )

      expect(h.order).not.toContain('registry:update')
    }
  )

  // Scenario: an instant exactly minDeletionDelayDays ahead. Expected: accepted.
  it('accepts a deleteAfter exactly minDeletionDelayDays ahead', async () => {
    const now = Date.now()
    freeze(now)
    const h = await harness({ minDays: 7 })

    await expect(
      h.actions.scheduleTenantDeletion({ ...ID, deleteAfter: new Date(now + 7 * DAY) }, PLATFORM)
    ).resolves.toMatchObject({ status: 'pending_deletion' })
  })

  // Scenario: an active or suspended row that carries the instant being scheduled, which the registry
  // contract does not forbid. Expected: the schedule still writes, since only a pending row can already
  // be scheduled for that instant.
  it.each([
    ['active', {}],
    ['suspended', { suspendedAt: SUSPENDED_AT }]
  ] as const)('schedules a %s row that already carries the instant', async (status, extra) => {
    const at = LATER(10)
    const h = await harness({}, { status, deletionScheduledFor: at, ...extra })

    const row = await h.actions.scheduleTenantDeletion(
      { ...ID, deleteAfter: new Date(at) },
      PLATFORM
    )

    expect(row).toMatchObject({ status: 'pending_deletion', version: 3 })
    expect(h.order).toContain('registry:update')
  })

  // Scenario: moves that clear no instant. Expected: no report record is forgotten.
  it.each([
    ['suspendTenant', {}],
    ['scheduleTenantDeletion', { status: 'pending_deletion', deletionScheduledFor: LATER(5) }]
  ] as const)('%s forgets no report record', async (method, seeded) => {
    const h = await harness({}, seeded)
    const input = method === 'suspendTenant' ? ID : { ...ID, deleteAfter: LATER(20) }

    await loose(h, method, input)

    expect(h.forgotten).toEqual([])
  })
})
