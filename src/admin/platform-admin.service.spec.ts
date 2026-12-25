/**
 * @fileoverview `PlatformAdminService`: who may call it, what each call validates, what it returns,
 * what it audits and that no secret leaves it.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IPlatformUserRepository } from '@bymax-one/nest-auth'

import { PlatformLoginDto } from '../server/dto/platform-login.dto'
import { AdminAuditRunner } from './admin-audit-runner'
import { PlatformAdminActions } from './platform-admin-actions'
import { PlatformAdminCredentials } from './platform-admin-credentials'
import { PlatformAdminService } from './platform-admin.service'
import { guardAdminPlatformUsers } from './platform-user-writes'

const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const LOW = { plane: 'platform', userId: 'p2', role: 'SUPPORT' } as const
const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const SYSTEM = { system: true, name: 'bootstrap' } as const
const STATUSES = { active: 'active', suspended: 'suspended' }
const HIERARCHY = { SUPER: ['SUPPORT'], SUPPORT: [] as string[] }
const PASSWORD = 'correct horse battery staple 42'
const ROW = {
  id: 'p9',
  email: 'ops@example.com',
  name: 'Ops',
  role: 'SUPPORT',
  status: 'active',
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  passwordHash: 'HASH-SECRET',
  mfaSecret: 'MFA-SECRET',
  mfaRecoveryCodes: ['RECOVERY-SECRET']
}
const VIEW = {
  id: 'p9',
  email: 'ops@example.com',
  name: 'Ops',
  role: 'SUPPORT',
  status: 'active',
  mfaEnabled: false,
  isBlocked: false,
  mfaEnrollmentRequired: false,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z'
}
const INPUT = { email: ' Ops@Example.com ', name: 'Ops', password: PASSWORD, role: 'SUPPORT' }

interface Setup {
  repo?: { [K in keyof IPlatformUserRepository]?: IPlatformUserRepository[K] | undefined } | null
  hook?: boolean
  mfa?: 'optional' | 'required'
  /** A deployment with the platform plane off and no platform hierarchy. */
  bare?: boolean
  blocked?: string[]
  /** The platform sessions and the two guarded writes, so every management flag can hold. */
  managed?: boolean
  statuses?: { active: string; suspended: string }
}

function codeOf(error: unknown): unknown {
  return (error as AuthException).getResponse()
}

async function failure(run: () => Promise<unknown>): Promise<AuthException> {
  try {
    await run()
  } catch (error) {
    return error as AuthException
  }
  throw new Error('expected a refusal')
}

function hostRepo(setup: Setup): IPlatformUserRepository | undefined {
  if (setup.repo === null) return undefined
  return {
    findById: jest.fn().mockResolvedValue(ROW),
    findByEmail: jest.fn().mockResolvedValue(ROW),
    list: jest.fn().mockResolvedValue({ items: [ROW], nextCursor: 'next' }),
    count: jest.fn().mockResolvedValue({ total: 1, byStatus: { active: 1 }, byRole: {} }),
    create: jest.fn().mockResolvedValue(ROW),
    ...(setup.managed === true ? { updateRole: jest.fn(), updateStatusGuarded: jest.fn() } : {}),
    ...setup.repo
  } as IPlatformUserRepository
}

function hostOptions(setup: Setup) {
  if (setup.bare === true) {
    return {
      roles: { hierarchy: {} },
      platform: { enabled: false, mfa: 'optional', checkStatus: false },
      blockedStatuses: ['suspended']
    }
  }
  return {
    roles: { hierarchy: { MEMBER: [] }, platformHierarchy: HIERARCHY },
    platform: { enabled: true, mfa: setup.mfa ?? 'optional', checkStatus: true },
    blockedStatuses: setup.blocked ?? ['suspended']
  }
}

