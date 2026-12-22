/**
 * @fileoverview Resolution and startup validation of the `events` option group.
 *
 * @layer Test
 */

import { AUTH_EVENT_TYPES } from '../constants/auth-events'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { resolveEvents } from './events-options'

const check = (events: object | undefined): void => {
  resolveEvents(events as BymaxAuthModuleOptions['events'])
}

describe('resolveEvents', () => {
  // Scenario: the host sets nothing. Expected: the log is off and every bound is its documented default.
  it('is off by default, with the documented bounds', () => {
    expect(resolveEvents(undefined)).toEqual({
      enabled: false,
      mode: 'best-effort',
      types: AUTH_EVENT_TYPES,
      storeEmail: 'full',
      storeIp: 'full',
      maxWindowMs: 31 * 24 * 60 * 60 * 1000,
      maxLimit: 200,
      defaultLimit: 50,
      maxExportRows: 10_000,
      timeoutMs: 5_000,
      retentionDays: 90
    })
  })

  // Scenario: a field set to undefined. Expected: the default stays instead of being erased.
  it('keeps the default for a field set to undefined and takes the rest as given', () => {
    const resolved = resolveEvents({ enabled: true, mode: undefined, maxLimit: 100 } as never)
    expect(resolved.enabled).toBe(true)
    expect(resolved.mode).toBe('best-effort')
    expect(resolved.maxLimit).toBe(100)
  })
})

describe('resolveEvents — validation', () => {
  it('asks nothing of a host that leaves the log off', () => {
    expect(() => {
      check(undefined)
    }).not.toThrow()
    expect(() => {
      check({ enabled: false, mode: 'nonsense' })
    }).not.toThrow()
  })

  it('accepts a complete valid group', () => {
    expect(() => {
      check({
        enabled: true,
        mode: 'required',
        types: ['login', 'logout'],
        storeEmail: 'none',
        storeIp: 'masked',
        maxWindowMs: 1000,
        maxLimit: 100,
        defaultLimit: 100,
        maxExportRows: 5,
        timeoutMs: 100,
        retentionDays: 30
      })
    }).not.toThrow()
  })

  it.each([
    [{ mode: 'sometimes' }, 'events.mode must be'],
    [{ storeEmail: 'hashed' }, 'events.storeEmail must be'],
    [{ storeIp: 'half' }, 'events.storeIp must be'],
    [{ types: [] }, 'events.types must be a non-empty array'],
    [{ types: 'login' }, 'events.types must be a non-empty array'],
    [{ types: ['login', 'nope'] }, 'events.types[1] is not an authentication event type'],
    [{ types: ['login', 'login'] }, 'events.types[1] repeats'],
    [{ maxWindowMs: 0 }, 'events.maxWindowMs must be an integer'],
    [{ maxLimit: 1.5 }, 'events.maxLimit must be an integer'],
    [{ maxLimit: 1001 }, 'events.maxLimit must be an integer'],
    [{ defaultLimit: '50' }, 'events.defaultLimit must be an integer'],
    [{ maxExportRows: -1 }, 'events.maxExportRows must be an integer'],
    [{ timeoutMs: Number.NaN }, 'events.timeoutMs must be an integer'],
    [{ retentionDays: 0 }, 'events.retentionDays must be an integer'],
    [{ defaultLimit: 80, maxLimit: 60 }, 'events.defaultLimit must not exceed events.maxLimit'],
    [{ defaultLimit: 250 }, 'events.defaultLimit must not exceed events.maxLimit']
  ])('refuses %j once the log is on', (group, message) => {
    expect(() => {
      check({ enabled: true, ...group })
    }).toThrow(message)
  })
})
