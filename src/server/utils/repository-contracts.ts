/**
 * @fileoverview What the library reads from each answer of each repository, written once as data.
 *
 * A repository answers with the host's own objects, and an object of a host can carry fields the library has no
 * business with: an ORM entity holds its relations as getters, and one of them may throw until it is loaded. The
 * guarded view therefore reads, from an answer, only the fields its method promises, at the path where the promise is
 * made, and nothing else. These tables are that promise. The compiler checks them both ways: a method of a repository
 * interface without an entry, an entry for a method that does not exist, a field that is not a key of what the method
 * returns, and a key of what the method returns that the entry leaves out, each fail the build.
 *
 * @layer Utility
 */

import type {
  ApiKeyPage,
  AuthApiKey,
  IApiKeyRepository
} from '../interfaces/api-key-repository.interface'
import type {
  AuthEventIpCount,
  AuthEventReasonCount,
  AuthEventRecord,
  IAuthEventRepository
} from '../interfaces/auth-event-repository.interface'
import type {
  AuthMembership,
  IMembershipRepository,
  MembershipPage,
  MembershipWithWorkspace,
  RemovedMembership
} from '../interfaces/membership-repository.interface'
import type {
  AuthPlatformUser,
  IPlatformUserRepository,
  PlatformUserCounts,
  PlatformUserPage,
  SafeAuthPlatformUser
} from '../interfaces/platform-user-repository.interface'
import type {
  IUserDirectoryRepository,
  UserDirectoryCounts,
  UserDirectoryPage
} from '../interfaces/user-directory-repository.interface'
import type {
  AuthUser,
  IUserRepository,
  SafeAuthUser
} from '../interfaces/user-repository.interface'
import type {
  IWorkspaceAuditRepository,
  StoredWorkspaceAuditEvent,
  StoredWorkspaceAuditEventWithWorkspace,
  WorkspaceAuditPage
} from '../interfaces/workspace-audit-repository.interface'
import type {
  WorkspaceCounts,
  WorkspaceDirectoryPage,
  WorkspaceDirectoryRow
} from '../interfaces/workspace-directory.interface'
import type {
  AuthWorkspace,
  IWorkspaceRepository
} from '../interfaces/workspace-repository.interface'

/** Every key of every member of a union. */
type KeysOfUnion<T> = T extends unknown ? keyof T : never

/** The type of the key `K` in each member of a union: `undefined` where a member lacks it, which makes it optional. */
type ValueOf<T, K extends PropertyKey> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : undefined
  : never

/** The kinds a value of type `V` (without its `null` and `undefined`) can be read as. */
type BaseKind<V> = [V] extends [boolean]
  ? 'boolean'
  : [V] extends [number]
    ? 'number'
    : [V] extends [string]
      ? 'string' | 'id' | 'tenant'
      : [V] extends [Date]
        ? 'date'
        : [V] extends [readonly string[]]
          ? 'strings'
          : 'nested'

/** The kinds a field that only informs can be read as: lenient, so absence, `null` and an object of the host pass. */
type LenientKind<V> = [V] extends [string]
  ? '~id' | '~string'
  : [V] extends [Date]
    ? '~date'
    : never

/**
 * How a field of type `V` is read. A field that decides an admission is strict: its kind, then `|null` when `null` is
 * promised and `?` when it may be absent, so a required field has no `?` and one that holds a record or a list of them
 * is `nested`. A field that only informs (an id, a name, a date the library returns or displays) may be lenient: `~id`,
 * `~string` or `~date`, which accept absence and `null`, and an object of the host's own classes, and refuse a function,
 * a symbol and a bigint. An id is narrower still: it must name one row, so it is a non-empty string, a safe integer or
 * an object of the host that prints as a text of its own. The id of a row (`id`, with its `null` and `?` as any strict
 * field) is required, and a `~id` is the optional one, such as the user that invited a member.
 */
export type FieldSpec<V> =
  | `${BaseKind<NonNullable<V>>}${null extends V ? '|null' : ''}${undefined extends V ? '?' : ''}`
  | LenientKind<NonNullable<V>>

/** The entries for the fields that hold a record or a list of records, which are the only ones that need one. */
type NestedOf<R> = {
  readonly [
    K in KeysOfUnion<R> as [BaseKind<NonNullable<ValueOf<R, K>>>] extends ['nested'] ? K : never
  ]: Contract<NonNullable<ValueOf<R, K>>>
}

/** How a plain answer of type `R` is read. */
type ScalarSpec<R> =
  `${[NonNullable<R>] extends [boolean] ? 'boolean' : [NonNullable<R>] extends [number] ? 'number' : [NonNullable<R>] extends [string] ? 'string' : 'date'}${null extends R ? '|null' : ''}`

