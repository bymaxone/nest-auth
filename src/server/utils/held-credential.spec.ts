/**
 * @fileoverview The check a password login runs on the record it reloaded after the password was proved.
 *
 * @layer Test
 */

import { heldCredential } from './held-credential'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthUser } from '../interfaces/user-repository.interface'

const PROVED = { id: 'u1', tenantId: 't1', passwordHash: 'old' } as AuthUser & {
  passwordHash: string
}

/** The code a refused call rejects with. */
async function codeOf(run: Promise<unknown>): Promise<unknown> {
  try {
    await run
  } catch (error: unknown) {
    if (!(error instanceof AuthException)) throw error
    return (error.getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('heldCredential', () => {
  // Scenario: the record still holds the hash that was proved. Expected: it is returned and the
  // password is not compared again. Why: the KDF is the expensive part of a sign-in.
  it('returns the reloaded record without comparing when the hash is the one proved', async () => {
    const compare = jest.fn()
    const account: AuthUser = { ...PROVED, status: 'fresh' }

    await expect(heldCredential({ compare }, account, PROVED, 'pw')).resolves.toMatchObject({
      status: 'fresh',
      passwordHash: 'old'
    })

    expect(compare).not.toHaveBeenCalled()
  })

  // Scenario: a rehash replaced the hash. Expected: the password is compared against the new one
  // and the record carries it. Why: a rehash leaves the password as it was.
  it('compares against the new hash when it differs, and keeps it', async () => {
    const compare = jest.fn().mockResolvedValue(true)
    const account = { ...PROVED, passwordHash: 'new' } as AuthUser

    await expect(heldCredential({ compare }, account, PROVED, 'pw')).resolves.toMatchObject({
      passwordHash: 'new'
    })

    expect(compare).toHaveBeenCalledWith('pw', 'new')
  })

  // Scenario: a reset replaced the hash, so the password no longer matches. Expected: refused as
  // a wrong password.
  it('refuses a hash the password does not match', async () => {
    const compare = jest.fn().mockResolvedValue(false)
    const account = { ...PROVED, passwordHash: 'new' } as AuthUser

    await expect(codeOf(heldCredential({ compare }, account, PROVED, 'pw'))).resolves.toBe(
      AUTH_ERROR_CODES.INVALID_CREDENTIALS
    )
  })

  // Scenario: the record is gone, has no password, or belongs to another tenant. Expected: refused
  // as a wrong password, and nothing is compared.
  it.each([
    ['gone', null],
    ['without a hash', { ...PROVED, passwordHash: null }],
    ['of another tenant', { ...PROVED, tenantId: 't2' }]
  ])('refuses a record that is %s, comparing nothing', async (_name, account) => {
    const compare = jest.fn()

    await expect(
      codeOf(heldCredential({ compare }, account as AuthUser | null, PROVED, 'pw'))
    ).resolves.toBe(AUTH_ERROR_CODES.INVALID_CREDENTIALS)

    expect(compare).not.toHaveBeenCalled()
  })
})
