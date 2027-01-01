/**
 * @fileoverview The exact contents of the record contracts, of the contracts of the three paged
 * methods of the membership repository and of the credential fields, written out a second time.
 *
 * @layer Test
 */

import {
  API_KEY_REPOSITORY_CONTRACT,
  AUTH_EVENT_REPOSITORY_CONTRACT,
  CREDENTIAL_FIELDS,
  MEMBERSHIP_REPOSITORY_CONTRACT,
  PLATFORM_USER_REPOSITORY_CONTRACT,
  RECORD_CONTRACTS,
  USER_DIRECTORY_REPOSITORY_CONTRACT,
  USER_REPOSITORY_CONTRACT,
  WORKSPACE_AUDIT_REPOSITORY_CONTRACT,
  WORKSPACE_REPOSITORY_CONTRACT,
  type ErasedContract
} from './repository-contracts'

const WORKSPACE = {
  fields: {
    id: 'id',
    tenantId: 'tenant',
    name: '~string',
    status: 'string',
    createdAt: '~date',
    deletionScheduledAt: 'date|null'
  },
  nested: {}
}

const MEMBERSHIP = {
  fields: {
    tenantId: 'tenant',
    workspaceId: 'id',
    userId: 'id',
    role: 'string',
    status: 'string',
    invitedByUserId: '~id',
    createdAt: '~date',
    updatedAt: '~date'
  },
  nested: {}
}

const USER = {
  fields: {
    id: 'id',
    email: '~string',
    name: '~string',
    passwordHash: 'string|null',
    role: 'string',
    status: 'string',
    tenantId: 'tenant',
    emailVerified: 'boolean',
    mfaEnabled: 'boolean',
    mfaSecret: 'string?',
    mfaRecoveryCodes: 'strings?',
    oauthProvider: '~string',
    oauthProviderId: '~string',
    lastLoginAt: '~date',
    createdAt: '~date',
    deletionScheduledAt: 'date|null?',
    deletionStartedAt: 'date|null?'
  },
  nested: {}
}

const PLATFORM_USER = {
  fields: {
    id: 'id',
    email: '~string',
    name: '~string',
    passwordHash: 'string',
    role: 'string',
    status: 'string',
    mfaEnabled: 'boolean',
    mfaSecret: 'string?',
    mfaRecoveryCodes: 'strings?',
    platformId: '~id',
    lastLoginAt: '~date',
    updatedAt: '~date',
    createdAt: '~date'
  },
  nested: {}
}

const API_KEY = {
  fields: {
    id: 'id',
    label: '~string',
    digest: 'string',
    scopes: 'strings',
    createdAt: '~date',
    expiresAt: 'date|null',
    revokedAt: 'date|null',
    lastUsedAt: '~date',
    createdBy: '~string',
    revokedBy: '~string',
    rotatedFromId: '~string',
    tenantId: 'tenant|null?',
    workspaceId: 'tenant|null?'
  },
  nested: {}
}

const SAFE_PLATFORM_USER = {
  fields: {
    id: 'id',
    email: '~string',
    name: '~string',
    role: 'string',
    status: 'string',
    mfaEnabled: 'boolean',
    platformId: '~id',
    lastLoginAt: '~date',
    updatedAt: '~date',
    createdAt: '~date'
  },
  nested: {}
}

const SAFE_USER = {
  fields: {
    id: 'id',
    email: '~string',
    name: '~string',
    role: 'string',
    status: 'string',
    tenantId: 'tenant',
    emailVerified: 'boolean',
    mfaEnabled: 'boolean',
    oauthProvider: '~string',
    oauthProviderId: '~string',
    lastLoginAt: '~date',
    createdAt: '~date',
    deletionScheduledAt: 'date|null?',
    deletionStartedAt: 'date|null?'
  },
  nested: {}
}

const AUTH_EVENT = {
  fields: {
    id: 'id',
    at: 'string',
    type: 'string',
    plane: 'string',
    tenantId: 'string',
    userId: 'string|null',
    email: 'string|null',
    reason: 'string|null',
    ip: 'string',
    userAgent: 'string',
    sessionFamily: 'string|null',
    via: 'string|null'
  },
  nested: {}
}

/** A count by a key the host names: each own entry of the answer is read. */
const COUNTS_BY_KEY = { entries: 'number' }

