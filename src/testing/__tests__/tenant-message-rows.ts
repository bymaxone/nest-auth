/**
 * @fileoverview The exact failure message each tenant registry kit assertion gives when one answer of a
 * correct registry is altered. Spec-only data: a changed message in the kit fails the row that pins it.
 *
 * @layer Testing
 */

import type { Perturbation } from './message-probes'
import { tenantMessageRows1 } from './tenant-message-rows-1'
import { tenantMessageRows2 } from './tenant-message-rows-2'
import { tenantMessageRows3 } from './tenant-message-rows-3'
import { tenantMessageRows4 } from './tenant-message-rows-4'

/** A case, the answer to alter, and the failure message that follows (ids and instants as tokens). */
export interface TenantMessageRow {
  readonly name: string
  readonly at: Perturbation
  readonly message: string
}

export const tenantMessageRows: readonly TenantMessageRow[] = [
  ...tenantMessageRows1,
  ...tenantMessageRows2,
  ...tenantMessageRows3,
  ...tenantMessageRows4
]
