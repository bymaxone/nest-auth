/**
 * @fileoverview `GET capabilities` over real HTTP: public, cacheable, conditional, rate limited,
 * and absent unless the host mounts it.
 */

import request from 'supertest'

import { AuthCapabilitiesService } from '../../src/server/services/auth-capabilities.service'
import type { BootstrappedTestApp } from './setup'
import { bootstrapTestApp } from './setup'

/** The route allows sixty requests a minute per address. */
const CAPABILITIES_LIMIT = 60

describe('capabilities (E2E)', () => {
  let boot: BootstrappedTestApp

  beforeAll(async () => {
    boot = await bootstrapTestApp(
      { rateLimit: { enabled: true, clientIpSource: 'peer' as const } },
      { controllers: { auth: true, capabilities: true } }
    )
  })

  afterAll(async () => {
    await boot?.app.close()
  })

  // Scenario: an anonymous request. Expected: 200 with the value, a one-shot cache lifetime, an
  // ETag equal to the body's `etag`, and no `no-store`. Why: it is the one answer a shared cache
  // may keep, because it is the same for every caller.
  it('answers an anonymous caller with a cacheable value and its entity tag', async () => {
    const res = await request(boot.app.getHttpServer()).get('/capabilities').expect(200)

    expect(res.headers['cache-control']).toBe('public, max-age=300')
    expect(res.headers['etag']).toBe(`"${(res.body as { etag: string }).etag}"`)
    expect(res.body).toMatchObject({ schemaVersion: 1, tokenDelivery: 'bearer' })
  })

  // Scenario: a conditional request naming the current tag, in each form RFC 9110 allows.
  // Expected: 304, no body, the cache headers kept.
  it.each([
    ['the strong tag', (tag: string) => tag],
    ['the weak form of the tag', (tag: string) => `W/${tag}`],
    ['a list that holds it', (tag: string) => `"other", ${tag}`],
    ['the wildcard', () => '*']
  ])('answers 304 to %s', async (_name, header) => {
    const first = await request(boot.app.getHttpServer()).get('/capabilities')
    const tag = first.headers['etag'] as string

    const res = await request(boot.app.getHttpServer())
      .get('/capabilities')
      .set('If-None-Match', header(tag))
      .expect(304)

    expect(res.text).toBe('')
    expect(res.headers['etag']).toBe(tag)
    expect(res.headers['cache-control']).toBe('public, max-age=300')
  })

  // Scenario: a conditional request naming a stale tag. Expected: the full value again.
  it('answers 200 to a tag that is not current', async () => {
    const res = await request(boot.app.getHttpServer())
      .get('/capabilities')
      .set('If-None-Match', '"stale"')
      .expect(200)

    expect((res.body as { etag: string }).etag).toHaveLength(64)
  })

  // Scenario: the service injected beside the route. Expected: it describes the same value.
  it('serves what the service describes', async () => {
    const res = await request(boot.app.getHttpServer()).get('/capabilities').expect(200)

    expect(res.body).toEqual(
      JSON.parse(JSON.stringify(boot.app.get(AuthCapabilitiesService).describeCapabilities()))
    )
  })
})

describe('capabilities, not mounted (E2E)', () => {
  // Scenario: the default module. Expected: no route, because the flag is opt-in.
  it('has no route unless the flag is set', async () => {
    const boot = await bootstrapTestApp()
    try {
      await request(boot.app.getHttpServer()).get('/capabilities').expect(404)

      // The service is registered whatever is mounted, and says the route is not.
      const value = boot.app.get(AuthCapabilitiesService).describeCapabilities()
      expect(value.schemaVersion).toBe(1)
    } finally {
      await boot.app.close()
    }
  })
})

describe('capabilities, rate limited (E2E)', () => {
  // Scenario: the limit's worth of requests on a fresh app, then one more. Expected: every request
  // inside the limit is answered and the one past it is a 429 with the library's code.
  it('refuses the request past the limit', async () => {
    const boot = await bootstrapTestApp(
      { rateLimit: { enabled: true, clientIpSource: 'peer' as const } },
      { controllers: { auth: true, capabilities: true } }
    )
    try {
      const statuses: number[] = []
      for (let i = 0; i < CAPABILITIES_LIMIT; i += 1) {
        statuses.push((await request(boot.app.getHttpServer()).get('/capabilities')).status)
      }
      const refused = await request(boot.app.getHttpServer()).get('/capabilities')

      expect(statuses).toEqual(Array<number>(CAPABILITIES_LIMIT).fill(200))
      expect(refused.status).toBe(429)
      expect(refused.body).toMatchObject({ error: { code: 'auth.too_many_requests' } })
    } finally {
      await boot.app.close()
    }
  })
})
