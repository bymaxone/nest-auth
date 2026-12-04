/**
 * @fileoverview The exact failure message each kit assertion gives when one answer of a correct
 * store is altered. Each row names a case, the call to alter, how, and what the case then says.
 * Spec-only data: a changed message in the kit fails the row that pins it.
 *
 * @layer Testing
 */

import { messageRows1 } from './message-rows-1'
import { messageRows2 } from './message-rows-2'
import { messageRows3 } from './message-rows-3'
import type { Perturbation } from './message-probes'

/** A case, the answer to alter, and the failure message that follows (ids and instants as tokens). */
export interface MessageRow {
  readonly name: string
  readonly at: Perturbation
  readonly message: string
}

export const messageRows: readonly MessageRow[] = [
  ...messageRows1,
  ...messageRows2,
  ...messageRows3
]
