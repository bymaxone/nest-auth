/**
 * @fileoverview The routes whose tenant is read from a record or a token the request presents ask
 * the tenant gate through the real module: a refresh token, an MFA temp token, an invitation, an
 * email-change token and a workspace invitation.
 *
 * Each route is driven in `off`, `observe` and `enforce` over a registry that answers for tenant
 * `tenant-1` with a status the test sets, and the assertions are the ones the gate promises: a
 * refusal comes before anything is consumed or written (the same credential works once the tenant
 * resumes), `off` never reads the registry, `observe` never refuses and counts one lookup per
 * request, and a request without a valid record never reaches the registry and is answered as it
 * is today.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import type { Response as SuperResponse } from 'supertest'

import { createInMemoryTenantRegistry } from '../../src/testing/in-memory-tenant-registry'
import { RECORD_BOUND_ROUTES } from '../../src/server/__tests__/record-bound-routes'
import { generateHotp } from '../../src/server/crypto/totp'
import { registryTenantResolver } from '../../src/server/utils/registry-tenant-resolver'
import { AuthMetricsTally } from '../../src/server/observability/auth-metrics-tally'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import type { ResolvedOptions } from '../../src/server/config/resolved-options'
import type { BymaxAuthModuleOptions } from '../../src/server/interfaces/auth-module-options.interface'
import type {
  AuthTenant,
  ITenantRegistry
} from '../../src/server/interfaces/tenant-registry.interface'
import type { BootstrappedTestApp, MockEmailProvider } from './setup'
import { JWT_SECRET, bootstrapTestApp, createMockEmailProvider } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

const TENANT = 'tenant-1'
const PASSWORD = 'Record-Bound-Passphrase-1'
const TOKEN_IN_MAIL = /[0-9a-f]{64}/

type Mode = 'off' | 'observe' | 'enforce'
type State = 'active' | 'suspended' | 'pending_deletion' | 'unregistered' | 'down'

/** A registry that answers for `TENANT` with the state the test sets and counts every lookup. */
interface Controlled {
  readonly registry: ITenantRegistry
  state: State
  lookups: number
}

