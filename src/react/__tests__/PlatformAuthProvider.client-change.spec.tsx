/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * Unit tests for `PlatformAuthProvider` when the client is replaced while an action is pending, and
 * when a revalidation fails because a rotation could not answer.
 */

import { act, renderHook, waitFor } from '@testing-library/react'
import { type ReactNode, useContext } from 'react'

import type { PlatformAuthClient } from '../../client'
import { AuthClientError, type AuthPlatformUserClient } from '../../shared'
import { PlatformAuthContext } from '../platformContext'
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
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <PlatformAuthProvider
      client={client}
      {...(onSessionExpired === undefined ? {} : { onSessionExpired })}
    >
      {children}
    </PlatformAuthProvider>
  )
  return renderHook(() => ({ session: usePlatformSession(), auth: usePlatformAuth() }), { wrapper })
}

/** A promise the test settles by hand. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/** A provider whose client the test swaps, and the hooks inside it. */
function mountSwappable(first: Stub, onSessionExpired?: () => void) {
  let current: Stub = first
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <PlatformAuthProvider
      client={current}
      {...(onSessionExpired === undefined ? {} : { onSessionExpired })}
    >
      {children}
    </PlatformAuthProvider>
  )
  const rendered = renderHook(
    () => ({
      session: usePlatformSession(),
      auth: usePlatformAuth(),
      value: useContext(PlatformAuthContext)
    }),
    { wrapper }
  )
  return {
    result: rendered.result,
    swapTo: (next: Stub): void => {
      current = next
      rendered.rerender()
    }
  }
}

describe('PlatformAuthProvider — an answer from a client the provider no longer holds', () => {
  it('lets no method of a replaced context value disturb the probe of the client now held', async () => {
    // Arrange
    const first = stub()
    first.login.mockResolvedValue(SIGNED_IN)
    first.mfaChallenge.mockResolvedValue(SIGNED_IN)
    first.getMe.mockResolvedValueOnce(ADMIN).mockRejectedValue(new AuthClientError('gone', 401))
    const expired = jest.fn()
    const probe = deferred<AuthPlatformUserClient>()
    const second = stub()
    second.getMe.mockReturnValueOnce(probe.promise)
    const { result, swapTo } = mountSwappable(first, expired)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    const methods = Object.values(result.current.value ?? {}).filter(
      (member) => typeof member === 'function'
    )
    swapTo(second)
    expect(methods.length).toBeGreaterThan(0)

    // Act
    for (const method of methods) {
      await act(async () => {
        try {
          await Reflect.apply(method, undefined, [{ email: 'a@example.com', password: 'pw' }, '1'])
        } catch {
          // A replaced client may refuse; only the provider state is under test.
        }
      })
      expect(result.current.session.status).toBe('loading')
      expect(result.current.session.admin).toBeNull()
    }
    await act(async () => {
      probe.resolve(OTHER)
      await probe.promise
    })

    // Assert
    expect(result.current.session.admin).toBe(OTHER)
    expect(expired).not.toHaveBeenCalled()
  })

  it('ignores the login of a replaced client and returns its administrator to the caller', async () => {
    // Arrange
    const first = stub()
    const second = stub()
    second.getMe.mockResolvedValue(OTHER)
    const pending = deferred<typeof SIGNED_IN>()
    first.login.mockReturnValueOnce(pending.promise)
    const { result, swapTo } = mountSwappable(first)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    const login = result.current.auth.login({ email: 'a@example.com', password: 'pw' })
    swapTo(second)
    await waitFor(() => expect(result.current.session.admin).toBe(OTHER))

    // Act
    let returned: unknown
    await act(async () => {
      pending.resolve(SIGNED_IN)
      returned = await login
    })

    // Assert
    expect(returned).toEqual({ admin: ADMIN })
    expect(result.current.session.admin).toBe(OTHER)
  })

  it('returns the challenge of a replaced client without touching the state', async () => {
    // Arrange
    const first = stub()
    const second = stub()
    second.getMe.mockResolvedValue(OTHER)
    const pending = deferred<typeof CHALLENGE>()
    first.login.mockReturnValueOnce(pending.promise)
    const { result, swapTo } = mountSwappable(first)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    const login = result.current.auth.login({ email: 'a@example.com', password: 'pw' })
    swapTo(second)
    await waitFor(() => expect(result.current.session.admin).toBe(OTHER))

    // Act
    let returned: unknown
    await act(async () => {
      pending.resolve(CHALLENGE)
      returned = await login
    })

    // Assert
    expect(returned).toEqual(CHALLENGE)
    expect(result.current.session.admin).toBe(OTHER)
  })

  it('ignores the MFA answer of a replaced client', async () => {
    // Arrange
    const first = stub()
    const second = stub()
    second.getMe.mockResolvedValue(OTHER)
    const pending = deferred<typeof SIGNED_IN>()
    first.mfaChallenge.mockReturnValueOnce(pending.promise)
    const { result, swapTo } = mountSwappable(first)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    const challenge = result.current.auth.mfaChallenge('temp-secret', '123456')
    swapTo(second)
    await waitFor(() => expect(result.current.session.admin).toBe(OTHER))

    // Act
    let returned: unknown
    await act(async () => {
      pending.resolve(SIGNED_IN)
      returned = await challenge
    })

    // Assert
    expect(returned).toEqual({ admin: ADMIN })
    expect(result.current.session.admin).toBe(OTHER)
  })

  it('keeps the replacement session when the old client finishes its logout', async () => {
    // Arrange
    const first = stub()
    const second = stub()
    second.getMe.mockResolvedValue(OTHER)
    const pending = deferred<undefined>()
    first.logout.mockReturnValueOnce(pending.promise)
    const { result, swapTo } = mountSwappable(first)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    const logout = result.current.auth.logout()
    swapTo(second)
    await waitFor(() => expect(result.current.session.admin).toBe(OTHER))

    // Act
    await act(async () => {
      pending.resolve(undefined)
      await logout
    })

    // Assert
    expect(result.current.session.admin).toBe(OTHER)
  })
})

describe('PlatformAuthProvider — a replacement client that has not confirmed the session', () => {
  it.each([0, 429, 503])(
    'does not keep the previous administrator when the new client answers status %i',
    async (status) => {
      // Arrange
      const first = stub()
      const second = stub()
      second.getMe.mockRejectedValue(new AuthClientError('unavailable', status))
      const expired = jest.fn()
      const { result, swapTo } = mountSwappable(first, expired)
      await waitFor(() => expect(result.current.session.admin).toBe(ADMIN))

      // Act
      swapTo(second)
      await waitFor(() => expect(second.getMe).toHaveBeenCalledTimes(1))

      // Assert
      await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))
      expect(result.current.session.admin).toBeNull()
      expect(expired).not.toHaveBeenCalled()
    }
  )
})

describe('PlatformAuthProvider — a revalidation whose rotation could not answer', () => {
  it.each([0, 429, 500, 503])(
    'keeps the session, and does not call onSessionExpired, for an error of status %i',
    async (status) => {
      /* The client reports a rotation that decided nothing about the session with these statuses. */
      // Arrange
      const client = stub()
      const onSessionExpired = jest.fn()
      const { result } = mount(client, onSessionExpired)
      await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
      client.getMe.mockRejectedValueOnce(new AuthClientError('Refresh failed: unavailable', status))

      // Act
      await act(async () => {
        await result.current.session.refresh()
      })

      // Assert
      expect(result.current.session.status).toBe('authenticated')
      expect(result.current.session.admin).toBe(ADMIN)
      expect(onSessionExpired).not.toHaveBeenCalled()
    }
  )
})
