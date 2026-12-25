/**
 * @fileoverview `BymaxAuthAdminModule.forRoot` refuses at registration what `forRootAsync` refuses at boot: an
 * option it does not read, and options or `statuses` that are not an object.
 *
 * @layer Test
 */

import type { DynamicModule } from '@nestjs/common'

import { BymaxAuthAdminModule } from './bymax-auth-admin.module'

/** A registration of the main module that is never booted: these cases fail before anything resolves. */
const auth: DynamicModule = { module: class FakeAuthModule {} }

describe('BymaxAuthAdminModule.forRoot options', () => {
  // Scenario: an option the module does not read, or `statuses` of the wrong shape. Expected: registration throws a
  // BymaxAuthAdminModule message that names the key and never prints a value.
  it.each([
    [
      'a misspelled protectedRole',
      { auth, protectedRoles: 'ADMIN' },
      /^BymaxAuthAdminModule: .*option 'protectedRoles'/
    ],
    [
      'a string for statuses',
      { auth, statuses: 'held' },
      /^BymaxAuthAdminModule: statuses must be an object/
    ],
    [
      'null for statuses',
      { auth, statuses: null },
      /^BymaxAuthAdminModule: statuses must be an object/
    ],
    [
      'an array for statuses',
      { auth, statuses: [] },
      /^BymaxAuthAdminModule: statuses must be an object/
    ],
    [
      'a misspelled status',
      { auth, statuses: { suspend: 'held' } },
      /^BymaxAuthAdminModule: statuses .*key 'suspend'/
    ]
  ])('refuses %s', (_name, given, refusal) => {
    expect(() => BymaxAuthAdminModule.forRoot(given as never)).toThrow(refusal)
  })

  // Scenario: the options object itself is not an object. Expected: the same refusal, not a TypeError.
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'ADMIN'],
    ['an array', [{ auth }]]
  ])('refuses options given as %s', (_name, given) => {
    expect(() => BymaxAuthAdminModule.forRoot(given as never)).toThrow(
      /^BymaxAuthAdminModule: forRoot options must be an object/
    )
  })

  // Scenario: the refusals, read whole, with a value that must not print. Expected: the exact messages.
  it('words each refusal in full and keeps the value out', () => {
    expect(() =>
      BymaxAuthAdminModule.forRoot({ auth, token: 'value-that-must-not-print' } as never)
    ).toThrow(
      new Error(
        "BymaxAuthAdminModule: forRoot received an unknown option 'token'; " +
          'it may take only `auth`, `isGlobal`, `statuses`, `protectedRole` and `platform`.'
      )
    )
    expect(() => BymaxAuthAdminModule.forRoot(null as never)).toThrow(
      new Error(
        'BymaxAuthAdminModule: forRoot options must be an object with the key `auth` and the optional keys ' +
          '`isGlobal`, `statuses`, `protectedRole` and `platform`.'
      )
    )
  })

  // Scenario: every input made of known keys, an explicit undefined of a known key included. Expected: it
  // registers.
  it.each([
    ['only auth', { auth }],
    [
      'every key',
      {
        auth,
        isGlobal: true,
        protectedRole: 'ADMIN',
        statuses: { active: 'OK', suspended: 'HOLD' }
      }
    ],
    ['an undefined statuses', { auth, statuses: undefined }],
    ['an undefined protectedRole', { auth, protectedRole: undefined }],
    ['an undefined isGlobal', { auth, isGlobal: undefined }],
    ['an empty statuses', { auth, statuses: {} }],
    ['one status', { auth, statuses: { suspended: 'HOLD' } }],
    ['an undefined platform', { auth, platform: undefined }],
    ['an empty platform', { auth, platform: {} }],
    ['both platform keys', { auth, platform: { statuses: { active: 'ON' }, protectedRole: 'R' } }]
  ])('registers with %s', (_name, given) => {
    expect(BymaxAuthAdminModule.forRoot(given as never).module).toBe(BymaxAuthAdminModule)
  })

  // Scenario: a status key that is present but undefined. Expected: it is refused,
  // because a status that is given must be a string.
  it('refuses an explicit undefined inside statuses', () => {
    expect(() =>
      BymaxAuthAdminModule.forRoot({ auth, statuses: { active: undefined } } as never)
    ).toThrow(
      'BymaxAuthAdminModule: statuses.active must be a non-blank string of at most 64 characters.'
    )
  })
})