function build(setup: Setup = {}) {
  const events: AdminAuditEvent[] = []
  const runner = new AdminAuditRunner(
    setup.hook === false ? {} : { onAdminAction: (e: AdminAuditEvent): void => void events.push(e) }
  )
  const passwords = { prepare: jest.fn().mockResolvedValue('HASHED') }
  const repo = hostRepo(setup)
  const options = hostOptions(setup)
  const guarded = repo === undefined ? undefined : guardAdminPlatformUsers(repo)
  const protectedRole = setup.bare === true ? undefined : 'SUPER'
  const actions = new PlatformAdminActions(
    runner,
    options as never,
    setup.statuses ?? STATUSES,
    guarded,
    protectedRole,
    setup.managed === true ? ({} as never) : undefined
  )
  const service = new PlatformAdminService(
    runner,
    options as never,
    setup.statuses ?? STATUSES,
    passwords,
    actions,
    new PlatformAdminCredentials(runner, options as never, passwords, guarded),
    guarded,
    protectedRole
  )
  return { service, events, passwords, repo: repo as jest.Mocked<IPlatformUserRepository> }
}

describe('PlatformAdminService boot check and policy fields', () => {
  /** A suspension the sign-in gate does not block is refused when a repository is bound and the plane is on. */
  it('refuses a platform suspended status that is not blocked', () => {
    expect(() => build({ blocked: ['banned'] })).toThrow(
      "platform.statuses.suspended ('suspended') is not in blockedStatuses"
    )
  })

  /** An active status the sign-in gate blocks would lock out every account created with it. */
  it('refuses a platform active status that is blocked', () => {
    expect(() =>
      build({
        statuses: { active: 'inactive', suspended: 'suspended' },
        blocked: ['suspended', 'Inactive']
      })
    ).toThrow("platform.statuses.active ('inactive') is in blockedStatuses")
  })

  /** Without a repository nothing can suspend, and with the plane off nothing signs in: neither is checked. */
  it('does not check a deployment that cannot suspend', () => {
    expect(() => build({ blocked: [], repo: null })).not.toThrow()
    expect(() => build({ blocked: [], bare: true })).not.toThrow()
  })

  /** The view tells a dashboard what the next sign-in will meet. */
  it('projects isBlocked and mfaEnrollmentRequired from the policy', async () => {
    const { service } = build({
      mfa: 'required',
      repo: { findById: jest.fn().mockResolvedValue({ ...ROW, status: 'Suspended' }) }
    })
    await expect(service.getAdministrator({ id: 'p9' }, SYSTEM)).resolves.toMatchObject({
      isBlocked: true,
      mfaEnrollmentRequired: true
    })
  })

  /** A created administrator is stored with the platform's own active status, not the account plane's. */
  it('creates with the platform active status', async () => {
    const { service, repo } = build({ statuses: { active: 'on', suspended: 'suspended' } })
    await service.createAdministrator(INPUT, PLATFORM)
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'on' }))
  })
})

