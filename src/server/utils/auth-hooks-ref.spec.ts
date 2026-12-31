/**
 * @fileoverview The hooks reference keeps nothing before the application has bootstrapped, keeps
 * the instance after, answers `null` for a token no provider binds, and refuses any other lookup
 * failure with one error that names `BYMAX_AUTH_HOOKS`.
 *
 * @layer Test
 */

import type { ModuleRef } from '@nestjs/core'

import { BYMAX_AUTH_HOOKS } from '../bymax-auth.constants'
import { AuthHooksRef } from './auth-hooks-ref'

/** Stands in for the error Nest raises for a token no provider binds. */
class UnknownElementException extends Error {}

function refOver(get: jest.Mock): AuthHooksRef {
  return new AuthHooksRef({ get } as unknown as ModuleRef)
}

describe('AuthHooksRef', () => {
  // Scenario: the hooks instance is replaced between two reads before bootstrap.
  // Expected: each read asks the container again, so the later instance is the one returned.
  it('asks the container on every read before bootstrap', () => {
    const first = { n: 1 }
    const second = { n: 2 }
    const get = jest.fn().mockReturnValueOnce(first).mockReturnValueOnce(second)
    const ref = refOver(get)

    expect(ref.get()).toBe(first)
    expect(ref.get()).toBe(second)
    expect(get).toHaveBeenCalledWith(BYMAX_AUTH_HOOKS, { strict: true })
  })

  // Scenario: the application bootstraps, then the container would answer differently.
  // Expected: the instance seen at bootstrap is kept and the container is not asked again.
  it('keeps the instance once the application has bootstrapped', () => {
    const first = { n: 1 }
    const get = jest.fn().mockReturnValueOnce(first).mockReturnValue({ n: 2 })
    const ref = refOver(get)

    ref.onApplicationBootstrap()

    expect(ref.get()).toBe(first)
    expect(ref.get()).toBe(first)
    expect(get).toHaveBeenCalledTimes(1)
  })

  // Scenario: no provider binds the token.
  // Expected: `get` answers null, `require` throws, and bootstrap does not.
  it('answers null for an unbound token and throws from require', () => {
    const ref = refOver(
      jest.fn().mockImplementation(() => {
        throw new UnknownElementException()
      })
    )

    expect(ref.get()).toBeNull()
    expect(() => ref.require()).toThrow(/BYMAX_AUTH_HOOKS has no provider/)
    expect(() => ref.onApplicationBootstrap()).not.toThrow()
  })

  // Scenario: the container refuses the lookup for any other reason.
  // Expected: one error naming BYMAX_AUTH_HOOKS, carrying the original as its cause.
  it('refuses any other lookup failure and keeps its cause', () => {
    const cause = new Error('scope')
    const ref = refOver(
      jest.fn().mockImplementation(() => {
        throw cause
      })
    )

    expect(() => ref.onApplicationBootstrap()).toThrow(/BYMAX_AUTH_HOOKS must be a singleton/)
    try {
      ref.get()
    } catch (error) {
      expect((error as Error).cause).toBe(cause)
    }
  })

  // Scenario: the container throws a value that is not an Error.
  // Expected: the same refusal.
  it('refuses a thrown value that is not an Error', () => {
    const ref = refOver(
      jest.fn().mockImplementation(() => {
        throw 'x'
      })
    )

    expect(() => ref.get()).toThrow(/BYMAX_AUTH_HOOKS must be a singleton/)
  })
})
