/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * Tests for `useMfa()` through the real `AuthProvider`: the four calls, the pending status, the
 * session ending after a change that makes the server end every session, and that no secret stays
 * in what the hook returns.
 */

import { act, renderHook } from '@testing-library/react'
import { type ReactNode } from 'react'

import type { MfaClient } from '@bymax-one/nest-auth/client'

import { AuthProvider } from '../AuthProvider'
import { useMfa } from '../useMfa'
import { useSession } from '../useSession'

import { useAuth } from '../useAuth'

import { createMockClient, MOCK_AUTH_RESULT, MOCK_USER, type MockAuthClient } from './_testHelpers'

const SETUP = {
  secret: 'SECRET-VALUE',
  qrCodeUri: 'otpauth://SECRET',
  recoveryCodes: ['rc-1', 'rc-2']
}

function mfaClient(): jest.Mocked<MfaClient> {
  return {
    setup: jest.fn().mockResolvedValue(SETUP),
    verifyEnable: jest.fn().mockResolvedValue(undefined),
    disable: jest.fn().mockResolvedValue(undefined),
    regenerateRecoveryCodes: jest.fn().mockResolvedValue({ recoveryCodes: ['new-1'] })
  }
}

function mount(client: MockAuthClient, mfa: MfaClient) {
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <AuthProvider client={client}>{children}</AuthProvider>
  )
  return renderHook(() => ({ mfa: useMfa(mfa), session: useSession() }), { wrapper })
}

async function signedIn(user = MOCK_USER) {
  const client = createMockClient()
  client.getMe.mockResolvedValue(user)
  const mfa = mfaClient()
  const hook = mount(client, mfa)
  await act(async () => {
    await Promise.resolve()
  })
  return { ...hook, mfa, client }
}

