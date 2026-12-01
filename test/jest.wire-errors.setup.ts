/**
 * Records the error codes this suite puts on the wire.
 *
 * Layer: e2e support, loaded through `setupFilesAfterEnv`. The recorder is in
 * `test/support/wire-error-recorder.ts` and the comparison in `test/jest.wire-errors.teardown.ts`.
 *
 * Inert when the run did not set the directory, and for a suite outside `test/e2e` (the coverage
 * run also loads this file for the unit specs). Otherwise the patch is undone after the suite.
 *
 * The recorder is required inside the branch, not imported at the top: it loads `express`, which
 * needs `TextDecoder`, and the jsdom suites of `src/react` do not have it.
 */
import { sep } from 'node:path'

const suite = expect.getState().testPath ?? ''

if (suite.includes(`${sep}test${sep}e2e${sep}`)) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see the note above
  const recorder =
    require('./support/wire-error-recorder') as typeof import('./support/wire-error-recorder')
  afterAll(recorder.installWireErrorRecorder(suite))
}