describe('PlatformAdminService.describeConfig', () => {
  /** A fully wired deployment reports every capability and no secret. */
  it('reports the capabilities, the bounds and the roles', () => {
    const { service } = build({ mfa: 'required' })
    expect(service.describeConfig()).toEqual({
      isPlatformEnabled: true,
      isRepositoryConfigured: true,
      isManagementConfigured: false,
      canList: true,
      canCount: true,
      canCreate: true,
      canChangeRole: false,
      canSuspend: false,
      canReactivate: false,
      canRevokeSessions: false,
      canResetMfa: false,
      canSetPassword: false,
      canChangeOwnPassword: false,
      mfa: 'required',
      checkStatus: true,
      maxPageSize: 100,
      defaultPageSize: 25,
      statuses: STATUSES,
      protectedRole: 'SUPER',
      roles: ['SUPER', 'SUPPORT']
    })
  })

  /** A read-only repository and a missing one are told apart, and a missing hierarchy lists no role. */
  it('reports what the repository lacks', () => {
    expect(
      build({
        repo: { list: undefined, count: undefined, create: undefined }
      }).service.describeConfig()
    ).toMatchObject({
      isRepositoryConfigured: true,
      canList: false,
      canCount: false,
      canCreate: false
    })
    const none = build({ repo: null }).service
    expect(none.describeConfig()).toMatchObject({ isRepositoryConfigured: false, canList: false })
    expect(build({ bare: true }).service.describeConfig()).toMatchObject({
      isPlatformEnabled: false,
      roles: []
    })
  })

  /** Management needs the plane and every read and write of the platform administrators, not the factor or password flags. */
  it('reports management only when everything it needs is there', () => {
    const managed = (setup: Setup): unknown =>
      build({ managed: true, ...setup }).service.describeConfig().isManagementConfigured

    expect(managed({})).toBe(true)
    expect(build({ managed: true }).service.describeConfig()).toMatchObject({
      canResetMfa: false,
      canSetPassword: false,
      canChangeOwnPassword: false
    })
    expect(managed({ bare: true })).toBe(false)
    expect(managed({ repo: null })).toBe(false)
  })

  /** Each optional method the management flag needs, taken away alone, turns it off. */
  it.each(['list', 'count', 'create', 'updateRole', 'updateStatusGuarded'] as const)(
    'is off without %s',
    (method) => {
      const { service } = build({ managed: true, repo: { [method]: undefined } })

      expect(service.describeConfig().isManagementConfigured).toBe(false)
    }
  )

  /** Without platform sessions the writes answer 501, so the deployment is not managed. */
  it('is off without the platform sessions', () => {
    const { service } = build({ repo: { updateRole: jest.fn(), updateStatusGuarded: jest.fn() } })

    expect(service.describeConfig().isManagementConfigured).toBe(false)
  })

  /** The marker test: no secret value can be read out of the configuration answer. */
  it('carries no secret', () => {
    // The flags are named for the writes they report, so only a value could carry a secret.
    const text = JSON.stringify(Object.values(build().service.describeConfig()))
    expect(text).not.toMatch(/SECRET|HASH|password/i)
  })
})

describe('PlatformAdminService callers', () => {
  const calls: [string, (s: PlatformAdminService, a: never) => Promise<unknown>][] = [
    ['list', (s, a) => s.listAdministrators({}, a)],
    ['count', (s, a) => s.countAdministrators(a)],
    ['get', (s, a) => s.getAdministrator({ id: 'p9' }, a)],
    ['create', (s, a) => s.createAdministrator(INPUT, a)]
  ]

  /** A dashboard administrator is never a platform operator, for any operation. */
  it.each(calls)('%s refuses a dashboard actor', async (_name, call) => {
    const { service, repo } = build()
    const error = await failure(() => call(service, DASH as never))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.FORBIDDEN } })
    expect(repo.findById).not.toHaveBeenCalled()
    expect(repo.create).not.toHaveBeenCalled()
  })

  /** A caller that is not an object is a validation failure, not a crash. */
  it.each(calls)('%s refuses a malformed actor', async (_name, call) => {
    const { service } = build()
    const error = await failure(() => call(service, 'root' as never))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.VALIDATION } })
  })

  /** A repository without the method answers 501 naming it. */
  it.each([
    ['get', 'findById', (s: PlatformAdminService) => s.getAdministrator({ id: 'p9' }, PLATFORM)],
    ['list', 'list', (s: PlatformAdminService) => s.listAdministrators({}, PLATFORM)],
    ['count', 'count', (s: PlatformAdminService) => s.countAdministrators(PLATFORM)],
    ['create', 'create', (s: PlatformAdminService) => s.createAdministrator(INPUT, SYSTEM)],
    [
      'create without the re-read',
      'findByEmail',
      (s: PlatformAdminService) => s.createAdministrator(INPUT, SYSTEM)
    ]
  ])('%s answers 501 when the repository lacks it', async (_n, method, call) => {
    const { service, events, passwords } = build({ repo: { [method]: undefined } })
    const error = await failure(() => call(service))
    expect(codeOf(error)).toMatchObject({
      error: { code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, details: { missing: [method] } }
    })
    expect(events).toHaveLength(0)
    expect(passwords.prepare).not.toHaveBeenCalled()
  })

  /** No repository at all is the same 501 naming the repository, for every method alike. */
  it.each([
    ['get', (s: PlatformAdminService) => s.getAdministrator({ id: 'p9' }, PLATFORM)],
    ['list', (s: PlatformAdminService) => s.listAdministrators({}, PLATFORM)],
    ['count', (s: PlatformAdminService) => s.countAdministrators(PLATFORM)],
    ['create', (s: PlatformAdminService) => s.createAdministrator(INPUT, SYSTEM)]
  ])('%s answers 501 naming the repository when none is bound', async (_n, call) => {
    const { service, events } = build({ repo: null })
    const error = await failure(() => call(service))
    expect(codeOf(error)).toMatchObject({
      error: { code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, details: { missing: ['repository'] } }
    })
    expect(events).toHaveLength(0)
  })
})

