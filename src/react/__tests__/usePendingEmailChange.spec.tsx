/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * Tests for `usePendingEmailChange()` through the real `AuthProvider`: the load when signed in, what
 * a cancel and a resend leave on screen, which answer wins when calls overlap, and that nothing of a
 * previous account or an unmounted hook is applied.
 */

import { act, renderHook } from '@testing-library/react'
import { type ReactNode } from 'react'

import type { PendingEmailChange } from '@bymax-one/nest-auth/shared'

import { AuthProvider } from '../AuthProvider'
import { useAuth } from '../useAuth'
import { useSession } from '../useSession'
import { usePendingEmailChange, type PendingEmailChangeClient } from '../usePendingEmailChange'

import { createMockClient, MOCK_AUTH_RESULT, MOCK_USER, type MockAuthClient } from './_testHelpers'

const ONE: PendingEmailChange = {
  newEmail: 'new@example.test',
  requestedAt: '2026-12-17T10:00:00.000Z',
  expiresAt: '2026-12-17T11:00:00.000Z',
  resendAvailableAt: null
}
const RESENT: PendingEmailChange = { ...ONE, resendAvailableAt: '2026-12-17T10:02:00.000Z' }

function emailClient(): jest.Mocked<PendingEmailChangeClient> {
  return {
    getPendingEmailChange: jest.fn().mockResolvedValue(ONE),
    cancelEmailChange: jest.fn().mockResolvedValue(undefined),
    resendEmailChange: jest.fn().mockResolvedValue({ pending: RESENT })
  }
}

function wrapperFor(client: MockAuthClient) {
  return ({ children }: { children: ReactNode }): ReactNode => (
    <AuthProvider client={client}>{children}</AuthProvider>
  )
}

async function mount(client: MockAuthClient, email: PendingEmailChangeClient) {
  const hook = renderHook(() => usePendingEmailChange(email), { wrapper: wrapperFor(client) })
  await act(async () => {
    await Promise.resolve()
  })
  return hook
}

function signedIn(): MockAuthClient {
  const client = createMockClient()
  client.getMe.mockResolvedValue(MOCK_USER)
  return client
}