async function controlledRegistry(): Promise<Controlled> {
  const { registry: base } = createInMemoryTenantRegistry()
  const row: AuthTenant = await base.create({
    id: TENANT,
    hostLabel: TENANT,
    domains: [],
    displayName: TENANT,
    status: 'active',
    createdAt: new Date('2026-01-02T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: {}
  })
  const control: Controlled = {
    state: 'active',
    lookups: 0,
    registry: {
      ...base,
      findById: async (id: string): Promise<AuthTenant | null> => {
        control.lookups += 1
        if (control.state === 'down') throw new Error('registry down')
        if (control.state === 'unregistered') return null
        if (id !== TENANT) return await base.findById(id)
        return { ...row, status: control.state }
      }
    }
  }
  return control
}

/** What a route offers the matrix: a live credential, a bad one, and what success looks like. */
interface Armed {
  /** Sends the request carrying the live credential. */
  readonly send: () => Promise<SuperResponse>
  /** Sends the request carrying a credential that names no record. */
  readonly sendInvalid: () => Promise<SuperResponse>
  /** Asserts the response is the route's success. */
  readonly succeeded: (res: SuperResponse) => void
  /** Repository methods that must not be read after a refusal. */
  readonly reads?: () => jest.SpyInstance[]
}

interface Harness {
  readonly boot: BootstrappedTestApp
  readonly control: Controlled
  readonly app: INestApplication
  readonly mode: Mode
  /** The mailer the module uses. */
  readonly email: MockEmailProvider
  /** Raw tokens handed to the address-change mail, newest last. */
  readonly changeTokens: string[]
}

interface Scenario {
  readonly route: string
  readonly options?: Partial<BymaxAuthModuleOptions>
  readonly controllers: Record<string, boolean>
  readonly arrange: (harness: Harness) => Promise<Armed>
  /** Whether a success spends the credential, so that a second use meets no record. */
  readonly spent?: boolean
}

const post = (app: INestApplication, path: string): request.Test =>
  request(app.getHttpServer()).post(path)

/** Fails with the response body, so a setup step that went wrong names its cause. */
function expectStatus(res: SuperResponse, status: number, step: string): void {
  if (res.status !== status) {
    throw new Error(`${step}: expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`)
  }
}

/** Signs in and returns the access token, failing with the body when the sign-in is refused. */
async function signIn(harness: Harness, email: string): Promise<string> {
  const res = await post(harness.app, '/login').send({
    email,
    password: PASSWORD,
    tenantId: TENANT
  })
  expectStatus(res, 200, `login ${email}`)
  return (res.body as { accessToken: string }).accessToken
}

async function register(harness: Harness, email: string): Promise<{ id: string; refresh: string }> {
  const res = await post(harness.app, '/register').send({
    email,
    password: PASSWORD,
    name: 'Record Bound',
    tenantId: TENANT
  })
  expectStatus(res, 201, `register ${email}`)
  const body = res.body as { refreshToken: string; user: { id: string } }
  return { id: body.user.id, refresh: body.refreshToken }
}

async function arrangeRefresh(harness: Harness): Promise<Armed> {
  const { refresh } = await register(harness, 'refresh@example.com')
  return {
    send: () => post(harness.app, '/refresh').send({ refreshToken: refresh }),
    sendInvalid: () => post(harness.app, '/refresh').send({ refreshToken: 'f'.repeat(64) }),
    succeeded: (res) => {
      expect(res.status).toBe(200)
      expect((res.body as { refreshToken: string }).refreshToken).not.toBe(refresh)
    }
  }
}

async function arrangeMfa(harness: Harness): Promise<Armed> {
  const { app } = harness
  const { id } = await register(harness, 'mfa@example.com')
  const accessToken = await signIn(harness, 'mfa@example.com')
  const setup = await post(app, '/mfa/setup')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ password: PASSWORD })
  const secret = (setup.body as { secret: string }).secret
  const step = Math.floor(Date.now() / 1000 / 30)
  await post(app, '/mfa/verify-enable')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ code: generateHotp(secret, step) })
  const second = await post(app, '/login').send({
    email: 'mfa@example.com',
    password: PASSWORD,
    tenantId: TENANT
  })
  expectStatus(second, 200, 'login mfa@example.com with a second factor')
  const tempToken = (second.body as { mfaTempToken: string }).mfaTempToken
  expect(id).not.toBe('')
  const code = generateHotp(secret, step + 1)
  return {
    send: () => post(app, '/mfa/challenge').send({ mfaTempToken: tempToken, code }),
    sendInvalid: () => post(app, '/mfa/challenge').send({ mfaTempToken: 'f'.repeat(64), code }),
    succeeded: (res) => {
      expect(res.status).toBe(200)
      expect((res.body as { accessToken: string }).accessToken).toEqual(expect.any(String))
    }
  }
}

async function loginAdmin(harness: Harness): Promise<string> {
  await register(harness, 'admin@example.com')
  for (const user of harness.boot.repo.users.values()) {
    if (user.email === 'admin@example.com')
      harness.boot.repo.users.set(user.id, { ...user, role: 'ADMIN' })
  }
  const accessToken = await signIn(harness, 'admin@example.com')
  return accessToken
}

/** Replaces the mailer's invitation send with one that keeps the raw token it was given. */
function keepInvitationToken(email: MockEmailProvider): { token: () => string } {
  let last = ''
  ;(email as { sendInvitation: MockEmailProvider['sendInvitation'] }).sendInvitation = async (
    _tenantId,
    _to,
    data
  ) => {
    last = data.inviteToken
  }
  return { token: () => last }
}

async function arrangeInvitation(harness: Harness): Promise<Armed> {
  const kept = keepInvitationToken(harness.email)
  const access = await loginAdmin(harness)
  await post(harness.app, '/invitations')
    .set('Authorization', `Bearer ${access}`)
    .send({ email: 'invitee@example.com', role: 'MEMBER' })
  const token = kept.token()
  const body = { name: 'Invitee', password: 'Invitee-Strong-Pass-123!' }
  return {
    send: () => post(harness.app, '/invitations/accept').send({ token, ...body }),
    sendInvalid: () =>
      post(harness.app, '/invitations/accept').send({ token: 'f'.repeat(64), ...body }),
    succeeded: (res) => expect(res.status).toBe(201),
    reads: () => [jest.spyOn(harness.boot.repo, 'findByEmail')]
  }
}

