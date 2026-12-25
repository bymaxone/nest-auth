/**
 * @fileoverview The two key readers of `unset-options` held to their contract: a workspace sub-group
 * given as a class instance is read through its prototype for every key the module knows, and
 * `dropUnsetKeys` removes exactly the keys holding `undefined` or `null`.
 *
 * @layer Test
 */

import { dropUnset, dropUnsetKeys } from './unset-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

/** A value read back as the type a test needs it to be, for options a typed call would refuse. */
function untyped<T>(value: unknown): T {
  return value as T
}

const PERMISSION_KEYS = [
  'manageWorkspace',
  'deleteWorkspace',
  'manageMembers',
  'viewMembers',
  'viewAudit'
]
const ROLE_KEYS = ['hierarchy', 'ownerRole']

/** A group whose only member is a getter for `key` on the prototype, as a class instance has it. */
function prototypeGroup(key: string, value: unknown): object {
  class Holder {
    get [key](): unknown {
      return value
    }
  }
  return new Holder()
}

/** The value `key` resolves to inside the `sub` sub-group of `workspaces`. */
function resolvedFrom(sub: string, group: object, key: string): unknown {
  const options = untyped<BymaxAuthModuleOptions>({ workspaces: { [sub]: group } })
  const workspaces: unknown = Reflect.get(dropUnset(options), 'workspaces')
  return Reflect.get(Object(Reflect.get(Object(workspaces), sub)), key)
}

describe('workspace sub-groups given as class instances', () => {
  it.each(PERMISSION_KEYS)('should read the permissions key %s through the prototype', (key) => {
    const group = prototypeGroup(key, ['owner'])

    expect(Object.keys(group)).toEqual([])
    expect(resolvedFrom('permissions', group, key)).toEqual(['owner'])
  })

  it.each(ROLE_KEYS)('should read the roles key %s through the prototype', (key) => {
    const group = prototypeGroup(key, 'owner')

    expect(Object.keys(group)).toEqual([])
    expect(resolvedFrom('roles', group, key)).toBe('owner')
  })

  it.each(['max', 'windowSeconds'])(
    'should read the accessDeniedEvents key %s through the prototype',
    (key) => {
      expect(resolvedFrom('accessDeniedEvents', prototypeGroup(key, 5), key)).toBe(5)
    }
  )
})

describe('dropUnsetKeys', () => {
  it.each([
    ['undefined', undefined, false],
    ['null', null, false],
    ['0', 0, true],
    ["''", '', true],
    ['false', false, true]
  ])('should treat %s as %s', (_name, held, kept) => {
    const input = { held, other: 'x' }

    const copy = dropUnsetKeys(input)

    expect(Object.hasOwn(copy, 'held')).toBe(kept)
    expect(Reflect.get(copy, 'other')).toBe('x')
  })

  it('should leave its input unchanged and return a copy', () => {
    const input = { gone: undefined, nil: null, zero: 0 }

    const copy = dropUnsetKeys(input)

    expect(copy).not.toBe(input)
    expect(Object.keys(input)).toEqual(['gone', 'nil', 'zero'])
    expect(Object.keys(copy)).toEqual(['zero'])
  })

  it('should drop every unset key, not only the first', () => {
    const copy = dropUnsetKeys({ a: undefined, b: null, c: undefined, d: null, e: 1 })

    expect(Object.keys(copy)).toEqual(['e'])
  })
})
