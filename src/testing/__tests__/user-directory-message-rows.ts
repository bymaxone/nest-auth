/**
 * @fileoverview Every message row of the user directory conformance kit.
 *
 * @layer Testing
 */

import { readRows } from './user-directory-message-rows-read'
import { writeRows } from './user-directory-message-rows-write'
import type { Row } from './user-directory-mutations'

export type { Row }

/** One row per assertion of the kit and per way a directory can break it. */
export const ROWS: readonly Row[] = [...readRows, ...writeRows]
