/**
 * @fileoverview A code-first GraphQL application that imports the module.
 *
 * Two things only a real `GraphQLModule` can show. Its scalars explorer reads the `constructor` of every provider
 * instance while the application initializes, so an options object with no prototype stops the boot. And a global
 * exception filter also runs for resolvers, where there is no HTTP response to write to.
 *
 * @layer Test
 */

import { BadRequestException, type INestApplication, Module } from '@nestjs/common'
import type { DynamicModule } from '@nestjs/common'
import { APP_FILTER, ModulesContainer, NestFactory } from '@nestjs/core'
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo'
import { GraphQLModule, Query, Resolver } from '@nestjs/graphql'
import request from 'supertest'

import {
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import { AUTH_ERROR_CODES } from '../../src/server/errors/auth-error-codes'
import { AuthException } from '../../src/server/errors/auth-exception'
import { AuthExceptionFilter } from '../../src/server/filters/auth-exception.filter'
import type { BymaxAuthModuleOptions } from '../../src/server/interfaces/auth-module-options.interface'
import { initAndListen } from '../support/init-and-listen'
import {
  createMockEmailProvider,
  createMockPlatformUserRepository,
  createMockUserRepository,
  createRedis,
  JWT_SECRET,
  MFA_ENCRYPTION_KEY
} from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

/** The message a leak would surface. */
const SECRET_DETAIL = 'connection refused at db.internal:5432'

const MINIMAL: BymaxAuthModuleOptions = {
  jwt: { secret: JWT_SECRET },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  environment: 'test',
  secureCookies: false,
  rateLimit: { enabled: false }
}

const EVERY_BLOCK: BymaxAuthModuleOptions = {
  ...MINIMAL,
  roles: {
    hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] },
    platformHierarchy: { SUPER_ADMIN: [] }
  },
  mfa: { encryptionKey: MFA_ENCRYPTION_KEY, issuer: 'TestApp' },
  sessions: { enabled: true },
  platform: { enabled: true },
  invitations: { enabled: true, tokenTtlSeconds: 3_600 },
  apiKeys: {
    enabled: true,
    pepper: JWT_SECRET.split('').reverse().join(''),
    scopes: ['reports:read']
  },
  workspaces: { enabled: true, roles: { hierarchy: { owner: [] }, ownerRole: 'owner' } },
  oauth: {
    google: {
      clientId: 'test-client-id',
      clientSecret: 'test-client-secret',
      callbackUrl: 'https://app.example.com/auth/oauth/google/callback'
    }
  }
}

/** The module registered with nothing optional, as the smallest host does. */
function registerMinimal(options: BymaxAuthModuleOptions = MINIMAL): DynamicModule {
  return BymaxAuthModule.registerAsync({
    useFactory: () => options,
    extraProviders: [
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: createMockUserRepository() },
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: createRedis() }
    ]
  })
}

/** The module registered with every optional block, so every provider it can add is looked at. */
function registerEveryBlock(): DynamicModule {
  const workspaces = memoryRepositories()
  return BymaxAuthModule.registerAsync({
    useFactory: () => EVERY_BLOCK,
    controllers: {
      auth: true,
      passwordReset: true,
      sessions: true,
      mfa: true,
      platform: true,
      invitations: true,
      emailChange: true,
      accountDeletion: true,
      oauth: true,
      workspaces: true,
      workspaceInvitations: true
    },
    extraProviders: [
      {
        provide: BYMAX_AUTH_USER_REPOSITORY,
        useValue: { ...createMockUserRepository(), delete: async (): Promise<void> => undefined }
      },
      {
        provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
        useValue: createMockPlatformUserRepository()
      },
      {
        provide: BYMAX_AUTH_EMAIL_PROVIDER,
        useValue: {
          ...createMockEmailProvider(),
          sendEmailChangeVerification: async (): Promise<void> => undefined
        }
      },
      { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: workspaces.workspaces },
      { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: workspaces.memberships },
      { provide: BYMAX_AUTH_API_KEY_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: createRedis() }
    ]
  })
}

@Resolver()
class ProbeResolver {
  @Query(() => String)
  probe(): string {
    return 'ok'
  }

  @Query(() => String)
  refused(): string {
    throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
  }

  @Query(() => String)
  rejectedByHost(): string {
    throw new BadRequestException('the application said no')
  }

  @Query(() => String)
  broken(): string {
    throw new Error(SECRET_DETAIL)
  }
}

/**
 * Boots a code-first GraphQL host around `auth`, with the library's filter when `filtered`. Every error a resolver
 * lets through is added to `thrown` as it was thrown.
 */
