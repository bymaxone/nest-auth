/**
 * Fails the run when the error codes its suites put on the wire disagree with the codes the
 * OpenAPI fragment declares for each operation.
 *
 * Layer: e2e support, Jest `globalTeardown`. The rules are in `test/support/wire-error-check.ts`.
 */
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

import { compareWireErrors } from './support/wire-error-check'
import type { DeclaredErrors, ObservedError } from './support/wire-error-check'
import { WIRE_ERRORS_DIR } from './support/wire-error-recorder'
import type { WireErrorLine } from './support/wire-error-recorder'

const ARTIFACT = join(__dirname, '../conformance/openapi-operation-errors.json')
const E2E_ROOT = join(__dirname, 'e2e')

/** Every suite the end-to-end run can contain, relative to `test/e2e`. */
function allSuites(directory = E2E_ROOT): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === 'real-redis' ? [] : allSuites(path)
    return entry.name.endsWith('.e2e-spec.ts') ? [relative(E2E_ROOT, path)] : []
  })
}

/** Reads every line the workers recorded. */
function readLines(directory: string): WireErrorLine[] {
  return readdirSync(directory).flatMap((file) =>
    readFileSync(join(directory, file), 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as WireErrorLine)
  )
}

/** Compares what the run observed on the wire with what the operations declare, then cleans up. */
export default function checkWireErrors(): void {
  const directory = process.env[WIRE_ERRORS_DIR]
  if (directory === undefined) return
  const lines = readLines(directory)
  rmSync(directory, { recursive: true, force: true })

  const ran = new Set(
    lines.flatMap((line) => (line.kind === 'suite' ? [relative(E2E_ROOT, line.suite)] : []))
  )
  const observed: ObservedError[] = []
  let suite = ''
  for (const line of lines) {
    if (line.kind === 'suite') suite = line.suite
    else observed.push({ ...line, suite })
  }

  const declared = (JSON.parse(readFileSync(ARTIFACT, 'utf8')) as { operations: DeclaredErrors })
    .operations
  const problems = compareWireErrors(
    declared,
    observed,
    allSuites().every((path) => ran.has(path))
  )
  if (problems.length > 0)
    throw new Error(
      `wire errors disagree with ${relative(process.cwd(), ARTIFACT)}:\n${problems.join('\n')}`
    )
}
