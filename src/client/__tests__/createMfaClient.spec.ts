/**
 * Tests for the MFA management client: verb, URL and body of each call, 204 handling and errors.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import type { AuthFetch } from '../createAuthFetch'
import { createMfaClient } from '../createMfaClient'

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
  return { client: createMfaClient({ baseUrl: BASE, authFetch }), sent }
}

const json = (status: number, body: unknown) => (): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('createMfaClient', () => {
  it.each([
    [
      'setup',
      (c: ReturnType<typeof createMfaClient>, signal?: AbortSignal) =>
        c.setup({}, signal ? { signal } : undefined)
    ],
    [
      'regenerateRecoveryCodes',
      (c: ReturnType<typeof createMfaClient>, signal?: AbortSignal) =>
        c.regenerateRecoveryCodes('123456', signal ? { signal } : undefined)
    ]
  ])(
    'hands the signal of the caller to %s, and sends none when there is none',
    async (_name, call) => {
      const seen: (AbortSignal | null | undefined)[] = []
      const authFetch = jest.fn<ReturnType<AuthFetch>, Parameters<AuthFetch>>((_input, init) => {
        seen.push(init?.signal)
        return Promise.resolve(json(200, { recoveryCodes: [] })())
      })
      const client = createMfaClient({ baseUrl: BASE, authFetch })
      const controller = new AbortController()
      await call(client, controller.signal)
      await call(client)
      expect(seen[0]).toBe(controller.signal)
      expect(seen[1]).toBeNull()
    }
  )

  const setupResult = { secret: 'S', qrCodeUri: 'otpauth://x', recoveryCodes: ['a', 'b'] }

  it('starts enrollment with no body field when no password is given', async () => {
    const { client, sent } = build(json(200, setupResult))
    await expect(client.setup()).resolves.toEqual(setupResult)
    expect(sent).toEqual([{ url: `${BASE}/auth/mfa/setup`, method: 'POST', body: {} }])
  })

  it('sends the password of setup when given', async () => {
    const { client, sent } = build(json(200, setupResult))
    await client.setup({ password: 'pw' })
    expect(sent[0]?.body).toEqual({ password: 'pw' })
  })

  it('enables with a code and resolves void on 204', async () => {
    const { client, sent } = build()
    await expect(client.verifyEnable('123456')).resolves.toBeUndefined()
    expect(sent).toEqual([
      { url: `${BASE}/auth/mfa/verify-enable`, method: 'POST', body: { code: '123456' } }
    ])
  })

  it('disables with a code and resolves void on 204', async () => {
    const { client, sent } = build()
    await expect(client.disable('123456')).resolves.toBeUndefined()
    expect(sent).toEqual([
      { url: `${BASE}/auth/mfa/disable`, method: 'POST', body: { code: '123456' } }
    ])
  })

  it('regenerates the recovery codes', async () => {
    const { client, sent } = build(json(200, { recoveryCodes: ['x'] }))
    await expect(client.regenerateRecoveryCodes('123456')).resolves.toEqual({
      recoveryCodes: ['x']
    })
    expect(sent).toEqual([
      { url: `${BASE}/auth/mfa/recovery-codes`, method: 'POST', body: { code: '123456' } }
    ])
  })

  it('rejects with an AuthClientError on a refusal', async () => {
    const { client } = build(
      json(401, { error: { code: 'auth.mfa_invalid_code', message: 'bad' } })
    )
    const error = await client.verifyEnable('000000').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AuthClientError)
    expect(error).toMatchObject({ status: 401 })
  })
})
