/**
 * Provider of the platform administrator's session.
 *
 * React layer. It holds the administrator and a status, nothing else: the token pair lives in the
 * client's store, and the MFA challenge token passes through the caller without being kept. There
 * is no revalidation timer; a host that wants one calls `refresh()`, and learns that the session
 * ended from `onSessionExpired`.
 */

import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'

import type { PlatformAuthClient } from '@bymax-one/nest-auth/client'
import {
  AuthClientError,
  type AuthPlatformUserClient,
  type MfaChallengeResult
} from '@bymax-one/nest-auth/shared'

import type { AuthStatus } from './context'
import {
  PlatformAuthContext,
  type PlatformAuthContextValue,
  type PlatformSignedIn
} from './platformContext'

/** Props of {@link PlatformAuthProvider}. */
export interface PlatformAuthProviderProps {
  /** The client the provider drives; build it once, outside the render. */
  client: PlatformAuthClient
  /** Called when the server ends a session this provider had confirmed. */
  onSessionExpired?: () => void
  /** The subtree that reads the session. */
  children: ReactNode
}

interface PlatformState {
  admin: AuthPlatformUserClient | null
  mfaEnrollmentRequired: boolean
  status: AuthStatus
  lastValidation: Date | null
}

const INITIAL: PlatformState = {
  admin: null,
  mfaEnrollmentRequired: false,
  status: 'loading',
  lastValidation: null
}

/** The state of a session the server has ended, or that never was: no administrator, no duty. */
const ENDED: PlatformState = {
  admin: null,
  mfaEnrollmentRequired: false,
  status: 'unauthenticated',
  lastValidation: null
}

/** The statuses that say the session is gone; any other failure decides nothing about it. */
const FINAL_STATUSES: readonly number[] = [401, 403, 404]

/** A server answer that ends the session: a refusal, never a throttle, an outage or a bad body. */
const isFinalAnswer = (error: unknown): boolean =>
  error instanceof AuthClientError && FINAL_STATUSES.includes(error.status)

/** The state that follows a server answer naming an administrator, stamped with the time of it. */
function settled(admin: AuthPlatformUserClient, mfaEnrollmentRequired: boolean): PlatformState {
  return { admin, mfaEnrollmentRequired, status: 'authenticated', lastValidation: new Date() }
}

/** What the probe hook hands the provider. */
interface PlatformProbe {
  state: PlatformState
  /** The counter a newer action bumps so an older answer changes nothing. */
  generation: { current: number }
  setState: (state: PlatformState) => void
  probe: (signal?: AbortSignal) => Promise<void>
}

/**
 * Calls the host's `onSessionExpired`, keeping a throw from it out of the state transition that
 * follows: the session is over whether or not the host's callback copes.
 *
 * @param callback - The host's callback, when it gave one.
 */
function signalSessionExpired(callback: (() => void) | undefined): void {
  try {
    callback?.()
  } catch (callbackError) {
    console.warn('[nest-auth] onSessionExpired callback threw:', callbackError)
  }
}

/**
 * Holds the session state and the probe that fills it, and runs the probe once on mount.
 *
 * @param client - The platform client.
 * @param expired - The latest `onSessionExpired`, read at the moment a session ends.
 * @returns The state, the stale-answer counter, `setState` and `probe`.
 */
function usePlatformProbe(
  client: PlatformAuthClient,
  expired: { current: (() => void) | undefined }
): PlatformProbe {
  const [state, setState] = useState<PlatformState>(INITIAL)
  const latest = useRef(state)
  latest.current = state
  const generation = useRef(0)

  const probe = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      const mine = ++generation.current
      try {
        // The answer is held whole: it is the administrator plus the flag the server computed.
        const admin = await client.getMe(signal === undefined ? undefined : { signal })
        if (mine === generation.current) {
          setState(settled(admin, admin.mfaEnrollmentRequired === true))
        }
      } catch (error) {
        if (mine !== generation.current) return
        if (isFinalAnswer(error)) {
          if (latest.current.admin !== null) signalSessionExpired(expired.current)
          setState(ENDED)
        } else {
          setState((held) =>
            held.status === 'loading' ? { ...held, status: 'unauthenticated' } : held
          )
        }
      }
    },
    [client, expired]
  )

  useEffect(() => {
    // A replacement client has not confirmed the administrator the previous one did.
    setState(INITIAL)
    const controller = new AbortController()
    void probe(controller.signal)
    return (): void => {
      controller.abort()
      generation.current += 1
    }
  }, [probe])

  return { state, generation, setState, probe }
}

