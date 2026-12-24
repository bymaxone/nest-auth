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
import { tenantMessageRows5 } from './tenant-message-rows-5'
import { tenantMessageRows6 } from './tenant-message-rows-6'
import { tenantMessageRows7 } from './tenant-message-rows-7'
import { tenantMessageRows8 } from './tenant-message-rows-8'
import { tenantMessageRows9 } from './tenant-message-rows-9'
import { tenantMessageRows10 } from './tenant-message-rows-10'
import { tenantMessageRows11 } from './tenant-message-rows-11'
import { tenantMessageRows12 } from './tenant-message-rows-12'
import { tenantMessageRows13 } from './tenant-message-rows-13'
import { tenantMessageRows14 } from './tenant-message-rows-14'
import { tenantMessageRows15 } from './tenant-message-rows-15'
import { tenantMessageRows16 } from './tenant-message-rows-16'
import { tenantMessageRows17 } from './tenant-message-rows-17'
import { tenantMessageRows18 } from './tenant-message-rows-18'
import { tenantMessageRows19 } from './tenant-message-rows-19'

/** A case, the answer to alter, and the failure message that follows (ids and instants as tokens). */
export interface TenantMessageRow {
  readonly name: string
  readonly at: Perturbation
  readonly message: string
}

/** Every pinned failure message of the kit's cases, in the order of its parts. */
export const tenantMessageRows: readonly TenantMessageRow[] = [
  ...tenantMessageRows1,
  ...tenantMessageRows2,
  ...tenantMessageRows3,
  ...tenantMessageRows4,
  ...tenantMessageRows5,
  ...tenantMessageRows6,
  ...tenantMessageRows7,
  ...tenantMessageRows8,
  ...tenantMessageRows9,
  ...tenantMessageRows10,
  ...tenantMessageRows11,
  ...tenantMessageRows12,
  ...tenantMessageRows13,
  ...tenantMessageRows14,
  ...tenantMessageRows15,
  ...tenantMessageRows16,
  ...tenantMessageRows17,
  ...tenantMessageRows18,
  ...tenantMessageRows19
]
