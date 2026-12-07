/**
 * @fileoverview What a guard of this library established about a request, and where a later guard or
 * parameter decorator may read it from.
 *
 * Over HTTP the request is the server's own object, and over WebSocket the same position holds the
 * server's socket, so their properties are read directly. Under any other context type that position
 * holds what arrived with the call, so only what a guard of this library recorded here is read.
 *
 * @layer Utility
 */

import type { ExecutionContext } from '@nestjs/common'

import type { CurrentWorkspaceContext } from '../decorators/current-workspace.decorator'
import type { ApiKeyPrincipal } from '../interfaces/api-key-repository.interface'
import type { DashboardJwtPayload, PlatformJwtPayload } from '../interfaces/jwt-payload.interface'

/** One thing a guard attaches to a request. */
interface Attachment<T> {
  /** Records what a guard established and returns it, for the property the guard also sets. */
  remember<V extends T>(request: object, value: V): V
  /** Reads it back in the way the context type allows. */
  of(context: ExecutionContext): T | undefined
  /**
   * Whether the call holds something that cannot be taken at its word, so a guard that lets an
   * anonymous caller through must refuse it instead: outside HTTP and WebSocket, a value no guard
   * of this library recorded, or, except on a message transport, no object to record on at all.
   */
  unconfirmed(context: ExecutionContext): boolean
}

function attachment<T>(property: (request: unknown) => T | undefined): Attachment<T> {
  const recorded = new WeakMap<object, T>()
  // The server's own request or socket, whose properties are read directly.
  const isServerOwned = (context: ExecutionContext): boolean => {
    const type = context.getType<string>()
    return type === 'http' || type === 'ws'
  }
  return {
    remember<V extends T>(request: object, value: V): V {
      recorded.set(request, value)
      return value
    },
    of(context: ExecutionContext): T | undefined {
      const request = context.switchToHttp().getRequest<unknown>()
      if (isServerOwned(context)) return property(request)
      return recorded.get(request as object)
    },
    unconfirmed(context: ExecutionContext): boolean {
      if (isServerOwned(context)) return false
      const request = context.switchToHttp().getRequest<unknown>()
      // A message that is not an object carries no identity, so it is anonymous. Elsewhere, no
      // object leaves nothing to tell an anonymous caller from an authenticated one.
      if (typeof request !== 'object' || request === null) {
        return context.getType<string>() !== 'rpc'
      }
      return !recorded.has(request) && Boolean(property(request))
    }
  }
}

/** The identity of the caller; `null` when an optional guard found no credential. */
export const attachedUser = attachment<DashboardJwtPayload | PlatformJwtPayload | null>(
  (request) => (request as { user?: DashboardJwtPayload | PlatformJwtPayload | null }).user
)

/** The workspace membership `WorkspaceGuard` resolved. */
export const attachedWorkspace = attachment<CurrentWorkspaceContext>(
  (request) => (request as { workspace?: CurrentWorkspaceContext }).workspace
)

/** The principal `ApiKeyGuard` verified. */
export const attachedApiKey = attachment<ApiKeyPrincipal>(
  (request) => (request as { apiKey?: ApiKeyPrincipal }).apiKey
)