const WORKSPACE_ROW = {
  fields: {
    workspace: 'nested',
    memberCount: 'number',
    ownerUserIds: 'strings',
    ownerCount: 'number'
  },
  nested: { workspace: WORKSPACE }
}

const WORKSPACE_COUNTS = {
  fields: { total: 'number', byStatus: 'nested' },
  nested: {
    byStatus: {
      fields: {
        active: 'number',
        pending_deletion: 'number',
        suspended: 'number',
        deleted: 'number'
      },
      nested: {}
    }
  }
}

const USER_COUNTS = {
  fields: {
    total: 'number',
    byStatus: 'nested',
    byRole: 'nested',
    emailUnverified: 'number',
    mfaEnabled: 'number'
  },
  nested: { byStatus: COUNTS_BY_KEY, byRole: COUNTS_BY_KEY }
}

/** A page of `item`: the rows are read one by one, the cursor only informs. */
const pageOf = (item: object): object => ({
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: item } }
})

const MEMBERSHIP_WITH_WORKSPACE = {
  fields: { ...MEMBERSHIP.fields, workspace: 'nested' },
  nested: { workspace: WORKSPACE }
}

const AUDIT_EVENT = {
  fields: {
    id: 'id',
    tenantId: 'tenant',
    workspaceId: 'id',
    type: 'string',
    at: 'string',
    actorUserId: '~id',
    actorPlane: 'string?',
    actorId: 'string?',
    email: 'string?',
    role: 'string?',
    userId: '~id',
    from: 'string?',
    to: 'string?',
    fromUserId: '~id',
    toUserId: '~id',
    lostConsumeRace: 'boolean?',
    surface: 'string?',
    code: 'string?',
    reason: 'string?',
    suppressedCount: 'number?'
  },
  nested: {}
}

const AUDIT_EVENT_WITH_WORKSPACE = {
  fields: { ...AUDIT_EVENT.fields, workspaceName: '~string' },
  nested: {}
}

describe('the contents of the repository contract tables', () => {
  // A strict field made lenient, or a lenient one made strict, changes what an answer is refused for.
  it('holds exactly these tables in RECORD_CONTRACTS', () => {
    expect(RECORD_CONTRACTS).toStrictEqual({
      workspace: WORKSPACE,
      membership: MEMBERSHIP,
      user: USER,
      platformUser: PLATFORM_USER,
      apiKey: API_KEY,
      removedMembership: { fields: { workspaceId: 'id', role: 'string' }, nested: {} },
      auditEvent: AUDIT_EVENT,
      auditEventWithWorkspace: AUDIT_EVENT_WITH_WORKSPACE
    })
  })

  // The three paged methods, which is where the page tables are reachable from.
  it.each([
    ['listForUser', pageOf(MEMBERSHIP_WITH_WORKSPACE)],
    ['listForWorkspace', pageOf(MEMBERSHIP)],
    ['listSoleOwned', pageOf(WORKSPACE)]
  ] as const)('holds exactly this contract for %s', (method, page) => {
    expect(MEMBERSHIP_REPOSITORY_CONTRACT[method]).toStrictEqual(page)
  })

  // The audit port: the append returns nothing, and each read returns a page of events.
  it('holds exactly this contract for the audit repository', () => {
    expect(WORKSPACE_AUDIT_REPOSITORY_CONTRACT).toStrictEqual({
      append: 'void',
      list: pageOf(AUDIT_EVENT),
      listForTenant: pageOf(AUDIT_EVENT_WITH_WORKSPACE),
      listAcrossTenants: pageOf(AUDIT_EVENT_WITH_WORKSPACE)
    })
  })

  // The pages and counts of the four other repositories, which no contract of the record table reaches.
  it('holds exactly these contracts for the list and count methods', () => {
    expect(API_KEY_REPOSITORY_CONTRACT.list).toStrictEqual(pageOf(API_KEY))
    expect(API_KEY_REPOSITORY_CONTRACT.listByLabel).toStrictEqual({ list: API_KEY })
    expect(PLATFORM_USER_REPOSITORY_CONTRACT.list).toStrictEqual(pageOf(SAFE_PLATFORM_USER))
    expect(PLATFORM_USER_REPOSITORY_CONTRACT.count).toStrictEqual({
      fields: { total: 'number', byStatus: 'nested', byRole: 'nested' },
      nested: { byStatus: COUNTS_BY_KEY, byRole: COUNTS_BY_KEY }
    })
    expect(WORKSPACE_REPOSITORY_CONTRACT.list).toStrictEqual(pageOf(WORKSPACE_ROW))
    expect(WORKSPACE_REPOSITORY_CONTRACT.listAcrossTenants).toStrictEqual(pageOf(WORKSPACE_ROW))
    expect(WORKSPACE_REPOSITORY_CONTRACT.count).toStrictEqual(WORKSPACE_COUNTS)
    expect(WORKSPACE_REPOSITORY_CONTRACT.countAcrossTenants).toStrictEqual({
      fields: { ...WORKSPACE_COUNTS.fields, tenants: 'number' },
      nested: WORKSPACE_COUNTS.nested
    })
    expect(USER_DIRECTORY_REPOSITORY_CONTRACT.list).toStrictEqual(pageOf(SAFE_USER))
    expect(USER_DIRECTORY_REPOSITORY_CONTRACT.listAcrossTenants).toStrictEqual(pageOf(SAFE_USER))
    expect(USER_DIRECTORY_REPOSITORY_CONTRACT.count).toStrictEqual(USER_COUNTS)
    expect(USER_DIRECTORY_REPOSITORY_CONTRACT.countAcrossTenants).toStrictEqual({
      fields: { ...USER_COUNTS.fields, tenants: 'number' },
      nested: USER_COUNTS.nested
    })
  })

  // The authentication event port: the append and the purge, the page of events and the two counts.
  it('holds exactly this contract for the authentication event repository', () => {
    expect(AUTH_EVENT_REPOSITORY_CONTRACT).toStrictEqual({
      append: 'void',
      list: pageOf(AUTH_EVENT),
      countByReason: {
        list: {
          fields: { type: 'string', reason: 'string|null', count: 'number' },
          nested: {}
        }
      },
      countByIp: {
        list: {
          fields: { ip: 'string', count: 'number', distinctUsers: 'number' },
          nested: {}
        }
      },
      purge: 'number'
    })
  })

  // A name left out is a credential a spread of a copy could carry out.
  it('holds exactly these names in CREDENTIAL_FIELDS', () => {
    expect([...CREDENTIAL_FIELDS]).toStrictEqual([
      'passwordHash',
      'mfaSecret',
      'mfaRecoveryCodes',
      'digest'
    ])
  })
})

