/**
 * Tests for the sessions client: verb, URL and body of each call, and that revoke sends exactly the
 * listed `sessionHash` in the path.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import type { AuthFetch } from '../createAuthFetch'
import { createSessionsClient } from '../createSessionsClient'

const BASE = 'https://api.example.test'

function build(reply: () => Response = () => new Response(null, { status: 204 })) {
  const sent: { url: string; method: string | undefined; body: unknown; hasBody: boolean }[] = []
  const authFetch = jest.fn<ReturnType<AuthFetch>, Parameters<AuthFetch>>((input, init) => {
    const raw = init?.body
    sent.push({
      url: String(input),
      method: init?.method,
      body: typeof raw === 'string' ? JSON.parse(raw) : undefined,
      hasBody: raw !== undefined
    })
    return Promise.resolve(reply())
  })
  return { client: createSessionsClient({ baseUrl: BASE, authFetch }), sent }
}

const json = (status: number, body: unknown) => (): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const HASH = 'ab12cd34'.repeat(8)

describe('createSessionsClient', () => {
  it('hands the signal of the caller to the request, and sends none when there is none', async () => {
    const seen: (AbortSignal | null | undefined)[] = []
    const authFetch = jest.fn<ReturnType<AuthFetch>, Parameters<AuthFetch>>((_input, init) => {
      seen.push(init?.signal)
      return Promise.resolve(json(200, [])())
    })
    const client = createSessionsClient({ baseUrl: BASE, authFetch })
    const controller = new AbortController()
    await client.list({ signal: controller.signal })
    await client.list()
    expect(seen[0]).toBe(controller.signal)
    expect(seen[1]).toBeNull()
  })

  it('lists the sessions with all seven wire fields', async () => {
    const list = [
      {
        id: HASH.slice(0, 8),
        sessionHash: HASH,
        device: 'Chrome on macOS',
        ip: '1.2.3.4',
        isCurrent: true,
        createdAt: 1,
        lastActivityAt: 2
      }
    ]
    const { client, sent } = build(json(200, list))
    await expect(client.list()).resolves.toEqual(list)
    expect(sent).toEqual([
      { url: `${BASE}/auth/sessions`, method: 'GET', body: undefined, hasBody: false }
    ])
  })

  it('revokes with exactly the listed sessionHash in the path', async () => {
    const { client, sent } = build()
    await expect(client.revoke(HASH)).resolves.toBeUndefined()
    expect(sent).toEqual([
      { url: `${BASE}/auth/sessions/${HASH}`, method: 'DELETE', body: undefined, hasBody: false }
    ])
  })

  it.each([
    ['the 8-character display id', HASH.slice(0, 8)],
    ['a path separator', 'a/b'],
    ['a dot segment', '..'],
    ['uppercase hex', HASH.toUpperCase()],
    ['one character too many', `${HASH}0`],
    ['one character too few', HASH.slice(1)],
    ['a trailing newline', `${HASH}\n`],
    ['an empty string', '']
  ])('refuses %s before any request is sent', async (_name, value) => {
    const { client, sent } = build()
    await expect(client.revoke(value)).rejects.toThrow(
      new TypeError('revoke takes the full 64-character sessionHash, not the display id.')
    )
    expect(sent).toEqual([])
  })

  it('revokes the others over POST, with no body field in cookie mode', async () => {
    const { client, sent } = build()
    await expect(client.revokeOthers()).resolves.toBeUndefined()
    expect(sent).toEqual([
      { url: `${BASE}/auth/sessions/revoke-all`, method: 'POST', body: {}, hasBody: true }
    ])
  })

  it('sends the refresh token of revokeOthers only when given', async () => {
    const { client, sent } = build()
    await client.revokeOthers('rt')
    expect(sent[0]?.body).toEqual({ refreshToken: 'rt' })
  })

  it('rejects with an AuthClientError on a refusal', async () => {
    const { client } = build(json(404, { code: 'auth.session_not_found', message: 'x' }))
    await expect(client.revoke(HASH)).rejects.toBeInstanceOf(AuthClientError)
  })
})
