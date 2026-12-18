/**
 * @fileoverview `assertActor` — the shape, plane and tenant checks every administrative method starts with.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import { assertActor } from './admin-actor'
import type { AdminScope } from './admin-actor'

/** What a refused call answers: the HTTP status and the code of the error body. */
function refusal(call: () => unknown): { status: number; code: string } {
  try {
    call()
  } catch (error) {
    if (!(error instanceof AuthException)) throw error
    const body = error.getResponse() as { error: { code: string } }
    return { status: error.getStatus(), code: body.error.code }
  }
  throw new Error('The call was not refused.')
}

const VALIDATION = { status: 400, code: AUTH_ERROR_CODES.VALIDATION }
const FORBIDDEN = { status: 403, code: AUTH_ERROR_CODES.FORBIDDEN }

const platform = { plane: 'platform', userId: 'u1', role: 'SUPPORT' }
const dashboard = { plane: 'dashboard', userId: 'u2', role: 'ADMIN', tenantId: 't1' }
const system = { system: true, name: 'seed-script' }

describe('assertActor', () => {
  // Scenario: a platform administrator, with and without a tenant named by the call.
  // Expected: accepted either way, named for the trail with the plane and no tenant.
  it.each([[{}], [{ tenantId: 't9' }], [{ platformOnly: true }]])(
    'accepts a platform administrator under %j',
    (scope) => {
      expect(assertActor(platform, scope)).toEqual({ id: 'u1', plane: 'platform' })
    }
  )

  // Scenario: a platform administrator that carries a tenant. Expected: malformed, since the plane has none.
  it('refuses a platform administrator that carries a tenant', () => {
    expect(refusal(() => assertActor({ ...platform, tenantId: 't1' }, {}))).toEqual(VALIDATION)
  })

  // Scenario: a dashboard administrator calling inside their own tenant. Expected: accepted and named with it.
  it('accepts a dashboard administrator in their own tenant', () => {
    expect(assertActor(dashboard, { tenantId: 't1' })).toEqual({
      id: 'u2',
      plane: 'dashboard',
      tenantId: 't1'
    })
  })

  // Scenario: a dashboard administrator reaching another tenant, a call that names none, and a platform-only
  // method (even in their own tenant). Expected: 403 for each.
  it.each([
    ['another tenant', { tenantId: 't2' }],
    ['no tenant', {}],
    ['a platform-only method', { tenantId: 't1', platformOnly: true }]
  ] as [string, AdminScope][])('refuses a dashboard administrator calling %s', (_name, scope) => {
    expect(refusal(() => assertActor(dashboard, scope))).toEqual(FORBIDDEN)
  })

  // Scenario: a dashboard administrator with no tenant of their own. Expected: malformed, 400.
  it('refuses a dashboard administrator with no tenant', () => {
    const { tenantId: _omitted, ...bare } = dashboard
    expect(refusal(() => assertActor(bare, { tenantId: 't1' }))).toEqual(VALIDATION)
  })

  // Scenario: the system caller on a method that declares it, and on one that does not.
  // Expected: named by its name with no plane; refused with 403 where undeclared.
  it('admits the system caller only where the method declares it', () => {
    expect(assertActor(system, { system: true })).toEqual({ id: 'seed-script' })
    expect(refusal(() => assertActor(system, {}))).toEqual(FORBIDDEN)
    expect(refusal(() => assertActor(system, { system: false }))).toEqual(FORBIDDEN)
  })

  // Scenario: a system caller whose name is outside 1 to 200 printable characters, or blank.
  // Expected: malformed before anything is decided about permission.
  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['over 200 characters', 'n'.repeat(201)],
    ['holding a newline', 'a\nb'],
    ['holding a C1 control', 'a\u0085b'],
    ['not text', 7]
  ])('refuses a system caller whose name is %s', (_name, name) => {
    expect(refusal(() => assertActor({ system: true, name }, { system: true }))).toEqual(VALIDATION)
    expect(refusal(() => assertActor({ system: true, name }, {}))).toEqual(VALIDATION)
  })

  // Scenario: names at the edge of the range and with non-ASCII text. Expected: accepted.
  it('accepts a 200-character name and a name with accents', () => {
    expect(assertActor({ system: true, name: 'n'.repeat(200) }, { system: true }).id).toHaveLength(
      200
    )
    expect(assertActor({ system: true, name: 'Importação' }, { system: true }).id).toBe(
      'Importação'
    )
  })

  // Scenario: values that are not an actor. Expected: malformed, 400, never a thrown TypeError.
  it.each([[null], [undefined], ['admin'], [7], [true], [[]], [{}]])(
    'refuses %j as malformed',
    (actor) => {
      expect(refusal(() => assertActor(actor, { system: true, tenantId: 't1' }))).toEqual(
        VALIDATION
      )
    }
  )

  // Scenario: system flagged with a truthy value that is not `true`. Expected: read as an administrator
  // and refused for lacking a plane, so the string does not buy the system caller's reach.
  it('does not read a string as the system flag', () => {
    expect(refusal(() => assertActor({ system: 'true', name: 'x' }, { system: true }))).toEqual(
      VALIDATION
    )
  })

  // Scenario: each field of an administrator outside its range. Expected: malformed.
  it.each([
    ['an unknown plane', { ...platform, plane: 'root' }],
    ['no plane', { userId: 'u1', role: 'R' }],
    ['an empty user id', { ...platform, userId: '' }],
    ['a user id over 200', { ...platform, userId: 'u'.repeat(201) }],
    ['a user id with a control character', { ...platform, userId: 'u\u0000' }],
    ['a numeric user id', { ...platform, userId: 1 }],
    ['an empty role', { ...platform, role: '' }],
    ['a role over 200', { ...platform, role: 'r'.repeat(201) }],
    ['a role with a control character', { ...platform, role: 'a\tb' }],
    ['a missing role', { plane: 'platform', userId: 'u1' }],
    ['a tenant over 200', { ...dashboard, tenantId: 't'.repeat(201) }],
    ['an empty tenant', { ...dashboard, tenantId: '' }]
  ])('refuses an administrator with %s', (_name, actor) => {
    expect(refusal(() => assertActor(actor, { tenantId: 't1' }))).toEqual(VALIDATION)
  })

  // Scenario: an id and a role at the 200-character edge, and a tenant at the 128-character edge the
  // authentication routes allow. Expected: accepted.
  it('accepts a user id and a role of 200 characters and a tenant of 128', () => {
    const edge = 'e'.repeat(200)
    const tenant = 't'.repeat(128)
    expect(
      assertActor(
        { plane: 'dashboard', userId: edge, role: edge, tenantId: tenant },
        { tenantId: tenant }
      )
    ).toEqual({ id: edge, plane: 'dashboard', tenantId: tenant })
  })

  // Scenario: the call names a tenant that is not printable text. Expected: malformed, even for a platform
  // administrator and the system caller, so a bad id never reaches a repository.
  it.each([[''], ['t'.repeat(201)], ['a\u0000'], [5]])(
    'refuses a call tenant of %j',
    (tenantId) => {
      // `Object.assign` types the scope as the host's JavaScript could send it: a number where text is declared.
      const scope = Object.assign<AdminScope, object>({}, { tenantId })
      expect(refusal(() => assertActor(platform, scope))).toEqual(VALIDATION)
      expect(refusal(() => assertActor(system, { ...scope, system: true }))).toEqual(VALIDATION)
    }
  )

  // Scenario: keys planted on Object.prototype. Expected: none is read as the caller's own.
  it('ignores keys planted on Object.prototype', () => {
    const planted = { plane: 'platform', userId: 'p', role: 'ROOT', system: true, name: 'p' }
    Object.assign(Object.prototype, planted)
    try {
      expect(refusal(() => assertActor({}, { system: true }))).toEqual(VALIDATION)
      expect(assertActor({ ...dashboard }, { tenantId: 't1' })).toEqual({
        id: 'u2',
        plane: 'dashboard',
        tenantId: 't1'
      })
    } finally {
      for (const key of Object.keys(planted)) Reflect.deleteProperty(Object.prototype, key)
    }
  })
})
