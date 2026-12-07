/**
 * @fileoverview The exported guards and parameter decorators on a real TCP message handler.
 *
 * On a message transport, the object a guard reads as "the request" is the message itself, so
 * only what a guard of this library attached after verifying a credential may count as identity.
 * A hand-built context cannot show that: what the message object is, and what type Nest gives the
 * context a parameter decorator receives, are the transport's decisions.
 */

import { randomUUID } from 'node:crypto'

import { Catch, Controller, Get, UseFilters, UseGuards } from '@nestjs/common'
import type { ExceptionFilter, INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { ClientProxyFactory, MessagePattern, Transport } from '@nestjs/microservices'
import type { ClientProxy, MicroserviceOptions } from '@nestjs/microservices'
import { firstValueFrom, throwError, timeout } from 'rxjs'
import type { Observable } from 'rxjs'
import request from 'supertest'

import { CurrentApiKey } from '../../src/server/decorators/current-api-key.decorator'
import { CurrentUser } from '../../src/server/decorators/current-user.decorator'
import { CurrentWorkspace } from '../../src/server/decorators/current-workspace.decorator'
import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { PlatformRoles } from '../../src/server/decorators/platform-roles.decorator'
import { Public } from '../../src/server/decorators/public.decorator'
import { Roles } from '../../src/server/decorators/roles.decorator'
import { WorkspaceRoles } from '../../src/server/decorators/workspace-roles.decorator'
import { AuthException } from '../../src/server/errors/auth-exception'
import { JwtAuthGuard } from '../../src/server/guards/jwt-auth.guard'
import { MfaRequiredGuard } from '../../src/server/guards/mfa-required.guard'
import { OptionalAuthGuard } from '../../src/server/guards/optional-auth.guard'
import { PlatformRolesGuard } from '../../src/server/guards/platform-roles.guard'
import { RolesGuard } from '../../src/server/guards/roles.guard'
import { SelfOrAdminGuard } from '../../src/server/guards/self-or-admin.guard'
import { UserStatusGuard } from '../../src/server/guards/user-status.guard'
import { WorkspaceGuard } from '../../src/server/guards/workspace.guard'
import { bootstrapTestApp, JWT_SECRET } from './setup'

/** The error code of a refusal, which the transport would otherwise reduce to a generic fault. */
@Catch()
class RefusalCode implements ExceptionFilter {
  catch(exception: unknown): Observable<never> {
    const code =
      exception instanceof AuthException
        ? (exception.getResponse() as { error: { code: string } }).error.code
        : String(exception)
    return throwError(() => ({ code }))
  }
}

/** What a handler was given. `null` stands for "nothing", which JSON cannot carry otherwise. */
const seen = (value: unknown): { seen: unknown } => ({ seen: value ?? null })

@Controller()
@UseFilters(RefusalCode)
class HostMessages {
  @MessagePattern('current-user')
  currentUser(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }

  @MessagePattern('current-api-key')
  currentApiKey(@CurrentApiKey() apiKey: unknown): { seen: unknown } {
    return seen(apiKey)
  }

  @MessagePattern('current-workspace')
  currentWorkspace(@CurrentWorkspace() workspace: unknown): { seen: unknown } {
    return seen(workspace)
  }

  @MessagePattern('roles')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  roles(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }

  @MessagePattern('platform')
  @UseGuards(PlatformRolesGuard)
  @PlatformRoles('SUPER_ADMIN')
  platform(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }

  @MessagePattern('self')
  @UseGuards(SelfOrAdminGuard)
  self(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }

  @MessagePattern('status')
  @UseGuards(UserStatusGuard)
  status(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }

  @MessagePattern('mfa')
  @UseGuards(MfaRequiredGuard)
  mfa(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }

  @MessagePattern('workspace')
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles('viewer')
  workspace(): { seen: unknown } {
    return seen(undefined)
  }

  @MessagePattern('authenticated')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  authenticated(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }

  @MessagePattern('public')
  @Public()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  open(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }

  @MessagePattern('optional')
  @UseGuards(OptionalAuthGuard)
  optional(@CurrentUser() user: unknown): { seen: unknown } {
    return seen(user)
  }
}

/** The same guards over HTTP, for what each of them does with an anonymous caller. */
@Controller('anonymous')
class HostRoutes {
  @Get('roles')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  roles(): { seen: unknown } {
    return seen(undefined)
  }

  @Get('platform')
  @UseGuards(PlatformRolesGuard)
  @PlatformRoles('SUPER_ADMIN')
  platform(): { seen: unknown } {
    return seen(undefined)
  }

  @Get('self')
  @UseGuards(SelfOrAdminGuard)
  self(): { seen: unknown } {
    return seen(undefined)
  }

  @Get('status')
  @UseGuards(UserStatusGuard)
  status(): { seen: unknown } {
    return seen(undefined)
  }

  @Get('mfa')
  @UseGuards(MfaRequiredGuard)
  mfa(): { seen: unknown } {
    return seen(undefined)
  }

  @Get('workspace')
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles('viewer')
  workspace(): { seen: unknown } {
    return seen(undefined)
  }
}

describe('guards and parameter decorators on a message transport', () => {
  let app: INestApplication
  let client: ClientProxy

  beforeAll(async () => {
    // An anonymous caller is refused before any workspace is looked up, so the stores stay empty.
    ;({ app } = await bootstrapTestApp(
      {
        workspaces: {
          enabled: true,
          roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
        }
      },
      {
        extraModuleProviders: [
          { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: {} },
          { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: {} }
        ],
        hostControllers: [HostMessages, HostRoutes]
      }
    ))
    const microservice = app.connectMicroservice<MicroserviceOptions>({
      transport: Transport.TCP,
      options: { host: '127.0.0.1', port: 0 }
    })
    await app.startAllMicroservices()
    const { port } = microservice.unwrap<{ address(): { port: number } }>().address()
    client = ClientProxyFactory.create({
      transport: Transport.TCP,
      options: { host: '127.0.0.1', port }
    })
  })

  afterAll(async () => {
    client.close()
    await app.close()
  })

  const send = (pattern: string, data: unknown): Promise<unknown> =>
    firstValueFrom(client.send(pattern, data).pipe(timeout(5000))).catch(
      (refusal: unknown) => refusal
    )

  /** The identity a sender writes into its own message. */
  const claimed = { sub: 'someone', tenantId: 't1', role: 'ADMIN' }

  const signed = (role: string): { authorization: string } => ({
    authorization: `Bearer ${new JwtService({}).sign(
      {
        sub: 'verified-1',
        tenantId: 't1',
        role,
        type: 'dashboard',
        status: 'active',
        mfaEnabled: false,
        mfaVerified: false,
        jti: randomUUID()
      },
      { secret: JWT_SECRET, algorithm: 'HS256', expiresIn: '5m' }
    )}`
  })

  /** With no identity at all, each guard answers on a message what it answers on a route. */
  it.each([
    ['roles', 'auth.insufficient_role'],
    ['platform', 'auth.token_invalid'],
    ['self', 'auth.token_invalid'],
    ['status', null],
    ['mfa', null],
    ['workspace', 'auth.token_invalid']
  ])('treats an anonymous caller of %s alike over HTTP and TCP', async (guard, code) => {
    const response = await request(app.getHttpServer()).get(`/anonymous/${guard}`)
    const message = await send(guard, {})

    expect((response.body as { error?: { code: string } }).error?.code ?? null).toBe(code)
    expect(message).toEqual(code === null ? { seen: null } : { code })
  })

  /** No decorator hands the handler a value the sender wrote. */
  it('gives the handler nothing the sender wrote', async () => {
    await expect(send('current-user', { user: claimed })).resolves.toEqual({ seen: null })
    await expect(
      send('current-api-key', { apiKey: { id: 'k', tenantId: 't1', scopes: ['*'] } })
    ).resolves.toEqual({ seen: null })
    await expect(
      send('current-workspace', { workspace: { workspaceId: 'w1', role: 'OWNER' } })
    ).resolves.toMatchObject({ code: expect.stringContaining('needs WorkspaceGuard') })
  })

  /** A guard that decides from the identity refuses when no guard of the library attached one. */
  it.each([
    ['roles', claimed, 'auth.insufficient_role'],
    ['platform', { ...claimed, type: 'platform', role: 'SUPER_ADMIN' }, 'auth.token_invalid'],
    ['self', claimed, 'auth.token_invalid']
  ])('refuses %s on an identity the sender wrote', async (pattern, user, code) => {
    await expect(send(pattern, { user, params: { id: user.sub } })).resolves.toEqual({ code })
  })

  /**
   * A guard that lets an anonymous caller through has nothing to check on a plain message, and
   * refuses one that carries an identity it cannot confirm rather than skip its check.
   */
  it.each(['status', 'mfa'])('%s refuses only an unconfirmed identity', async (pattern) => {
    await expect(send(pattern, { user: claimed })).resolves.toEqual({ code: 'auth.token_invalid' })
    await expect(send(pattern, { id: 'x' })).resolves.toEqual({ seen: null })
  })

  /** A message that is not an object carries no identity, so it is an anonymous one. */
  it.each(['status', 'mfa'])('%s lets a message that is not an object through', async (pattern) => {
    for (const data of ['order-42', '', 42, false]) {
      await expect(send(pattern, data)).resolves.toEqual({ seen: null })
    }
  })

  /** `@Public()` skips authentication, so the message stays unauthenticated for what follows. */
  it('refuses a role on a public handler', async () => {
    await expect(send('public', { user: claimed, headers: {} })).resolves.toEqual({
      code: 'auth.insufficient_role'
    })
  })

  /** The composition that does authenticate keeps working, on the verified claims. */
  it('admits the identity the authentication guard verified', async () => {
    await expect(
      send('authenticated', { user: claimed, headers: signed('ADMIN') })
    ).resolves.toMatchObject({ seen: { sub: 'verified-1', role: 'ADMIN' } })
    await expect(
      send('authenticated', { user: claimed, headers: signed('MEMBER') })
    ).resolves.toEqual({ code: 'auth.insufficient_role' })
  })

  /** Optional authentication attaches the verified identity, or none. */
  it('gives an optionally authenticated handler the verified identity or none', async () => {
    await expect(send('optional', { user: claimed, headers: {} })).resolves.toEqual({ seen: null })
    await expect(
      send('optional', { user: claimed, headers: signed('MEMBER') })
    ).resolves.toMatchObject({ seen: { sub: 'verified-1' } })
  })
})
