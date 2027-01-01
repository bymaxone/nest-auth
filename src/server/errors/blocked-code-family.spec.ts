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

import * as ts from 'typescript'

const ROOT = join(__dirname, '../../..')
const BANNED = /ACCOUNT_BANNED|auth\.account_banned/
const PENDING = /ACCOUNT_PENDING_DELETION|auth\.account_pending_deletion/

/**
 * A list that names the blocked codes on purpose without the pending one, keyed by the file and
 * the name of the declaration or property that holds it. The name, not the text around it, so a
 * file the mutation run has instrumented is still recognized.
 */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  'src/server/openapi/operation-error-responses.ts::platformJwt':
    'platform admins have no scheduled deletion',
  'src/server/openapi/operation-errors.ts::BLOCKED': 'the platform plane keeps this list',
  'src/server/utils/assert-not-blocked.ts::BLOCKED_STATUS_CODES': 'a status to code map, not a list'
}

/** A route that lists a banned account without the pending code, keyed by the route. */
const CANCEL_ROUTES: Readonly<Record<string, string>> = {
  'POST /account/delete/cancel':
    'a pending account is what the route cancels, so it is never refused'
}

interface Literal {
  readonly file: string
  readonly owner: string
  readonly body: string
}

/** The name of the nearest declaration or property that holds `node`, or an empty string. */
function ownerOf(node: ts.Node, file: ts.SourceFile): string {
  for (let up = node.parent; up !== undefined; up = up.parent) {
    if ((ts.isVariableDeclaration(up) || ts.isPropertyAssignment(up)) && up.name !== undefined)
      return up.name.getText(file)
  }
  return ''
}

/** Every array literal of a source file that names a banned account code. */
function literalsOf(path: string): Literal[] {
  const file = ts.createSourceFile(
    path,
    readFileSync(join(ROOT, path), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const found: Literal[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isArrayLiteralExpression(node) && BANNED.test(node.getText(file))) {
      // The outermost list only: a pair inside a map is part of that list, not a list of its own.
      found.push({ file: path, owner: ownerOf(node, file), body: node.getText(file) })
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

const sources = (): string[] =>
  globSync('src/**/*.ts', { cwd: ROOT }).filter(
    (file) => !/\.(spec|test)\.ts$|__tests__|\.harness\.ts$/.test(file)
  )

describe('lists of the blocked-account codes', () => {
  const literals = sources().flatMap(literalsOf)

  it('finds the lists it is meant to hold', () => {
    expect(literals.map((literal) => `${literal.file}::${literal.owner}`).sort()).toEqual(
      [
        'src/client/refreshOutcome.ts::TERMINAL_REFRESH_CODES',
        'src/nextjs/helpers/refreshRefusal.ts::SESSION_ENDING_CODES',
        'src/server/oauth/oauth-central.ts::ACCOUNT_REFUSALS',
        'src/server/observability/observe-auth.ts::BLOCKED_CODES',
        'src/server/openapi/operation-errors.ts::BLOCKED',
        'src/server/openapi/operation-error-responses.ts::accountStatus',
        'src/server/openapi/operation-error-responses.ts::platformJwt',
        'src/server/utils/assert-not-blocked.ts::BLOCKED_STATUS_CODES'
      ].sort()
    )
  })

  it.each(literals.map((literal) => [`${literal.file}::${literal.owner}`, literal] as const))(
    '%s carries the pending-deletion code or is a named exception',
    (key, literal) => {
      if (Object.hasOwn(EXCEPTIONS, key)) {
        expect(PENDING.test(literal.body)).toBe(false)
        expect((EXCEPTIONS[key] ?? '').length).toBeGreaterThan(10)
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
      .filter(([route]) => !(route in CANCEL_ROUTES))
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
