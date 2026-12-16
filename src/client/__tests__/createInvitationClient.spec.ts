/**
 * Tests for the invitation client: verb, URL and body of each call, 204 and 201 handling, errors.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import type { AuthFetch } from '../createAuthFetch'
import { createInvitationClient } from '../createInvitationClient'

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
  return { client: createInvitationClient({ baseUrl: BASE, authFetch }), sent }
}

const json = (status: number, body: unknown) => (): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('createInvitationClient', () => {
  it('invites with the address and the role, and adds no field the caller did not pass', async () => {
    const { client, sent } = build()
    await expect(
      client.invite({ email: 'a@example.test', role: 'member' })
    ).resolves.toBeUndefined()
    await client.invite({ email: 'b@example.test', role: 'admin', tenantName: 'Acme' })
    expect(sent.map((s) => [s.url, s.method, s.body])).toEqual([
      [`${BASE}/auth/invitations`, 'POST', { email: 'a@example.test', role: 'member' }],
      [
        `${BASE}/auth/invitations`,
        'POST',
        { email: 'b@example.test', role: 'admin', tenantName: 'Acme' }
      ]
    ])
  })

  it('revokes by address', async () => {
    const { client, sent } = build()
    await expect(client.revoke({ email: 'a@example.test' })).resolves.toBeUndefined()
    expect(sent).toEqual([
      { url: `${BASE}/auth/invitations/revoke`, method: 'POST', body: { email: 'a@example.test' } }
    ])
  })

  it('accepts with the token, the name and the password, and returns the session', async () => {
    const session = { user: { id: 'u1' } }
    const { client, sent } = build(json(201, session))
    const input = { token: 'a'.repeat(64), name: 'Ana', password: 'correct horse' }
    await expect(client.accept(input)).resolves.toEqual(session)
    expect(sent).toEqual([{ url: `${BASE}/auth/invitations/accept`, method: 'POST', body: input }])
  })

  it('rejects with an AuthClientError on a refusal', async () => {
    const { client } = build(
      json(400, { error: { code: 'auth.invalid_invitation_token', message: 'no' } })
    )
    const error = await client
      .accept({ token: 'x', name: 'Ana', password: 'correct horse' })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AuthClientError)
    expect(error).toMatchObject({ status: 400 })
  })

  it('rejects an empty answer to accept, which must carry a session', async () => {
    const { client } = build(() => new Response(null, { status: 201 }))
    await expect(
      client.accept({ token: 'x', name: 'Ana', password: 'correct horse' })
    ).rejects.toBeInstanceOf(AuthClientError)
  })
})
