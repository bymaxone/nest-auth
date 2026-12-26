/**
 * @fileoverview Every list of the codes a blocked account answers with also carries the code of an
 * account whose deletion is scheduled, except where the plane has no scheduled deletion.
 *
 * The lists live in separate files (the client's terminal refresh codes, the observed `blocked`
 * outcome, the per-route error table) and a new refusal added to one is silently missing from the
 * others. The source is scanned, so a list added later is held to the same rule.
 *
 * @layer Test
 */

import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(__dirname, '../../..')
const BANNED = /ACCOUNT_BANNED|auth\.account_banned/
const PENDING = /ACCOUNT_PENDING_DELETION|auth\.account_pending_deletion/

/** A literal that lists the blocked codes on purpose without the pending one, and why. */
const EXCEPTIONS: ReadonlyArray<readonly [file: string, anchor: string, why: string]> = [
  [
    'src/server/openapi/operation-errors.ts',
    'platformJwt: [',
    'platform admins have no scheduled deletion'
  ],
  [
    'src/server/openapi/operation-errors.ts',
    'const BLOCKED: readonly',
    'the platform plane keeps this list'
  ],
  [
    'src/server/utils/assert-not-blocked.ts',
    'BLOCKED_STATUS_CODES = new Map',
    'a status to code map, not a list'
  ]
]

const sources = (): string[] =>
  globSync('src/**/*.ts', { cwd: ROOT }).filter(
    (file) => !/\.(spec|test)\.ts$|__tests__|\.harness\.ts$/.test(file)
  )

describe('lists of the blocked-account codes', () => {
  const literals = sources().flatMap((file) => {
    const text = readFileSync(join(ROOT, file), 'utf8')
    return [...text.matchAll(/\[[^[\]]*\]/g)]
      .filter((match) => BANNED.test(match[0]))
      .map((match) => ({
        file,
        head: text.slice(Math.max(0, match.index - 80), match.index + 1),
        body: match[0]
      }))
  })

  it('finds the lists it is meant to hold', () => {
    expect(new Set(literals.map((literal) => literal.file))).toEqual(
      new Set([
        'src/client/createAuthFetch.ts',
        'src/server/observability/observe-auth.ts',
        'src/server/openapi/operation-errors.ts',
        'src/server/utils/assert-not-blocked.ts'
      ])
    )
  })

  it.each(literals.map((literal) => [literal.file, literal.body.slice(0, 40), literal] as const))(
    '%s %j carries the pending-deletion code or is a named exception',
    (_file, _start, literal) => {
      const exception = EXCEPTIONS.find(
        ([file, anchor]) => file === literal.file && literal.head.includes(anchor)
      )
      if (exception !== undefined) {
        expect(PENDING.test(literal.body)).toBe(false)
        expect(exception[2].length).toBeGreaterThan(10)
      } else {
        expect(literal.body).toMatch(PENDING)
      }
    }
  )

  it('lists the pending code on every user operation that lists a banned account', () => {
    const artifact = JSON.parse(
      readFileSync(join(ROOT, 'conformance/openapi-operation-errors.json'), 'utf8')
    ) as { operations: Record<string, Record<string, string[]>> }
    const missing = Object.entries(artifact.operations)
      .filter(([route]) => !/^[A-Z]+ \/platform\//.test(route))
      .filter(([, byStatus]) => (byStatus['403'] ?? []).includes('auth.account_banned'))
      .filter(([, byStatus]) => !(byStatus['403'] ?? []).includes('auth.account_pending_deletion'))
      .map(([route]) => route)
    expect(missing).toEqual([])
  })

  it('keeps the pending code off every platform operation', () => {
    const artifact = JSON.parse(
      readFileSync(join(ROOT, 'conformance/openapi-operation-errors.json'), 'utf8')
    ) as { operations: Record<string, Record<string, string[]>> }
    const present = Object.entries(artifact.operations)
      .filter(([route]) => /^[A-Z]+ \/platform\//.test(route))
      .filter(([, byStatus]) => (byStatus['403'] ?? []).includes('auth.account_pending_deletion'))
      .map(([route]) => route)
    expect(present).toEqual([])
  })
})
