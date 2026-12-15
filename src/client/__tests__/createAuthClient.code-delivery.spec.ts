/**
 * What the client does with a code delivery the server answered with a wrong shape: a countdown
 * must never start from a value that is not a number, so each call that returns a delivery throws
 * a 502 `AuthClientError` instead.
 */

import { createAuthClient } from '../createAuthClient'
import type { AuthFetch } from '../createAuthFetch'

/** A fetch wrapper that answers every request with the given JSON body and status. */
function answering(status: number, body: unknown): AuthFetch {
  return async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' }
    })
}

describe('createAuthClient — a code delivery the server answered with a wrong shape', () => {
  const good = { expiresInSeconds: 600, resendAvailableInSeconds: 60 }
  const shapes: ReadonlyArray<readonly [string, unknown]> = [
    ['no fields', {}],
    ['no resend cooldown', { expiresInSeconds: 600 }],
    ['no lifetime', { resendAvailableInSeconds: 60 }],
    ['a string lifetime', { ...good, expiresInSeconds: '600' }],
    ['a null cooldown', { ...good, resendAvailableInSeconds: null }],
    ['a negative lifetime', { ...good, expiresInSeconds: -1 }],
    ['a negative cooldown', { ...good, resendAvailableInSeconds: -1 }],
    ['a JSON null', null],
    ['an array', [600, 60]],
    ['a string', 'sent'],
    ['a number', 600]
  ]
  const calls = [
    ['forgotPassword', (c: ReturnType<typeof createAuthClient>) => c.forgotPassword('a@b.c', 't1')],
    ['resendResetOtp', (c: ReturnType<typeof createAuthClient>) => c.resendResetOtp('a@b.c', 't1')],
    [
      'resendVerification',
      (c: ReturnType<typeof createAuthClient>) => c.resendVerification('a@b.c', 't1')
    ],
    [
      'register (emailVerification)',
      (c: ReturnType<typeof createAuthClient>) =>
        c.register({ email: 'a@b.c', password: '__test_only_pw_long__', name: 'A', tenantId: 't1' })
    ]
  ] as const

  describe.each(calls)('%s', (name, call) => {
    it.each(shapes)('rejects %s with a 502 that names both numbers', async (_shape, delivery) => {
      const isRegister = name.startsWith('register')
      const body = isRegister
        ? { user: {}, accessToken: '', emailVerification: delivery }
        : delivery
      const authFetch = answering(isRegister ? 201 : 200, body)
      const client = createAuthClient({ baseUrl: 'https://api.example.com', authFetch })

      await expect(call(client)).rejects.toMatchObject({
        name: 'AuthClientError',
        status: 502,
        message: expect.stringMatching(
          /not a code delivery.*expiresInSeconds.*resendAvailableInSeconds.*finite numbers of at least zero/s
        )
      })
    })

    it('accepts zero for both numbers', async () => {
      const zero = { expiresInSeconds: 0, resendAvailableInSeconds: 0 }
      const isRegister = name.startsWith('register')
      const body = isRegister ? { user: {}, accessToken: '', emailVerification: zero } : zero
      const authFetch = answering(isRegister ? 201 : 200, body)
      const client = createAuthClient({ baseUrl: 'https://api.example.com', authFetch })

      await expect(call(client)).resolves.toBeDefined()
    })
  })

  it('accepts a registration with no emailVerification', async () => {
    const authFetch = answering(201, { user: {}, accessToken: '' })
    const client = createAuthClient({ baseUrl: 'https://api.example.com', authFetch })

    await expect(
      client.register({ email: 'a@b.c', password: '__test_only_pw_long__', name: 'A' })
    ).resolves.toStrictEqual({ user: {}, accessToken: '' })
  })
})
