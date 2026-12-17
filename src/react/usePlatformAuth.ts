/**
 * Actions on the platform session.
 *
 * React layer. The action half of the platform context; the state is in `usePlatformSession`.
 */

import { useContext } from 'react'

import { PlatformAuthContext, type PlatformAuthContextValue } from './platformContext'

/** What {@link usePlatformAuth} returns. */
export type UsePlatformAuthResult = Pick<
  PlatformAuthContextValue,
  'login' | 'mfaChallenge' | 'logout'
>

/**
 * The platform sign-in, MFA completion and sign-out.
 *
 * @returns The three actions.
 * @throws {Error} Outside a `PlatformAuthProvider`.
 */
export function usePlatformAuth(): UsePlatformAuthResult {
  const context = useContext(PlatformAuthContext)
  if (context === null) {
    throw new Error('usePlatformAuth must be used within a PlatformAuthProvider')
  }
  const { login, mfaChallenge, logout } = context
  return { login, mfaChallenge, logout }
}