async function arrangeEmailChange(harness: Harness): Promise<Armed> {
  const { refresh } = await register(harness, 'change@example.com')
  expect(refresh).not.toBe('')
  const accessToken = await signIn(harness, 'change@example.com')
  await post(harness.app, '/email/change')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ newEmail: 'adopted@example.com', currentPassword: PASSWORD })
  const token = harness.changeTokens[0] ?? ''
  return {
    send: () => post(harness.app, '/email/change/confirm').send({ token }),
    sendInvalid: () => post(harness.app, '/email/change/confirm').send({ token: 'f'.repeat(64) }),
    succeeded: (res) => expect(res.status).toBe(204)
  }
}

interface WorkspaceHarness {
  readonly owner: string
  readonly workspaceId: string
}

async function workspaceOf(harness: Harness, email: string): Promise<WorkspaceHarness> {
  await register(harness, email)
  const accessToken = await signIn(harness, email)
  const owner = `Bearer ${accessToken}`
  for (const user of harness.boot.repo.users.values()) {
    if (user.email === email) {
      await harness.boot.repo.updateEmailVerified({ id: user.id, tenantId: TENANT, verified: true })
    }
  }
  const created = await post(harness.app, '/workspaces')
    .set('Authorization', owner)
    .send({ name: 'Team' })
  return { owner, workspaceId: (created.body as { id: string }).id }
}

async function workspaceInvite(harness: Harness, invitee: string): Promise<string> {
  const { owner, workspaceId } = await workspaceOf(harness, `owner-${invitee}`)
  await post(harness.app, `/workspaces/${workspaceId}/invitations`)
    .set('Authorization', owner)
    .send({ email: invitee, role: 'viewer' })
  const mail = [...harness.email.sentEmails].reverse().find((sent) => sent.to === invitee)
  return TOKEN_IN_MAIL.exec(mail?.html ?? '')?.[0] ?? ''
}

async function arrangePreview(harness: Harness): Promise<Armed> {
  const token = await workspaceInvite(harness, 'previewed@example.com')
  return {
    send: () => post(harness.app, '/workspaces/invitations/preview').send({ token }),
    sendInvalid: () =>
      post(harness.app, '/workspaces/invitations/preview').send({ token: 'f'.repeat(64) }),
    succeeded: (res) => expect(res.status).toBe(200),
    reads: () => [
      jest.spyOn(harness.boot.repo, 'findById'),
      jest.spyOn(harness.boot.repo, 'findByEmail')
    ]
  }
}

async function arrangeWorkspaceAccept(harness: Harness): Promise<Armed> {
  const token = await workspaceInvite(harness, 'joiner@example.com')
  await register(harness, 'joiner@example.com')
  const accessToken = await signIn(harness, 'joiner@example.com')
  for (const user of harness.boot.repo.users.values()) {
    if (user.email === 'joiner@example.com') {
      await harness.boot.repo.updateEmailVerified({ id: user.id, tenantId: TENANT, verified: true })
    }
  }
  const bearer = `Bearer ${accessToken}`
  return {
    send: () =>
      post(harness.app, '/workspaces/invitations/accept')
        .set('Authorization', bearer)
        .send({ token }),
    sendInvalid: () =>
      post(harness.app, '/workspaces/invitations/accept')
        .set('Authorization', bearer)
        .send({ token: 'f'.repeat(64) }),
    succeeded: (res) => expect(res.status).toBe(200)
  }
}

async function arrangeWorkspaceSignup(harness: Harness): Promise<Armed> {
  const token = await workspaceInvite(harness, 'newcomer@example.com')
  const body = { name: 'New Person', password: PASSWORD }
  return {
    send: () => post(harness.app, '/workspaces/invitations/accept-signup').send({ token, ...body }),
    sendInvalid: () =>
      post(harness.app, '/workspaces/invitations/accept-signup').send({
        token: 'f'.repeat(64),
        ...body
      }),
    succeeded: (res) => expect(res.status).toBe(201)
  }
}

const WORKSPACES: Partial<BymaxAuthModuleOptions> = {
  workspaces: {
    enabled: true,
    roles: {
      hierarchy: { owner: ['editor', 'viewer'], editor: ['viewer'], viewer: [] },
      ownerRole: 'owner'
    },
    permissions: { manageMembers: ['owner', 'editor'] }
  }
}

