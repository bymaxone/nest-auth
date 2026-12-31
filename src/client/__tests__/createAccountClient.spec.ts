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

  it('requests an address change with no password for an account that has none', async () => {
    const { client, sent } = build()
    await client.requestEmailChange({ newEmail: 'new@example.test' })
    expect(sent[0]?.body).toEqual({ newEmail: 'new@example.test' })
  })

  it('creates a password with the new password and the refresh token when one is given', async () => {
    const { client, sent } = build()
    await expect(
      client.setPassword({ newPassword: 'gliding-walnut-forecast', refreshToken: 'refresh-1' })
    ).resolves.toBeUndefined()
    expect(sent).toEqual([
      {
        url: `${BASE}/auth/password/set`,
        method: 'POST',
        body: { newPassword: 'gliding-walnut-forecast', refreshToken: 'refresh-1' }
      }
    ])
  })

  it('sends no refresh token key when none is given', async () => {
    const { client, sent } = build()
    await client.setPassword({ newPassword: 'gliding-walnut-forecast' })
    expect(sent[0]?.body).toEqual({ newPassword: 'gliding-walnut-forecast' })
  })

  it('rejects with the server error when the account already has a password', async () => {
    const { client } = build(
      () =>
        new Response(
          JSON.stringify({ error: { code: 'auth.password_already_set', message: 'set' } }),
          { status: 409, headers: { 'content-type': 'application/json' } }
        )
    )
    await expect(
      client.setPassword({ newPassword: 'gliding-walnut-forecast' })
    ).rejects.toMatchObject({
      status: 409,
      code: 'auth.password_already_set'
    })
  })

  it('keeps the original 401, and the session, when the refresh behind it is unavailable', async () => {
    const original = globalThis.fetch
    const calls: string[] = []
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response(null, { status: String(input).includes('refresh') ? 503 : 401 })
    })
    const onSessionExpired = jest.fn()
    try {
      const client = createAccountClient({ baseUrl: BASE, onSessionExpired })

      await expect(
        client.setPassword({ newPassword: 'gliding-walnut-forecast' })
      ).rejects.toMatchObject({ status: 401 })
      expect(calls[0]).toBe(`${BASE}/auth/password/set`)
      expect(calls.some((url) => url.includes('refresh'))).toBe(true)
      expect(onSessionExpired).not.toHaveBeenCalled()
    } finally {
      globalThis.fetch = original
    }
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

  it('reads the pending address change with a GET and unwraps it', async () => {
    const pending = {
      newEmail: 'new@example.test',
      requestedAt: '2026-12-17T10:00:00.000Z',
      expiresAt: '2026-12-17T11:00:00.000Z',
      resendAvailableAt: null
    }
    const { client, sent } = build(() => Response.json({ pending }))
    await expect(client.getPendingEmailChange()).resolves.toEqual(pending)
    expect(sent).toEqual([{ url: `${BASE}/auth/email/change`, method: 'GET', body: undefined }])
  })

  it('answers null when no change is pending', async () => {
    const { client } = build(() => Response.json({ pending: null }))
    await expect(client.getPendingEmailChange()).resolves.toBeNull()
  })

  it('passes the signal of the pending read on, and sends none when there is not one', async () => {
    const controller = new AbortController()
    const authFetch = jest.fn<ReturnType<AuthFetch>, Parameters<AuthFetch>>(() =>
      Promise.resolve(Response.json({ pending: null }))
    )
    const client = createAccountClient({ baseUrl: BASE, authFetch })
    await client.getPendingEmailChange({ signal: controller.signal })
    await client.getPendingEmailChange()
    expect(authFetch.mock.calls.map(([, init]) => init?.signal)).toEqual([controller.signal, null])
  })

  it('rejects the pending read when its signal aborts', async () => {
    const controller = new AbortController()
    const authFetch = jest.fn<ReturnType<AuthFetch>, Parameters<AuthFetch>>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    const client = createAccountClient({ baseUrl: BASE, authFetch })
    const read = client.getPendingEmailChange({ signal: controller.signal })
    controller.abort()
    await expect(read).rejects.toThrow('aborted')
  })

  it('rejects the pending read with an AuthClientError on a refusal', async () => {
    const { client } = build(() => new Response('{}', { status: 401 }))
    await expect(client.getPendingEmailChange()).rejects.toBeInstanceOf(AuthClientError)
  })

  it('reads the deletion status with GET, no body, and the signal it was given', async () => {
    const status = {
      status: 'none',
      deleteAfter: null,
      graceDays: 0,
      blockingWorkspaces: [{ id: 'ws-1', name: 'Acme', status: 'active' }]
    }
    const controller = new AbortController()
    const authFetch = jest.fn<ReturnType<AuthFetch>, Parameters<AuthFetch>>(() =>
      Promise.resolve(Response.json(status))
    )
    const client = createAccountClient({ baseUrl: BASE, authFetch })
    await expect(client.getAccountDeletion({ signal: controller.signal })).resolves.toEqual(status)
    await client.getAccountDeletion()
    expect(
      authFetch.mock.calls.map(([url, init]) => [url, init?.method, init?.body, init?.signal])
    ).toEqual([
      [`${BASE}/auth/account/deletion`, 'GET', undefined, controller.signal],
      [`${BASE}/auth/account/deletion`, 'GET', undefined, null]
    ])
  })

  it('rejects the deletion status read with an AuthClientError on a refusal', async () => {
    const { client } = build(() => new Response('{}', { status: 403 }))
    await expect(client.getAccountDeletion()).rejects.toBeInstanceOf(AuthClientError)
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

  it('returns the due date when the deletion waits (202)', async () => {
    const { client } = build(() =>
      Response.json({ deleteAfter: '2030-01-08T00:00:00.000Z' }, { status: 202 })
    )
    await expect(client.deleteAccount({ password: 'pw' })).resolves.toEqual({
      deleteAfter: '2030-01-08T00:00:00.000Z'
    })
  })

  it('returns nothing when the deletion happened at once (204)', async () => {
    const { client } = build()
    await expect(client.deleteAccount({ password: 'pw' })).resolves.toBeUndefined()
  })

  it('withdraws a scheduled deletion with the proof, and no session', async () => {
    const { client, sent } = build()
    await expect(
      client.cancelAccountDeletion({ email: 'a@b.co', password: 'pw', mfaCode: '123456' })
    ).resolves.toBeUndefined()
    expect(sent).toEqual([
      {
        url: `${BASE}/auth/account/delete/cancel`,
        method: 'POST',
        body: { email: 'a@b.co', password: 'pw', mfaCode: '123456' }
      }
    ])
  })

  it('sends the named workspace resolutions with the deletion', async () => {
    const { client, sent } = build()
    await client.deleteAccount({
      password: 'pw',
      workspaces: [
        { workspaceId: 'w1', action: 'transfer', toUserId: 'u2' },
        { workspaceId: 'w2', action: 'delete' }
      ]
    })
    expect(sent.map((s) => s.body)).toEqual([
      {
        password: 'pw',
        workspaces: [
          { workspaceId: 'w1', action: 'transfer', toUserId: 'u2' },
          { workspaceId: 'w2', action: 'delete' }
        ]
      }
    ])
  })

  it('withdraws the pending change with DELETE and no body', async () => {
    const { client, sent } = build()
    await expect(client.cancelEmailChange()).resolves.toBeUndefined()
    expect(sent).toEqual([{ url: `${BASE}/auth/email/change`, method: 'DELETE', body: undefined }])
  })

  it('mails the pending change again with POST and returns the change as it now stands', async () => {
    const pending = {
      newEmail: 'new@example.test',
      requestedAt: '2026-12-17T10:00:00.000Z',
      expiresAt: '2026-12-17T11:00:00.000Z',
      resendAvailableAt: '2026-12-17T10:01:00.000Z'
    }
    const { client, sent } = build(
      () =>
        new Response(JSON.stringify({ pending }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
    )
    await expect(client.resendEmailChange()).resolves.toEqual({ pending })
    expect(sent).toEqual([
      { url: `${BASE}/auth/email/change/resend`, method: 'POST', body: undefined }
    ])
  })

  it('rejects a resend with the 429 status and the code', async () => {
    const { client } = build(
      () =>
        new Response(JSON.stringify({ error: { code: 'auth.rate_limited', message: 'wait' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '30' }
        })
    )
    const error = await client.resendEmailChange().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AuthClientError)
    expect(error).toMatchObject({ status: 429 })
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