describe('PlatformAdminService reads', () => {
  /** The page passes the validated parameters to the store and projects every row. */
  it('lists a page of safe views', async () => {
    const { service, repo } = build()
    const page = await service.listAdministrators(
      { query: 'ops', statuses: ['active'], cursor: 'c', limit: 10 },
      PLATFORM
    )
    expect(repo.list).toHaveBeenCalledWith({
      query: 'ops',
      statuses: ['active'],
      cursor: 'c',
      limit: 10
    })
    expect(page).toEqual({ items: [VIEW], nextCursor: 'next' })
  })

  /** A system caller reads too; an absent parameter object lists the first page of 25. */
  it('lists the default page for a system caller', async () => {
    const { service, repo } = build()
    await service.listAdministrators(undefined, SYSTEM)
    expect(repo.list).toHaveBeenCalledWith({ limit: 25 })
  })

  /** An empty `statuses` never reaches the store, which no host reads the same way. */
  it.each([[[]], [Array.from({ length: 11 }, () => 'a')], ['active'], [[1]]])(
    'refuses statuses %j before the store is called',
    async (statuses) => {
      const { service, repo } = build()
      const error = await failure(() => service.listAdministrators({ statuses } as never, PLATFORM))
      expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.VALIDATION } })
      expect(repo.list).not.toHaveBeenCalled()
    }
  )

  /** The service bounds the page itself; a host's own ceiling is not trusted. */
  it.each([0, 101, 1.5, -1, '10'])('refuses limit %j', async (limit) => {
    const { service, repo } = build()
    await expect(service.listAdministrators({ limit } as never, PLATFORM)).rejects.toBeInstanceOf(
      AuthException
    )
    expect(repo.list).not.toHaveBeenCalled()
  })

  /** A store that answers more than was asked for is a fault, not a bigger page. */
  it('refuses an oversized page', async () => {
    const { service } = build({
      repo: { list: jest.fn().mockResolvedValue({ items: [ROW, ROW], nextCursor: null }) }
    })
    const error = await failure(() => service.listAdministrators({ limit: 1 }, PLATFORM))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.INTERNAL } })
  })

  /** A host that leaks secrets in a row does not leak them through the service. */
  it('projects away passwordHash, mfaSecret and mfaRecoveryCodes', async () => {
    const { service } = build()
    const page = JSON.stringify(await service.listAdministrators({}, PLATFORM))
    const one = JSON.stringify(await service.getAdministrator({ id: 'p9' }, PLATFORM))
    for (const text of [page, one]) {
      expect(text).not.toMatch(/HASH-SECRET|MFA-SECRET|RECOVERY-SECRET|passwordHash|mfaSecret/)
    }
  })

  /** Counts are copied, and a malformed answer is a fault. */
  it('counts', async () => {
    const { service } = build()
    expect(await service.countAdministrators(PLATFORM)).toEqual({
      total: 1,
      byStatus: { active: 1 },
      byRole: {}
    })
  })

  /** One administrator is read by id; none is `404`. */
  it('gets one and refuses an unknown id', async () => {
    const found = build()
    expect(await found.service.getAdministrator({ id: 'p9' }, LOW)).toEqual(VIEW)
    const gone = build({ repo: { findById: jest.fn().mockResolvedValue(null) } })
    const error = await failure(() => gone.service.getAdministrator({ id: 'x' }, PLATFORM))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.USER_NOT_FOUND } })
  })

  /** An id is validated before the store is asked. */
  it('refuses a malformed id', async () => {
    const { service, repo } = build()
    await expect(service.getAdministrator({ id: '' }, PLATFORM)).rejects.toBeInstanceOf(
      AuthException
    )
    expect(repo.findById).not.toHaveBeenCalled()
  })
})

