/**
 * Unit tests for the platform repository the admin entry reads and its record of finished creates.
 *
 * Layer: unit.
 * Goal: a finished create is noted, a refused one is not, and the host's other members and `this` are unchanged.
 * Mocks: a class-based host with a private field, which breaks when a member runs with another `this`.
 */
import type {
  AuthPlatformUser,
  CreatePlatformUserData,
  IPlatformUserRepository
} from '@bymax-one/nest-auth'

import { finishedCreate, guardAdminPlatformUsers } from './platform-user-writes'

const ROW: AuthPlatformUser = {
  id: 'p1',
  email: 'a@b.co',
  name: 'A',
  role: 'SUPER',
  status: 'active',
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  passwordHash: 'HASH'
}

const DATA: CreatePlatformUserData = {
  email: 'a@b.co',
  name: 'A',
  passwordHash: 'HASH',
  role: 'SUPER',
  status: 'active'
}

const DONE = async (): Promise<void> => undefined

/** A repository whose required members do nothing, with the given members laid over it. */
function repository(members: Partial<IPlatformUserRepository> = {}): IPlatformUserRepository {
  return {
    findById: async () => null,
    findByEmail: async () => null,
    updateLastLogin: DONE,
    updateMfa: DONE,
    updatePassword: DONE,
    updateStatus: DONE,
    ...members
  }
}

/** A host whose members read a private field, so a member called on a stand-in `this` throws. */
class Host implements IPlatformUserRepository {
  readonly #row = ROW
  readonly created: CreatePlatformUserData[] = []
  readonly findByEmail = async (): Promise<AuthPlatformUser | null> => null
  readonly updateLastLogin = DONE
  readonly updateMfa = DONE
  readonly updatePassword = DONE
  readonly updateStatus = DONE

  async findById(): Promise<AuthPlatformUser | null> {
    return this.#row
  }

  async create(data: CreatePlatformUserData): Promise<AuthPlatformUser> {
    this.created.push(data)
    return this.#row
  }
}

describe('guardAdminPlatformUsers', () => {
  /** A create that resolved is noted under the data object it received, with the host's own answer. */
  it('notes a finished create and answers a copy', async () => {
    const host = new Host()
    const data = { ...DATA }
    const users = guardAdminPlatformUsers(host)

    const row = await users.create?.(data)

    expect(row).toEqual(ROW)
    expect(host.created).toEqual([data])
    expect(finishedCreate(data)).toEqual({ finished: true, row: ROW })
  })

  /** A create the host refused finishes nothing: the account was not made. */
  it('does not note a create the host rejected', async () => {
    const data = { ...DATA }
    const users = guardAdminPlatformUsers(
      repository({ create: () => Promise.reject(new Error('down')) })
    )

    await expect(users.create?.(data)).rejects.toMatchObject({
      response: { error: { code: 'auth.internal' } }
    })

    expect(finishedCreate(data)).toEqual({ finished: false })
  })

  /** Other members run on the host itself, and a member the host lacks stays absent. */
  it('keeps the host as `this` and an absent method absent', async () => {
    const users = guardAdminPlatformUsers(new Host())
    await expect(users.findById('p1')).resolves.toEqual(ROW)
    expect(users.list).toBeUndefined()
    expect(finishedCreate({})).toEqual({ finished: false })
  })

  /** A host without `create` has none after wrapping, so the service still answers `501` for it. */
  it('leaves a host without create without create', () => {
    const users = guardAdminPlatformUsers(repository())
    expect(users.create).toBeUndefined()
  })
})