describe('BymaxAuthAdminModule.forRootAsync options', () => {
  const useFactory = (): Record<string, never> => ({})

  // Scenario: an option the async registration does not read, notably `protectedRole` or `statuses` given beside
  // the factory instead of from it. Expected: registration throws a BymaxAuthAdminModule message naming the key.
  it.each([
    ['a top-level protectedRole', { auth, useFactory, protectedRole: 'ADMIN' }, 'protectedRole'],
    ['a top-level statuses', { auth, useFactory, statuses: { suspended: 'HOLD' } }, 'statuses'],
    ['a misspelled useFactory', { auth, useFactori: useFactory }, 'useFactori']
  ])('refuses %s', (_name, given, key) => {
    expect(() => BymaxAuthAdminModule.forRootAsync(given as never)).toThrow(
      new RegExp(`^BymaxAuthAdminModule: forRootAsync received an unknown option '${key}'`)
    )
  })

  // Scenario: the options object itself is not an object. Expected: the same refusal, not a TypeError.
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an array', [{ auth, useFactory }]]
  ])('refuses options given as %s', (_name, given) => {
    expect(() => BymaxAuthAdminModule.forRootAsync(given as never)).toThrow(
      new Error(
        'BymaxAuthAdminModule: forRootAsync options must be an object with the keys `auth` and ' +
          '`useFactory` and the optional keys `isGlobal`, `imports` and `inject`.'
      )
    )
  })

  // Scenario: the refusal, read whole, with a value that must not print. Expected: the exact message.
  it('words the refusal in full and keeps the value out', () => {
    expect(() =>
      BymaxAuthAdminModule.forRootAsync({ auth, useFactory, protectedRole: 'SECRET-ROLE' } as never)
    ).toThrow(
      "BymaxAuthAdminModule: forRootAsync received an unknown option 'protectedRole'; it may take only " +
        '`auth`, `isGlobal`, `imports`, `inject` and `useFactory`, and `statuses`, `protectedRole` and `platform` ' +
        "come from the factory's result."
    )
  })

  // Scenario: every shape made of known keys, explicit undefined of an optional key included.
  // Expected: it registers.
  it.each([
    ['auth and the factory', { auth, useFactory }],
    ['every key', { auth, useFactory, isGlobal: true, imports: [], inject: [] }],
    ['an undefined isGlobal', { auth, useFactory, isGlobal: undefined }],
    ['an undefined imports', { auth, useFactory, imports: undefined }],
    ['an undefined inject', { auth, useFactory, inject: undefined }]
  ])('registers with %s', (_name, given) => {
    expect(BymaxAuthAdminModule.forRootAsync(given as never).module).toBe(BymaxAuthAdminModule)
  })
})

describe('BymaxAuthAdminModule.forRoot platform option', () => {
  // Scenario: `platform` is not an object, is an array, or holds a key it does not take.
  // Expected: the exact message, naming the key and never the value.
  it('words each refusal in full and keeps the value out', () => {
    expect(() => BymaxAuthAdminModule.forRoot({ auth, platform: 'value' } as never)).toThrow(
      new Error(
        'BymaxAuthAdminModule: platform must be an object with the optional keys `statuses` and `protectedRole`.'
      )
    )
    expect(() => BymaxAuthAdminModule.forRoot({ auth, platform: [] } as never)).toThrow(
      /platform must be an object/
    )
    expect(() =>
      BymaxAuthAdminModule.forRoot({
        auth,
        platform: { token: 'value-that-must-not-print' }
      } as never)
    ).toThrow(
      new Error(
        "BymaxAuthAdminModule: platform has an unknown key 'token'; it may hold only `statuses` and `protectedRole`."
      )
    )
  })

  // Scenario: a platform status that is blank or unknown-keyed. Expected: the message names `platform.statuses`,
  // not `statuses`, so the host knows which plane to fix.
  it('names platform.statuses in a status refusal', () => {
    expect(() =>
      BymaxAuthAdminModule.forRoot({ auth, platform: { statuses: { active: ' ' } } })
    ).toThrow(
      'BymaxAuthAdminModule: platform.statuses.active must be a non-blank string of at most 64 characters.'
    )
    expect(() =>
      BymaxAuthAdminModule.forRoot({ auth, platform: { statuses: { gone: 'x' } } as never })
    ).toThrow(/platform\.statuses has an unknown key 'gone'/)
    expect(() =>
      BymaxAuthAdminModule.forRoot({ auth, platform: { statuses: 'x' } as never })
    ).toThrow(/platform\.statuses must be an object/)
  })
})
