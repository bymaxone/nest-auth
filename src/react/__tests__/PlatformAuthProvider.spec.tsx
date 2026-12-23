/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * Unit tests for `PlatformAuthProvider`, `usePlatformSession` and `usePlatformAuth` over a stub
 * client: the mount probe, the sign-in paths, the sign-out, the revalidation, the stale-answer guard
 * and the outside-provider guards.
 */

import { act, configure, renderHook, waitFor } from '@testing-library/react'
import { type ReactNode } from 'react'

import type { PlatformAuthClient } from '../../client'
import { AuthClientError, type AuthPlatformUserClient } from '../../shared'
import { PlatformAuthProvider } from '../PlatformAuthProvider'
import { usePlatformAuth } from '../usePlatformAuth'
import { usePlatformSession } from '../usePlatformSession'

const ADMIN = { id: 'a1', email: 'root@example.com', name: 'Root' } as AuthPlatformUserClient
const OTHER = { id: 'a2', email: 'two@example.com', name: 'Two' } as AuthPlatformUserClient
const SIGNED_IN = { admin: ADMIN, accessToken: 'access', refreshToken: 'refresh' }
const CHALLENGE = { mfaRequired: true as const, mfaTempToken: 'temp-secret' }

type Stub = PlatformAuthClient & { [K in keyof PlatformAuthClient]: jest.Mock }

/** A client whose probe answers with the administrator. */
function stub(): Stub {
  return {
    login: jest.fn(),
    mfaChallenge: jest.fn(),
    refresh: jest.fn(),
    logout: jest.fn().mockResolvedValue(undefined),
    getMe: jest.fn().mockResolvedValue(ADMIN),
    getWsTicket: jest.fn(),
    revokeAllSessions: jest.fn(),
    setupMfa: jest.fn(),
    verifyEnableMfa: jest.fn(),
    disableMfa: jest.fn(),
    regenerateMfaRecoveryCodes: jest.fn(),
    authFetch: jest.fn()
  }
}

/** The hooks under test, inside a provider over `client`. */
function mount(client: Stub, onSessionExpired?: () => void) {
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => {
    return (
      <PlatformAuthProvider
        client={client}
        {...(onSessionExpired === undefined ? {} : { onSessionExpired })}
      >
        {children}
      </PlatformAuthProvider>
    )
  }
  return renderHook(() => ({ session: usePlatformSession(), auth: usePlatformAuth() }), { wrapper })
}

/** A promise the test settles by hand. */
function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
} {
  let resolve: (value: T) => void = () => undefined
  let reject: (reason: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('PlatformAuthProvider — the mount probe', () => {
  it('starts loading and ends authenticated with the administrator the server names', async () => {
    // Arrange
    const client = stub()

    // Act
    const { result } = mount(client)
    const first = result.current.session.status
    const firstLoading = result.current.session.isLoading
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))

    // Assert
    expect(first).toBe('loading')
    expect(firstLoading).toBe(true)
    expect(result.current.session.isLoading).toBe(false)
    expect(result.current.session.admin).toBe(ADMIN)
    expect(result.current.session.lastValidation).toBeInstanceOf(Date)
    expect(client.getMe).toHaveBeenCalledTimes(1)
  })

  it('ends unauthenticated without calling onSessionExpired when the first answer is a 401', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))
    const expired = jest.fn()

    // Act
    const { result } = mount(client, expired)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Assert
    expect(result.current.session.admin).toBeNull()
    expect(expired).not.toHaveBeenCalled()
  })

  it('ends unauthenticated, without clearing anything, when the first probe cannot reach a verdict', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('down', 503))

    // Act
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Assert
    expect(client.logout).not.toHaveBeenCalled()
  })

  it('settles once under StrictMode, ignoring the aborted first probe', async () => {
    // Arrange
    const client = stub()
    client.getMe
      .mockImplementationOnce(
        (init?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new AuthClientError('x', 401)))
          })
      )
      .mockResolvedValue(ADMIN)

    // Act
    configure({ reactStrictMode: true })
    const { result } = mount(client)
    configure({ reactStrictMode: false })
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))

    // Assert
    expect(client.getMe).toHaveBeenCalledTimes(2)
    expect(result.current.session.admin).toBe(ADMIN)
  })

  it('aborts the probe on unmount', async () => {
    // Arrange
    const client = stub()
    let signal: AbortSignal | undefined
    client.getMe.mockImplementation((init?: { signal?: AbortSignal }) => {
      signal = init?.signal
      return new Promise(() => undefined)
    })

    // Act
    const { unmount } = mount(client)
    unmount()

    // Assert
    expect(signal?.aborted).toBe(true)
  })
})

