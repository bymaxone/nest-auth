/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * Tests for `useSessions()` through the real `AuthProvider`: the load when signed in, the reload
 * after each revocation, the failure status and what is sent to revoke.
 */

import { act, renderHook } from '@testing-library/react'
import { type ReactNode } from 'react'

import type { SessionClient, SessionsClient } from '@bymax-one/nest-auth/client'

import { AuthProvider } from '../AuthProvider'
import { useAuth } from '../useAuth'
import { useSession } from '../useSession'
import { useSessions } from '../useSessions'

import { createMockClient, MOCK_AUTH_RESULT, MOCK_USER, type MockAuthClient } from './_testHelpers'

const HASH = 'ab12cd34'.repeat(8)
const ONE: SessionClient = {
  id: HASH.slice(0, 8),
  sessionHash: HASH,
  device: 'Chrome',
  ip: '1.2.3.4',
  isCurrent: false,
  createdAt: 1,
  lastActivityAt: 2
}

function sessionsClient(): jest.Mocked<SessionsClient> {
  return {
    list: jest.fn().mockResolvedValue([ONE]),
    revoke: jest.fn().mockResolvedValue(undefined),
    revokeOthers: jest.fn().mockResolvedValue(undefined)
  }
}

async function mount(client: MockAuthClient, sessions: SessionsClient) {
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <AuthProvider client={client}>{children}</AuthProvider>
  )
  const hook = renderHook(() => useSessions(sessions), { wrapper })
  await act(async () => {
    await Promise.resolve()
  })
  return hook
}

