/**
 * @fileoverview The message rows of the user directory kit's read cases.
 *
 * @layer Testing
 */

import {
  acrossIgnoringTenantIds,
  acrossTenants,
  afterAcross,
  afterAcrossCount,
  afterCount,
  afterList,
  dropsTiesAfterCursor,
  fullPageAnswersCursor,
  honorsForeignCursor,
  ignoring,
  limitOneStops,
  limitHundredCursor,
  limitOneNoCursor,
  limitsMisread,
  pagedBy,
  queryOn,
  rawRows,
  secretInName,
  withoutKey,
  type Row
} from './user-directory-mutations'
import type { SecretField } from './user-directory-mutations'
import {
  cursorWithoutTenant,
  idBeforeInstant,
  tenantAscendingBeyondThreeIds,
  tenantAscending,
  tenantBeforeId,
  tiesInStoredOrder
} from './user-directory-tie-mutations'

const SECRETS = ['passwordHash', 'mfaSecret', 'mfaRecoveryCodes'] as const

const secretFields: SecretField[] = ['passwordHash', 'mfaSecret', 'mfaRecoveryCodes']

const lastIsolated: Row[] = [
  {
    name: 'read.list-tenant-isolation',
    why: 'another tenant',
    message: "list must never return another tenant's account",
    mutate: acrossTenants
  },
  {
    name: 'read.list-tenant-isolation',
    why: 'a missing account',
    message: "list must return every one of the tenant's accounts",
    mutate: afterList((page) => ({ ...page, items: page.items.slice(1) }))
  },
  {
    name: 'read.list-safe-projection',
    why: 'a missing account',
    message: 'list must return the accounts that were seeded',
    mutate: afterList((page) => ({ ...page, items: page.items.slice(1) }))
  },
  ...SECRETS.map((field): Row => ({
    name: 'read.list-safe-projection',
    why: field,
    message:
      'a listed row must carry only the safe fields of an account, not even a secret key as undefined',
    mutate: afterList((page) => ({
      ...page,
      items: page.items.map((r, i) => (i === 0 ? { ...r, [field]: undefined } : r))
    }))
  })),
  {
    name: 'read.list-safe-projection',
    why: 'the seeded secrets come back as a raw row holds them',
    message:
      'a listed row must carry only the safe fields of an account, not even a secret key as undefined',
    mutate: rawRows
  },
  {
    name: 'read.list-safe-projection',
    why: 'an extra field',
    message:
      'a listed row must carry only the safe fields of an account, not even a secret key as undefined',
    mutate: afterList((page) => ({
      ...page,
      items: page.items.map((r) => ({ ...r, internalNote: 'x' }))
    }))
  },
  ...secretFields.map((field) => ({
    name: 'read.list-safe-projection',
    why: `the ${field} value in a safe field`,
    message: 'a listed row must not carry the value of a secret field',
    mutate: secretInName(field)
  }))
]