describe('PlatformAdminService.createAdministrator', () => {
  /** A new administrator is stored active, without a second factor, with the hashed password only. */
  it('stores a normalised, hashed, active administrator', async () => {
    const { service, repo, passwords, events } = build()
    const out = await service.createAdministrator(INPUT, SYSTEM)
    expect(out).toEqual({ created: true, administrator: VIEW })
    expect(passwords.prepare).toHaveBeenCalledWith(PASSWORD, 'password')
    expect(repo.create).toHaveBeenCalledWith({
      email: 'ops@example.com',
      name: 'Ops',
      passwordHash: 'HASHED',
      role: 'SUPPORT',
      status: 'active'
    })
    expect(events.map((e) => [e.action, e.outcome])).toEqual([
      ['platform.admin.create', 'requested'],
      ['platform.admin.create', 'succeeded']
    ])
    expect(events[1]?.details).toEqual({ role: 'SUPPORT', created: true, id: 'p9' })
    expect(events[0]?.actor).toEqual({ id: 'bootstrap' })
  })

  /**
   * The password appears in no audit event, no log line and no error the caller receives. Through the guard an
   * untyped repository failure reaches the caller as `auth.internal`, which carries nothing of its message.
   */
  it('keeps the password out of every audit event, log line and surfaced error', async () => {
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
    )
    const ok = build()
    await ok.service.createAdministrator(INPUT, SYSTEM)
    const bad = build({
      repo: { create: jest.fn().mockRejectedValue(new Error(`boom ${PASSWORD}`)) }
    })
    const error = await failure(() => bad.service.createAdministrator(INPUT, SYSTEM))
    const seen = JSON.stringify([ok.events, bad.events, spies.map((s) => s.mock.calls)])
    expect(seen).not.toContain(PASSWORD)
    expect(seen).not.toContain('ops@example.com')
    expect(JSON.stringify([error.message, error.getResponse()])).not.toContain(PASSWORD)
    spies.forEach((s) => s.mockRestore())
  })

  /** A taken e-mail changes nothing and answers the existing row, whatever else was passed. */
  it('answers created:false for a taken e-mail', async () => {
    const taken = new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    const { service, events, repo } = build({
      repo: { create: jest.fn().mockRejectedValue(taken) }
    })
    const out = await service.createAdministrator(
      { ...INPUT, name: 'Other', role: 'SUPPORT' },
      SYSTEM
    )
    expect(out).toEqual({ created: false, administrator: VIEW })
    expect(repo.findByEmail).toHaveBeenCalledWith('ops@example.com')
    expect(events[1]).toMatchObject({
      outcome: 'succeeded',
      details: { created: false, id: 'p9' }
    })
  })

  /** A taken e-mail whose row cannot be re-read is a fault, not a created row. */
  it('faults when the taken row vanished', async () => {
    const taken = new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    const { service, events } = build({
      repo: {
        create: jest.fn().mockRejectedValue(taken),
        findByEmail: jest.fn().mockResolvedValue(null)
      }
    })
    const error = await failure(() => service.createAdministrator(INPUT, SYSTEM))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.INTERNAL } })
    expect(events[1]?.outcome).toBe('failed')
  })

  /** A lone surrogate is refused before the hash, the store and the audit: the sign-in would refuse it. */
  it.each([
    ['e-mail', { ...INPUT, email: 'a\uD800@example.com' }],
    ['password', { ...INPUT, password: `${PASSWORD}\uDC00` }]
  ])('refuses an unpaired surrogate in the %s', async (_name, input) => {
    const built = build()
    const error = await failure(() => built.service.createAdministrator(input, SYSTEM))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.VALIDATION } })
    expect(built.passwords.prepare).not.toHaveBeenCalled()
    expect(built.repo.create).not.toHaveBeenCalled()
    expect(built.events).toEqual([])
  })

  /**
   * Regression for the audit: `create` stored the row but answered one that cannot be projected. The
   * account exists, so it is audited as created (with the id when there is one) and the caller still
   * gets `auth.internal`.
   */
  it.each([
    ['an id', { id: 'p9' }, { role: 'SUPPORT', created: true, id: 'p9' }],
    ['no id', {}, { role: 'SUPPORT', created: true }],
    ['an empty id', { id: '' }, { role: 'SUPPORT', created: true }],
    ['a non-text id', { id: 7 }, { role: 'SUPPORT', created: true }],
    ['a row that is text', 'stored', { role: 'SUPPORT', created: true }],
    ['undefined', undefined, { role: 'SUPPORT', created: true }],
    [
      'no password hash',
      { ...ROW, passwordHash: undefined },
      { role: 'SUPPORT', created: true, id: 'p9' }
    ],
    [
      'a numeric second factor flag',
      { ...ROW, mfaEnabled: 0 },
      { role: 'SUPPORT', created: true, id: 'p9' }
    ],
    ['a null role', { ...ROW, role: null }, { role: 'SUPPORT', created: true, id: 'p9' }],
    [
      'a creation time that is not a date',
      { ...ROW, createdAt: 'not a date' },
      { role: 'SUPPORT', created: true, id: 'p9' }
    ],
    [
      'an id that throws when read',
      Object.defineProperty({}, 'id', {
        get: () => {
          throw new Error('unreadable')
        }
      }),
      { role: 'SUPPORT', created: true }
    ]
  ])('audits a stored row it cannot project, with %s, as created', async (_n, stored, details) => {
    const { service, events } = build({ repo: { create: jest.fn().mockResolvedValue(stored) } })
    const error = await failure(() => service.createAdministrator(INPUT, SYSTEM))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.INTERNAL } })
    expect(events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(events[1]?.details).toEqual(details)
  })

  /** A create that answers nothing at all is the same case: it resolved, so the row is taken as stored. */
  it('audits a create that answered null as created', async () => {
    const { service, events } = build({ repo: { create: jest.fn().mockResolvedValue(null) } })
    await failure(() => service.createAdministrator(INPUT, SYSTEM))
    expect(events[1]).toMatchObject({ outcome: 'succeeded', details: { created: true } })
  })

  /** Any other store failure is audited as failed; a typed refusal surfaces as it is, any other becomes internal. */
  it.each([
    [new AuthException(AUTH_ERROR_CODES.FORBIDDEN), AUTH_ERROR_CODES.FORBIDDEN],
    [new Error('down'), AUTH_ERROR_CODES.INTERNAL]
  ])('audits a failed create: %s', async (cause, code) => {
    const { service, events } = build({ repo: { create: jest.fn().mockRejectedValue(cause) } })
    await expect(service.createAdministrator(INPUT, SYSTEM)).rejects.toMatchObject({
      response: { error: { code } }
    })
    expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })

  /** A rejected password is audited as failed and nothing is stored. */
  it('stores nothing when the policy refuses the password', async () => {
    const built = build()
    const refusal = new AuthException(AUTH_ERROR_CODES.VALIDATION)
    built.passwords.prepare.mockRejectedValue(refusal)
    await expect(built.service.createAdministrator(INPUT, SYSTEM)).rejects.toBe(refusal)
    expect(built.repo.create).not.toHaveBeenCalled()
    expect(built.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })

  /** Without a hook the write fails closed, before hashing. */
  it('answers 503 without an onAdminAction hook', async () => {
    const { service, passwords, repo } = build({ hook: false })
    const error = await failure(() => service.createAdministrator(INPUT, SYSTEM))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.AUDIT_UNAVAILABLE } })
    expect(passwords.prepare).not.toHaveBeenCalled()
    expect(repo.create).not.toHaveBeenCalled()
  })

  /** A platform administrator grants a role its own includes, and no role above it. */
  it('keeps a platform actor within its reach', async () => {
    const above = build()
    const error = await failure(() =>
      above.service.createAdministrator({ ...INPUT, role: 'SUPER' }, LOW)
    )
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.FORBIDDEN } })
    expect(above.events).toHaveLength(0)
    const within = build()
    expect((await within.service.createAdministrator(INPUT, LOW)).created).toBe(true)
    expect(within.events[0]?.actor).toEqual({ id: 'p2', plane: 'platform' })
    expect(
      (await within.service.createAdministrator({ ...INPUT, role: 'SUPER' }, SYSTEM)).created
    ).toBe(true)
  })

  /** A deployment without a platform hierarchy has no role to grant. */
  it('refuses every role when the platform has no hierarchy', async () => {
    const { service, events } = build({ bare: true })
    await expect(service.createAdministrator(INPUT, SYSTEM)).rejects.toBeInstanceOf(AuthException)
    expect(events).toHaveLength(0)
  })

  /** Validation refuses before the audit event and before the hash. */
  it.each([
    [{ ...INPUT, email: 'nope' }],
    [{ ...INPUT, role: 'GHOST' }],
    [{ ...INPUT, role: 'constructor' }],
    [{ ...INPUT, name: '' }],
    [{ ...INPUT, password: 7 }],
    [null]
  ])('refuses %j', async (input) => {
    const { service, events, passwords } = build()
    const error = await failure(() => service.createAdministrator(input as never, SYSTEM))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.VALIDATION } })
    expect(events).toHaveLength(0)
    expect(passwords.prepare).not.toHaveBeenCalled()
  })
})

