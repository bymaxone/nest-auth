/**
 * @fileoverview Every route of the platform plane declares its part in cookie delivery.
 *
 * Walks the route metadata of both platform controllers, so a route added later cannot be
 * forgotten: a read carries no role and never writes, a route that writes names its role, and
 * both controllers sit behind the origin guard and the delivery interceptor.
 */

import 'reflect-metadata'

import { RequestMethod } from '@nestjs/common'

import { PLATFORM_COOKIE_DELIVERY_KEY } from '../decorators/platform-cookie-delivery.decorator'
import { PlatformCookieDeliveryInterceptor } from '../interceptors/platform-cookie-delivery.interceptor'
import { PlatformOriginGuard } from '../guards/platform-origin.guard'
import { PlatformAuthController } from './platform-auth.controller'
import { PlatformMfaController } from './platform-mfa.controller'

interface Route {
  readonly controller: string
  readonly handler: string
  readonly method: RequestMethod
  readonly path: string
  readonly role: unknown
}

function routesOf(controller: new (...args: never[]) => object): Route[] {
  const proto = controller.prototype as Record<string, unknown>
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor' && typeof proto[name] === 'function')
    .map((handler) => {
      const fn = proto[handler] as object
      return {
        controller: controller.name,
        handler,
        method: Reflect.getMetadata('method', fn) as RequestMethod,
        path: Reflect.getMetadata('path', fn) as string,
        role: Reflect.getMetadata(PLATFORM_COOKIE_DELIVERY_KEY, fn) as unknown
      }
    })
    .filter((route) => route.method !== undefined)
}

const ROUTES = [...routesOf(PlatformAuthController), ...routesOf(PlatformMfaController)]

/** Each route and the role it must carry; `undefined` is a route that neither issues nor ends a session. */
const EXPECTED: Readonly<Record<string, unknown>> = {
  'POST login': 'issue',
  'POST mfa/challenge': 'challenge',
  'GET me': undefined,
  'POST logout': 'end',
  'POST refresh': 'issue',
  'DELETE sessions': 'end',
  'POST setup': undefined,
  'POST verify-enable': 'end',
  'POST disable': 'end',
  'POST recovery-codes': undefined,
  'POST ws-ticket': undefined
}

const label = (route: Route): string => `${RequestMethod[route.method]} ${route.path}`

describe('platform plane routes in cookie delivery', () => {
  // Scenario: the routes of both controllers are listed. Expected: exactly the routes this table
  // names, so a new route fails here until its role is decided.
  it('lists exactly the known routes', () => {
    expect(ROUTES.map(label).sort()).toEqual(Object.keys(EXPECTED).sort())
  })

  // Scenario: each route's role. Expected: the role the table states.
  it.each(Object.entries(EXPECTED))('route %s carries the role %s', (key, role) => {
    const route = ROUTES.find((candidate) => label(candidate) === key)
    expect(route?.role).toBe(role)
  })

  // Scenario: a read. Expected: no role, because a GET never sets or clears a cookie.
  it('gives a GET route no role', () => {
    const reads = ROUTES.filter((route) => route.method === RequestMethod.GET)
    expect(reads.length).toBeGreaterThan(0)
    expect(reads.every((route) => route.role === undefined)).toBe(true)
  })

  // Scenario: the class-level guard and interceptor. Expected: both controllers carry both.
  it.each([PlatformAuthController, PlatformMfaController])(
    '%p runs behind the origin guard and the delivery interceptor',
    (controller) => {
      const guards = Reflect.getMetadata('__guards__', controller) as unknown[]
      const interceptors = Reflect.getMetadata('__interceptors__', controller) as unknown[]
      expect(guards).toContain(PlatformOriginGuard)
      expect(interceptors).toContain(PlatformCookieDeliveryInterceptor)
    }
  )
})