async function boot(
  auth: DynamicModule,
  filtered = false,
  thrown: unknown[] = []
): Promise<INestApplication> {
  @Module({
    imports: [
      auth,
      GraphQLModule.forRoot<ApolloDriverConfig>({
        driver: ApolloDriver,
        autoSchemaFile: true,
        formatError: (formatted, error) => {
          thrown.push((error as { originalError?: unknown }).originalError)
          return formatted
        }
      })
    ],
    providers: [
      ProbeResolver,
      ...(filtered ? [{ provide: APP_FILTER, useClass: AuthExceptionFilter }] : [])
    ]
  })
  class Host {}

  const app = await NestFactory.create(Host, { logger: false, abortOnError: false })
  await initAndListen(app)
  return app
}

interface GraphQlAnswer {
  readonly data?: Record<string, unknown> | null
  readonly errors?: readonly { readonly message: string }[]
}

async function ask(app: INestApplication, query: string): Promise<GraphQlAnswer> {
  const res = await request(app.getHttpServer()).post('/graphql').send({ query })
  return res.body as GraphQlAnswer
}

describe('a code-first GraphQL host (E2E)', () => {
  describe.each([
    ['nothing optional', (): DynamicModule => registerMinimal()],
    ['every optional block', registerEveryBlock]
  ])('with %s', (_name, register) => {
    it('boots, answers, and leaves no provider value without a constructor', async () => {
      const app = await boot(register())

      try {
        expect(await ask(app, '{ probe }')).toEqual({ data: { probe: 'ok' } })

        const bare = [...app.get(ModulesContainer).values()]
          .flatMap((module) => [...module.providers.values()])
          .filter(({ instance }) => typeof instance === 'object' && instance !== null)
          .filter(
            ({ instance }) => (instance as { constructor?: unknown }).constructor === undefined
          )
          .map(({ name }) => String(name))
        expect(bare).toEqual([])
      } finally {
        await app.close()
      }
    })
  })

  // The options keep no prototype; the one key added for the framework is invisible to a walk of the options, even
  // when the host's own options spell it.
  it.each([
    ['options without that key', MINIMAL],
    ['options with that key', { ...MINIMAL, constructor: 'from the host' }]
  ])('gives the options a hidden, fixed constructor: %s', async (_name, options) => {
    const app = await boot(registerMinimal(options as BymaxAuthModuleOptions))

    try {
      const resolved = app.get<object>(BYMAX_AUTH_OPTIONS, { strict: false })

      expect(Object.getPrototypeOf(resolved)).toBeNull()
      expect(Object.getOwnPropertyDescriptor(resolved, 'constructor')).toEqual({
        value: Object,
        writable: false,
        enumerable: false,
        configurable: false
      })
      expect(Object.keys(resolved)).not.toContain('constructor')
    } finally {
      await app.close()
    }
  })

  // A GraphQL error has no body to put the envelope in. The filter therefore changes nothing for an `HttpException`,
  // and what it replaces is every other error, whose message GraphQL would otherwise publish.
  describe('with AuthExceptionFilter as a global filter', () => {
    let filtered: INestApplication
    let unfiltered: INestApplication
    const thrown: unknown[] = []

    beforeAll(async () => {
      filtered = await boot(registerMinimal(), true, thrown)
      unfiltered = await boot(registerMinimal())
    })

    afterAll(async () => {
      await filtered.close()
      await unfiltered.close()
    })

    it.each(['{ refused }', '{ rejectedByHost }'])(
      'answers %s exactly as the application does without the filter',
      async (query) => {
        const answer = await ask(filtered, query)

        expect(answer).toEqual(await ask(unfiltered, query))
        expect(answer.errors).toHaveLength(1)
      }
    )

    it("keeps the host's own message", async () => {
      const { errors } = await ask(filtered, '{ rejectedByHost }')

      expect(errors?.[0]?.message).toBe('the application said no')
    })

    it('throws auth.internal for anything else, and puts none of it in the response', async () => {
      thrown.length = 0

      const answer = await ask(filtered, '{ broken }')

      expect(answer.errors).toHaveLength(1)
      expect(JSON.stringify(answer)).not.toContain(SECRET_DETAIL)
      expect(thrown).toHaveLength(1)
      expect(thrown[0]).toBeInstanceOf(AuthException)
      expect((thrown[0] as AuthException).getResponse()).toMatchObject({
        error: { code: AUTH_ERROR_CODES.INTERNAL }
      })
    })
  })
})
