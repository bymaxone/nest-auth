/**
 * Context of the platform session: the value shape and the context object.
 *
 * React layer. The platform plane has its own context, apart from the tenant one, so a console and a
 * dashboard can share a tree without reading each other's session.
 */

import { createContext } from 'react'

import type { PlatformLoginInput } from '@bymax-one/nest-auth/client'
import type { AuthPlatformUserClient, MfaChallengeResult } from '@bymax-one/nest-auth/shared'

import type { AuthStatus } from './context'

/** What a completed sign-in leaves the caller: the administrator, and no token. */
export interface PlatformSignedIn {
  /** The administrator the session belongs to. */
  admin: AuthPlatformUserClient
}

/** What the platform provider exposes. */
export interface PlatformAuthContextValue {
  /** The signed-in administrator, or `null` without a session. */
  admin: AuthPlatformUserClient | null
  /** `'loading'` until the first probe settles. */
  status: AuthStatus
  /** `status === 'loading'`. */
  isLoading: boolean
  /**
   * `true` while the server's `platform.mfa` is `'required'` and the administrator has not enrolled:
   * route them to enrolment, since every other platform route answers `auth.mfa_enrollment_required`.
   */
  mfaEnrollmentRequired: boolean
  /** When the server last confirmed the session, or `null`. */
  lastValidation: Date | null
  /**
   * Signs in. Resolves with the MFA challenge, unchanged, when the account needs a code: pass its
   * `mfaTempToken` to {@link PlatformAuthContextValue.mfaChallenge} and keep it nowhere else.
   */
  login: (input: PlatformLoginInput) => Promise<MfaChallengeResult | PlatformSignedIn>
  /** Completes a sign-in that asked for a code. */
  mfaChallenge: (mfaTempToken: string, code: string) => Promise<PlatformSignedIn>
  /** Ends the session. The local state ends even when the server cannot be reached. */
  logout: () => Promise<void>
  /** Asks the server whether the session still stands. */
  refresh: () => Promise<void>
}

/** The platform session context; `null` outside a provider. */
export const PlatformAuthContext = createContext<PlatformAuthContextValue | null>(null)
