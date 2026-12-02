/**
 * Records every `error.code` an end-to-end suite puts on the wire, with the route that answered
 * it, so the run can be compared with the codes the OpenAPI fragment declares.
 *
 * Layer: e2e support, installed through `setupFilesAfterEnv` in `jest.e2e.config.ts`; the
 * comparison runs in `test/jest.wire-errors.teardown.ts`.
 *
 * It wraps Express's `response.json`, the one call every error envelope of this library goes
 * through, whichever filter wrote it. The route is the one Express matched (`baseUrl` plus the
 * route's own path, with `:name` parameters), so a recorded line names an operation, not a URL.
 * Each Jest worker appends to its own file, so no two processes write the same file.
 */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

import type * as Express from 'express'
import type { Request, Response } from 'express'

/** The environment variable naming the directory the run records into. */
export const WIRE_ERRORS_DIR = 'NEST_AUTH_WIRE_ERRORS_DIR'

/** One line of the record: an error code a route answered, or the marker of a suite that ran. */
export type WireErrorLine =
  | { readonly kind: 'error'; method: string; route: string; status: number; code: string }
  | { readonly kind: 'suite'; suite: string }

/** The `error.code` of an envelope, when the body is one. */
function codeOf(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const error: unknown = (body as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return undefined
  const code: unknown = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * Installs the recorder for the suite this setup file runs in.
 *
 * @param suite - The suite's path, recorded so the comparison knows which suites ran.
 * @returns A function restoring the original `response.json`; a no-op when the variable is unset.
 */
export function installWireErrorRecorder(suite: string): () => void {
  const directory = process.env[WIRE_ERRORS_DIR]
  if (directory === undefined) return () => undefined
  const file = join(directory, `${process.pid}.jsonl`)
  const write = (line: WireErrorLine): void => appendFileSync(file, `${JSON.stringify(line)}\n`)
  write({ kind: 'suite', suite })

  // The `express` that `@nestjs/platform-express` loads, because that copy answers the requests:
  // when a peer-floor install gives the top level another version, patching `import 'express'`
  // would record nothing. Loaded through Jest's registry, which gives each test file its own
  // copy, so patching it reaches no other suite.
  const platform = require.resolve('@nestjs/platform-express')
  const { response } = require(require.resolve('express', { paths: [platform] })) as typeof Express
  const json = response.json
  response.json = function recordJson(this: Response, body?: unknown) {
    const code = codeOf(body)
    const request = this.req as Request & { route?: { path?: unknown } }
    const path = request.route?.path
    if (code !== undefined && typeof path === 'string') {
      write({
        kind: 'error',
        method: request.method,
        route: `${request.baseUrl}${path}`,
        status: this.statusCode,
        code
      })
    }
    return json.call(this, body)
  }
  return () => {
    response.json = json
  }
}
