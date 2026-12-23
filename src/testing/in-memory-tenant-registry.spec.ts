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
