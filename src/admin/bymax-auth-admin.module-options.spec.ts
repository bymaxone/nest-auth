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
          'it may take only `auth`, `isGlobal`, `statuses` and `protectedRole`.'
      )
    )
    expect(() => BymaxAuthAdminModule.forRoot(null as never)).toThrow(
      new Error(
        'BymaxAuthAdminModule: forRoot options must be an object with the key `auth` and the optional keys ' +
          '`isGlobal`, `statuses` and `protectedRole`.'
      )
    )
  })

  // Scenario: every input that registers today. Expected: it still registers, an explicit undefined of a known
  // key included.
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
    ['one status', { auth, statuses: { suspended: 'HOLD' } }]
  ])('registers with %s', (_name, given) => {
    expect(BymaxAuthAdminModule.forRoot(given as never).module).toBe(BymaxAuthAdminModule)
  })

  // Scenario: a status key that is present but undefined. Expected: it still fails, as it did before the key check,
  // because the status is then not a string.
  it('refuses an explicit undefined inside statuses', () => {
    expect(() =>
      BymaxAuthAdminModule.forRoot({ auth, statuses: { active: undefined } } as never)
    ).toThrow(
      'BymaxAuthAdminModule: statuses.active must be a non-blank string of at most 64 characters.'
    )
  })
})
