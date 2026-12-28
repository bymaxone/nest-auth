/**
 * @fileoverview The capability contribution, read out of a booted application that runs the real
 * `@bymax-one/nest-core` capabilities. The unit specs prove what the contributor says for a given
 * configuration; only a boot proves the module registers it, that the marker is the one the core
 * scans for, and that what the core assembles is what this package meant to say.
 *
 * @layer Test
 */

import { BymaxCoreModule } from '@bymax-one/nest-core'
import { BymaxCoreAdminModule, RuntimeDescriptionService } from '@bymax-one/nest-core/admin'
import { CapabilitiesService } from '@bymax-one/nest-core/capabilities'
import type { Provider } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'

import { BYMAX_AUTH_CAPABILITIES } from '../../src/server'
import {
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import type { BymaxAuthModuleOptions } from '../../src/server/interfaces/auth-module-options.interface'
import { JWT_SECRET, MFA_ENCRYPTION_KEY } from './setup'

const OPTIONS: BymaxAuthModuleOptions = {
  jwt: { secret: JWT_SECRET },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' },
  mfa: { encryptionKey: MFA_ENCRYPTION_KEY, issuer: 'TestApp' }
}

/** Every public name this package contributes, and what a bare deployment says about each. */
const PUBLIC_BARE = {
  'auth.registration': true,
  'auth.passwordReset': true,
  'auth.oauth': false,
  'auth.invitations': false,
  'auth.emailChange': false,
  'auth.accountDeletion': false,
  'auth.profile': false,
  'auth.workspaces': false,
  'auth.workspaces.invitations': false
}

/** The two ways a host wires the module: the options from a plain factory, and from an async one. */
const WIRINGS: ReadonlyArray<
  [string, () => BymaxAuthModuleOptions | Promise<BymaxAuthModuleOptions>]
> = [
  ['a synchronous factory', () => OPTIONS],
  ['an asynchronous factory', () => Promise.resolve(OPTIONS)]
]

/** Boots the core with its capabilities on beside this module, wired the given way. */
async function boot(
  useFactory: () => BymaxAuthModuleOptions | Promise<BymaxAuthModuleOptions>,
  controllers: BymaxAuthModuleOptions['controllers'] = {},
  hostProviders: Provider[] = []
): Promise<TestingModule> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxCoreModule.forRoot({ capabilities: { enabled: true } }),
      BymaxCoreAdminModule.forRoot({
        runtime: { service: { name: 'host', version: '1.0.0' } },
        isGlobal: true
      }),
      BymaxAuthModule.registerAsync({
        useFactory,
        controllers,
        extraProviders: [
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: { ping: () => Promise.resolve('PONG') } },
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
          ...hostProviders
        ]
      })
    ]
  }).compile()
  await moduleRef.init()
  return moduleRef
}

/** What the core's administration description holds for this package, by name. */
function authEntries(moduleRef: TestingModule): Record<string, boolean> {
  const runtime = moduleRef.get(RuntimeDescriptionService, { strict: false }).describeRuntime()
  const row = runtime.libraries.find((library) => library.package === '@bymax-one/nest-auth')
  return Object.fromEntries((row?.capabilities ?? []).map((entry) => [entry.name, entry.isEnabled]))
}

describe.each(WIRINGS)('the capability contribution through %s', (_label, useFactory) => {
  let moduleRef: TestingModule

  afterEach(async () => {
    await moduleRef.close()
  })

  // Scenario: a bare deployment on the core. Expected: the administration description lists this
  // package at its own version with every name, and the public document carries only the public ones.
  it('is assembled by the core: every name for an administrator, only the public ones for a client', async () => {
    moduleRef = await boot(useFactory)

    const runtime = moduleRef.get(RuntimeDescriptionService, { strict: false }).describeRuntime()
    const row = runtime.libraries.find((library) => library.package === '@bymax-one/nest-auth')
    const publicDocument = moduleRef.get(CapabilitiesService, { strict: false }).getPublicDocument()

    expect(row?.capabilities.map((entry) => entry.name)).toEqual([...BYMAX_AUTH_CAPABILITIES])
    expect(row?.version).toMatch(/^\d+\.\d+\.\d+/)
    const ours = Object.entries(publicDocument.capabilities).filter(([name]) =>
      name.startsWith('auth')
    )

    expect(Object.fromEntries(ours)).toEqual(PUBLIC_BARE)
  })

  // Scenario: a hidden name. Expected: it reaches the administrator and never the client, even when on.
  it('keeps a security control out of the public document', async () => {
    moduleRef = await boot(useFactory, { mfa: true })
    const publicDocument = moduleRef.get(CapabilitiesService, { strict: false }).getPublicDocument()

    expect(authEntries(moduleRef)['auth.mfa']).toBe(true)
    expect(Object.keys(publicDocument.capabilities)).not.toContain('auth.mfa')
  })

  // Scenario: every option and controller on. Expected: each name this package does not mark public
  // is on for the administrator and absent from the public document, not only `auth.mfa`.
  it('keeps every hidden name out of the public document with everything on', async () => {
    const everything = (): BymaxAuthModuleOptions => ({
      ...OPTIONS,
      roles: { ...OPTIONS.roles, platformHierarchy: { SUPER_ADMIN: ['SUPPORT'], SUPPORT: [] } },
      sessions: { enabled: true },
      platform: { enabled: true },
      apiKeys: {
        enabled: true,
        pepper: JWT_SECRET.split('').reverse().join(''),
        scopes: ['reports:read']
      },
      emailVerification: { required: true },
      oauth: {
        google: {
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: 'https://auth.example.com/auth/oauth/google/callback'
        },
        centralCallback: { enabled: true, allowedHosts: ['app.example.com'] }
      }
    })
    moduleRef = await boot(
      () => everything(),
      { mfa: true, sessions: true, platform: true, oauth: true },
      [
        { provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY, useValue: {} },
        { provide: BYMAX_AUTH_API_KEY_REPOSITORY, useValue: {} }
      ]
    )
    const publicDocument = moduleRef.get(CapabilitiesService, { strict: false }).getPublicDocument()
    const hidden = BYMAX_AUTH_CAPABILITIES.filter((name) => !(name in PUBLIC_BARE))

    expect(hidden).toHaveLength(8)
    expect(hidden.filter((name) => authEntries(moduleRef)[name] !== true)).toEqual([])
    expect(
      Object.keys(publicDocument.capabilities).filter((name) => hidden.includes(name as never))
    ).toEqual([])
  })

  // Scenario: the capabilities route off, then on. Expected: the contribution is the same.
  it('does not depend on the capabilities route', async () => {
    moduleRef = await boot(useFactory, { capabilities: false })
    const off = authEntries(moduleRef)
    await moduleRef.close()

    moduleRef = await boot(useFactory, { capabilities: true })

    expect(authEntries(moduleRef)).toEqual(off)
  })
})
