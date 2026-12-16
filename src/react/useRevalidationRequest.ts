/**
 * The request a revalidation has in flight.
 *
 * Layer: react. Owned by `AuthProvider`, which starts one request per revalidation.
 */

import { useState } from 'react'

/** What {@link useRevalidationRequest} hands back; the object keeps its identity across renders. */
export interface RevalidationRequest {
  /** Aborts the request in flight, if any, and returns the controller of a new one. */
  begin: () => AbortController
  /** Aborts the request in flight, if any, and forgets it. */
  abort: () => void
}

/** Builds the pair of operations over one slot for the request in flight. */
function createRevalidationRequest(): RevalidationRequest {
  let current: AbortController | null = null
  const abort = (): void => {
    current?.abort()
    current = null
  }
  const begin = (): AbortController => {
    abort()
    current = new AbortController()
    return current
  }
  return { begin, abort }
}

/**
 * Tracks the one revalidation request that may be in flight, so a newer request or an unmount
 * cancels the older one instead of leaving it to finish and be ignored.
 *
 * @returns The `begin` and `abort` operations.
 */
export function useRevalidationRequest(): RevalidationRequest {
  const [request] = useState(createRevalidationRequest)
  return request
}
