/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * Unit tests for the `mfaEnrollmentRequired` flag `PlatformAuthProvider` and `usePlatformSession`
 * expose, over a stub client: the mount probe, a login, a challenge answer and the sign-out.
 */

import { act, renderHook, waitFor } from '@testing-library/react'
import { type ReactNode } from 'react'

import type { PlatformAuthClient } from '../../client'
import { AuthClientError, type AuthPlatformUserClient } from '../../shared'
import { PlatformAuthProvider } from '../PlatformAuthProvider'
import { usePlatformAuth } from '../usePlatformAuth'
import { usePlatformSession } from '../usePlatformSession'

const ADMIN = { id: 'a1', email: 'root@example.com', name: 'Root' } as AuthPlatformUserClient
const SIGNED_IN = { admin: ADMIN, accessToken: 'access', refreshToken: 'refresh' }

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
function mount(client: Stub) {
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <PlatformAuthProvider client={client}>{children}</PlatformAuthProvider>
  )
  return renderHook(() => ({ session: usePlatformSession(), auth: usePlatformAuth() }), { wrapper })
}

describe('PlatformAuthProvider — the enrolment flag', () => {
  it('is false until the server says otherwise, and while signed out', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))

    // Act
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Assert
    expect(result.current.session.mfaEnrollmentRequired).toBe(false)
  })

  it('takes the flag from the probe, and clears it when the server stops asking', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockResolvedValue({ ...ADMIN, mfaEnrollmentRequired: true })
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    expect(result.current.session.mfaEnrollmentRequired).toBe(true)

    // Act
    client.getMe.mockResolvedValue({ ...ADMIN, mfaEnrollmentRequired: false })
    await act(async () => {
      await result.current.session.refresh()
    })

    // Assert
    expect(result.current.session.mfaEnrollmentRequired).toBe(false)
  })

  it('takes the flag from a login, and drops it on logout', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))
    client.login.mockResolvedValue({ ...SIGNED_IN, mfaEnrollmentRequired: true })
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Act
    await act(async () => {
      await result.current.auth.login({ email: 'e', password: 'p' })
    })
    const afterLogin = result.current.session.mfaEnrollmentRequired
    await act(async () => {
      await result.current.auth.logout()
    })

    // Assert
    expect(afterLogin).toBe(true)
    expect(result.current.session.mfaEnrollmentRequired).toBe(false)
  })

  it('takes the flag from the MFA challenge answer', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))
    client.mfaChallenge.mockResolvedValue({ ...SIGNED_IN, mfaEnrollmentRequired: true })
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Act
    await act(async () => {
      await result.current.auth.mfaChallenge('temp', '123456')
    })

    // Assert
    expect(result.current.session.mfaEnrollmentRequired).toBe(true)
  })
})