/**
 * Ends the platform session on the server, then clears the provider state.
 *
 * The state is cleared unless a sign-in (`login` or `mfaChallenge`) completed after the logout
 * began: that one replaced the session being ended, and the client kept its newer tokens. A
 * revalidation does not count as a sign-in, and one still in flight is dropped so its late
 * answer cannot restore the session that was just closed.
 *
 * @param client - The platform client whose `logout` runs.
 * @param isCurrent - Whether the provider still holds `client`; a replaced client's logout ends
 *   its own session and touches nothing the provider shares.
 * @param signedIn - The administrator the latest sign-in produced.
 * @param generation - The counter a newer action bumps so an older answer changes nothing.
 * @param setState - Replaces the provider state.
 */
async function endSession(
  client: PlatformAuthClient,
  isCurrent: () => boolean,
  signedIn: { current: AuthPlatformUserClient | null },
  generation: PlatformProbe['generation'],
  setState: PlatformProbe['setState']
): Promise<void> {
  if (!isCurrent()) {
    await client.logout()
    return
  }
  generation.current += 1
  const closing = signedIn.current
  try {
    await client.logout()
  } finally {
    if (isCurrent() && closing === signedIn.current) {
      generation.current += 1
      setState(ENDED)
    }
  }
}

/**
 * Provides the platform session to the subtree.
 *
 * On mount it asks the server who the administrator is. A request that finishes after a newer
 * action began, or after the provider unmounted, changes nothing. A replacement
 * client starts over from the loading state, so the administrator the previous one confirmed is not
 * kept when the new one cannot answer.
 *
 * @param props - See {@link PlatformAuthProviderProps}.
 */
export function PlatformAuthProvider({
  client,
  onSessionExpired,
  children
}: PlatformAuthProviderProps): ReactElement {
  const expired = useRef(onSessionExpired)
  expired.current = onSessionExpired
  const { state, generation, setState, probe } = usePlatformProbe(client, expired)
  /** The administrator the latest sign-in produced; only `login` and `mfaChallenge` write it. */
  const signedIn = useRef<AuthPlatformUserClient | null>(null)
  /** The client the provider holds now: an answer from an earlier one no longer concerns it. */
  const heldClient = useRef(client)
  heldClient.current = client

  const value = useMemo<PlatformAuthContextValue>(
    () => ({
      ...state,
      isLoading: state.status === 'loading',
      async login(input): Promise<MfaChallengeResult | PlatformSignedIn> {
        const result = await client.login(input)
        if (heldClient.current !== client)
          return 'mfaRequired' in result ? result : { admin: result.admin }
        generation.current += 1
        if ('mfaRequired' in result) return result
        signedIn.current = result.admin
        setState(settled(result.admin, result.mfaEnrollmentRequired === true))
        return { admin: result.admin }
      },
      async mfaChallenge(mfaTempToken, code): Promise<PlatformSignedIn> {
        const result = await client.mfaChallenge(mfaTempToken, code)
        if (heldClient.current !== client) return { admin: result.admin }
        generation.current += 1
        signedIn.current = result.admin
        setState(settled(result.admin, result.mfaEnrollmentRequired === true))
        return { admin: result.admin }
      },
      logout: (): Promise<void> =>
        endSession(client, () => heldClient.current === client, signedIn, generation, setState),
      async refresh(): Promise<void> {
        if (heldClient.current === client) await probe()
      }
    }),
    [client, generation, probe, setState, state]
  )

  return <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>
}
