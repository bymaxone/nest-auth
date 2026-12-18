/**
 * @bymax-one/nest-auth/react — Public API of the React subpath.
 *
 * AuthProvider + three hooks that wire the typed `AuthClient` from
 * `@bymax-one/nest-auth/client` into a React component tree. The
 * surface is narrow on purpose: everything a standard app needs for
 * session-aware rendering and auth flows, and nothing that would tie
 * consumers to implementation details of the provider.
 *
 * Peer dependency: `react ^19`. Zero other runtime dependencies.
 */

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export { AuthProvider } from './AuthProvider'
export type { AuthProviderProps } from './AuthProvider'

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export { useSession } from './useSession'
export type { UseSessionResult } from './useSession'

export { useAuth } from './useAuth'
export type { UseAuthResult } from './useAuth'

export { useAuthStatus } from './useAuthStatus'
export type { UseAuthStatusResult } from './useAuthStatus'

export { useMfa } from './useMfa'
export type { UseMfaResult } from './useMfa'

export { useSessions } from './useSessions'
export type { UseSessionsResult } from './useSessions'

export { usePendingEmailChange } from './usePendingEmailChange'
export type { PendingEmailChangeClient, UsePendingEmailChangeResult } from './usePendingEmailChange'

export { PlatformAuthProvider } from './PlatformAuthProvider'
export type { PlatformAuthProviderProps } from './PlatformAuthProvider'

export { usePlatformSession } from './usePlatformSession'
export type { UsePlatformSessionResult } from './usePlatformSession'

export { usePlatformAuth } from './usePlatformAuth'
export type { UsePlatformAuthResult } from './usePlatformAuth'

export type { PlatformAuthContextValue, PlatformSignedIn } from './platformContext'

export { WorkspaceProvider } from './WorkspaceProvider'
export type { WorkspaceProviderClient, WorkspaceProviderProps } from './WorkspaceProvider'

export { useWorkspaces } from './useWorkspaces'
export type {
  AuthWorkspacesOptions,
  WorkspaceRefusalCode,
  WorkspacesContextValue,
  WorkspacesStatus
} from './workspaceContext'

// ---------------------------------------------------------------------------
// Context types
// ---------------------------------------------------------------------------
//
// The `AuthContext` runtime value is intentionally NOT re-exported —
// consumers should always go through the hooks (which include the
// "used outside provider" guard). Only the shape types are public so
// that custom wrappers and higher-order components can annotate
// themselves against the provider's value.
export type { AuthContextValue, AuthStatus } from './context'
