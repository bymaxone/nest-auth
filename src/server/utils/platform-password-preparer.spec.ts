/**
 * @fileoverview The platform password preparer: it applies the policy, then hashes, and exposes nothing else.
 *
 * Layer: unit.
 * Goal: the order of policy and hash, and that a refusal neither hashes nor carries the plaintext.
 * Mocks: a password service double that records its calls.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { preparerOf } from './platform-password-preparer'

const PLAIN = 'correct horse battery staple 9!'

describe('preparerOf', () => {
  /** The policy runs first, then the hash, and the hash is what comes back. */
  it('asks the policy, then hashes, and returns the hash', async () => {
    const calls: string[] = []
    const preparer = preparerOf({
      assertAcceptable: (plain: string, field: string) => {
        calls.push(`policy:${field}:${plain}`)
        return Promise.resolve()
      },
      hash: (plain: string) => {
        calls.push(`hash:${plain}`)
        return Promise.resolve('$hash')
      }
    })
    await expect(preparer.prepare(PLAIN, 'password')).resolves.toBe('$hash')
    expect(calls).toEqual([`policy:password:${PLAIN}`, `hash:${PLAIN}`])
  })

  /** A refused password is never hashed, and the refusal reaches the caller as it was thrown. */
  it('does not hash a password the policy refuses', async () => {
    const refusal = new AuthException(AUTH_ERROR_CODES.PASSWORD_COMPROMISED)
    const hash = jest.fn()
    const preparer = preparerOf({
      assertAcceptable: () => Promise.reject(refusal),
      hash
    })
    await expect(preparer.prepare(PLAIN, 'password')).rejects.toBe(refusal)
    expect(hash).not.toHaveBeenCalled()
    expect(JSON.stringify(refusal.getResponse())).not.toContain(PLAIN)
  })

  /** The door offers one method: a host holding it cannot compare or rehash. */
  it('exposes only prepare', () => {
    const preparer = preparerOf({
      assertAcceptable: () => Promise.resolve(),
      hash: () => Promise.resolve('h')
    })
    expect(Object.keys(preparer)).toEqual(['prepare'])
  })
})