describe('useMfa', () => {
  it('throws outside an AuthProvider', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => renderHook(() => useMfa(mfaClient()))).toThrow(/within an <AuthProvider>/)
  })

  it('reads isEnabled from the signed-in user', async () => {
    const off = await signedIn()
    expect(off.result.current.mfa.isEnabled).toBe(false)
    const on = await signedIn({ ...MOCK_USER, mfaEnabled: true })
    expect(on.result.current.mfa.isEnabled).toBe(true)
  })

  it('returns the setup result to the caller and keeps none of it', async () => {
    const { result, mfa } = await signedIn()
    let got: unknown
    await act(async () => {
      got = await result.current.mfa.setup({ password: 'pw' })
    })
    expect(got).toEqual(SETUP)
    expect(mfa.setup).toHaveBeenCalledWith({ password: 'pw' })
    const held = JSON.stringify(result.current.mfa) + JSON.stringify(result.current.session)
    expect(held).not.toContain('SECRET')
    expect(held).not.toContain('rc-1')
  })

  it('holds none of the secret or the codes after regenerating, unmounting or resetting', async () => {
    const { result, unmount, rerender } = await signedIn()
    await act(async () => {
      await result.current.mfa.regenerateRecoveryCodes('123456')
    })
    rerender()
    expect(JSON.stringify(result.current)).not.toContain('new-1')
    unmount()
    expect(JSON.stringify(result.current)).not.toContain('new-1')
  })

  it('clears the session after verifyEnable, with no refresh', async () => {
    const { result, mfa, client } = await signedIn()
    client.getMe.mockClear()
    await act(async () => {
      await result.current.mfa.verifyEnable('123456')
    })
    expect(mfa.verifyEnable).toHaveBeenCalledWith('123456')
    expect(result.current.session.status).toBe('unauthenticated')
    expect(result.current.session.user).toBeNull()
    expect(client.getMe).not.toHaveBeenCalled()
    expect(client.refresh).not.toHaveBeenCalled()
  })

  it('clears the session after disable', async () => {
    const { result, mfa } = await signedIn({ ...MOCK_USER, mfaEnabled: true })
    await act(async () => {
      await result.current.mfa.disable('123456')
    })
    expect(mfa.disable).toHaveBeenCalledWith('123456')
    expect(result.current.session.status).toBe('unauthenticated')
  })

  it('keeps the session when the call is refused', async () => {
    const { result, mfa } = await signedIn()
    mfa.verifyEnable.mockRejectedValueOnce(new Error('bad code'))
    await act(async () => {
      await expect(result.current.mfa.verifyEnable('000000')).rejects.toThrow('bad code')
    })
    expect(result.current.session.status).toBe('authenticated')
    expect(result.current.mfa.status).toBe('idle')
  })

  it('keeps the session after regenerating recovery codes', async () => {
    const { result } = await signedIn()
    await act(async () => {
      await expect(result.current.mfa.regenerateRecoveryCodes('123456')).resolves.toEqual({
        recoveryCodes: ['new-1']
      })
    })
    expect(result.current.session.status).toBe('authenticated')
  })

  it('is pending while a call is in flight', async () => {
    const { result, mfa } = await signedIn()
    let release: () => void = () => undefined
    mfa.setup.mockReturnValueOnce(new Promise((r) => (release = () => r(SETUP))))
    let pending: Promise<unknown> = Promise.resolve()
    act(() => {
      pending = result.current.mfa.setup()
    })
    expect(result.current.mfa.status).toBe('pending')
    await act(async () => {
      release()
      await pending
    })
    expect(result.current.mfa.status).toBe('idle')
  })

  describe('when another account signs in while a call is in flight', () => {
    it.each(['verifyEnable', 'disable'] as const)(
      'keeps the new account signed in when the previous account %s finishes',
      async (method) => {
        const client = createMockClient()
        client.getMe.mockResolvedValue(MOCK_USER)
        client.login.mockResolvedValue({
          ...MOCK_AUTH_RESULT,
          user: { ...MOCK_USER, id: 'user-uuid-2' }
        })
        const mfa = mfaClient()
        let finish: () => void = () => undefined
        mfa[method].mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
        const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
          <AuthProvider client={client}>{children}</AuthProvider>
        )
        const hook = renderHook(
          () => ({ mfa: useMfa(mfa), auth: useAuth(), session: useSession() }),
          {
            wrapper
          }
        )
        await act(async () => {
          await Promise.resolve()
        })
        let pending: Promise<void> = Promise.resolve()
        act(() => {
          pending = hook.result.current.mfa[method]('123456')
        })
        await act(async () => {
          await hook.result.current.auth.login('b@example.test', 'pw')
        })
        await act(async () => {
          finish()
          await pending
        })
        expect(hook.result.current.session.status).toBe('authenticated')
        expect(hook.result.current.session.user?.id).toBe('user-uuid-2')
      }
    )
  })

  describe('when the MFA client changes', () => {
    it('calls the new client for every method', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      const first = mfaClient()
      const second = mfaClient()
      const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
        <AuthProvider client={client}>{children}</AuthProvider>
      )
      const hook = renderHook(({ mfa }) => useMfa(mfa), { wrapper, initialProps: { mfa: first } })
      await act(async () => {
        await Promise.resolve()
      })
      hook.rerender({ mfa: second })
      await act(async () => {
        await hook.result.current.setup({ password: 'pw' })
        await hook.result.current.regenerateRecoveryCodes('111111')
      })
      expect(second.setup).toHaveBeenCalledTimes(1)
      expect(second.regenerateRecoveryCodes).toHaveBeenCalledWith('111111')
      await act(async () => {
        await hook.result.current.verifyEnable('222222')
      })
      expect(second.verifyEnable).toHaveBeenCalledWith('222222')
      await act(async () => {
        await hook.result.current.disable('333333')
      })
      expect(second.disable).toHaveBeenCalledWith('333333')
      expect(first.setup).not.toHaveBeenCalled()
      expect(first.regenerateRecoveryCodes).not.toHaveBeenCalled()
      expect(first.verifyEnable).not.toHaveBeenCalled()
      expect(first.disable).not.toHaveBeenCalled()
    })
  })
})
