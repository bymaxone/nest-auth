/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * What the mount probe's late answer does once something else has already signed the user in.
 *
 * The probe is the one revalidation that is allowed to find nobody signed in: a 401 there means
 * "no session", not "the session expired", so it must never call `onSessionExpired`. The status it
 * is compared against is read when the answer ARRIVES, not when the probe starts, so a slow probe
 * overtaken by a successful `refresh()` meets an authenticated status on its way in.
 */

import { act, renderHook } from '@testing-library/react'
import { useContext, type ReactNode } from 'react'

import { AuthClientError } from '../../shared'
import { AuthProvider } from '../AuthProvider'
import { AuthContext, type AuthContextValue } from '../context'

import { createMockClient, MOCK_USER } from './_testHelpers'

describe('AuthProvider mount probe answering late', () => {
  // Scenario: the mount probe is still pending, `refresh()` succeeds (status becomes
  // authenticated, and a revalidation does not move the session generation), then the probe
  // answers 401. Expected: `onSessionExpired` is NOT called, and the session the refresh signed in
  // stays. Why: the refresh aborted the probe when it started, so the probe's answer belongs to a
  // request nobody waits for; and the probe is an initial fetch, where a 401 means "not signed in",
  // never an expiry.
  it('does not signal an expiry, nor drop the session, when the probe answers 401 after a refresh signed the user in', async () => {
    const client = createMockClient()
    let rejectProbe!: (reason: unknown) => void
    client.getMe.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectProbe = reject
      })
    )
    client.getMe.mockResolvedValueOnce(MOCK_USER)
    const onSessionExpired = jest.fn()
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <AuthProvider client={client} revalidateInterval={0} onSessionExpired={onSessionExpired}>
        {children}
      </AuthProvider>
    )
    const { result } = renderHook(() => useContext(AuthContext) as AuthContextValue, { wrapper })

    await act(async () => {
      await result.current.refresh()
    })
    expect(result.current.status).toBe('authenticated')

    await act(async () => {
      rejectProbe(new AuthClientError('no session', 401))
      await Promise.resolve()
    })

    expect(onSessionExpired).not.toHaveBeenCalled()
    expect(result.current.status).toBe('authenticated')
  })
})