describe('PlatformAdminService create: who may grant, and what may sign in', () => {
  /** An actor whose `system` is not an own `true` is a platform administrator, held to its reach. */
  it.each([
    ['system: false', { ...LOW, system: false }],
    ['system: undefined', { ...LOW, system: undefined }],
    ['system on the prototype', Object.assign(Object.create({ system: true }), LOW)]
  ])('refuses a role above the reach of an actor with %s', async (_n, actor) => {
    const { service, events, passwords, repo } = build()
    const error = await failure(() =>
      service.createAdministrator({ ...INPUT, role: 'SUPER' }, actor as never)
    )
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.FORBIDDEN } })
    expect(events).toHaveLength(0)
    expect(passwords.prepare).not.toHaveBeenCalled()
    expect(repo.create).not.toHaveBeenCalled()
  })

  /** Whatever the sign-in refuses is refused here, before the audit trail and the hash. */
  it.each([
    ['an address isEmail refuses', { email: 'a..b@example.com' }],
    ['an address over 255 characters', { email: `${'a'.repeat(250)}@example.com` }],
    ['a password over 128 characters', { password: 'p'.repeat(129) }],
    ['a blank password', { password: '   ' }],
    ['an empty password', { password: '' }],
    ['a one-character name', { name: 'A' }],
    ['a name over 128 characters', { name: 'n'.repeat(129) }],
    ['a name with a control character', { name: 'Ops\u0007' }]
  ])('refuses %s', async (_n, change) => {
    const { service, events, passwords } = build()
    const error = await failure(() => service.createAdministrator({ ...INPUT, ...change }, SYSTEM))
    expect(codeOf(error)).toMatchObject({ error: { code: AUTH_ERROR_CODES.VALIDATION } })
    expect(events).toHaveLength(0)
    expect(passwords.prepare).not.toHaveBeenCalled()
  })

  /** Inputs the service accepts are accepted by the platform login DTO, so the account can sign in. */
  it('accepts only what PlatformLoginDto accepts', async () => {
    const { service, repo } = build()
    const accepted = [
      { email: 'Ops@Example.com', password: 'p'.repeat(128), name: 'Op' },
      { email: ' a.b+c@sub.example.org ', password: 'x y', name: 'n'.repeat(128) }
    ]
    for (const change of accepted) {
      await service.createAdministrator({ ...INPUT, ...change }, SYSTEM)
      const stored = (repo.create as jest.Mock).mock.calls.at(-1)?.[0] as { email: string }
      const dto = plainToInstance(PlatformLoginDto, {
        email: stored.email,
        password: change.password
      })
      expect(await validate(dto)).toEqual([])
    }
  })

  /** Any failure other than a taken e-mail surfaces: the existing row is never answered for it. */
  it.each([[new AuthException(AUTH_ERROR_CODES.INTERNAL)], [new Error('store down')]])(
    'rethrows a store failure that is not a taken e-mail (%s)',
    async (cause) => {
      const { service, repo } = build({ repo: { create: jest.fn().mockRejectedValue(cause) } })
      await expect(service.createAdministrator(INPUT, SYSTEM)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.INTERNAL } }
      })
      expect(repo.findByEmail).not.toHaveBeenCalled()
    }
  )

  /** The trail names what the action touched and the log line names the module's own context. */
  it('records the target type and logs under the admin context', async () => {
    const { service, events } = build()
    await service.createAdministrator(INPUT, SYSTEM)
    expect(events[0]?.target).toEqual({ type: 'platform_user' })
    expect(Reflect.get(Reflect.get(service, 'logger') as object, 'context')).toBe('BymaxAuthAdmin')
  })

  /** The trail carries the id; the log line says only which outcome, never the address or the id. */
  it('logs the outcome only', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    const created = build()
    await created.service.createAdministrator(INPUT, SYSTEM)
    const taken = build({
      repo: {
        create: jest
          .fn()
          .mockRejectedValue(new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS))
      }
    })
    await taken.service.createAdministrator(INPUT, SYSTEM)
    expect(log.mock.calls).toEqual([
      ['AUTH_PLATFORM_ADMIN_CREATE created=true'],
      ['AUTH_PLATFORM_ADMIN_CREATE created=false']
    ])
    log.mockRestore()
  })
})

