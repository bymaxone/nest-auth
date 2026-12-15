/**
 * Tests for the dashboard calls added to the typed client: verb, URL and body of each, and that an
 * absent optional is an absent key.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { createAuthClient } from '../createAuthClient'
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
  return { client: createAuthClient({ baseUrl: BASE, authFetch }), sent }
}

const json = (status: number, body: unknown) => (): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('dashboard calls of the typed client', () => {
  it('verifies an email and resolves void on 204, adding no tenant', async () => {
    const { client, sent } = build()
    await expect(client.verifyEmail({ email: 'a@b.test', otp: '123456' })).resolves.toBeUndefined()
    expect(sent).toEqual([
      {
        url: `${BASE}/auth/verify-email`,
        method: 'POST',
        body: { email: 'a@b.test', otp: '123456' }
      }
    ])
  })

  it('sends the tenant of verifyEmail when given', async () => {
    const { client, sent } = build()
    await client.verifyEmail({ email: 'a@b.test', otp: '123456', tenantId: 't1' })
    expect(sent[0]?.body).toEqual({ email: 'a@b.test', otp: '123456', tenantId: 't1' })
  })

  it('changes the password without a refresh token unless one is given', async () => {
    const { client, sent } = build()
    await expect(
      client.changePassword({ currentPassword: 'old-password', newPassword: 'new-password' })
    ).resolves.toBeUndefined()
    await client.changePassword({
      currentPassword: 'old-password',
      newPassword: 'new-password',
      refreshToken: 'rt'
    })
    expect(sent.map((s) => [s.url, s.method])).toEqual([
      [`${BASE}/auth/password/change`, 'POST'],
      [`${BASE}/auth/password/change`, 'POST']
    ])
    expect(sent[0]?.body).toEqual({ currentPassword: 'old-password', newPassword: 'new-password' })
    expect(sent[1]?.body).toEqual({
      currentPassword: 'old-password',
      newPassword: 'new-password',
      refreshToken: 'rt'
    })
  })

  it('verifies a reset code and returns the proof', async () => {
    const { client, sent } = build(json(200, { verifiedToken: 'vt' }))
    await expect(client.verifyResetOtp({ email: 'a@b.test', otp: '1234' })).resolves.toEqual({
      verifiedToken: 'vt'
    })
    expect(sent).toEqual([
      {
        url: `${BASE}/auth/password/verify-otp`,
        method: 'POST',
        body: { email: 'a@b.test', otp: '1234' }
      }
    ])
  })

  it('mints a WebSocket ticket', async () => {
    const { client, sent } = build(json(200, { ticket: 't', expiresIn: 30 }))
    await expect(client.getWsTicket()).resolves.toEqual({ ticket: 't', expiresIn: 30 })
    expect(sent).toEqual([{ url: `${BASE}/auth/ws-ticket`, method: 'POST', body: {} }])
  })

  it('surfaces a 403 auth.mfa_required as an AuthClientError', async () => {
    const { client } = build(
      json(403, { error: { code: 'auth.mfa_required', message: 'MFA required' } })
    )
    const error = await client.getWsTicket().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AuthClientError)
    expect(error).toMatchObject({ status: 403, code: 'auth.mfa_required' })
  })

  it('surfaces a 403 auth.email_not_verified as an AuthClientError', async () => {
    const { client } = build(
      json(403, { error: { code: 'auth.email_not_verified', message: 'x' } })
    )
    const error = await client
      .changePassword({ currentPassword: 'aaaaaaaa', newPassword: 'bbbbbbbb' })
      .catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 403, code: 'auth.email_not_verified' })
  })

  describe('oauthUrl', () => {
    it('builds the entry URL with no request and no query by default', () => {
      const { client, sent } = build()
      expect(client.oauthUrl('google')).toBe(`${BASE}/auth/oauth/google`)
      expect(sent).toEqual([])
    })

    it('adds only the parameters passed, encoded', () => {
      const { client } = build()
      const hash = 'a'.repeat(64)
      expect(client.oauthUrl('google', { tenantId: 't 1' })).toBe(
        `${BASE}/auth/oauth/google?tenantId=t+1`
      )
      expect(client.oauthUrl('google', { workspaceInvitation: hash })).toBe(
        `${BASE}/auth/oauth/google?workspaceInvitation=${hash}`
      )
      expect(client.oauthUrl('google', { tenantId: 't', workspaceInvitation: hash })).toBe(
        `${BASE}/auth/oauth/google?tenantId=t&workspaceInvitation=${hash}`
      )
    })

    it('keeps the provider to one path segment', () => {
      const { client } = build()
      expect(client.oauthUrl('a/b')).toBe(`${BASE}/auth/oauth/a%2Fb`)
      expect(() => client.oauthUrl('..')).toThrow(TypeError)
      expect(() => client.oauthUrl('')).toThrow(TypeError)
    })
  })
})
