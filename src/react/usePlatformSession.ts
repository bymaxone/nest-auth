/**
 * Read-only view of the platform session.
 *
 * React layer. The state half of the platform context; the actions are in `usePlatformAuth`.
 */

import { useContext } from 'react'

import { PlatformAuthContext, type PlatformAuthContextValue } from './platformContext'

/** What {@link usePlatformSession} returns: the state of the session and the means to recheck it. */
export type UsePlatformSessionResult = Pick<
  PlatformAuthContextValue,
  'admin' | 'status' | 'isLoading' | 'lastValidation' | 'mfaEnrollmentRequired' | 'refresh'
>

/**
 * Reads the platform session.
 *
 * @returns The administrator, the status and the recheck.
 * @throws {Error} Outside a `PlatformAuthProvider`.
 */
export function usePlatformSession(): UsePlatformSessionResult {
  const context = useContext(PlatformAuthContext)
  if (context === null) {
    throw new Error('usePlatformSession must be used within a PlatformAuthProvider')
  }
  const { admin, status, isLoading, lastValidation, mfaEnrollmentRequired, refresh } = context
  return { admin, status, isLoading, lastValidation, mfaEnrollmentRequired, refresh }
}