describe('PlatformAdminService delegates the four actions', () => {
  // Scenario: each action method on a repository that lacks the guarded writes. Expected: the answer is
  // the action's own 501 naming its first missing part, which shows the call reached PlatformAdminActions
  // with the same input and caller.
  it.each([
    ['changeAdministratorRole', 'updateRole', { id: 'p1', role: 'SUPPORT' }],
    ['suspendAdministrator', 'updateStatusGuarded', { id: 'p1' }],
    ['reactivateAdministrator', 'updateStatusGuarded', { id: 'p1' }],
    ['revokeAdministratorSessions', 'platformAuth', { id: 'p1' }]
  ] as const)('should send %s to the action', async (method, missing, input) => {
    const { service } = build()
    const error = await failure(() => service[method](input, SYSTEM))
    expect(codeOf(error)).toEqual({
      error: {
        code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED,
        details: { missing: [missing] },
        message: expect.any(String)
      }
    })
  })
})

describe('PlatformAdminService delegates the three credential calls', () => {
  // Scenario: each credential method on a deployment whose repository lacks the write it ends in.
  // Expected: the answer is the credentials class's own 501 naming that write, which shows the call
  // reached it with the same input and caller.
  it.each([
    ['resetAdministratorMfa', 'updateMfa', { id: 'p1' }, SYSTEM],
    [
      'setAdministratorPassword',
      'updatePassword',
      { id: 'p1', password: 'a-Password-0001' },
      SYSTEM
    ],
    [
      'changeOwnPassword',
      'updatePassword',
      { currentPassword: 'a-Password-0001', newPassword: 'b-Password-0002' },
      PLATFORM
    ]
  ] as const)('should send %s to the credentials', async (method, missing, input, actor) => {
    const { service } = build()
    const call = service[method] as (i: unknown, a: unknown) => Promise<unknown>
    const error = await failure(() => call.call(service, input, actor))

    expect(codeOf(error)).toEqual({
      error: {
        code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED,
        details: { missing: [missing] },
        message: expect.any(String)
      }
    })
  })
})
