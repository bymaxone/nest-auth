/**
 * @fileoverview The `./observability` contributor on the registry `@bymax-one/nest-core` serves: both
 * packages must take the registry from the same Prometheus client, so that what the library registers is
 * what the host's scrape endpoint publishes.
 *
 * @layer Test
 */

import { BymaxCoreModule, BYMAX_METRICS_REGISTRY } from '@bymax-one/nest-core'
import { register, Registry } from '@prometheus-io/client'
import request from 'supertest'

import { AuthMetrics } from '@bymax-one/nest-auth/observability'

import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

const AUTH_COLLECTORS = [
  'bymax_auth_logins_total',
  'bymax_auth_refresh_total',
  'bymax_auth_mfa_verifications_total',
  'bymax_auth_bruteforce_lockouts_total'
]

describe('observability on the nest-core registry', () => {
  let booted: BootstrappedTestApp

  beforeAll(async () => {
    booted = await bootstrapTestApp(
      {},
      {
        hostImports: [
          BymaxCoreModule.forRoot({ metrics: { enabled: true, collectDefaultMetrics: false } })
        ],
        hostProviders: [AuthMetrics]
      }
    )
  })

  afterAll(async () => {
    await booted.app.close()
  })

  // Scenario: a host enables the metrics of nest-core and lists the contributor. Expected: every collector
  // is on the one registry the host serves, built by the client this package names, none is on the
  // client's default registry, and the scrape route publishes them.
  it('registers every collector on the registry the host scrapes', async () => {
    const registry = booted.app.get<Registry>(BYMAX_METRICS_REGISTRY, { strict: false })
    const scrape = await request(booted.app.getHttpServer()).get('/metrics')

    expect(registry).toBeInstanceOf(Registry)
    expect(scrape.status).toBe(200)
    for (const name of AUTH_COLLECTORS) {
      expect(registry.getSingleMetric(name)).toBeDefined()
      expect(register.getSingleMetric(name)).toBeUndefined()
      expect(scrape.text).toContain(`# TYPE ${name} counter`)
    }
  })
})
