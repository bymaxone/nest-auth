/**
 * @fileoverview The `openapi` group of the module options: its default, the value a host sets, and
 * the shapes and values refused at startup.
 *
 * @layer Test
 */

import { resolveOptions } from './resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const SECRET = 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr'

/** The smallest valid options, with `openapi` set to the given value when one is given. */
function optionsWith(openapi?: unknown): BymaxAuthModuleOptions {
  const given: Partial<Record<keyof BymaxAuthModuleOptions, unknown>> = {
    jwt: { secret: SECRET },
    rateLimit: { clientIpSource: 'peer' },
    roles: { hierarchy: { MEMBER: [] } },
    ...(openapi === undefined ? {} : { openapi })
  }
  return given as BymaxAuthModuleOptions
}

describe('openapi option', () => {
  // Scenario: no `openapi` group, an empty one, and one whose `errorBodies` is `null` or an own key
  // holding `undefined`. Expected: `'nested'`. Why: the fragment declares the body this library's
  // filter writes unless the host chose otherwise, and an unset key means the default everywhere in
  // these options.
  it.each([undefined, {}, { errorBodies: null }, { errorBodies: undefined }])(
    'resolves %p to nested',
    (openapi) => {
      expect(resolveOptions(optionsWith(openapi)).openapi).toEqual({ errorBodies: 'nested' })
    }
  )

  // Scenario: each documented value. Expected: it is kept. Why: the fragment reads only the
  // resolved value.
  it.each(['nested', 'none'] as const)('keeps errorBodies %s', (errorBodies) => {
    expect(resolveOptions(optionsWith({ errorBodies })).openapi.errorBodies).toBe(errorBodies)
  })

  // Scenario: the group written as something that is not a group of settings. Expected: refused at
  // startup, naming the group. Why: a non-object would be read as unset and silently declare the
  // nested body for a host that meant to change it.
  it.each([
    ['a string', 'none'],
    ['an array', ['none']],
    ['7', 7]
  ])('refuses openapi written as %s', (received, value) => {
    expect(() => resolveOptions(optionsWith(value))).toThrow(
      `openapi must be an object (received ${received})`
    )
  })

  // Scenario: a value outside the documented set, including near misses such as a different
  // case and an unlisted word. Expected: refused at startup, listing both documented values.
  // Why: a typo would fall through to the default and declare a body the host turned off.
  it.each(['envelope', 'None', false])('refuses errorBodies %p', (errorBodies) => {
    expect(() => resolveOptions(optionsWith({ errorBodies }))).toThrow(
      "openapi.errorBodies must be one of 'nested', 'none'"
    )
  })
})