const paging: Row[] = [
  {
    name: 'read.list-order-and-paging',
    why: 'more than limit',
    message: 'a page must hold at most `limit` rows',
    mutate: (base) => ({ list: async (p) => await base.list({ ...p, limit: 100 }) })
  },
  {
    name: 'read.list-order-and-paging',
    why: 'no cursor',
    message: 'a page that leaves rows behind must answer a cursor',
    mutate: afterList((page) => ({ ...page, nextCursor: null }))
  },
  {
    name: 'read.list-order-and-paging',
    why: 'reversed',
    message:
      'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages',
    mutate: pagedBy((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  },
  {
    name: 'read.list-order-and-paging',
    why: 'ties by the smaller id first',
    message:
      'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages',
    mutate: pagedBy(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id)
    )
  },
  {
    name: 'read.list-order-and-paging',
    why: 'a cursor skips the rows tied with its row',
    message:
      'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages',
    mutate: dropsTiesAfterCursor
  }
]

const limits: Row[] = [
  {
    name: 'read.list-order-and-paging',
    why: 'a final page that fills the limit answers a cursor',
    message: 'a final page that exactly fills the limit must answer a null cursor',
    mutate: fullPageAnswersCursor
  },
  {
    name: 'read.list-limit-bounds',
    why: 'a limit of 1 returns two rows',
    message: 'a limit of 1 must return one row',
    mutate: limitsMisread('one')
  },
  {
    name: 'read.list-limit-bounds',
    why: 'a limit of 1 answers no cursor',
    message: 'a limit of 1 over several accounts must answer a cursor',
    mutate: limitOneNoCursor
  },
  {
    name: 'read.list-limit-bounds',
    why: 'a limit of 100 answers a cursor over fewer accounts',
    message: 'a limit of 100 over fewer accounts must answer no cursor',
    mutate: limitHundredCursor
  },
  {
    name: 'read.list-limit-bounds',
    why: 'a limit of 1 stops after the first row',
    message: 'a limit of 1 must walk every account exactly once',
    mutate: limitOneStops
  },
  {
    name: 'read.list-limit-bounds',
    why: 'a limit of 100 is cut to 2',
    message: 'a limit of 100 must be honored and return every account when fewer exist',
    mutate: limitsMisread('hundred')
  }
]

const across: Row[] = [
  {
    name: 'read.across-tenants-list',
    why: 'tenantIds is ignored',
    message:
      "listAcrossTenants must return exactly the named tenants' accounts, each once across the pages",
    mutate: acrossIgnoringTenantIds
  },
  {
    name: 'read.across-tenants-list',
    why: 'no tenantIds reads nothing',
    message: 'listAcrossTenants must read every tenant when no tenantIds is given',
    mutate: (base) => ({
      listAcrossTenants: async (p) =>
        p.tenantIds === undefined
          ? { items: [], nextCursor: null }
          : await base.listAcrossTenants!(p)
    })
  },
  {
    name: 'read.across-tenants-list',
    why: 'the seeded secrets come back as a raw row holds them',
    message:
      'an across-tenants row must carry only the safe fields of an account, not even a secret key as undefined',
    mutate: rawRows
  },
  ...secretFields.map((field) => ({
    name: 'read.across-tenants-list',
    why: `the ${field} value in a safe field`,
    message: 'an across-tenants row must not carry the value of a secret field',
    mutate: secretInName(field)
  })),
  {
    name: 'read.across-tenants-list',
    why: 'a page repeats a row',
    message:
      "listAcrossTenants must return exactly the named tenants' accounts, each once across the pages",
    mutate: afterAcross((page) => ({ ...page, items: [...page.items, ...page.items.slice(0, 1)] }))
  },
  {
    name: 'read.across-tenants-list',
    why: 'the named tenants are listed oldest first within each page',
    message: 'listAcrossTenants must list newest first across the tenants and across the pages',
    mutate: afterAcross((page, p) =>
      p.tenantIds === undefined ? page : { ...page, items: [...page.items].reverse() }
    )
  },
  {
    name: 'read.across-tenants-list',
    why: 'every tenant is listed oldest first',
    message: 'listAcrossTenants must list newest first when no tenantIds is given',
    mutate: afterAcross((page, p) =>
      p.tenantIds === undefined ? { ...page, items: [...page.items].reverse() } : page
    )
  },
  {
    name: 'read.across-tenants-list',
    why: 'the rows are listed by id before the instant, though the older rows hold the larger ids',
    message: 'listAcrossTenants must list newest first across the tenants and across the pages',
    mutate: idBeforeInstant
  }
]

type CountChange = Parameters<typeof afterAcrossCount>[0]

const acrossTie: Row[] = [
  {
    name: 'read.across-tenants-tie',
    why: 'the cursor names the instant and the id, and no tenant',
    message:
      'listAcrossTenants must return accounts that share an instant, each once, when a page ends between them',
    mutate: cursorWithoutTenant
  },
  {
    name: 'read.across-tenants-tie',
    why: 'rows sharing an instant and an id are listed by the smaller tenant id first',
    message:
      'listAcrossTenants must list accounts that share an instant by id, then by tenant id, each the larger first',
    mutate: tenantAscending
  },
  {
    name: 'read.across-tenants-tie',
    why: 'rows sharing an instant are left in the order they were stored, the cursor naming the tenant',
    message:
      'listAcrossTenants must list accounts that share an instant by id, then by tenant id, each the larger first',
    mutate: tiesInStoredOrder
  },
  {
    name: 'read.across-tenants-tie',
    why: 'rows sharing an instant are listed by tenant id before the id',
    message:
      'listAcrossTenants must list accounts that share an instant by id, then by tenant id, each the larger first',
    mutate: tenantBeforeId
  },
  {
    name: 'read.across-tenants-tie',
    why: 'the tenant tie is broken the other way for every id after the third',
    message:
      'listAcrossTenants must list accounts that share an instant by id, then by tenant id, each the larger first',
    mutate: tenantAscendingBeyondThreeIds
  },
  {
    name: 'read.across-tenants-tie',
    why: 'tenantIds is ignored, so a tenant that was not asked for is read',
    message: 'listAcrossTenants must not return an account of a tenant not asked for',
    mutate: acrossIgnoringTenantIds
  }
]

const acrossCounts: Row[] = (
  [
    [
      'total',
      'countAcrossTenants must total the matching accounts of every tenant',
      (c) => ({ ...c, total: 99 })
    ],
    [
      'admins',
      'countAcrossTenants must tally the admins',
      (c) => ({ ...c, byRole: { ...c.byRole, admin: 99 } })
    ],
    [
      'members',
      'countAcrossTenants must tally the members',
      (c) => ({ ...c, byRole: { ...c.byRole, member: 99 } })
    ],
    [
      'unverified',
      'countAcrossTenants must tally the unverified and the MFA accounts',
      (c) => ({ ...c, emailUnverified: 99 })
    ],
    [
      'mfa',
      'countAcrossTenants must tally the unverified and the MFA accounts',
      (c) => ({ ...c, mfaEnabled: 99 })
    ],
    [
      'tenants',
      'countAcrossTenants must count the tenants that hold a match',
      (c) => ({ ...c, tenants: 1 })
    ]
  ] as [string, string, CountChange][]
).map(([why, message, change]) => ({
  name: 'read.across-tenants-count',
  why,
  message,
  mutate: afterAcrossCount(change)
}))

const filters: Row[] = [
  ['statuses', 'the statuses filter must select exactly the named statuses'],
  ['roles', 'the roles filter must select exactly the named roles'],
  ['emailVerified', 'emailVerified false must select only unverified accounts'],
  ['mfaEnabled', 'mfaEnabled true must select only accounts with MFA']
].map(([key, message]): Row => ({
  name: 'read.list-filters',
  why: `${key} ignored`,
  message: message as string,
  mutate: ignoring(key as 'statuses')
}))

const textAndCombine: Row[] = [
  {
    name: 'read.list-filters',
    why: 'the name is not searched',
    message: 'the query must match the name, ignoring case',
    mutate: queryOn('email')
  },
  {
    name: 'read.list-filters',
    why: 'the e-mail is not searched',
    message: 'the query must match the e-mail, ignoring case',
    mutate: queryOn('name')
  },
  {
    name: 'read.list-filters',
    why: 'filters are ORed',
    message: 'filters must combine with AND',
    mutate: (base) => ({
      list: async (p) =>
        await base.list(
          p.statuses !== undefined && p.roles !== undefined ? withoutKey(p, 'roles') : p
        )
    })
  }
]

const cursors: Row[] = [
  {
    name: 'read.list-cursor-restarts',
    why: 'one page only',
    message: 'the arrangement needs a second page in the other tenant',
    mutate: afterList((page) => ({ ...page, nextCursor: null }))
  },
  {
    name: 'read.list-cursor-restarts',
    why: 'a malformed cursor answers nothing',
    message: 'a malformed or foreign cursor must restart from the first page',
    mutate: (base) => ({
      list: async (p) =>
        p.cursor === 'not-a-cursor' ? { items: [], nextCursor: null } : await base.list(p)
    })
  },
  {
    name: 'read.list-cursor-restarts',
    why: 'a foreign cursor answers nothing',
    message: 'a malformed or foreign cursor must restart from the first page',
    mutate: (base) => ({
      list: async (p) =>
        p.cursor !== undefined && p.cursor !== 'not-a-cursor'
          ? { items: [], nextCursor: null }
          : await base.list(p)
    })
  },
  {
    name: 'read.list-cursor-restarts',
    why: 'a foreign cursor position is honored',
    message: 'a malformed or foreign cursor must restart from the first page',
    mutate: honorsForeignCursor
  },
  {
    name: 'read.list-cursor-restarts',
    why: 'a cursor widens the tenant',
    message: 'a malformed or foreign cursor must never widen the tenant',
    mutate: (base, tenants, seeded) => ({
      list: async (p) =>
        p.cursor === undefined
          ? await base.list(p)
          : await acrossTenants(base, tenants, seeded).list!(p)
    })
  }
]

const tweaks: [
  string,
  string,
  (
    c: Parameters<Parameters<typeof afterCount>[0]>[0]
  ) => ReturnType<Parameters<typeof afterCount>[0]>
][] = [
  ['total', "count must total the tenant's accounts", (c) => ({ ...c, total: 99 })],
  [
    'active',
    'count must tally the active accounts',
    (c) => ({ ...c, byStatus: { ...c.byStatus, active: 99 } })
  ],
  [
    'blocked',
    'count must tally the blocked accounts',
    (c) => ({ ...c, byStatus: { ...c.byStatus, suspended: 99 } })
  ],
  ['admins', 'count must tally the admins', (c) => ({ ...c, byRole: { ...c.byRole, admin: 99 } })],
  [
    'members',
    'count must tally the members',
    (c) => ({ ...c, byRole: { ...c.byRole, member: 99 } })
  ],
  [
    'unverified',
    'count must tally the unverified e-mail addresses',
    (c) => ({ ...c, emailUnverified: 99 })
  ],
  ['mfa', 'count must tally the accounts with MFA', (c) => ({ ...c, mfaEnabled: 99 })]
]

const counts: Row[] = [
  ...tweaks.map(([why, message, change]): Row => ({
    name: 'read.count-tallies',
    why,
    message,
    mutate: afterCount(change)
  })),
  {
    name: 'read.count-tallies',
    why: 'the text filter is ignored',
    message: 'count must apply the same text filter list applies',
    mutate: (base) => ({ count: async (p) => await base.count({ tenantId: p.tenantId }) })
  }
]

/** The rows that break the read cases: one per assertion and per way a directory can fail it. */
export const readRows: readonly Row[] = [
  ...lastIsolated,
  ...paging,
  ...limits,
  ...across,
  ...acrossTie,
  ...acrossCounts,
  ...filters,
  ...textAndCombine,
  ...cursors,
  ...counts
]