describe('PlatformAuthProvider — sign-in and sign-out', () => {
  it('authenticates on a login and exposes the administrator but no token', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))
    client.login.mockResolvedValue(SIGNED_IN)
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Act
    let outcome: unknown
    await act(async () => {
      outcome = await result.current.auth.login({ email: 'root@example.com', password: 'pw' })
    })

    // Assert
    expect(outcome).toEqual({ admin: ADMIN })
    expect(result.current.session.admin).toBe(ADMIN)
    expect(result.current.session.status).toBe('authenticated')
    expect(JSON.stringify(result.current)).not.toContain('refresh')
  })

  it('returns the challenge unchanged and keeps the temp token out of the state', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))
    client.login.mockResolvedValue(CHALLENGE)
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Act
    let outcome: unknown
    await act(async () => {
      outcome = await result.current.auth.login({ email: 'e', password: 'p' })
    })

    // Assert
    expect(outcome).toEqual(CHALLENGE)
    expect(result.current.session.status).toBe('unauthenticated')
    expect(JSON.stringify(result.current.session)).not.toContain('temp-secret')
  })

  it('authenticates when the MFA challenge is answered', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))
    client.mfaChallenge.mockResolvedValue(SIGNED_IN)
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Act
    await act(async () => {
      await result.current.auth.mfaChallenge('temp-secret', '123456')
    })

    // Assert
    expect(client.mfaChallenge).toHaveBeenCalledWith('temp-secret', '123456')
    expect(result.current.session.admin).toBe(ADMIN)
  })

  it('ends the local session on logout', async () => {
    // Arrange
    const client = stub()
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))

    // Act
    await act(async () => {
      await result.current.auth.logout()
    })

    // Assert
    expect(result.current.session.status).toBe('unauthenticated')
    expect(result.current.session.admin).toBeNull()
    expect(result.current.session.lastValidation).toBeNull()
  })

  it('ends the local session and still rejects when the server cannot sign out', async () => {
    // Arrange
    const client = stub()
    client.logout.mockRejectedValue(new AuthClientError('boom', 500))
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))

    // Act
    let failure: unknown
    await act(async () => {
      failure = await result.current.auth.logout().catch((e: unknown) => e)
    })

    // Assert
    expect(failure).toBeInstanceOf(AuthClientError)
    expect(result.current.session.status).toBe('unauthenticated')
  })

  it.each([
    [
      'a login',
      (client: Stub, r: ReturnType<typeof mount>['result']) => {
        client.login.mockResolvedValue({ ...SIGNED_IN, admin: OTHER })
        return r.current.auth.login({ email: 'two@example.com', password: 'pw' })
      }
    ],
    [
      'an MFA challenge',
      (client: Stub, r: ReturnType<typeof mount>['result']) => {
        client.mfaChallenge.mockResolvedValue({ ...SIGNED_IN, admin: OTHER })
        return r.current.auth.mfaChallenge('temp-secret', '123456')
      }
    ]
  ])(
    'keeps the session %s established while a logout was still pending',
    async (_name, establish) => {
      // Arrange
      const client = stub()
      const closing = deferred<void>()
      client.logout.mockReturnValue(closing.promise)
      const { result } = mount(client)
      await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
      let logout: Promise<void> = Promise.resolve()
      act(() => {
        logout = result.current.auth.logout()
      })

      // Act
      await act(async () => {
        await establish(client, result)
      })
      await act(async () => {
        closing.resolve()
        await logout
      })

      // Assert
      expect(result.current.session.status).toBe('authenticated')
      expect(result.current.session.admin).toBe(OTHER)
    }
  )

  it('ends the session when a revalidation answered while the logout was still pending', async () => {
    // Arrange
    const client = stub()
    const closing = deferred<void>()
    client.logout.mockReturnValue(closing.promise)
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    let logout: Promise<void> = Promise.resolve()
    act(() => {
      logout = result.current.auth.logout()
    })
    client.getMe.mockResolvedValue({ ...ADMIN })

    // Act
    await act(async () => {
      await result.current.session.refresh()
    })
    await act(async () => {
      closing.resolve()
      await logout
    })

    // Assert
    expect(result.current.session.status).toBe('unauthenticated')
    expect(result.current.session.admin).toBeNull()
  })

  it('drops a revalidation still pending when the logout finishes', async () => {
    // Arrange
    const client = stub()
    const closing = deferred<void>()
    const late = deferred<typeof ADMIN>()
    client.logout.mockReturnValue(closing.promise)
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    let logout: Promise<void> = Promise.resolve()
    act(() => {
      logout = result.current.auth.logout()
    })
    client.getMe.mockReturnValue(late.promise)
    let revalidation: Promise<void> = Promise.resolve()
    act(() => {
      revalidation = result.current.session.refresh()
    })

    // Act
    await act(async () => {
      closing.resolve()
      await logout
    })
    await act(async () => {
      late.resolve({ ...ADMIN })
      await revalidation
    })

    // Assert
    expect(result.current.session.status).toBe('unauthenticated')
    expect(result.current.session.admin).toBeNull()
  })

  it('drops the mount probe that was still pending when a logout finished', async () => {
    // Arrange
    const client = stub()
    const first = deferred<typeof ADMIN>()
    client.getMe.mockReturnValue(first.promise)
    const { result } = mount(client)

    // Act
    await act(async () => {
      await result.current.auth.logout()
    })
    await act(async () => {
      first.resolve(ADMIN)
      await first.promise
    })

    // Assert
    expect(result.current.session.status).toBe('unauthenticated')
    expect(result.current.session.admin).toBeNull()
  })

  it('ends the session when the first of two overlapping logouts finishes and keeps a sign-in made before the second', async () => {
    // Arrange
    const client = stub()
    const first = deferred<void>()
    const second = deferred<void>()
    client.logout.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    client.login.mockResolvedValue({ ...SIGNED_IN, admin: OTHER })
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    let logouts: Promise<void>[] = []
    act(() => {
      logouts = [result.current.auth.logout(), result.current.auth.logout()]
    })

    // Act
    await act(async () => {
      first.resolve()
      await logouts[0]
    })
    const afterFirst = result.current.session.status
    await act(async () => {
      await result.current.auth.login({ email: 'two@example.com', password: 'pw' })
    })
    await act(async () => {
      second.resolve()
      await logouts[1]
    })

    // Assert
    expect(afterFirst).toBe('unauthenticated')
    expect(result.current.session.status).toBe('authenticated')
    expect(result.current.session.admin).toBe(OTHER)
  })

  it('keeps the held administrator while a second login waits for its MFA code', async () => {
    // Arrange
    const client = stub()
    client.login.mockResolvedValue(CHALLENGE)
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))

    // Act
    await act(async () => {
      await result.current.auth.login({ email: 'two@example.com', password: 'pw' })
    })

    // Assert
    expect(result.current.session.admin).toBe(ADMIN)
    expect(result.current.session.status).toBe('authenticated')
  })

  it('drops the answer of a probe that a login overtook', async () => {
    // Arrange
    const client = stub()
    let release: (value: AuthPlatformUserClient) => void = () => undefined
    client.getMe.mockImplementation(
      () => new Promise<AuthPlatformUserClient>((resolve) => (release = resolve))
    )
    client.login.mockResolvedValue({ ...SIGNED_IN, admin: OTHER })
    const { result } = mount(client)

    // Act
    await act(async () => {
      await result.current.auth.login({ email: 'e', password: 'p' })
    })
    await act(async () => {
      release(ADMIN)
    })

    // Assert
    expect(result.current.session.admin).toBe(OTHER)
  })

  it.each([
    [
      'a login',
      (c: Stub, r: ReturnType<typeof mount>['result']) => {
        c.login.mockResolvedValue({ ...SIGNED_IN, admin: OTHER })
        return r.current.auth.login({ email: 'e', password: 'p' })
      },
      'authenticated'
    ],
    [
      'an MFA answer',
      (c: Stub, r: ReturnType<typeof mount>['result']) => {
        c.mfaChallenge.mockResolvedValue({ ...SIGNED_IN, admin: OTHER })
        return r.current.auth.mfaChallenge('temp', '123456')
      },
      'authenticated'
    ],
    [
      'a logout',
      (_c: Stub, r: ReturnType<typeof mount>['result']) => r.current.auth.logout(),
      'unauthenticated'
    ]
  ])(
    'drops the answer of a probe that %s overtook, even after a newer probe began',
    async (_n, act1, status) => {
      // Arrange
      const client = stub()
      const first = deferred<AuthPlatformUserClient>()
      const second = deferred<AuthPlatformUserClient>()
      client.getMe.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const { result } = mount(client)
      await act(async () => {
        await act1(client, result)
      })
      void act(() => {
        void result.current.session.refresh()
      })

      // Act
      await act(async () => {
        first.resolve(ADMIN)
        await first.promise
      })

      // Assert
      expect(result.current.session.status).toBe(status)
      expect(result.current.session.admin).not.toBe(ADMIN)
    }
  )

  it('ignores the refusal of a probe that a login overtook', async () => {
    // Arrange
    const client = stub()
    const expired = jest.fn()
    const first = deferred<AuthPlatformUserClient>()
    client.getMe.mockReturnValueOnce(first.promise)
    client.login.mockResolvedValue({ ...SIGNED_IN, admin: OTHER })
    const { result } = mount(client, expired)
    await act(async () => {
      await result.current.auth.login({ email: 'e', password: 'p' })
    })

    // Act
    await act(async () => {
      first.reject(new AuthClientError('no', 401))
      await first.promise.catch(() => undefined)
    })

    // Assert
    expect(result.current.session.status).toBe('authenticated')
    expect(result.current.session.admin).toBe(OTHER)
    expect(expired).not.toHaveBeenCalled()
  })

  it('probes again, and drops the old answer, when the client changes', async () => {
    // Arrange
    const first = stub()
    const second = stub()
    const slow = deferred<AuthPlatformUserClient>()
    first.getMe.mockReturnValueOnce(slow.promise)
    second.getMe.mockResolvedValue(OTHER)
    let current: Stub = first
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <PlatformAuthProvider client={current}>{children}</PlatformAuthProvider>
    )
    const { result, rerender } = renderHook(() => usePlatformSession(), { wrapper })

    // Act
    current = second
    rerender()
    await waitFor(() => expect(result.current.status).toBe('authenticated'))
    await act(async () => {
      slow.resolve(ADMIN)
      await slow.promise
    })

    // Assert
    expect(second.getMe).toHaveBeenCalledTimes(1)
    expect(result.current.admin).toBe(OTHER)
  })
})