/** A record or a list that a method may answer nothing for says so (`nullable`), and one that may not does not. */
type Nothing<R> = [R] extends [NonNullable<R>]
  ? { readonly nullable?: undefined }
  : { readonly nullable: true }

/**
 * What is read from a value of type `R`, and as which kind: a plain answer by its kind (`'boolean'`, `'string|null'`,
 * `'void'`...), each element of a list (`list`), or the fields of a record (`fields`, every key of `R` and no other,
 * each with the kind of its type) with what is read from the ones that hold records (`nested`).
 */
export type Contract<R> = [R] extends [void]
  ? 'void'
  : [NonNullable<R>] extends [readonly (infer E)[]]
    ? { readonly list: Contract<E> } & Nothing<R>
    : [NonNullable<R>] extends [boolean | number | string | Date]
      ? ScalarSpec<R>
      : string extends keyof NonNullable<R>
        ? { readonly entries: 'number' } & Nothing<R>
        : {
            readonly fields: {
              readonly [K in KeysOfUnion<NonNullable<R>>]: FieldSpec<ValueOf<NonNullable<R>, K>>
            }
            readonly nested: NestedOf<NonNullable<R>>
          } & Nothing<R>

/** The contract of every method of a repository interface, for the value its promise resolves to. */
export type RepositoryContract<I> = {
  readonly [M in keyof I]-?: NonNullable<I[M]> extends (...args: never[]) => Promise<infer R>
    ? Contract<R>
    : never
}

/** A contract with the types erased, which is what the guarded view reads. */
export type ErasedContract =
  | string
  | { readonly list: ErasedContract; readonly nullable?: true | undefined }
  | { readonly entries: 'number'; readonly nullable?: true | undefined }
  | {
      readonly fields: Readonly<Record<string, string>>
      readonly nested: Readonly<Record<string, ErasedContract>>
      readonly nullable?: true | undefined
    }

/** The contract of each method of a repository, by method name, with the types erased. */
export type ErasedRepositoryContract = Readonly<Record<string, ErasedContract>>

/**
 * The contract of each record, for the fields that decide (strict, unmarked) and the fields that only inform (lenient,
 * marked `~`). The strict ones are the fields a service reads to allow or deny; a spec lists them and asserts that none
 * is lenient.
 */
export const RECORD_CONTRACTS = {
  workspace: {
    fields: {
      id: 'id',
      tenantId: 'tenant',
      name: '~string',
      status: 'string',
      createdAt: '~date',
      deletionScheduledAt: 'date|null'
    },
    nested: {}
  },
  membership: {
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
  },
  user: {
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
  },
  platformUser: {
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
  },
  apiKey: {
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
      // The owner decides which caller may touch the key, so it is read strictly: a value that is not
      // a non-blank string, `null` or absent is refused rather than passed on as an owner.
      tenantId: 'tenant|null?',
      workspaceId: 'tenant|null?'
    },
    nested: {}
  },
  removedMembership: { fields: { workspaceId: 'id', role: 'string' }, nested: {} },
  auditEvent: {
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
  },
  auditEventWithWorkspace: {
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
      suppressedCount: 'number?',
      workspaceName: '~string'
    },
    nested: {}
  }
} as const satisfies {
  readonly workspace: Contract<AuthWorkspace>
  readonly membership: Contract<AuthMembership>
  readonly user: Contract<AuthUser>
  readonly platformUser: Contract<AuthPlatformUser>
  readonly apiKey: Contract<AuthApiKey>
  readonly removedMembership: Contract<RemovedMembership>
  readonly auditEvent: Contract<StoredWorkspaceAuditEvent>
  readonly auditEventWithWorkspace: Contract<StoredWorkspaceAuditEventWithWorkspace>
}

const WORKSPACE = RECORD_CONTRACTS.workspace
const MEMBERSHIP = RECORD_CONTRACTS.membership
const USER = RECORD_CONTRACTS.user
const PLATFORM_USER = RECORD_CONTRACTS.platformUser
const API_KEY = RECORD_CONTRACTS.apiKey
const REMOVED_MEMBERSHIP = RECORD_CONTRACTS.removedMembership
const AUDIT_EVENT = RECORD_CONTRACTS.auditEvent
const AUDIT_EVENT_WITH_WORKSPACE = RECORD_CONTRACTS.auditEventWithWorkspace

const MEMBERSHIP_WITH_WORKSPACE = {
  fields: { ...MEMBERSHIP.fields, workspace: 'nested' },
  nested: { workspace: WORKSPACE }
} as const satisfies Contract<MembershipWithWorkspace>

