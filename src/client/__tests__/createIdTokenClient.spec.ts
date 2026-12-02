/**
 * Tests for the native sign-in call of the typed client: the verb, the URL and the body it sends, the
 * result it returns, and the refusal it throws.
 *
 * A stub `authFetch` is injected, so what is asserted is what the client composes.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import type { AuthFetch } from '../createAuthFetch'
import { createIdTokenClient } from '../createIdTokenClient'

const BASE = 'https://api.example.test'

/** A client over a stub `authFetch` answering `reply`, and the requests it was asked to send. */
function build(reply: () => Response) {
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
  return { client: createIdTokenClient({ baseUrl: BASE, authFetch }), sent }
}

const json = (status: number, body: unknown) => (): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('the native sign-in call', () => {
  // Scenario: an Apple sign-in with every field. Expected: a POST to the provider's token route with exactly the
  // four request fields, and the session returned.
  it('posts the token to the provider route and returns the session', async () => {
    const session = { user: { id: 'u1' }, accessToken: 'at' }
    const { client, sent } = build(json(200, session))
    const input = { idToken: 'a.b.c', nonce: 'raw', name: 'Person', tenantId: 't1' }

    await expect(client.signInWithIdToken('apple', input)).resolves.toEqual(session)

    expect(sent).toEqual([{ url: `${BASE}/auth/oauth/apple/token`, method: 'POST', body: input }])
  })

  // Scenario: a caller object carrying extra keys, and only the token. Expected: only the request fields are sent;
  // unset ones are left out.
  it('sends only the fields of the request', async () => {
    const { client, sent } = build(json(200, { mfaRequired: true, mfaTempToken: 't' }))
    const input = { idToken: 'a.b.c', password: 'never-sent' }

    await expect(client.signInWithIdToken('google', input)).resolves.toEqual({
      mfaRequired: true,
      mfaTempToken: 't'
    })

    expect(sent[0]).toEqual({
      url: `${BASE}/auth/oauth/google/token`,
      method: 'POST',
      body: { idToken: 'a.b.c' }
    })
  })

  // Scenario: the server refuses the token. Expected: an AuthClientError with the status and the code.
  it('throws the refusal as an AuthClientError', async () => {
    const refusal = { error: { code: 'auth.oauth_failed', message: 'OAuth failed', details: null } }
    const { client } = build(json(401, refusal))

    const error: unknown = await client
      .signInWithIdToken('google', { idToken: 'a.b.c' })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AuthClientError)
    expect((error as AuthClientError).status).toBe(401)
    expect((error as AuthClientError).code).toBe('auth.oauth_failed')
  })

  // Scenario: asking for a nonce, with and without a tenant. Expected: a POST to the provider's nonce route carrying
  // only the tenant, and the nonce and its lifetime returned as sent.
  it('asks the provider route for a nonce', async () => {
    const issued = { nonce: 'n'.repeat(64), expiresIn: 600 }
    const { client, sent } = build(json(200, issued))

    await expect(client.getNonce('apple', 't1')).resolves.toEqual(issued)
    await expect(client.getNonce('google')).resolves.toEqual(issued)

    expect(sent).toEqual([
      { url: `${BASE}/auth/oauth/apple/nonce`, method: 'POST', body: { tenantId: 't1' } },
      { url: `${BASE}/auth/oauth/google/nonce`, method: 'POST', body: {} }
    ])
  })

  // Scenario: the server refuses the provider. Expected: an AuthClientError with the status and the code.
  it('throws the refusal of a nonce as an AuthClientError', async () => {
    const refusal = { error: { code: 'auth.oauth_failed', message: 'OAuth failed', details: null } }
    const { client } = build(json(401, refusal))

    const error: unknown = await client.getNonce('google').catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AuthClientError)
    expect((error as AuthClientError).code).toBe('auth.oauth_failed')
  })
})
