/**
 * End-to-end answer to an identifier holding an unpaired surrogate.
 *
 * A lone surrogate has no UTF-8 form, so a hash or a Redis key built from it equals the one built
 * from U+FFFD, and `isEmail` throws a `URIError` on it. An address or tenant that carries one must
 * therefore get a validation response: never a key shared with another identifier, never a 500.
 * These specs drive the real HTTP stack and assert the answer for each family of route.
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { bootstrapTestApp, expectAuthError, type BootstrappedTestApp } from './setup'

const HIGH = '\uD800'
const LOW = '\uDC00'

/** One request per route family that takes an address or a tenant, with the lone half spliced in. */
const ROUTES: [label: string, path: string, body: (lone: string) => Record<string, unknown>][] = [
  [
    'login by address',
    '/login',
    (lone) => ({
      email: `a@${lone}.example.com`,
      password: 'SuperSecret123!',
      tenantId: 'tenant-1'
    })
  ],
  [
    'login by tenant',
    '/login',
    (lone) => ({ email: 'a@example.com', password: 'SuperSecret123!', tenantId: `t${lone}` })
  ],
  [
    'registration',
    '/register',
    (lone) => ({
      email: `${lone}@example.com`,
      password: 'SuperSecret123!',
      name: 'Name',
      tenantId: 'tenant-1'
    })
  ],
  [
    'password reset request',
    '/password/forgot-password',
    (lone) => ({ email: `a@example.c${lone}m`, tenantId: 'tenant-1' })
  ],
  [
    'one-time code resend',
    '/password/resend-otp',
    (lone) => ({ email: 'a@example.com', tenantId: `t${lone}`, purpose: 'password_reset' })
  ]
]

describe('an unpaired surrogate in an identifier (E2E)', () => {
  let boot: BootstrappedTestApp
  let app: INestApplication

  beforeAll(async () => {
    boot = await bootstrapTestApp(
      { tokenDelivery: 'bearer' },
      { controllers: { auth: true, passwordReset: true } }
    )
    app = boot.app
  })

  afterAll(async () => {
    await app?.close()
  })

  describe.each(ROUTES)('on %s', (_label, path, body) => {
    it.each([HIGH, LOW])('answers a lone %j with 400 validation, never a 500', async (lone) => {
      const res = await request(app.getHttpServer()).post(path).send(body(lone))

      expect(res.status).toBe(400)
      expectAuthError(res, 'auth.validation')
    })
  })
})