const PAGE_OF_MEMBERSHIPS_WITH_WORKSPACE = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: MEMBERSHIP_WITH_WORKSPACE } }
} as const satisfies Contract<MembershipPage<MembershipWithWorkspace>>

const PAGE_OF_MEMBERSHIPS = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: MEMBERSHIP } }
} as const satisfies Contract<MembershipPage<AuthMembership>>

const PAGE_OF_API_KEYS = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: API_KEY } }
} as const satisfies Contract<ApiKeyPage<AuthApiKey>>

const PAGE_OF_AUDIT_EVENTS = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: AUDIT_EVENT } }
} as const satisfies Contract<WorkspaceAuditPage<StoredWorkspaceAuditEvent>>

const PAGE_OF_AUDIT_EVENTS_WITH_WORKSPACE = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: AUDIT_EVENT_WITH_WORKSPACE } }
} as const satisfies Contract<WorkspaceAuditPage<StoredWorkspaceAuditEventWithWorkspace>>

const PAGE_OF_WORKSPACES = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: WORKSPACE } }
} as const satisfies Contract<MembershipPage<AuthWorkspace>>

/** The contract of a record, for a method that may find nothing and then answers `null` or `undefined`. */
const orNothing = <C extends object>(contract: C): C & { readonly nullable: true } => ({
  ...contract,
  nullable: true
})

/** What is read from each answer of the user repository. */
export const USER_REPOSITORY_CONTRACT: RepositoryContract<IUserRepository> = {
  findById: orNothing(USER),
  findByEmail: orNothing(USER),
  create: USER,
  updatePassword: 'void',
  setPasswordIfAbsent: 'boolean',
  updateMfa: 'void',
  updateLastLogin: 'void',
  updateStatus: 'void',
  updateEmailVerified: 'void',
  updateEmail: 'void',
  findByOAuthId: orNothing(USER),
  linkOAuth: 'void',
  createWithOAuth: USER,
  delete: 'void',
  scheduleDeletion: 'string',
  cancelScheduledDeletion: 'string',
  beginDeletion: 'string',
  updateProfile: 'void',
  getLocale: 'string|null',
  findManyByIds: { list: USER }
}

/** A count by a key the host names (a status, a role): each own entry of the answer is read, whatever its key. */
const COUNTS_BY_KEY = { entries: 'number' } as const satisfies Contract<Record<string, number>>

/** One platform administrator as the directory reads it: the record without its credential fields. */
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
} as const satisfies Contract<SafeAuthPlatformUser>

const PLATFORM_USER_COUNTS = {
  fields: { total: 'number', byStatus: 'nested', byRole: 'nested' },
  nested: { byStatus: COUNTS_BY_KEY, byRole: COUNTS_BY_KEY }
} as const satisfies Contract<PlatformUserCounts>

const PAGE_OF_PLATFORM_USERS = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: SAFE_PLATFORM_USER } }
} as const satisfies Contract<PlatformUserPage>

/** What is read from each answer of the platform user repository. */
export const PLATFORM_USER_REPOSITORY_CONTRACT: RepositoryContract<IPlatformUserRepository> = {
  findById: orNothing(PLATFORM_USER),
  findByEmail: orNothing(PLATFORM_USER),
  updateLastLogin: 'void',
  updateMfa: 'void',
  updatePassword: 'void',
  updateStatus: 'void',
  create: PLATFORM_USER,
  list: PAGE_OF_PLATFORM_USERS,
  count: PLATFORM_USER_COUNTS,
  updateRole: 'string',
  updateStatusGuarded: 'string'
}

/** What is read from each answer of the API key repository. */
export const API_KEY_REPOSITORY_CONTRACT: RepositoryContract<IApiKeyRepository> = {
  findById: orNothing(API_KEY),
  create: API_KEY,
  markRevoked: 'boolean',
  setExpiry: 'boolean',
  limitExpiry: 'boolean',
  touchLastUsed: 'void',
  listByLabel: { list: API_KEY },
  list: PAGE_OF_API_KEYS
}

const WORKSPACE_ROW = {
  fields: {
    workspace: 'nested',
    memberCount: 'number',
    ownerUserIds: 'strings',
    ownerCount: 'number'
  },
  nested: { workspace: WORKSPACE }
} as const satisfies Contract<WorkspaceDirectoryRow>

const PAGE_OF_WORKSPACE_ROWS = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: WORKSPACE_ROW } }
} as const satisfies Contract<WorkspaceDirectoryPage>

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
} as const satisfies Contract<WorkspaceCounts>