// Scenario: every contract of every repository, walked to its leaves. Expected: a record contract names at least one
// field, and a dictionary (a record whose keys the host chooses) is the `entries` kind. Why: a record with no fields
// reads only the keys it is told, so an answer keyed by a status or a role would be copied as `{}` or, for an accessor,
// dropped, a silent undercount. The next dictionary has to be spelt as the kind that reads each of its entries.
describe('a record with no fields is not a contract', () => {
  const REPOSITORIES = [
    USER_REPOSITORY_CONTRACT,
    PLATFORM_USER_REPOSITORY_CONTRACT,
    API_KEY_REPOSITORY_CONTRACT,
    WORKSPACE_REPOSITORY_CONTRACT,
    MEMBERSHIP_REPOSITORY_CONTRACT,
    WORKSPACE_AUDIT_REPOSITORY_CONTRACT,
    USER_DIRECTORY_REPOSITORY_CONTRACT
  ] as readonly Record<string, ErasedContract>[]

  /** The path of every record contract with no field, found by walking every list and nested record. */
  function emptyRecords(contract: ErasedContract, path: string): string[] {
    if (typeof contract === 'string' || 'entries' in contract) return []
    if ('list' in contract) return emptyRecords(contract.list, `${path}[]`)
    const found = Object.keys(contract.fields).length === 0 ? [path] : []
    return found.concat(
      Object.entries(contract.nested).flatMap(([name, nested]) =>
        emptyRecords(nested, `${path}.${name}`)
      )
    )
  }

  it('finds no record contract that names no field', () => {
    const empty = REPOSITORIES.flatMap((repository, index) =>
      Object.entries(repository).flatMap(([method, contract]) =>
        emptyRecords(contract, `${index}.${method}`)
      )
    )

    expect(empty).toEqual([])
  })

  it('finds an empty record when one is spelt, so the walk is not blind', () => {
    const dictionary = { fields: {}, nested: {} }

    expect(emptyRecords({ fields: { a: 'nested' }, nested: { a: dictionary } }, 'x')).toEqual([
      'x.a'
    ])
    expect(emptyRecords({ entries: 'number' }, 'x')).toEqual([])
  })
})
