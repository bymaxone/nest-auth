/**
 * @fileoverview The message rows of the user directory kit's read cases.
 *
 * @layer Testing
 */

import {
  acrossTenants,
  afterCount,
  afterList,
  dropsTiesAfterCursor,
  honorsForeignCursor,
  ignoring,
  pagedBy,
  queryOn,
  withoutKey,
  type Row
} from './user-directory-mutations'

const SECRETS = ['passwordHash', 'mfaSecret', 'mfaRecoveryCodes'] as const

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
      'a listed row must not carry passwordHash, mfaSecret or mfaRecoveryCodes, not even as undefined',
    mutate: afterList((page) => ({
      ...page,
      items: page.items.map((r, i) => (i === 0 ? { ...r, [field]: undefined } : r))
    }))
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
    mutate: (base, tenants) => ({
      list: async (p) =>
        p.cursor === undefined ? await base.list(p) : await acrossTenants(base, tenants).list!(p)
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
  ...filters,
  ...textAndCombine,
  ...cursors,
  ...counts
]
