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

/** The four values of a session that is over. */
function expectEnded(session: ReturnType<typeof usePlatformSession>): void {
  expect(session.admin).toBeNull()
  expect(session.mfaEnrollmentRequired).toBe(false)
  expect(session.status).toBe('unauthenticated')
  expect(session.lastValidation).toBeNull()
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

  // Scenario: the mount probe has not answered yet. Expected: status 'loading' with the flag false.
  // Why: the flag must never claim an enrolment duty before the server has said so.
  it('is false on the first render, while the probe is still pending', () => {
    // Arrange
    const client = stub()
    client.getMe.mockReturnValue(new Promise(() => undefined))

    // Act
    const { result } = mount(client)

    // Assert
    expect(result.current.session.status).toBe('loading')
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

  // Scenario: a login answer and an MFA-challenge answer that omit the flag, or carry it false.
  // Expected: the flag is false after each. Why: only an explicit `true` asks for enrolment.
  it.each([
    ['absent', {}],
    ['false', { mfaEnrollmentRequired: false }]
  ])('keeps the flag false when a login answer has it %s', async (_name, flag) => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))
    client.login.mockResolvedValue({ ...SIGNED_IN, ...flag })
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Act
    await act(async () => {
      await result.current.auth.login({ email: 'e', password: 'p' })
    })

    // Assert
    expect(result.current.session.status).toBe('authenticated')
    expect(result.current.session.mfaEnrollmentRequired).toBe(false)
  })

  it.each([
    ['absent', {}],
    ['false', { mfaEnrollmentRequired: false }]
  ])('keeps the flag false when a challenge answer has it %s', async (_name, flag) => {
    // Arrange
    const client = stub()
    client.getMe.mockRejectedValue(new AuthClientError('no', 401))
    client.mfaChallenge.mockResolvedValue({ ...SIGNED_IN, ...flag })
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('unauthenticated'))

    // Act
    await act(async () => {
      await result.current.auth.mfaChallenge('temp', '123456')
    })

    // Assert
    expect(result.current.session.status).toBe('authenticated')
    expect(result.current.session.mfaEnrollmentRequired).toBe(false)
  })

  // Scenario: a confirmed administrator whose flag was true, then a 401 probe, and separately a
  // logout. Expected: the ended session is no administrator, no duty, 'unauthenticated', no stamp.
  it('ends the session with all four values reset after a 401 probe and after a logout', async () => {
    // Arrange
    const client = stub()
    client.getMe.mockResolvedValue({ ...ADMIN, mfaEnrollmentRequired: true })
    const { result } = mount(client)
    await waitFor(() => expect(result.current.session.status).toBe('authenticated'))
    expect(result.current.session.mfaEnrollmentRequired).toBe(true)

    // Act: the server ends the session.
    client.getMe.mockRejectedValue(new AuthClientError('gone', 401))
    await act(async () => {
      await result.current.session.refresh()
    })

    // Assert
    expectEnded(result.current.session)

    // Act: sign in again with the duty, then sign out.
    client.login.mockResolvedValue({ ...SIGNED_IN, mfaEnrollmentRequired: true })
    await act(async () => {
      await result.current.auth.login({ email: 'e', password: 'p' })
    })
    expect(result.current.session.mfaEnrollmentRequired).toBe(true)
    await act(async () => {
      await result.current.auth.logout()
    })

    // Assert
    expectEnded(result.current.session)
  })
})