const workspaceControllers = { auth: true, workspaces: true, workspaceInvitations: true }

const SCENARIOS: readonly Scenario[] = [
  { route: 'POST /refresh', controllers: { auth: true }, arrange: arrangeRefresh },
  {
    route: 'POST /mfa/challenge',
    controllers: { auth: true, mfa: true },
    spent: true,
    arrange: arrangeMfa
  },
  {
    route: 'POST /invitations/accept',
    options: { invitations: { enabled: true, tokenTtlSeconds: 3600 } },
    controllers: { auth: true, invitations: true },
    spent: true,
    arrange: arrangeInvitation
  },
  {
    route: 'POST /email/change/confirm',
    controllers: { auth: true, emailChange: true },
    spent: true,
    arrange: arrangeEmailChange
  },
  {
    route: 'POST /workspaces/invitations/preview',
    options: WORKSPACES,
    controllers: workspaceControllers,
    arrange: arrangePreview
  },
  {
    route: 'POST /workspaces/invitations/accept',
    options: WORKSPACES,
    controllers: workspaceControllers,
    spent: true,
    arrange: arrangeWorkspaceAccept
  },
  {
    route: 'POST /workspaces/invitations/accept-signup',
    options: WORKSPACES,
    controllers: workspaceControllers,
    spent: true,
    arrange: arrangeWorkspaceSignup
  }
]

// A route cannot be filed as record-bound without a scenario here, nor have one without the filing.
it('drives exactly the routes the inventory files as record-bound', () => {
  expect(SCENARIOS.map((scenario) => scenario.route).sort()).toEqual(
    [...RECORD_BOUND_ROUTES].sort()
  )
})

