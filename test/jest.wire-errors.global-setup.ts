/**
 * Creates the directory the run's suites record their wire errors into.
 *
 * Layer: e2e support, Jest `globalSetup`. Workers start after it and inherit the variable.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { WIRE_ERRORS_DIR } from './support/wire-error-recorder'

/** Makes the run's wire-error directory and exports its path for the workers. */
export default function setUpWireErrors(): void {
  process.env[WIRE_ERRORS_DIR] = mkdtempSync(join(tmpdir(), 'nest-auth-wire-errors-'))
}