describe('useSessions', () => {
  it('throws outside an AuthProvider', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => renderHook(() => useSessions(sessionsClient()))).toThrow(
      /within an <AuthProvider>/
    )
  })

  it('loads the list once signed in', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    const { result } = await mount(client, sessions)
    expect(result.current.sessions).toEqual([ONE])
    expect(result.current.status).toBe('ready')
    expect(sessions.list).toHaveBeenCalledTimes(1)
  })

  it('does not call the server while signed out', async () => {
    const client = createMockClient()
    client.getMe.mockRejectedValue(new Error('no session'))
    const sessions = sessionsClient()
    const { result } = await mount(client, sessions)
    expect(sessions.list).not.toHaveBeenCalled()
    expect(result.current.sessions).toEqual([])
  })

  it('reports idle, not loading, while signed out', async () => {
    const client = createMockClient()
    client.getMe.mockRejectedValue(new Error('no session'))
    const { result } = await mount(client, sessionsClient())
    expect(result.current.status).toBe('idle')
  })

  it('does not call the server, nor leave idle, when refresh is called while signed out', async () => {
    const client = createMockClient()
    client.getMe.mockRejectedValue(new Error('no session'))
    const sessions = sessionsClient()
    const { result } = await mount(client, sessions)
    await act(async () => {
      await result.current.refresh()
    })
    expect(sessions.list).not.toHaveBeenCalled()
    expect(result.current.status).toBe('idle')
    expect(result.current.sessions).toEqual([])
  })

  it('reports an error status when the load fails, and recovers on refresh', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    sessions.list.mockRejectedValueOnce(new Error('down'))
    const { result } = await mount(client, sessions)
    expect(result.current.status).toBe('error')
    await act(async () => {
      await result.current.refresh()
    })
    expect(result.current.status).toBe('ready')
    expect(result.current.sessions).toEqual([ONE])
  })

  it('revokes by the listed sessionHash, then reloads', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    const { result } = await mount(client, sessions)
    sessions.list.mockResolvedValueOnce([])
    await act(async () => {
      await result.current.revoke(result.current.sessions[0]?.sessionHash ?? '')
    })
    expect(sessions.revoke).toHaveBeenCalledWith(HASH)
    expect(sessions.list).toHaveBeenCalledTimes(2)
    expect(result.current.sessions).toEqual([])
  })

  it('does not reload when a revocation is refused', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    const { result } = await mount(client, sessions)
    sessions.revoke.mockRejectedValueOnce(new Error('nope'))
    await act(async () => {
      await expect(result.current.revoke(HASH)).rejects.toThrow('nope')
    })
    expect(sessions.list).toHaveBeenCalledTimes(1)
  })

  it('revokes the others with the refresh token given, then reloads', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    const { result } = await mount(client, sessions)
    await act(async () => {
      await result.current.revokeOthers('rt')
    })
    expect(sessions.revokeOthers).toHaveBeenCalledWith('rt')
    expect(sessions.list).toHaveBeenCalledTimes(2)
  })

  it('ignores a load that lands after unmount', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    let land: (v: SessionClient[]) => void = () => undefined
    sessions.list.mockReturnValueOnce(new Promise((r) => (land = r)))
    const { unmount, result } = await mount(client, sessions)
    unmount()
    await act(async () => {
      land([ONE])
      await Promise.resolve()
    })
    expect(result.current.sessions).toEqual([])
  })

  it('aborts the load in flight when unmounted', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    sessions.list.mockReturnValueOnce(new Promise(() => undefined))
    const { unmount } = await mount(client, sessions)
    const signal = sessions.list.mock.calls[0]?.[0]?.signal
    expect(signal?.aborted).toBe(false)
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('aborts the previous load when a refresh starts and keeps the status of the new one', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    let reject: (e: Error) => void = () => undefined
    sessions.list.mockReturnValueOnce(new Promise((_resolve, rej) => (reject = rej)))
    const { result } = await mount(client, sessions)
    const first = sessions.list.mock.calls[0]?.[0]?.signal
    await act(async () => {
      await result.current.refresh()
    })
    expect(first?.aborted).toBe(true)
    await act(async () => {
      reject(new Error('aborted'))
      await Promise.resolve()
    })
    expect(result.current.status).toBe('ready')
    expect(result.current.sessions).toEqual([ONE])
  })

  it('drops the list of an older load that finishes after a newer refresh started', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    let finishOld: (list: SessionClient[]) => void = () => undefined
    sessions.list.mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)))
    const { result } = await mount(client, sessions)
    await act(async () => {
      await result.current.refresh()
    })
    await act(async () => {
      finishOld([{ ...ONE, device: 'stale' }])
      await Promise.resolve()
    })
    expect(result.current.sessions).toEqual([ONE])
  })

  it('does not reload when a revocation finishes after unmount', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    let finish: () => void = () => undefined
    sessions.revoke.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
    const { result, unmount } = await mount(client, sessions)
    let pending: Promise<void> = Promise.resolve()
    act(() => {
      pending = result.current.revoke(HASH)
    })
    unmount()
    await act(async () => {
      finish()
      await pending
    })
    expect(sessions.list).toHaveBeenCalledTimes(1)
  })

  it('ignores a failure that lands after unmount', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const sessions = sessionsClient()
    let fail: (e: Error) => void = () => undefined
    sessions.list.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const { unmount, result } = await mount(client, sessions)
    unmount()
    await act(async () => {
      fail(new Error('late'))
      await Promise.resolve()
    })
    expect(result.current.status).toBe('loading')
  })

  describe('when the signed-in account changes', () => {
    const OTHER: SessionClient = { ...ONE, id: 'ffffffff', sessionHash: 'ff'.repeat(32) }

    async function mountBoth(client: MockAuthClient, sessions: SessionsClient) {
      const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
        <AuthProvider client={client}>{children}</AuthProvider>
      )
      const hook = renderHook(() => ({ list: useSessions(sessions), auth: useAuth() }), {
        wrapper
      })
      await act(async () => {
        await Promise.resolve()
      })
      return hook
    }

    it('drops the previous account list on sign-out', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      client.logout.mockResolvedValue(undefined)
      const { result } = await mountBoth(client, sessionsClient())
      expect(result.current.list.sessions).toEqual([ONE])
      await act(async () => {
        await result.current.auth.logout()
      })
      expect(result.current.list.sessions).toEqual([])
      expect(result.current.list.status).toBe('idle')
    })

    it('loads the list again for a different account signed in directly', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      const sessions = sessionsClient()
      const { result } = await mountBoth(client, sessions)
      sessions.list.mockResolvedValue([OTHER])
      client.login.mockResolvedValue({
        ...MOCK_AUTH_RESULT,
        user: { ...MOCK_USER, id: 'user-uuid-2' }
      })
      await act(async () => {
        await result.current.auth.login('b@example.test', 'pw')
      })
      expect(result.current.list.sessions).toEqual([OTHER])
    })

    it('never renders the previous account list on the first render after the switch', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      client.login.mockResolvedValue({
        ...MOCK_AUTH_RESULT,
        user: { ...MOCK_USER, id: 'user-uuid-2' }
      })
      const sessions = sessionsClient()
      const seen: Array<{ id: string | null; list: SessionClient[]; status: string }> = []
      const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
        <AuthProvider client={client}>{children}</AuthProvider>
      )
      const { result } = renderHook(
        () => {
          const list = useSessions(sessions)
          const auth = useAuth()
          const { user } = useSession()
          seen.push({ id: user?.id ?? null, list: list.sessions, status: list.status })
          return { auth }
        },
        { wrapper }
      )
      await act(async () => {
        await Promise.resolve()
      })
      sessions.list.mockResolvedValue([OTHER])
      await act(async () => {
        await result.current.auth.login('b@example.test', 'pw')
      })
      const second = seen.filter((r) => r.id === 'user-uuid-2')
      expect(second.length).toBeGreaterThan(0)
      expect(second.every((r) => !r.list.includes(ONE))).toBe(true)
      expect(second[0]).toEqual({ id: 'user-uuid-2', list: [], status: 'loading' })
    })

    it('never renders the list once the account has signed out', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      client.logout.mockResolvedValue(undefined)
      const sessions = sessionsClient()
      const seen: Array<{ id: string | null; list: SessionClient[] }> = []
      const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
        <AuthProvider client={client}>{children}</AuthProvider>
      )
      const { result } = renderHook(
        () => {
          const list = useSessions(sessions)
          const auth = useAuth()
          const { user } = useSession()
          seen.push({ id: user?.id ?? null, list: list.sessions })
          return { auth }
        },
        { wrapper }
      )
      await act(async () => {
        await Promise.resolve()
      })
      await act(async () => {
        await result.current.auth.logout()
      })
      const signedOut = seen.filter((r) => r.id === null)
      expect(signedOut.every((r) => r.list.length === 0)).toBe(true)
    })

    it('treats the same user id in another tenant as another account', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      client.login.mockResolvedValue({
        ...MOCK_AUTH_RESULT,
        user: { ...MOCK_USER, tenantId: 'tenant-2' }
      })
      const sessions = sessionsClient()
      const seen: Array<{ tenantId: string | null; list: SessionClient[] }> = []
      const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
        <AuthProvider client={client}>{children}</AuthProvider>
      )
      const { result } = renderHook(
        () => {
          const list = useSessions(sessions)
          const auth = useAuth()
          const { user } = useSession()
          seen.push({ tenantId: user?.tenantId ?? null, list: list.sessions })
          return { auth }
        },
        { wrapper }
      )
      await act(async () => {
        await Promise.resolve()
      })
      expect(sessions.list).toHaveBeenCalledTimes(1)
      sessions.list.mockResolvedValue([OTHER])
      await act(async () => {
        await result.current.auth.login('b@example.test', 'pw')
      })
      expect(sessions.list).toHaveBeenCalledTimes(2)
      const second = seen.filter((r) => r.tenantId === 'tenant-2')
      expect(second[0]?.list).toEqual([])
      expect(second.at(-1)?.list).toEqual([OTHER])
    })

    it.each([
      ['revoke', (list: ReturnType<typeof useSessions>) => list.revoke(HASH)],
      ['revokeOthers', (list: ReturnType<typeof useSessions>) => list.revokeOthers()]
    ])(
      'does not reload for the previous account when its %s finishes after a switch',
      async (name, call) => {
        const client = createMockClient()
        client.getMe.mockResolvedValue(MOCK_USER)
        client.login.mockResolvedValue({
          ...MOCK_AUTH_RESULT,
          user: { ...MOCK_USER, tenantId: 'tenant-2' }
        })
        const sessions = sessionsClient()
        let finish: () => void = () => undefined
        const gate = new Promise<void>((resolve) => (finish = resolve))
        if (name === 'revoke') sessions.revoke.mockReturnValueOnce(gate)
        else sessions.revokeOthers.mockReturnValueOnce(gate)
        const { result } = await mountBoth(client, sessions)
        let pending: Promise<void> = Promise.resolve()
        act(() => {
          pending = call(result.current.list)
        })
        sessions.list.mockResolvedValue([OTHER])
        await act(async () => {
          await result.current.auth.login('b@example.test', 'pw')
        })
        expect(result.current.list.sessions).toEqual([OTHER])
        sessions.list.mockResolvedValue([ONE])
        await act(async () => {
          finish()
          await pending
        })
        expect(sessions.list).toHaveBeenCalledTimes(2)
        expect(result.current.list.sessions).toEqual([OTHER])
        expect(result.current.list.status).toBe('ready')
      }
    )

    it('aborts the load in flight when the account changes', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      client.login.mockResolvedValue({
        ...MOCK_AUTH_RESULT,
        user: { ...MOCK_USER, tenantId: 'tenant-2' }
      })
      const sessions = sessionsClient()
      sessions.list.mockReturnValueOnce(new Promise(() => undefined))
      const { result } = await mountBoth(client, sessions)
      const first = sessions.list.mock.calls[0]?.[0]?.signal
      expect(first?.aborted).toBe(false)
      await act(async () => {
        await result.current.auth.login('b@example.test', 'pw')
      })
      expect(first?.aborted).toBe(true)
      expect(sessions.list.mock.calls[1]?.[0]?.signal?.aborted).toBe(false)
    })

    it('ignores a failure that lands after the account changed', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      client.login.mockResolvedValue({
        ...MOCK_AUTH_RESULT,
        user: { ...MOCK_USER, tenantId: 'tenant-2' }
      })
      const sessions = sessionsClient()
      let fail: (e: Error) => void = () => undefined
      sessions.list.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
      const { result } = await mountBoth(client, sessions)
      sessions.list.mockResolvedValue([OTHER])
      await act(async () => {
        await result.current.auth.login('b@example.test', 'pw')
      })
      expect(result.current.list.status).toBe('ready')
      await act(async () => {
        fail(new Error('late'))
        await Promise.resolve()
      })
      expect(result.current.list.status).toBe('ready')
      expect(result.current.list.sessions).toEqual([OTHER])
    })

    it('ignores a list that lands after the account changed', async () => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      client.logout.mockResolvedValue(undefined)
      const sessions = sessionsClient()
      let land: (v: SessionClient[]) => void = () => undefined
      sessions.list.mockReturnValueOnce(new Promise((r) => (land = r)))
      const { result } = await mountBoth(client, sessions)
      await act(async () => {
        await result.current.auth.logout()
      })
      await act(async () => {
        land([ONE])
        await Promise.resolve()
      })
      expect(result.current.list.sessions).toEqual([])
    })
  })

  describe('when the sessions client changes', () => {
    function mountSwappable(first: SessionsClient) {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
        <AuthProvider client={client}>{children}</AuthProvider>
      )
      return renderHook(({ sessions }) => useSessions(sessions), {
        wrapper,
        initialProps: { sessions: first }
      })
    }

    it('loads and revokes through the new client', async () => {
      const first = sessionsClient()
      const second = sessionsClient()
      const hook = mountSwappable(first)
      await act(async () => {
        await Promise.resolve()
      })
      hook.rerender({ sessions: second })
      await act(async () => {
        await Promise.resolve()
      })
      expect(second.list).toHaveBeenCalledTimes(1)
      await act(async () => {
        await hook.result.current.revoke(HASH)
        await hook.result.current.revokeOthers()
      })
      expect(second.revoke).toHaveBeenCalledWith(HASH)
      expect(second.revokeOthers).toHaveBeenCalledTimes(1)
      expect(first.revoke).not.toHaveBeenCalled()
      expect(first.revokeOthers).not.toHaveBeenCalled()
    })

    it('does not reload through the old client when a revocation of its finishes late', async () => {
      const first = sessionsClient()
      let finish: () => void = () => undefined
      first.revoke.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
      const hook = mountSwappable(first)
      await act(async () => {
        await Promise.resolve()
      })
      let pending: Promise<void> = Promise.resolve()
      act(() => {
        pending = hook.result.current.revoke(HASH)
      })
      const second = sessionsClient()
      second.list.mockResolvedValue([])
      hook.rerender({ sessions: second })
      await act(async () => {
        await Promise.resolve()
      })
      await act(async () => {
        finish()
        await pending
      })
      expect(first.list).toHaveBeenCalledTimes(1)
      expect(hook.result.current.sessions).toEqual([])
    })
  })
})
