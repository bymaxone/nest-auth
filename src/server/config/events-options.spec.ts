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

  // Scenario: each message states what is allowed. Expected: the whole sentence, so the fix is named.
  it.each([
    [{ mode: 'x' }, "[BymaxAuthModule] events.mode must be 'best-effort' or 'required'."],
    [{ storeEmail: 'x' }, "[BymaxAuthModule] events.storeEmail must be 'full' or 'none'."],
    [{ storeIp: 'x' }, "[BymaxAuthModule] events.storeIp must be 'full' or 'masked'."],
    [
      { types: [] },
      '[BymaxAuthModule] events.types must be a non-empty array of event types: an empty list ' +
        'would record nothing while the log looks enabled.'
    ],
    [{ types: [5] }, '[BymaxAuthModule] events.types[0] is not an authentication event type.'],
    [{ maxLimit: 0 }, '[BymaxAuthModule] events.maxLimit must be an integer from 1 to 1000.']
  ])('words the refusal of %j in full', (group, message) => {
    expect(() => {
      check({ enabled: true, ...group })
    }).toThrow(new Error(message))
  })

  // Scenario: the limits of a bounded integer. Expected: both ends accepted, one past either refused.
  it.each([
    ['maxLimit', 1, 1000],
    ['maxWindowMs', 1, 366 * 86_400_000],
    ['maxExportRows', 1, 1_000_000],
    ['timeoutMs', 1, 120_000],
    ['retentionDays', 1, 3650]
  ])('holds %s to its inclusive bounds', (field, min, max) => {
    const withValue = (value: number): object => ({
      enabled: true,
      defaultLimit: 1,
      [field]: value
    })
    expect(() => {
      check(withValue(min))
    }).not.toThrow()
    expect(() => {
      check(withValue(max))
    }).not.toThrow()
    expect(() => {
      check(withValue(min - 1))
    }).toThrow(field)
    expect(() => {
      check(withValue(max + 1))
    }).toThrow(field)
  })

  // Scenario: every allowed choice. Expected: each one is accepted.
  it.each([
    [{ mode: 'best-effort' }],
    [{ mode: 'required' }],
    [{ storeEmail: 'full' }],
    [{ storeEmail: 'none' }],
    [{ storeIp: 'full' }],
    [{ storeIp: 'masked' }]
  ])('accepts %j', (group) => {
    expect(() => {
      check({ enabled: true, ...group })
    }).not.toThrow()
  })
})