/** Boots the scenario in `mode`, with the registry active, and arranges its credential. */
async function bootScenario(
  scenario: Scenario,
  mode: Mode
): Promise<{ harness: Harness; armed: Armed }> {
  const control = await controlledRegistry()
  const repositories = memoryRepositories()
  const email = createMockEmailProvider()
  const changeTokens: string[] = []
  // The address-change flow refuses to start without a mailer that can deliver its token.
  Object.assign(email, {
    sendEmailChangeVerification: async (_tenantId: string, _to: string, token: string) => {
      changeTokens.push(token)
    },
    sendEmailChangedNotification: async () => undefined
  })
  const boot = await bootstrapTestApp(
    {
      tokenDelivery: 'bearer',
      ...scenario.options,
      tenants: { mode: mode === 'enforce' ? 'observe' : mode, cacheTtlSeconds: 0 }
    },
    {
      controllers: scenario.controllers,
      extraModuleProviders: [
        { provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: control.registry },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: email },
        ...(scenario.options?.workspaces === undefined
          ? []
          : [
              { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
              { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
            ])
      ]
    }
  )
  if (mode === 'enforce') {
    // The option validator refuses `enforce`, so it is set on the resolved options, which the gate
    // reads on every call.
    const options = boot.app.get<ResolvedOptions>(BYMAX_AUTH_OPTIONS)
    Object.defineProperty(options, 'tenants', {
      value: { ...options.tenants, mode: 'enforce' },
      configurable: true
    })
  }
  const harness: Harness = { boot, control, app: boot.app, mode, email, changeTokens }
  const armed = await scenario.arrange(harness)
  control.lookups = 0
  return { harness, armed }
}

const observed = (app: INestApplication): number =>
  Object.values(app.get(AuthMetricsTally).snapshot().tenantRefusals).reduce((sum, n) => sum + n, 0)

const REFUSALS: readonly (readonly [State, number, string])[] = [
  ['suspended', 403, 'auth.tenant_suspended'],
  ['pending_deletion', 403, 'auth.tenant_suspended'],
  ['unregistered', 404, 'auth.tenant_not_found'],
  ['down', 503, 'auth.tenant_registry_unavailable']
]

describe.each(SCENARIOS)('$route and the tenant gate', (scenario) => {
  let harness: Harness | undefined

  afterEach(async () => {
    jest.restoreAllMocks()
    await harness?.app.close()
    harness = undefined
  })

  // Scenario: the tenant of the record is unusable. Expected: the refusal, nothing consumed, and
  // the same credential works once the tenant is usable again.
  it.each(REFUSALS)(
    'enforce, tenant %s: answers %i %s and spends nothing',
    async (state, status, code) => {
      const booted = await bootScenario(scenario, 'enforce')
      harness = booted.harness
      const spies = booted.armed.reads?.() ?? []
      harness.control.state = state

      const refused = await booted.armed.send()

      expect(refused.status).toBe(status)
      expect(refused.body).toMatchObject({ error: { code } })
      expect(refused.headers['cache-control']).toBe('no-store')
      for (const spy of spies) expect(spy).not.toHaveBeenCalled()

      harness.control.state = 'active'
      booted.armed.succeeded(await booted.armed.send())
    }
  )

  // Scenario: `off`. Expected: the registry is never read and the route answers its success response
  // although the tenant is suspended.
  it('off: makes no registry call', async () => {
    const booted = await bootScenario(scenario, 'off')
    harness = booted.harness
    harness.control.state = 'suspended'

    booted.armed.succeeded(await booted.armed.send())

    expect(harness.control.lookups).toBe(0)
  })

  // Scenario: `observe` over an unusable tenant. Expected: never refuses, counts the lookup once.
  it.each(REFUSALS)('observe, tenant %s: proceeds and counts one lookup', async (state) => {
    const booted = await bootScenario(scenario, 'observe')
    harness = booted.harness
    harness.control.state = state
    const before = observed(harness.app)

    booted.armed.succeeded(await booted.armed.send())

    expect(harness.control.lookups).toBe(1)
    expect(observed(harness.app) - before).toBe(1)
  })

  // Scenario: `observe` with the registry resolver, over a request whose host no tenant owns.
  // Expected: the route answers its success response, because its tenant comes from the record it
  // reads and never from the host. The resolver is attached after the credential is arranged,
  // because the arrangement names a tenant in its body, which the registry resolver refuses.
  it('observe, registry resolver, unknown host: no tenant code', async () => {
    const booted = await bootScenario(scenario, 'observe')
    harness = booted.harness
    const options = harness.app.get<ResolvedOptions>(BYMAX_AUTH_OPTIONS)
    Object.defineProperty(options, 'tenantIdResolver', {
      value: registryTenantResolver({ baseDomain: 'app.example.com' }),
      configurable: true
    })

    booted.armed.succeeded(await booted.armed.send())
  })

  // Scenario: no record behind the credential. Expected: no registry call, and the answer is the
  // one `off` gives, in every mode and for every state of the tenant.
  it('answers a credential that names no record as today, without a registry call', async () => {
    const answers: Array<[number, unknown]> = []
    for (const mode of ['off', 'observe', 'enforce'] as const) {
      const booted = await bootScenario(scenario, mode)
      harness = booted.harness
      harness.control.state = 'suspended'

      const res = await booted.armed.sendInvalid()

      expect(harness.control.lookups).toBe(0)
      answers.push([res.status, res.body])
      await harness.app.close()
      harness = undefined
    }
    expect(answers[1]).toEqual(answers[0])
    expect(answers[2]).toEqual(answers[0])
    expect(answers[0]?.[0]).toBeGreaterThanOrEqual(400)
  })
})

// A success spends the credential of these routes, so a second use meets no record.
describe.each(SCENARIOS.filter((scenario) => scenario.spent === true))(
  '$route and a spent credential',
  (scenario) => {
    let harness: Harness | undefined

    afterEach(async () => {
      await harness?.app.close()
      harness = undefined
    })

    // Scenario: the credential was spent by an earlier success. Expected: no record is left, so the
    // gate is not asked and the answer is the one `off` gives.
    it('does not ask the gate for a credential that was already spent', async () => {
      const answers: Array<[number, unknown]> = []
      for (const mode of ['off', 'enforce'] as const) {
        const booted = await bootScenario(scenario, mode)
        harness = booted.harness
        booted.armed.succeeded(await booted.armed.send())
        harness.control.state = 'suspended'
        harness.control.lookups = 0

        const again = await booted.armed.send()

        expect(harness.control.lookups).toBe(0)
        answers.push([again.status, again.body])
        await harness.app.close()
        harness = undefined
      }
      expect(answers[1]).toEqual(answers[0])
      expect(answers[0]?.[0]).toBeGreaterThanOrEqual(400)
    })
  }
)

/** Collects the structured events the module logs, whatever the level they are logged at. */
function loggedEvents(): () => string[] {
  const events: string[] = []
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      const event = (args[0] as { event?: unknown } | null)?.event
      if (typeof event === 'string') events.push(event)
    })
  }
  return () => events
}

