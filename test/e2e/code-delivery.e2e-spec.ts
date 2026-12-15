/**
 * End-to-end check of the four routes that mail a code: what they answer, and that an address with
 * an account and one without are answered alike, inside a cooldown and outside one.
 */

import type { INestApplication } from '@nestjs/common'
import request, { type Response } from 'supertest'

import { bootstrapTestApp, type MockEmailProvider, type MockUserRepository } from './setup'

const TENANT = 'tenant-1'
const PASSWORD = 'CodeSecret123!-xyz'

/** Headers that differ between any two requests, whatever their address. */
const PER_REQUEST_HEADERS = ['date', 'etag', 'x-request-id', 'connection', 'keep-alive']

function serialized(response: Response): unknown {
  const headers = Object.fromEntries(
    Object.entries(response.headers).filter(([name]) => !PER_REQUEST_HEADERS.includes(name))
  )
  return { status: response.status, headers, text: response.text }
}

const ROUTES = ['password/forgot-password', 'password/resend-otp', 'resend-verification']

describe('the code-issuing routes (E2E)', () => {
  let app: INestApplication
  let repo: MockUserRepository
  let sentEmails: MockEmailProvider['sentEmails']

  const post = (route: string, body: object): Promise<Response> =>
    request(app.getHttpServer()).post(`/${route}`).send(body)

  const signUp = (email: string): Promise<Response> =>
    post('register', { email, password: PASSWORD, name: 'Code User', tenantId: TENANT })

  beforeAll(async () => {
    const bootstrap = await bootstrapTestApp({
      tokenDelivery: 'bearer',
      emailVerification: { required: true, otpTtlSeconds: 500 },
      passwordReset: { method: 'otp', otpLength: 6, otpTtlSeconds: 700 }
    })
    app = bootstrap.app
    repo = bootstrap.repo
    sentEmails = bootstrap.email.sentEmails
  })

  afterAll(async () => {
    await app?.close()
  })

  // Scenario: a sign-up, then an immediate request for another code. Expected: the sign-up reports
  // its cooldown, and the request is answered as throttled, with a success status.
  it('starts the cooldown with the first code of a sign-up', async () => {
    const registered = await signUp('first@example.com')

    expect(registered.status).toBe(201)
    expect(registered.body.emailVerification).toStrictEqual({
      expiresInSeconds: 500,
      resendAvailableInSeconds: 60
    })

    const mailedTo = (): number =>
      sentEmails.filter((mail) => mail.to === 'first@example.com').length
    expect(mailedTo()).toBe(1)

    const resent = await post('resend-verification', {
      email: 'first@example.com',
      tenantId: TENANT
    })

    expect(mailedTo()).toBe(1)
    expect(resent.status).toBe(200)
    expect(resent.body.expiresInSeconds).toBe(500)
    expect(resent.body.resendAvailableInSeconds).toBeGreaterThan(0)
    expect(resent.body.resendAvailableInSeconds).toBeLessThanOrEqual(60)
  })

  // Scenario: a registered and an unregistered address, first with no cooldown running and then
  // inside the one the first request started. Expected: identical status, headers and body.
  it.each(ROUTES)(
    'answers %s alike for a known and an unknown address, in both cooldown states',
    async (route: string) => {
      const name = route.replace('/', '-')
      const known = { email: `known-${name}@example.com`, tenantId: TENANT }
      const unknown = { email: `ghost-${name}@example.com`, tenantId: TENANT }
      // Written to the store directly: a sign-up would start the verification cooldown, and the
      // two addresses would not be in the same state.
      await repo.create({
        email: known.email,
        name: 'Known User',
        passwordHash: null,
        tenantId: TENANT,
        role: 'member',
        status: 'active',
        emailVerified: false
      })

      const freshKnown = await post(route, known)
      const freshUnknown = await post(route, unknown)
      const heldKnown = await post(route, known)
      const heldUnknown = await post(route, unknown)

      expect(freshKnown.status).toBe(200)
      expect(serialized(freshUnknown)).toStrictEqual(serialized(freshKnown))
      expect(serialized(heldUnknown)).toStrictEqual(serialized(heldKnown))
      expect(freshKnown.body.resendAvailableInSeconds).toBe(60)
    }
  )
})
