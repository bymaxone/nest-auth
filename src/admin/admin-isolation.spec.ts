/**
 * @fileoverview The main entry never imports the `admin` subpath, and the subpath reaches the main
 * entry only through its package name.
 *
 * Both halves protect one thing: a bundled copy of the main entry in `admin` would be a second instance of the
 * services and of their injection tokens, and a main entry that imported `admin` would pull the
 * administrative surface into every consumer of `.`.
 *
 * @layer Test
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Every shipped source file under `directory` (no spec, no test helper), as `[path, text]`. */
function sources(directory: string): [string, string][] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path)
    return /\.tsx?$/.test(entry.name) && !/\.spec\.tsx?$/.test(entry.name)
      ? [[path, readFileSync(path, 'utf8')] as [string, string]]
      : []
  })
}

/** The module specifiers a source file imports or re-exports from. */
function specifiers(text: string): string[] {
  return [...text.matchAll(/\bfrom\s+'([^']+)'/g)].map((match) => match[1] as string)
}

/** The pure helpers of the main entry's directory that the subpath compiles into itself. */
const PURE_HELPERS: ReadonlySet<string> = new Set([
  '../server/utils/captured-builtins',
  '../server/utils/audit-window'
])

describe('admin subpath isolation', () => {
  const server = sources(join(__dirname, '../server'))
  const admin = sources(__dirname)

  // Scenario: every source file of the main entry. Expected: none names the admin subpath or its directory.
  it('is imported by nothing in the main entry', () => {
    const offenders = server
      .filter(([, text]) =>
        specifiers(text).some((name) => /\/admin(\/|$)/.test(name) && !name.includes('workspace'))
      )
      .map(([path]) => path)

    expect(server.length).toBeGreaterThan(100)
    expect(offenders).toEqual([])
  })

  // Scenario: every source file of the subpath. Expected: the only relative paths out of its own directory are
  // the captured built-ins and the audit window resolver, two pure modules that build no exception and
  // that the build compiles into this entry; the main entry itself stays
  // external, reached through its package name, so a second copy of its services never exists.
  it('reaches the main entry only through its package name, bar two pure helpers', () => {
    const escapes = admin.flatMap(([path, text]) =>
      specifiers(text)
        .filter((name) => name.startsWith('../') && !PURE_HELPERS.has(name))
        .map((name) => `${path} -> ${name}`)
    )

    expect(admin.length).toBeGreaterThanOrEqual(4)
    expect(escapes).toEqual([])
  })
})
