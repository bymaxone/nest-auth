/**
 * Tests for the account client: verb, URL and body of each call, 204 handling and errors.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { createAccountClient } from '../createAccountClient'
import type { AuthFetch } from '../createAuthFetch'

const BASE = 'https://api.example.test'

function build(reply: () => Response = () => new Response(null, { status: 204 })) {
  const sent: { url: string; method: string | undefined; body: unknown }[] = []
  const authFetch = jest.fn<ReturnType<AuthFetch>, Parameters<AuthFetch>>((input, init) => {
    const raw = init?.body
    sent.push({
      url: String(input),
      method: init?.method,
      body: typeof raw === 'string' ? JSON.parse(raw) : undefined
    })
    return Promise.resolve(reply())
  })
  return { client: createAccountClient({ baseUrl: BASE, authFetch }), sent }
}

describe('createAccountClient', () => {
  it('requests an address change with the new address and the password', async () => {
    const { client, sent } = build()
    await expect(
      client.requestEmailChange({ newEmail: 'new@example.test', currentPassword: 'pw' })
    ).resolves.toBeUndefined()
    expect(sent).toEqual([
      {
        url: `${BASE}/auth/email/change`,
        method: 'POST',
        body: { newEmail: 'new@example.test', currentPassword: 'pw' }
      }
    ])
  })

  it('confirms an address change with the token', async () => {
    const { client, sent } = build()
    await expect(client.confirmEmailChange({ token: 'a'.repeat(64) })).resolves.toBeUndefined()
    expect(sent).toEqual([
      {
        url: `${BASE}/auth/email/change/confirm`,
        method: 'POST',
        body: { token: 'a'.repeat(64) }
      }
    ])
  })

  it('deletes the account with the password, and sends an empty body when there is none', async () => {
    const { client, sent } = build()
    await client.deleteAccount({ password: 'pw' })
    await client.deleteAccount()
    expect(sent.map((s) => [s.url, s.method, s.body])).toEqual([
      [`${BASE}/auth/account/delete`, 'POST', { password: 'pw' }],
      [`${BASE}/auth/account/delete`, 'POST', {}]
    ])
  })

  it('rejects with an AuthClientError on a refusal', async () => {
    const { client } = build(
      () =>
        new Response(
          JSON.stringify({ error: { code: 'auth.invalid_credentials', message: 'no' } }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' }
          }
        )
    )
    const error = await client.deleteAccount({ password: 'x' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AuthClientError)
    expect(error).toMatchObject({ status: 401 })
  })
})
