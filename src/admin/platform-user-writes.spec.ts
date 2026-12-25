/**
 * Unit tests for the platform repository the admin entry reads and its record of finished creates.
 *
 * Layer: unit.
 * Goal: a finished create is noted, a refused one is not, and the host's other members and `this` are unchanged.
 * Mocks: a class-based host with a private field, which breaks when a member runs with another `this`.
 */
import type { IPlatformUserRepository } from '@bymax-one/nest-auth'

import { finishedCreate, guardAdminPlatformUsers } from './platform-user-writes'

const ROW = {
  id: 'p1',
  email: 'a@b.co',
  name: 'A',
  role: 'SUPER',
  status: 'active',
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date(0),
  passwordHash: 'HASH'
}

/** A host whose members read a private field, so a member called on a stand-in `this` throws. */
class Host {
  readonly #row = ROW
  readonly created: object[] = []

  async findById(): Promise<unknown> {
    return this.#row
  }

  async create(data: object): Promise<unknown> {
    this.created.push(data)
    return this.#row
  }
}

describe('guardAdminPlatformUsers', () => {
  /** A create that resolved is noted under the data object it received, with the host's own answer. */
  it('notes a finished create and answers a copy', async () => {
    const host = new Host()
    const data = { email: 'a@b.co' }
    const users = guardAdminPlatformUsers(host as unknown as IPlatformUserRepository)

    const row = await users.create?.(data as never)

    expect(row).toEqual(ROW)
    expect(host.created).toEqual([data])
    expect(finishedCreate(data)).toEqual({ finished: true, row: ROW })
  })

  /** A create the host refused finishes nothing: the account was not made. */
  it('does not note a create the host rejected', async () => {
    const data = { email: 'a@b.co' }
    const users = guardAdminPlatformUsers({
      create: () => Promise.reject(new Error('down'))
    } as unknown as IPlatformUserRepository)

    await expect(users.create?.(data as never)).rejects.toMatchObject({
      response: expect.anything()
    })

    expect(finishedCreate(data)).toEqual({ finished: false })
  })

  /** Other members run on the host itself, and a member the host lacks stays absent. */
  it('keeps the host as `this` and an absent method absent', async () => {
    const users = guardAdminPlatformUsers(new Host() as unknown as IPlatformUserRepository)
    await expect(users.findById('p1')).resolves.toEqual(ROW)
    expect(users.list).toBeUndefined()
    expect(finishedCreate({})).toEqual({ finished: false })
  })

  /** A host without `create` has none after wrapping, so the service still answers `501` for it. */
  it('leaves a host without create without create', () => {
    const users = guardAdminPlatformUsers({} as unknown as IPlatformUserRepository)
    expect(users.create).toBeUndefined()
  })
})
