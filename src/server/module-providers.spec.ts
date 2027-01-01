/**
 * @fileoverview Which ports the module exports, derived from the providers the host supplied.
 *
 * @layer Test
 */

import type { Provider } from '@nestjs/common'

import {
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY
} from './bymax-auth.constants'
import { userPortExports } from './module-providers'
import { ADMIN_CAPABILITY_TOKENS } from './utils/admin-capabilities'

const OPTIONAL = [
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_EVENT_REPOSITORY
] as const

const supplied = (token: symbol): Provider => ({ provide: token, useValue: {} })

describe('userPortExports', () => {
  it('always exports the user repository and the admin capability tokens', () => {
    expect(userPortExports([])).toEqual([BYMAX_AUTH_USER_REPOSITORY, ...ADMIN_CAPABILITY_TOKENS])
  })

  it.each(OPTIONAL)('exports %s only when the host supplied it', (token) => {
    expect(userPortExports([supplied(token)])).toEqual([
      BYMAX_AUTH_USER_REPOSITORY,
      ...ADMIN_CAPABILITY_TOKENS,
      token
    ])
  })

  it('exports every optional port a host supplied, in a fixed order', () => {
    const providers = [...OPTIONAL].reverse().map(supplied)

    expect(userPortExports(providers)).toEqual([
      BYMAX_AUTH_USER_REPOSITORY,
      ...ADMIN_CAPABILITY_TOKENS,
      ...OPTIONAL
    ])
  })

  it('does not take a class provider for a supplied port', () => {
    class Shorthand {}

    expect(userPortExports([Shorthand])).toEqual([
      BYMAX_AUTH_USER_REPOSITORY,
      ...ADMIN_CAPABILITY_TOKENS
    ])
  })
})
