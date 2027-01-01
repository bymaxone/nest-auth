/**
 * @fileoverview `AuthEventsAdminService.describeConfig` and the provider that builds the service.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AUTH_EVENT_VOCABULARY } from '@bymax-one/nest-auth'

import { AuthEventsAdminService } from './auth-events-admin.service'
import { authEventsAdminProviders } from './auth-events-admin-providers'
import { KEY, record, rig } from './auth-events-admin.rig.spec'

describe('AuthEventsAdminService.describeConfig', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('reports the bounds, the vocabulary and a store that answers', async () => {
    const r = rig({
      events: { maxLimit: 80, defaultLimit: 20, timeoutMs: 1234, maxWindowMs: 86_400_000 }
    })
    const config = await r.service.describeConfig()
    expect(config).toMatchObject({
      isStoreConfigured: true,
      isStoreReachable: true,
      types: [],
      maxWindowMs: 86_400_000,
      maxLimit: 80,
      defaultLimit: 20,
      timeoutMs: 1234,
      retentionDays: 90,
      maxExportRows: 10_000
    })
    expect(Object.keys(config.reasons)).toEqual(Object.keys(AUTH_EVENT_VOCABULARY))
    expect(config.reasons.login_failed).toEqual([...AUTH_EVENT_VOCABULARY.login_failed])
  })

  it('hands out a copy of the enabled types', async () => {
    const types = ['login', 'logout']
    const config = await rig({ events: { types } }).service.describeConfig()
    expect(config.types).toEqual(types)
    config.types.push('login_failed')
    expect(types).toEqual(['login', 'logout'])
  })

  it('hands out copies, so a caller cannot change the vocabulary', async () => {
    const config = await rig().service.describeConfig()
    config.reasons.login_failed.push('planted')
    expect(AUTH_EVENT_VOCABULARY.login_failed).not.toContain('planted')
  })

  it('probes with one row, for the platform plane, over the last second, with no filter', async () => {
    const r = rig()
    const before = Date.now()
    await r.service.describeConfig()
    expect(r.calls).toHaveLength(1)
    const [call] = r.calls
    expect(call).toMatchObject({ tenantId: '', limit: 1 })
    expect(Object.keys(call ?? {}).sort()).toEqual(['from', 'limit', 'tenantId', 'to'])
    expect(Date.parse(call?.to ?? '') - Date.parse(call?.from ?? '')).toBe(1000)
    expect(Date.parse(call?.to ?? '')).toBeGreaterThanOrEqual(before)
    expect(r.seen).toHaveLength(0)
  })

  // Scenario: the store answers the probe with a row.
  // Expected: nothing of the row reaches the result or any log.
  it('discards the rows the probe returns', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    const r = rig({
      items: [record(1, { email: 'planted.secret@example.com', ip: '192.0.2.250' })]
    })
    const config = await r.service.describeConfig()
    const serialized = JSON.stringify(config)
    expect(serialized).not.toContain('planted.secret')
    expect(serialized).not.toContain('192.0.2.250')
    expect(warn).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })

  it.each([
    ['events are off', { events: { enabled: false } }],
    ['no repository is bound', { store: false }]
  ])(
    'reports an unconfigured, unreachable store and probes nothing when %s',
    async (_name, over) => {
      const r = rig(over)
      const config = await r.service.describeConfig()
      expect(config).toMatchObject({ isStoreConfigured: false, isStoreReachable: false })
      expect(r.calls).toHaveLength(0)
    }
  )

  it('reports an unconfigured store when the repository has no list method', async () => {
    const service = new AuthEventsAdminService(
      { events: { enabled: true, types: [] } as never, hmacKey: KEY },
      {} as never,
      {} as never
    )
    expect(await service.describeConfig()).toMatchObject({
      isStoreConfigured: false,
      isStoreReachable: false
    })
  })

  it('reports a store that is configured but does not answer, without logging why', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const r = rig()
    r.answer.value = async () => {
      throw new Error('connect ECONNREFUSED 10.0.0.9')
    }
    expect(await r.service.describeConfig()).toMatchObject({
      isStoreConfigured: true,
      isStoreReachable: false
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('reports a store that does not answer within timeoutMs as unreachable', async () => {
    jest.useFakeTimers()
    try {
      const r = rig({ events: { timeoutMs: 50 } })
      r.answer.value = () => new Promise<never>(() => undefined)
      const pending = r.service.describeConfig()
      await jest.advanceTimersByTimeAsync(51)
      expect(await pending).toMatchObject({ isStoreConfigured: true, isStoreReachable: false })
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('authEventsAdminProviders', () => {
  interface FactoryProvider {
    provide: unknown
    inject: unknown[]
    useFactory: (...args: unknown[]) => unknown
  }
  const [provider] = authEventsAdminProviders() as FactoryProvider[]

  it('provides the service, and takes the repository as optional', () => {
    expect(provider?.provide).toBe(AuthEventsAdminService)
    expect(provider?.inject[1]).toMatchObject({ optional: true })
    const built = provider?.useFactory({ events: { enabled: false }, hmacKey: KEY }, undefined, {})
    expect(built).toBeInstanceOf(AuthEventsAdminService)
  })
})
