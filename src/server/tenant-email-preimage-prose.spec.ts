/**
 * @fileoverview Pins that no shipped source, guideline or test comment describes the tenant and
 * e-mail preimage in its old bare form.
 * @layer test
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(__dirname, '..', '..')
const SELF = relative(ROOT, __filename)

/** Trees that describe the behaviour of the current code. Planning and history files are not among them. */
const SCANNED = ['src', 'test', 'docs/guidelines', 'docs/technical_specification.md', 'README.md']

/** The spellings of the bare `tenant:email` preimage that must not describe current behaviour. */
const BARE: readonly RegExp[] = [
  /tenant\w*\s*\+\s*['"]:['"]\s*\+\s*(?:dto\.)?email/,
  /\$\{tenant\w*(?:\.\w+)?\}:\$\{(?:dto\.)?email\}/,
  /\{tenant\w*\}:\{email\}/,
  /hmac\(tenant\w*:email\)/,
  /`tenantId:email`/,
  /['"`]dashboard:\$\{tenant\w*\}:\$\{email\}/
]

/** A line that carries the length prefix is the corrected form. */
const PREFIXED = /byteLength|ByteLength|len\(|\{len\}|\.length\}|length-prefixed/

function files(path: string): string[] {
  const full = join(ROOT, path)
  if (statSync(full).isFile()) return [full]
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(path, entry.name)) : [join(full, entry.name)]
  )
}

describe('the tenant and e-mail preimage prose', () => {
  // Scenario: every current-behaviour file is scanned for the old bare spelling. Expected: no hit.
  // Why: a bare `tenant:email` preimage is ambiguous, and one spelling of it in a comment or a
  // guideline is enough to teach the next editor the unsafe form. The scan keeps every current
  // description on the length-prefixed construction instead of relying on editors to remember it.
  it('never spells the preimage without its length prefix', () => {
    // Arrange
    const hits: string[] = []
    const sources = SCANNED.flatMap(files).filter((f) => /\.(ts|md)$/.test(f))

    // Act
    for (const file of sources) {
      if (relative(ROOT, file) === SELF) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          if (BARE.some((pattern) => pattern.test(line)) && !PREFIXED.test(line)) {
            hits.push(`${relative(ROOT, file)}:${index + 1}: ${line.trim()}`)
          }
        })
    }

    // Assert
    expect(sources.length).toBeGreaterThan(100)
    expect(hits).toEqual([])
  })
})
