/**
 * @fileoverview The exact contents of the record contracts, of the contracts of the three paged
 * methods of the membership repository and of the credential fields, written out a second time.
 *
 * @layer Test
 */

import {
  CREDENTIAL_FIELDS,
  MEMBERSHIP_REPOSITORY_CONTRACT,
  RECORD_CONTRACTS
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
    createdAt: '~date'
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

/** A page of `item`: the rows are read one by one, the cursor only informs. */
const pageOf = (item: object): object => ({
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: item } }
})

const MEMBERSHIP_WITH_WORKSPACE = {
  fields: { ...MEMBERSHIP.fields, workspace: 'nested' },
  nested: { workspace: WORKSPACE }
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
      removedMembership: { fields: { workspaceId: 'id', role: 'string' }, nested: {} }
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
