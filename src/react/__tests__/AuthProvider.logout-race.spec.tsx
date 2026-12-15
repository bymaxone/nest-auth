/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * `AuthProvider.logout` — a logout still in flight when another account signs in.
 *
 * The server ended the session that asked, not the one that signed in meanwhile, so the local state
 * must keep the new account. Kept apart from `AuthProvider.spec.tsx` because that file is over the
 * size limit.
 */

import { act, renderHook } from '@testing-library/react'
import { useContext, type ReactNode } from 'react'

import { AuthClientError } from '../../shared'
import { AuthProvider } from '../AuthProvider'
import { AuthContext, type AuthContextValue } from '../context'

import { createMockClient, MOCK_AUTH_RESULT, MOCK_USER } from './_testHelpers'

const OTHER = { ...MOCK_USER, id: 'user-uuid-2' }

describe('AuthProvider.logout — another account signs in while it is in flight', () => {
  it.each([
    ['resolves', (finish: () => void) => finish()],
    [
      'is answered with a 401',
      (_finish: () => void, fail: (e: Error) => void) => {
        fail(new AuthClientError('Request failed with status 401', 401))
      }
    ]
  ])(
    'keeps the new account signed in when the logout of the previous one %s',
    async (_label, settle) => {
      const client = createMockClient()
      client.getMe.mockResolvedValue(MOCK_USER)
      client.login.mockResolvedValue({ ...MOCK_AUTH_RESULT, user: OTHER })
      let finish: () => void = () => undefined
      let fail: (e: Error) => void = () => undefined
      client.logout.mockReturnValueOnce(
        new Promise<void>((resolve, reject) => {
          finish = resolve
          fail = reject
        })
      )
      const { result } = renderHook<AuthContextValue | null, unknown>(
        () => useContext(AuthContext),
        {
          wrapper: ({ children }: { children: ReactNode }) => (
            <AuthProvider client={client}>{children}</AuthProvider>
          )
        }
      )
      await act(async () => {
        await Promise.resolve()
      })
      let pending: Promise<void> = Promise.resolve()
      act(() => {
        pending = result.current?.logout() ?? Promise.resolve()
      })
      await act(async () => {
        await result.current?.login('b@example.test', 'pw')
      })
      await act(async () => {
        settle(finish, fail)
        await pending.catch(() => undefined)
      })
      expect(result.current?.status).toBe('authenticated')
      expect(result.current?.user?.id).toBe('user-uuid-2')
    }
  )
})
