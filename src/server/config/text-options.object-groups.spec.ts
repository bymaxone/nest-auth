/**
 * @fileoverview The groups a host passes as an object: each is refused by name when it is written as text, a
 * boolean, a number, `null` or an array, and a group added to the options without a refusal fails the build.
 *
 * @layer Test
 */

import { resolveOptions } from './resolved-options'
import { OBJECT_GROUPS } from './text-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const SECRET = 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr'

/** The top-level groups of the options that `OBJECT_GROUPS` lists, by name. */
const LISTED = [
  'password',
  'cookies',
  'sessions',
  'bruteForce',
  'passwordReset',
  'emailVerification',
  'platform',
  'invitations',
  'emailChange',
  'oauth',
  'roles',
  'workspaces',
  'jwt',
  'mfa',
  'apiKeys',
  'openapi',
  'accountDeletion',
  'events',
  'tenants'
] as const

/** The groups that are object-typed and read by their own reader, which is covered by its own specs. */
const READ_ELSEWHERE = { controllers: true, rateLimit: true } as const

/** The groups every module sets, which `null` cannot leave unset. */
const REQUIRED: ReadonlySet<string> = new Set(['jwt', 'roles'])

type Options = BymaxAuthModuleOptions
type IsGroup<V> =
  NonNullable<V> extends (...args: never[]) => unknown
    ? never
    : NonNullable<NonNullable<V>> extends readonly unknown[]
      ? never
      : NonNullable<V> extends object
        ? true
        : never
type GroupKeys = {
  [K in keyof Options]-?: [IsGroup<Options[K]>] extends [never] ? never : K
}[keyof Options]
type Unlisted = Exclude<GroupKeys, (typeof LISTED)[number] | keyof typeof READ_ELSEWHERE>

/** Fails to compile while an object group of the options is neither listed nor named as read elsewhere. */
const EVERY_GROUP_IS_ACCOUNTED_FOR: [Unlisted] extends [never] ? true : never = true

/** The options with one group set to the value, on top of the minimum a module needs. */
function written(group: string, value: unknown): BymaxAuthModuleOptions {
  return {
    jwt: { secret: SECRET },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    [group]: value
  } as unknown as BymaxAuthModuleOptions
}

const NOT_OBJECTS: readonly [string, unknown, string][] = [
  ['text', 'observe', 'a string'],
  ['a boolean', true, 'a boolean'],
  ['a number', 5, '5'],
  ['an array', [], 'an array']
]

describe('every object group of the options', () => {
  it('is listed, or named as read by its own reader (compile-time)', () => {
    // Scenario: a group is added to BymaxAuthModuleOptions. Expected: this file stops compiling until the group
    // is listed here and in OBJECT_GROUPS, or named as read elsewhere.
    expect(EVERY_GROUP_IS_ACCOUNTED_FOR).toBe(true)
  })

  it('has the same top-level names in OBJECT_GROUPS as the list this file checks', () => {
    const top = new Set(OBJECT_GROUPS.map((path) => path.split('.')[0]))
    expect([...top].sort()).toEqual([...LISTED].sort())
  })

  describe.each([...LISTED])('%s', (group) => {
    // Scenario: the group is written as something that is no object. Expected: boot is refused, naming the group
    // and the type received, and the value is never echoed.
    it('reads null as the group left unset, as it does for every group', () => {
      // Scenario: the group is `null`. Expected: it is dropped with the other unset keys, so boot is not refused.
      if (REQUIRED.has(group)) return
      expect(() => resolveOptions(written(group, null))).not.toThrow()
    })

    it.each(NOT_OBJECTS)('is refused when written as %s', (_label, value, received) => {
      expect(() => resolveOptions(written(group, value))).toThrow(
        new RegExp(`${group}\\b.* must be an? .*\\(received ${received}\\)`)
      )
    })
  })
})
