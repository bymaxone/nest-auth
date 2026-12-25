import type { NewAuthTenant } from '../server/interfaces/tenant-registry.interface'
import { isTenantConflict } from '../shared/utils/tenant-conflict'
import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'

/** A tenant with the given fields over defaults. */
const tenant = (over: Partial<NewAuthTenant> & { id: string }): NewAuthTenant => ({
  hostLabel: null,
  domains: [],
  displayName: `Name ${over.id}`,
  status: 'active',
  createdAt: new Date(Date.UTC(2030, 0, 1)),
  suspendedAt: null,
  deletionScheduledFor: null,
  metadata: {},
  ...over
})

/** A cursor the way the registry encodes one, from any JSON value. */
const cursorOf = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

describe('in-memory tenant registry', () => {
  it('folds case with lower-casing, so two spellings of one name collide', async () => {
    const { registry } = createInMemoryTenantRegistry()
    await registry.create(tenant({ id: 'a', hostLabel: 'Acme', domains: ['Straße.test'] }))
    expect((await registry.findByHostLabel('ACME'))?.id).toBe('a')
    expect((await registry.findByDomain('STRAßE.TEST'))?.id).toBe('a')
    // Upper-casing would fold the sharp s to SS and make these two collide.
    const other = await registry.create(tenant({ id: 'b', domains: ['STRASSE.test'] }))
    expect(other.id).toBe('b')
  })

  it('answers a conflict naming the field, label before domain', async () => {
    const { registry } = createInMemoryTenantRegistry()
    await registry.create(tenant({ id: 'a', hostLabel: 'one', domains: ['one.test'] }))
    const error = await registry
      .create(tenant({ id: 'b', hostLabel: 'one', domains: ['one.test'] }))
      .catch((e: unknown) => e)
    expect(isTenantConflict(error) && error.field).toBe('hostLabel')
  })

  it('does not apply a patch field the patch leaves out', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const row = await registry.create(tenant({ id: 'a', hostLabel: 'one', displayName: 'Keep' }))
    const next = await registry.update('a', row.version, { metadata: { a: '1' } })
    expect(next).toMatchObject({
      displayName: 'Keep',
      status: 'active',
      hostLabel: 'one',
      suspendedAt: null,
      deletionScheduledFor: null,
      version: 2
    })
    const moved = await registry.update('a', 2, { status: 'suspended' })
    expect(moved).toMatchObject({ status: 'suspended', displayName: 'Keep', metadata: { a: '1' } })
  })

  describe('update', () => {
    const held = async (
      over: Partial<NewAuthTenant> = {}
    ): Promise<ReturnType<typeof createInMemoryTenantRegistry>['registry']> => {
      const { registry } = createInMemoryTenantRegistry()
      await registry.create(
        tenant({
          id: 'a',
          hostLabel: 'one',
          domains: ['a.test', 'b.test'],
          metadata: { x: '1', y: '2' },
          ...over
        })
      )
      return registry
    }

    it('answers not_found for an id it does not hold, and stores nothing', async () => {
      const registry = await held()
      expect(await registry.update('missing', 1, { domains: ['ghost.test'] })).toBe('not_found')
      expect(await registry.findByDomain('ghost.test')).toBeNull()
      expect(await registry.findById('missing')).toBeNull()
    })

    it('answers stale for a version above and for a version below, and writes nothing', async () => {
      const registry = await held()
      await registry.update('a', 1, { displayName: 'Second' })
      expect(await registry.update('a', 3, { displayName: 'Above' })).toBe('stale')
      expect(await registry.update('a', 1, { displayName: 'Below' })).toBe('stale')
      expect(await registry.findById('a')).toMatchObject({ displayName: 'Second', version: 2 })
    })

    it('replaces the domains, and a domain it drops stops resolving and is free', async () => {
      const { registry } = createInMemoryTenantRegistry()
      await registry.create(tenant({ id: 'a', domains: ['a.test', 'b.test'] }))
      const next = await registry.update('a', 1, { domains: ['c.test'] })
      expect(next).toMatchObject({ domains: ['c.test'], version: 2 })
      expect(await registry.findByDomain('a.test')).toBeNull()
      expect(await registry.findByDomain('b.test')).toBeNull()
      expect((await registry.findByDomain('c.test'))?.id).toBe('a')
      const taker = await registry.create(tenant({ id: 'b', domains: ['a.test', 'b.test'] }))
      expect(taker.domains).toEqual(['a.test', 'b.test'])
    })

    it('empties the domains with an empty list, and frees them', async () => {
      const registry = await held()
      expect(await registry.update('a', 1, { domains: [] })).toMatchObject({ domains: [] })
      expect(await registry.findByDomain('a.test')).toBeNull()
      expect((await registry.findById('a'))?.domains).toEqual([])
      await expect(registry.create(tenant({ id: 'b', domains: ['a.test'] }))).resolves.toBeDefined()
    })

    it('replaces the metadata whole instead of merging it', async () => {
      const registry = await held()
      expect(await registry.update('a', 1, { metadata: { x: '9' } })).toMatchObject({
        metadata: { x: '9' }
      })
      expect((await registry.findById('a'))?.metadata).toEqual({ x: '9' })
    })

    it('clears the label with null, and frees it', async () => {
      const registry = await held()
      expect(await registry.update('a', 1, { hostLabel: null })).toMatchObject({ hostLabel: null })
      expect(await registry.findByHostLabel('one')).toBeNull()
      await expect(registry.create(tenant({ id: 'b', hostLabel: 'one' }))).resolves.toBeDefined()
    })

    it('moves a label to another value and frees the old one', async () => {
      const registry = await held()
      await registry.update('a', 1, { hostLabel: 'two' })
      expect(await registry.findByHostLabel('one')).toBeNull()
      expect((await registry.findByHostLabel('two'))?.id).toBe('a')
    })

    it('applies every key of a patch to the row and bumps the version once', async () => {
      const registry = await held()
      const suspendedAt = new Date(Date.UTC(2031, 1, 2))
      const deletionScheduledFor = new Date(Date.UTC(2032, 3, 4))
      const next = await registry.update('a', 1, {
        displayName: 'New',
        status: 'pending_deletion',
        suspendedAt,
        deletionScheduledFor
      })
      expect(next).toEqual({
        id: 'a',
        hostLabel: 'one',
        domains: ['a.test', 'b.test'],
        displayName: 'New',
        status: 'pending_deletion',
        createdAt: new Date(Date.UTC(2030, 0, 1)),
        suspendedAt,
        deletionScheduledFor,
        metadata: { x: '1', y: '2' },
        version: 2
      })
      expect(await registry.findById('a')).toEqual(next)
    })

    it('clears a deletion instant that a patch sets to null', async () => {
      const at = new Date(Date.UTC(2032, 3, 4))
      const registry = await held({ status: 'pending_deletion', deletionScheduledFor: at })
      const next = await registry.update('a', 1, { status: 'active', deletionScheduledFor: null })
      expect(next).toMatchObject({ status: 'active', deletionScheduledFor: null })
    })

    it('treats a patch that repeats a value the row holds as no collision, and still bumps', async () => {
      const registry = await held()
      const next = await registry.update('a', 1, { hostLabel: 'one', domains: ['a.test'] })
      expect(next).toMatchObject({ hostLabel: 'one', domains: ['a.test'], version: 2 })
    })

    it('refuses a value another tenant holds, naming it, and writes nothing', async () => {
      const registry = await held()
      await registry.create(tenant({ id: 'b', hostLabel: 'two', domains: ['c.test'] }))
      const label = await registry.update('a', 1, { hostLabel: 'two' }).catch((e: unknown) => e)
      expect(isTenantConflict(label) && label.field).toBe('hostLabel')
      const domain = await registry
        .update('a', 1, { displayName: 'Lost', domains: ['c.test'] })
        .catch((e: unknown) => e)
      expect(isTenantConflict(domain) && domain.field).toBe('domain')
      expect(await registry.findById('a')).toMatchObject({ displayName: 'Name a', version: 1 })
    })

    it('hands out a row of its own, not the one it holds', async () => {
      const registry = await held()
      const next = await registry.update('a', 1, { displayName: 'Own' })
      if (typeof next === 'string') throw new Error(next)
      ;(next.domains as string[]).push('mutated.test')
      Object.assign(next, { displayName: 'Mutated' })
      expect(await registry.findById('a')).toMatchObject({
        displayName: 'Own',
        domains: ['a.test', 'b.test']
      })
    })
  })

  it('forgets every tenant on reset', async () => {
    const { registry, reset } = createInMemoryTenantRegistry()
    await registry.create(tenant({ id: 'a' }))
    await reset()
    expect(await registry.findById('a')).toBeNull()
    expect((await registry.list({ limit: 10 })).items).toEqual([])
  })

  describe('list', () => {
    const seeded = async (): Promise<ReturnType<typeof createInMemoryTenantRegistry>> => {
      const memory = createInMemoryTenantRegistry()
      const at = (second: number): Date => new Date(Date.UTC(2030, 0, 1, 0, 0, second))
      for (const [id, second] of [
        ['a', 1],
        ['b', 2],
        ['c', 2],
        ['d', 3],
        ['e', 3],
        ['f', 4]
      ] as const) {
        await memory.registry.create(tenant({ id, createdAt: at(second) }))
      }
      return memory
    }

    it.each([1, 2, 3, 4, 5, 6])(
      'walks every row once, newest first, %i at a time',
      async (limit) => {
        const { registry } = await seeded()
        const ids: string[] = []
        let cursor: string | undefined
        for (let page = 0; page < 10; page += 1) {
          const answer = await registry.list({ limit, ...(cursor === undefined ? {} : { cursor }) })
          ids.push(...answer.items.map((row) => row.id))
          if (answer.nextCursor === null) break
          cursor = answer.nextCursor
        }
        expect(ids).toEqual(['f', 'e', 'd', 'c', 'b', 'a'])
      }
    )

    it('continues strictly after the row a cursor names', async () => {
      const { registry } = await seeded()
      const first = await registry.list({ limit: 2 })
      expect(first.items.map((r) => r.id)).toEqual(['f', 'e'])
      const second = await registry.list({ limit: 2, cursor: first.nextCursor ?? '' })
      expect(second.items.map((r) => r.id)).toEqual(['d', 'c'])
    })

    it('a cursor on a tie continues with the smaller ids at that instant', async () => {
      const { registry } = await seeded()
      const at = new Date(Date.UTC(2030, 0, 1, 0, 0, 3)).getTime()
      const page = await registry.list({ limit: 10, cursor: cursorOf([at, 'e']) })
      expect(page.items.map((r) => r.id)).toEqual(['d', 'c', 'b', 'a'])
    })

    it('a cursor for an earlier instant skips the later rows whatever their ids', async () => {
      const { registry } = await seeded()
      const at = new Date(Date.UTC(2030, 0, 1, 0, 0, 2)).getTime()
      const page = await registry.list({ limit: 10, cursor: cursorOf([at, '0']) })
      expect(page.items.map((r) => r.id)).toEqual(['a'])
    })

    it.each([
      ['an object that has a length of 2', { length: 2 }],
      ['an array of one', [1]],
      ['an array of three', [1, 'a', 'b']],
      ['a pair of the wrong types', ['x', 1]]
    ])('restarts from the first page for a cursor that is %s', async (_label, value) => {
      const { registry } = await seeded()
      const page = await registry.list({ limit: 2, cursor: cursorOf(value) })
      expect(page.items.map((r) => r.id)).toEqual(['f', 'e'])
    })

    it('ends the pages with no cursor and carries the last row in a full one', async () => {
      const { registry } = await seeded()
      const full = await registry.list({ limit: 1 })
      expect(full.nextCursor).toBe(cursorOf([Date.UTC(2030, 0, 1, 0, 0, 4), 'f']))
      expect((await registry.list({ limit: 6 })).nextCursor).toBeNull()
    })
  })
})
