/**
 * @fileoverview The one-time nonce of a native sign-in: minted under a key that holds only the hash of the nonce,
 * bound to a provider and a tenant, and spent in one round trip whether or not the binding matches.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

import { ID_TOKEN_NONCE_TTL_SECONDS, mintNonce, requireNonce, spendNonce } from './id-token-nonce'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

const store = { set: jest.fn(), getdel: jest.fn() }

/** The key a raw nonce is stored under. */
function keyOf(nonce: string): string {
  return `oin:${createHash('sha256').update(nonce).digest('hex')}`
}

/** The error code a call rejected or threw with. */
async function codeOf(run: () => unknown): Promise<string | undefined> {
  try {
    await run()
  } catch (error: unknown) {
    if (!(error instanceof AuthException)) throw error
    return (error.getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('one-time sign-in nonce', () => {
  beforeEach(() => {
    jest.resetAllMocks()
  })

  describe('mintNonce', () => {
    // Scenario: a mint for a binding. Expected: a 256-bit hex nonce, stored under the hash of the nonce with the
    // binding as value and the 10-minute lifetime; the raw nonce is in no argument of the write. Why: a Redis dump
    // must never yield a nonce a sign-in would accept.
    it('stores the binding under the hash of the nonce and never the nonce', async () => {
      store.set.mockResolvedValue(undefined)
      const nonce = await mintNonce(store, 'google:tenant-1')
      expect(nonce).toMatch(/^[0-9a-f]{64}$/)
      expect(ID_TOKEN_NONCE_TTL_SECONDS).toBe(600)
      expect(store.set).toHaveBeenCalledWith(keyOf(nonce), 'google:tenant-1', 600)
      expect(JSON.stringify(store.set.mock.calls[0])).not.toContain(nonce)
    })

    // Scenario: sixteen mints. Expected: sixteen different nonces.
    it('mints a different nonce every time', async () => {
      store.set.mockResolvedValue(undefined)
      const seen = new Set<string>()
      for (let i = 0; i < 16; i++) seen.add(await mintNonce(store, 'apple:t'))
      expect(seen.size).toBe(16)
    })

    // Scenario: the write fails. Expected: no nonce is returned.
    it('never answers with a nonce it could not store', async () => {
      store.set.mockRejectedValue(new Error('ECONNRESET'))
      await expect(mintNonce(store, 'google:t')).rejects.toBeDefined()
    })
  })

  describe('spendNonce', () => {
    // Scenario: a live nonce presented with the binding it was minted for. Expected: accepted, read through the
    // consuming command on the hashed key. Why: a read followed by a delete would let two sign-ins both win.
    it('accepts a nonce issued for the same binding', async () => {
      store.getdel.mockResolvedValue('google:tenant-1')
      await expect(spendNonce(store, 'raw', 'google:tenant-1')).resolves.toBeUndefined()
      expect(store.getdel).toHaveBeenCalledWith(keyOf('raw'))
    })

    // Scenario: a call with no nonce at all, as a direct caller can make. Expected: refused, and the read is the one
    // for the empty string, so an absent nonce is looked up like any other value and never spends a different key.
    it.each([[undefined], [null]])(
      'reads the key of the empty string for a nonce of %p',
      async (nonce) => {
        store.getdel.mockResolvedValue(null)
        await expect(codeOf(() => spendNonce(store, nonce, 'google:t'))).resolves.toBe(
          AUTH_ERROR_CODES.OAUTH_FAILED
        )
        expect(store.getdel).toHaveBeenCalledWith(keyOf(''))
      }
    )

    // Scenario: a nonce issued for another provider or tenant. Expected: refused, having been consumed by the same
    // command that read it. Why: a nonce presented for the wrong binding is spent, not retried.
    it.each([['apple:tenant-1'], ['google:tenant-2'], ['']])(
      'refuses a nonce issued for %p, having consumed it',
      async (stored) => {
        store.getdel.mockResolvedValue(stored)
        await expect(codeOf(() => spendNonce(store, 'raw', 'google:tenant-1'))).resolves.toBe(
          AUTH_ERROR_CODES.OAUTH_FAILED
        )
        expect(store.getdel).toHaveBeenCalledTimes(1)
      }
    )

    // Scenario: an absent, expired or already used nonce. Expected: refused.
    it('refuses a nonce nobody issued, or one already used', async () => {
      store.getdel.mockResolvedValue(null)
      await expect(codeOf(() => spendNonce(store, 'gone', 'google:tenant-1'))).resolves.toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
    })

    // Scenario: no nonce at all. Expected: refused, looked up under the hash of the empty string, which nothing
    // stores.
    it.each([[undefined], [null]])('refuses a missing nonce %p', async (nonce) => {
      store.getdel.mockResolvedValue(null)
      await expect(codeOf(() => spendNonce(store, nonce, 'google:t'))).resolves.toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
    })

    // Scenario: Redis fails. Expected: the failure propagates. Why: an outage is never an acceptance, and never a
    // reason to fall back to a client-chosen nonce.
    it('lets a Redis failure propagate', async () => {
      store.getdel.mockRejectedValue(new Error('ECONNRESET'))
      await expect(spendNonce(store, 'raw', 'google:tenant-1')).rejects.toThrow('ECONNRESET')
    })
  })

  describe('requireNonce', () => {
    // Scenario: absent nonce values and present ones. Expected: only absent ones are refused, with no lookup.
    it.each([[undefined], [null]])('refuses %p', (nonce) => {
      expect(() => requireNonce(nonce)).toThrow(AuthException)
    })

    it('lets any present nonce through, empty string included', () => {
      expect(() => requireNonce('x')).not.toThrow()
      expect(() => requireNonce('')).not.toThrow()
    })
  })
})