/** What is read from each answer of the workspace repository. */
export const WORKSPACE_REPOSITORY_CONTRACT: RepositoryContract<IWorkspaceRepository> = {
  createWithOwner: {
    fields: { status: 'string', workspace: 'nested?' },
    nested: { workspace: WORKSPACE }
  },
  findById: orNothing(WORKSPACE),
  rename: 'string',
  updateStatus: 'string',
  list: PAGE_OF_WORKSPACE_ROWS,
  count: WORKSPACE_COUNTS,
  listAcrossTenants: PAGE_OF_WORKSPACE_ROWS,
  countAcrossTenants: {
    fields: { ...WORKSPACE_COUNTS.fields, tenants: 'number' },
    nested: WORKSPACE_COUNTS.nested
  }
}

/** What is read from each answer of the membership repository. */
export const MEMBERSHIP_REPOSITORY_CONTRACT: RepositoryContract<IMembershipRepository> = {
  find: orNothing(MEMBERSHIP),
  listForUser: PAGE_OF_MEMBERSHIPS_WITH_WORKSPACE,
  listForWorkspace: PAGE_OF_MEMBERSHIPS,
  create: 'string',
  changeRole: 'string',
  remove: 'string',
  removeAllForUser: {
    fields: { result: 'string', removed: 'nested?', workspaceIds: 'strings?' },
    nested: { removed: { list: REMOVED_MEMBERSHIP } }
  },
  transferOwnership: 'string',
  countOwned: 'number',
  listSoleOwned: PAGE_OF_WORKSPACES,
  getLastActiveWorkspaceId: 'string|null',
  setLastActiveWorkspaceId: 'void',
  countForWorkspace: 'number'
}

/**
 * The fields that are credentials: a copy hands them on only as visible as the host's own record made them, so no
 * spread of the copy can carry them out.
 */
export const CREDENTIAL_FIELDS: ReadonlySet<string> = new Set([
  'passwordHash',
  'mfaSecret',
  'mfaRecoveryCodes',
  'digest'
] as const satisfies readonly (keyof AuthUser | keyof AuthPlatformUser | keyof AuthApiKey)[])

/** What is read from each answer of the workspace audit repository. */
export const WORKSPACE_AUDIT_REPOSITORY_CONTRACT: RepositoryContract<IWorkspaceAuditRepository> = {
  append: 'void',
  list: PAGE_OF_AUDIT_EVENTS,
  listForTenant: PAGE_OF_AUDIT_EVENTS_WITH_WORKSPACE,
  listAcrossTenants: PAGE_OF_AUDIT_EVENTS_WITH_WORKSPACE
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
} as const satisfies Contract<SafeAuthUser>

const COUNTS = {
  fields: {
    total: 'number',
    byStatus: 'nested',
    byRole: 'nested',
    emailUnverified: 'number',
    mfaEnabled: 'number'
  },
  nested: { byStatus: COUNTS_BY_KEY, byRole: COUNTS_BY_KEY }
} as const satisfies Contract<UserDirectoryCounts>

const PAGE_OF_USERS = {
  fields: { items: 'nested', nextCursor: '~string' },
  nested: { items: { list: SAFE_USER } }
} as const satisfies Contract<UserDirectoryPage>

/** What is read from each answer of the user directory repository. */
export const USER_DIRECTORY_REPOSITORY_CONTRACT: RepositoryContract<IUserDirectoryRepository> = {
  list: PAGE_OF_USERS,
  count: COUNTS,
  listAcrossTenants: PAGE_OF_USERS,
  countAcrossTenants: {
    fields: { ...COUNTS.fields, tenants: 'number' },
    nested: COUNTS.nested
  },
  updateRole: 'string',
  updateStatusGuarded: 'string',
  deleteGuarded: 'string',
  updateEmailVerifiedGuarded: 'string'
}

/** One stored event. The platform plane has the empty tenant, so `tenantId` is read as a plain string. */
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
} as const satisfies Contract<AuthEventRecord>

/** What is read from each answer of the authentication event repository. */
export const AUTH_EVENT_REPOSITORY_CONTRACT: RepositoryContract<IAuthEventRepository> = {
  append: 'void',
  list: {
    fields: { items: 'nested', nextCursor: '~string' },
    nested: { items: { list: AUTH_EVENT } }
  },
  countByReason: {
    list: {
      fields: { type: 'string', reason: 'string|null', count: 'number' },
      nested: {}
    } satisfies Contract<AuthEventReasonCount>
  },
  countByIp: {
    list: {
      fields: { ip: 'string', count: 'number', distinctUsers: 'number' },
      nested: {}
    } satisfies Contract<AuthEventIpCount>
  },
  purge: 'number'
}