describe('PlatformAuthProvider — revalidation', () => {
  it('ends the session and calls onSessionExpired when the server refuses a confirmed session', async () => {
    // Arrange
    const client = stub()
    const expired = jest.fn()
    const { result } = mount(client, expired)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))

    // Act
    await act(async () => {
      await result.current.session.refresh()
    })

    // Assert
    expect(result.current.session.status).toBe('unauthenticated')
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('ends the session and warns when onSessionExpired throws', async () => {
    // Arrange
    const client = stub()
    const expired = jest.fn(() => {
      throw new Error('consumer bug')
    })
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { result } = mount(client, expired)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))

    // Act
    await act(async () => {
      await result.current.session.refresh()
    })

    // Assert
    expect(result.current.session.status).toBe('unauthenticated')
    expect(result.current.session.admin).toBeNull()
    expect(warnSpy).toHaveBeenCalledWith(
      '[nest-auth] onSessionExpired callback threw:',
      expect.any(Error)
    )
    warnSpy.mockRestore()
  })

  it('calls onSessionExpired once for one lost session, under StrictMode', async () => {
    // Arrange
    const client = stub()
    const expired = jest.fn()
    configure({ reactStrictMode: true })
    const { result } = mount(client, expired)
    configure({ reactStrictMode: false })
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))

    // Act
    await act(async () => {
      await result.current.session.refresh()
    })

    // Assert
    expect(result.current.session.status).toBe('unauthenticated')
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it.each([[400], [408], [200]])(
    'keeps the session when the revalidation fails with a %i, which decides nothing about it',
    async (status) => {
      // Arrange
      const client = stub()
      const expired = jest.fn()
      const { result } = mount(client, expired)
      await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
      client.getMe.mockRejectedValue(new AuthClientError('unreadable', status))

      // Act
      await act(async () => {
        await result.current.session.refresh()
      })

      // Assert
      expect(result.current.session.status).toBe('authenticated')
      expect(expired).not.toHaveBeenCalled()
    }
  )

  it.each([[500], [503], [429]])(
    'keeps the session when the revalidation answers %i',
    async (status) => {
      // Arrange
      const client = stub()
      const expired = jest.fn()
      const { result } = mount(client, expired)
      await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
      client.getMe.mockRejectedValue(new AuthClientError('later', status))

      // Act
      await act(async () => {
        await result.current.session.refresh()
      })

      // Assert
      expect(result.current.session.status).toBe('authenticated')
      expect(result.current.session.admin).toBe(ADMIN)
      expect(expired).not.toHaveBeenCalled()
    }
  )

  it('keeps the session when the revalidation fails without a status', async () => {
    // Arrange
    const client = stub()
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    client.getMe.mockRejectedValue(new TypeError('network'))

    // Act
    await act(async () => {
      await result.current.session.refresh()
    })

    // Assert
    expect(result.current.session.status).toBe('authenticated')
  })

  it('calls the latest onSessionExpired, not the one from the first render', async () => {
    // Arrange
    const client = stub()
    const first = jest.fn()
    const second = jest.fn()
    let current = first
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <PlatformAuthProvider client={client} onSessionExpired={current}>
        {children}
      </PlatformAuthProvider>
    )
    const { result, rerender } = renderHook(() => usePlatformSession(), { wrapper })
    await waitFor(() => expect(result.current.status).toBe('authenticated'))
    current = second
    rerender()
    client.getMe.mockRejectedValue(new AuthClientError('no', 403))

    // Act
    await act(async () => {
      await result.current.refresh()
    })

    // Assert
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
  })
})

describe('platform hooks — outside a provider', () => {
  it('usePlatformSession names the provider it needs', () => {
    // Arrange
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    // Act
    const render = (): unknown => renderHook(() => usePlatformSession())

    // Assert
    expect(render).toThrow('usePlatformSession must be used within a PlatformAuthProvider')
    spy.mockRestore()
  })

  it('usePlatformAuth names the provider it needs', () => {
    // Arrange
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    // Act
    const render = (): unknown => renderHook(() => usePlatformAuth())

    // Assert
    expect(render).toThrow('usePlatformAuth must be used within a PlatformAuthProvider')
    spy.mockRestore()
  })
})