const REUSE = 'AUTH_REFRESH_REUSE_DETECTED'

/** The refresh scenario with a grace window short enough to wait out. */
const SHORT_GRACE: Scenario = {
  ...(SCENARIOS[0] as Scenario),
  options: { jwt: { secret: JWT_SECRET, refreshGraceWindowSeconds: 1 } }
}

describe('POST /refresh, a token used again inside its grace window', () => {
  let harness: Harness | undefined

  afterEach(async () => {
    jest.restoreAllMocks()
    await harness?.app.close()
    harness = undefined
  })

  /** Rotates once, so the credential `send` carries is now a grace pointer. */
  async function rotated(
    scenario: Scenario,
    mode: Mode
  ): Promise<{ booted: Awaited<ReturnType<typeof bootScenario>>; successor: string }> {
    const booted = await bootScenario(scenario, mode)
    harness = booted.harness
    const first = await booted.armed.send()
    expectStatus(first, 200, 'the first rotation')
    return { booted, successor: (first.body as { refreshToken: string }).refreshToken }
  }

  // Scenario: the tenant is unusable when the old token is replayed inside the window. Expected:
  // the refusal, then the same token is accepted once the tenant resumes, the successor of the
  // first rotation still refreshes, and no replay is ever reported: the refusal consumed nothing.
  it.each(REFUSALS)(
    'enforce, tenant %s: answers %i %s and the retry after the tenant resumes is a grace use',
    async (state, status, code) => {
      const events = loggedEvents()
      const { booted, successor } = await rotated(SCENARIOS[0] as Scenario, 'enforce')
      booted.harness.control.state = state

      const refused = await booted.armed.send()

      expect(refused.status).toBe(status)
      expect(refused.body).toMatchObject({ error: { code } })

      booted.harness.control.state = 'active'
      const retry = await booted.armed.send()
      expect(events()).not.toContain(REUSE)
      const next = await post(booted.harness.app, '/refresh').send({ refreshToken: successor })
      expectStatus(next, 200, 'the successor of the first rotation')
      booted.armed.succeeded(retry)
    }
  )

  // Scenario: `observe` and `off` on a grace use. Expected: it proceeds; `observe` asks the
  // registry once and `off` never.
  it.each([
    ['observe', 1],
    ['off', 0]
  ] as const)('%s: proceeds and asks the registry %i time(s)', async (mode, lookups) => {
    const { booted } = await rotated(SCENARIOS[0] as Scenario, mode)
    booted.harness.control.state = 'suspended'
    booted.harness.control.lookups = 0

    booted.armed.succeeded(await booted.armed.send())

    expect(booted.harness.control.lookups).toBe(lookups)
  })

  // Scenario: enforce, a grace use of an active tenant. Expected: exactly one registry lookup.
  it('enforce: a grace use asks the registry once', async () => {
    const { booted } = await rotated(SCENARIOS[0] as Scenario, 'enforce')
    booted.harness.control.lookups = 0

    booted.armed.succeeded(await booted.armed.send())

    expect(booted.harness.control.lookups).toBe(1)
  })

  // Scenario: the old token is replayed after the window, on a suspended tenant. Expected: no
  // registry call, the family is revoked and the answer is the one `off` gives.
  it('a replay past the window is a reuse in every mode and asks no registry', async () => {
    const answers: Array<[number, unknown]> = []
    for (const mode of ['off', 'enforce'] as const) {
      const events = loggedEvents()
      const { booted, successor } = await rotated(SHORT_GRACE, mode)
      await new Promise<void>((resolve) => setTimeout(resolve, 1400))
      booted.harness.control.state = 'suspended'
      booted.harness.control.lookups = 0

      const replay = await booted.armed.send()

      expect(booted.harness.control.lookups).toBe(0)
      expect(events()).toContain(REUSE)
      expect(
        (await post(booted.harness.app, '/refresh').send({ refreshToken: successor })).status
      ).toBeGreaterThanOrEqual(400)
      answers.push([replay.status, replay.body])
      await booted.harness.app.close()
      harness = undefined
      jest.restoreAllMocks()
    }
    expect(answers[1]).toEqual(answers[0])
  })
})