describe('usePendingEmailChange', () => {
  it('throws outside an AuthProvider', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => renderHook(() => usePendingEmailChange(emailClient()))).toThrow(
      'usePendingEmailChange must be called within an <AuthProvider>.'
    )
  })

  it('loads the pending change once signed in', async () => {
    const email = emailClient()
    const { result } = await mount(signedIn(), email)
    expect(result.current.pending).toEqual(ONE)
    expect(result.current.status).toBe('ready')
    expect(email.getPendingEmailChange).toHaveBeenCalledTimes(1)
  })

  it('is ready with nothing pending when the account has none', async () => {
    const email = emailClient()
    email.getPendingEmailChange.mockResolvedValue(null)
    const { result } = await mount(signedIn(), email)
    expect(result.current.pending).toBeNull()
    expect(result.current.status).toBe('ready')
  })

  it('does not call the server while signed out, and reports idle', async () => {
    const client = createMockClient()
    client.getMe.mockRejectedValue(new Error('no session'))
    const email = emailClient()
    const { result } = await mount(client, email)
    await act(async () => {
      await result.current.refresh()
    })
    expect(email.getPendingEmailChange).not.toHaveBeenCalled()
    expect(result.current.status).toBe('idle')
    expect(result.current.pending).toBeNull()
  })

  it('reports an error status when the load fails, and recovers on refresh', async () => {
    const email = emailClient()
    email.getPendingEmailChange.mockRejectedValueOnce(new Error('down'))
    const { result } = await mount(signedIn(), email)
    expect(result.current.status).toBe('error')
    await act(async () => {
      await result.current.refresh()
    })
    expect(result.current.status).toBe('ready')
    expect(result.current.pending).toEqual(ONE)
  })

  it('reads again on refresh and shows the new answer', async () => {
    const email = emailClient()
    const { result } = await mount(signedIn(), email)
    email.getPendingEmailChange.mockResolvedValueOnce(null)
    await act(async () => {
      await result.current.refresh()
    })
    expect(result.current.pending).toBeNull()
    expect(email.getPendingEmailChange).toHaveBeenCalledTimes(2)
  })

  describe('cancel', () => {
    it('withdraws the change and shows nothing pending without reading again', async () => {
      const email = emailClient()
      const { result } = await mount(signedIn(), email)
      await act(async () => {
        await result.current.cancel()
      })
      expect(email.cancelEmailChange).toHaveBeenCalledTimes(1)
      expect(result.current.pending).toBeNull()
      expect(result.current.status).toBe('ready')
      expect(email.getPendingEmailChange).toHaveBeenCalledTimes(1)
    })

    it('rejects and leaves the change on screen when the call is refused', async () => {
      const email = emailClient()
      const { result } = await mount(signedIn(), email)
      email.cancelEmailChange.mockRejectedValueOnce(new Error('nope'))
      await act(async () => {
        await expect(result.current.cancel()).rejects.toThrow('nope')
      })
      expect(result.current.pending).toEqual(ONE)
    })

    it('ends a read still in flight, so an older answer does not bring the change back', async () => {
      const email = emailClient()
      const { result } = await mount(signedIn(), email)
      let late: (value: PendingEmailChange | null) => void = () => undefined
      email.getPendingEmailChange.mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
      act(() => {
        void result.current.refresh()
      })
      await act(async () => {
        await result.current.cancel()
      })
      await act(async () => {
        late(ONE)
        await Promise.resolve()
      })
      expect(result.current.pending).toBeNull()
      expect(result.current.status).toBe('ready')
    })

    it('leaves the state alone when it finishes after unmount', async () => {
      const email = emailClient()
      let finish: () => void = () => undefined
      email.cancelEmailChange.mockReturnValueOnce(
        new Promise<void>((resolve) => (finish = resolve))
      )
      const { result, unmount } = await mount(signedIn(), email)
      let call: Promise<void> = Promise.resolve()
      act(() => {
        call = result.current.cancel()
      })
      unmount()
      await act(async () => {
        finish()
        await call
      })
      expect(result.current.pending).toEqual(ONE)
    })
  })

  describe('resend', () => {
    it('shows the change as the server now holds it and returns it', async () => {
      const email = emailClient()
      const { result } = await mount(signedIn(), email)
      let returned: PendingEmailChange | undefined
      await act(async () => {
        returned = await result.current.resend()
      })
      expect(returned).toEqual(RESENT)
      expect(result.current.pending).toEqual(RESENT)
      expect(result.current.status).toBe('ready')
      expect(email.getPendingEmailChange).toHaveBeenCalledTimes(1)
    })

    it('rejects and leaves the change on screen when the call is refused', async () => {
      const email = emailClient()
      const { result } = await mount(signedIn(), email)
      email.resendEmailChange.mockRejectedValueOnce(new Error('too soon'))
      await act(async () => {
        await expect(result.current.resend()).rejects.toThrow('too soon')
      })
      expect(result.current.pending).toEqual(ONE)
    })

    it('ends a read still in flight, so an older answer does not replace the resent one', async () => {
      const email = emailClient()
      const { result } = await mount(signedIn(), email)
      let late: (value: PendingEmailChange | null) => void = () => undefined
      email.getPendingEmailChange.mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
      act(() => {
        void result.current.refresh()
      })
      await act(async () => {
        await result.current.resend()
      })
      await act(async () => {
        late(ONE)
        await Promise.resolve()
      })
      expect(result.current.pending).toEqual(RESENT)
    })

    it('still returns the answer, and leaves the state alone, when it finishes after unmount', async () => {
      const email = emailClient()
      let finish: (value: { pending: PendingEmailChange }) => void = () => undefined
      email.resendEmailChange.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      const { result, unmount } = await mount(signedIn(), email)
      let call: Promise<PendingEmailChange> = Promise.resolve(ONE)
      act(() => {
        call = result.current.resend()
      })
      unmount()
      let returned: PendingEmailChange | undefined
      await act(async () => {
        finish({ pending: RESENT })
        returned = await call
      })
      expect(returned).toEqual(RESENT)
      expect(result.current.pending).toEqual(ONE)
    })
  })

  describe('overlapping reads', () => {
    it('drops the answer of an older read that finishes after a newer one', async () => {
      const email = emailClient()
      let old: (value: PendingEmailChange | null) => void = () => undefined
      email.getPendingEmailChange.mockReturnValueOnce(new Promise((resolve) => (old = resolve)))
      const { result } = await mount(signedIn(), email)
      await act(async () => {
        await result.current.refresh()
      })
      await act(async () => {
        old({ ...ONE, newEmail: 'stale@example.test' })
        await Promise.resolve()
      })
      expect(result.current.pending).toEqual(ONE)
      expect(result.current.status).toBe('ready')
    })

    it('keeps the status of the newer read when an older one fails late', async () => {
      const email = emailClient()
      let fail: (e: Error) => void = () => undefined
      email.getPendingEmailChange.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
      const { result } = await mount(signedIn(), email)
      await act(async () => {
        await result.current.refresh()
      })
      await act(async () => {
        fail(new Error('late'))
        await Promise.resolve()
      })
      expect(result.current.status).toBe('ready')
    })

    it('ignores a read that lands after unmount', async () => {
      const email = emailClient()
      let land: (value: PendingEmailChange | null) => void = () => undefined
      email.getPendingEmailChange.mockReturnValueOnce(new Promise((resolve) => (land = resolve)))
      const { result, unmount } = await mount(signedIn(), email)
      unmount()
      await act(async () => {
        land(ONE)
        await Promise.resolve()
      })
      expect(result.current.pending).toBeNull()
      expect(result.current.status).toBe('loading')
    })

    it('aborts the read in flight when the hook unmounts', async () => {
      const email = emailClient()
      email.getPendingEmailChange.mockReturnValueOnce(new Promise(() => undefined))
      const { unmount } = await mount(signedIn(), email)
      const signal = email.getPendingEmailChange.mock.calls[0]?.[0]?.signal
      expect(signal?.aborted).toBe(false)
      unmount()
      expect(signal?.aborted).toBe(true)
    })

    it('aborts the older read when a newer one starts, and leaves the newer one live', async () => {
      const email = emailClient()
      email.getPendingEmailChange.mockReturnValueOnce(new Promise(() => undefined))
      const { result } = await mount(signedIn(), email)
      await act(async () => {
        await result.current.refresh()
      })
      const [first, second] = email.getPendingEmailChange.mock.calls.map(([init]) => init?.signal)
      expect(first?.aborted).toBe(true)
      expect(second?.aborted).toBe(false)
    })

    it('aborts the read in flight when a cancel lands', async () => {
      const email = emailClient()
      email.getPendingEmailChange.mockReturnValueOnce(new Promise(() => undefined))
      const { result } = await mount(signedIn(), email)
      await act(async () => {
        await result.current.cancel()
      })
      expect(email.getPendingEmailChange.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
    })

    it('does not read again when a retained refresh is called after unmount', async () => {
      const email = emailClient()
      const { result, unmount } = await mount(signedIn(), email)
      const { refresh } = result.current
      unmount()
      await act(async () => {
        await refresh()
      })
      expect(email.getPendingEmailChange).toHaveBeenCalledTimes(1)
    })

    it('ignores a failure that lands after unmount', async () => {
      const email = emailClient()
      let fail: (e: Error) => void = () => undefined
      email.getPendingEmailChange.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
      const { result, unmount } = await mount(signedIn(), email)
      unmount()
      await act(async () => {
        fail(new Error('late'))
        await Promise.resolve()
      })
      expect(result.current.status).toBe('loading')
    })
  })

  describe('when the signed-in account changes', () => {
    const OTHER: PendingEmailChange = { ...ONE, newEmail: 'other@example.test' }

    async function mountBoth(client: MockAuthClient, email: PendingEmailChangeClient) {
      const hook = renderHook(() => ({ change: usePendingEmailChange(email), auth: useAuth() }), {
        wrapper: wrapperFor(client)
      })
      await act(async () => {
        await Promise.resolve()
      })
      return hook
    }

    it('drops the previous account change on sign-out', async () => {
      const client = signedIn()
      client.logout.mockResolvedValue(undefined)
      const { result } = await mountBoth(client, emailClient())
      expect(result.current.change.pending).toEqual(ONE)
      await act(async () => {
        await result.current.auth.logout()
      })
      expect(result.current.change.pending).toBeNull()
      expect(result.current.change.status).toBe('idle')
    })

    it('reads again for a different account and never shows the previous one first', async () => {
      const client = signedIn()
      client.login.mockResolvedValue({
        ...MOCK_AUTH_RESULT,
        user: { ...MOCK_USER, id: 'user-uuid-2' }
      })
      const email = emailClient()
      const seen: Array<{ id: string | null; pending: PendingEmailChange | null; status: string }> =
        []
      const { result } = renderHook(
        () => {
          const change = usePendingEmailChange(email)
          const auth = useAuth()
          const { user } = useSession()
          seen.push({ id: user?.id ?? null, pending: change.pending, status: change.status })
          return { auth }
        },
        { wrapper: wrapperFor(client) }
      )
      await act(async () => {
        await Promise.resolve()
      })
      email.getPendingEmailChange.mockResolvedValue(OTHER)
      await act(async () => {
        await result.current.auth.login('b@example.test', 'pw')
      })
      const second = seen.filter((row) => row.id === 'user-uuid-2')
      expect(second[0]).toEqual({ id: 'user-uuid-2', pending: null, status: 'loading' })
      expect(second.some((row) => row.pending === ONE)).toBe(false)
      expect(second.at(-1)).toEqual({ id: 'user-uuid-2', pending: OTHER, status: 'ready' })
    })

    it('does not apply a cancel that finishes under a different account', async () => {
      const client = signedIn()
      client.login.mockResolvedValue({
        ...MOCK_AUTH_RESULT,
        user: { ...MOCK_USER, id: 'user-uuid-2' }
      })
      const email = emailClient()
      let finish: () => void = () => undefined
      email.cancelEmailChange.mockReturnValueOnce(
        new Promise<void>((resolve) => (finish = resolve))
      )
      const { result } = await mountBoth(client, email)
      let call: Promise<void> = Promise.resolve()
      act(() => {
        call = result.current.change.cancel()
      })
      email.getPendingEmailChange.mockResolvedValue(OTHER)
      await act(async () => {
        await result.current.auth.login('b@example.test', 'pw')
      })
      await act(async () => {
        finish()
        await call
      })
      expect(result.current.change.pending).toEqual(OTHER)
    })

    it('does not apply a resend that finishes under a different account', async () => {
      const client = signedIn()
      client.login.mockResolvedValue({
        ...MOCK_AUTH_RESULT,
        user: { ...MOCK_USER, id: 'user-uuid-2' }
      })
      const email = emailClient()
      let finish: (value: { pending: PendingEmailChange }) => void = () => undefined
      email.resendEmailChange.mockReturnValueOnce(
        new Promise<{ pending: PendingEmailChange }>((resolve) => (finish = resolve))
      )
      const { result } = await mountBoth(client, email)
      let call: Promise<PendingEmailChange> = Promise.resolve(ONE)
      act(() => {
        call = result.current.change.resend()
      })
      email.getPendingEmailChange.mockResolvedValue(OTHER)
      await act(async () => {
        await result.current.auth.login('b@example.test', 'pw')
      })
      await act(async () => {
        finish({ pending: RESENT })
        await call
      })
      expect(result.current.change.pending).toEqual(OTHER)
    })

    it('does not apply a cancel that finishes after the client was replaced', async () => {
      const client = signedIn()
      const first = emailClient()
      const second = emailClient()
      second.getPendingEmailChange.mockResolvedValue(OTHER)
      let finish: () => void = () => undefined
      first.cancelEmailChange.mockReturnValueOnce(
        new Promise<void>((resolve) => (finish = resolve))
      )
      const hook = renderHook(({ email }) => usePendingEmailChange(email), {
        wrapper: wrapperFor(client),
        initialProps: { email: first as PendingEmailChangeClient }
      })
      await act(async () => {
        await Promise.resolve()
      })
      let call: Promise<void> = Promise.resolve()
      act(() => {
        call = hook.result.current.cancel()
      })
      hook.rerender({ email: second })
      await act(async () => {
        await Promise.resolve()
      })
      await act(async () => {
        finish()
        await call
      })
      expect(hook.result.current.pending).toEqual(OTHER)
    })
  })
})
