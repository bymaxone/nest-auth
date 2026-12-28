/**
 * @fileoverview The README's table of HTTP statuses lists every error code with the status the catalog
 * gives it: no code missing, none that the catalog does not have, none under another status, none twice.
 *
 * It reads the catalog with the TypeScript compiler and the README as text, and imports nothing under
 * `src` at run time, so the mutation run has no use for it.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as ts from 'typescript'

const ROOT = join(__dirname, '../..')
const HEADING = '#### The HTTP status belongs to the code'

/** One row of the table, flattened: a code and the status of the row it sits in. */
interface Listed {
  readonly code: string
  readonly status: number
}

/** The text of the section under the heading, up to the next heading of any level. */
function sectionOf(readme: string): string {
  const start = readme.indexOf(HEADING)
  if (start === -1) return ''
  const rest = readme.slice(start + HEADING.length)
  const next = rest.search(/^#{1,6} /m)
  return next === -1 ? rest : rest.slice(0, next)
}

/** Every code of the status table, in order, with its row's status. A code listed twice appears twice. */
function listedIn(readme: string): Listed[] {
  const listed: Listed[] = []
  for (const row of sectionOf(readme).matchAll(/^\|\s*`(\d{3})`\s*\|(.*)\|\s*$/gm)) {
    for (const code of (row[2] ?? '').matchAll(/`(auth\.[a-z0-9_]+)`/g)) {
      listed.push({ code: code[1] ?? '', status: Number(row[1]) })
    }
  }
  return listed
}

/** What `catalogIn` read: the entries it understood and the text of every property it did not. */
interface Catalog {
  readonly entries: Map<string, number>
  readonly unreadable: string[]
}

/**
 * The code-to-status entries of `AUTH_ERROR_STATUS`, read from the source of the catalog. A property
 * that is not a string key with a numeric literal, such as a spread, a computed key or a named
 * constant, is kept in `unreadable` so that it cannot go missing from both sides.
 */
function catalogIn(source: string): Catalog {
  const file = ts.createSourceFile('auth-error-codes.ts', source, ts.ScriptTarget.Latest, true)
  const entries = new Map<string, number>()
  const unreadable: string[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(file) === 'AUTH_ERROR_STATUS' &&
      node.initializer !== undefined &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const property of node.initializer.properties) {
        if (
          ts.isPropertyAssignment(property) &&
          ts.isStringLiteral(property.name) &&
          ts.isNumericLiteral(property.initializer)
        ) {
          entries.set(property.name.text, Number(property.initializer.text))
        } else {
          unreadable.push(property.getText(file))
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { entries, unreadable }
}

/** What is wrong with the table against the catalog, one line each; empty when they agree. */
function problemsOf(readme: string, source: string): string[] {
  const listed = listedIn(readme)
  const { entries: catalog, unreadable } = catalogIn(source)
  const problems: string[] = []
  if (catalog.size === 0) problems.push('the catalog holds no status entry')
  if (listed.length === 0) problems.push('the status table holds no code')
  for (const text of unreadable) problems.push(`unreadable catalog entry: ${text}`)
  const seen = new Set<string>()
  for (const { code, status } of listed) {
    if (seen.has(code)) problems.push(`listed twice: ${code}`)
    seen.add(code)
    const expected = catalog.get(code)
    if (expected === undefined) problems.push(`not in the catalog: ${code}`)
    else if (expected !== status)
      problems.push(`wrong status: ${code} is ${expected}, not ${status}`)
  }
  for (const code of catalog.keys()) if (!seen.has(code)) problems.push(`missing: ${code}`)
  return problems
}

const SOURCE = readFileSync(join(ROOT, 'src/server/errors/auth-error-codes.ts'), 'utf8')
const README = readFileSync(join(ROOT, 'README.md'), 'utf8')

const CATALOG = `export const AUTH_ERROR_STATUS = {
  'auth.a': 400,
  'auth.b': 403
}`
const table = (...rows: string[]): string =>
  [HEADING, '', '| Status | Codes |', '| -----: | ----- |', ...rows, '', '#### Next'].join('\n')

describe('the status table of the README', () => {
  it('should list every code of the catalog under the status the catalog gives it', () => {
    expect(problemsOf(README, SOURCE)).toStrictEqual([])
  })
})

describe('problemsOf', () => {
  it('should accept a table that matches the catalog', () => {
    const readme = table('| `400` | `auth.a` |', '| `403` | `auth.b` |')

    expect(problemsOf(readme, CATALOG)).toStrictEqual([])
  })

  it('should report a code the table lacks', () => {
    expect(problemsOf(table('| `400` | `auth.a` |'), CATALOG)).toStrictEqual(['missing: auth.b'])
  })

  it('should report a code the catalog does not have', () => {
    const readme = table('| `400` | `auth.a` · `auth.c` |', '| `403` | `auth.b` |')

    expect(problemsOf(readme, CATALOG)).toStrictEqual(['not in the catalog: auth.c'])
  })

  it('should report a code under another status', () => {
    const readme = table('| `400` | `auth.a` · `auth.b` |')

    expect(problemsOf(readme, CATALOG)).toStrictEqual(['wrong status: auth.b is 403, not 400'])
  })

  it('should report a code listed twice, in one row or in two', () => {
    const readme = table(
      '| `400` | `auth.a` · `auth.a` |',
      '| `403` | `auth.b` |',
      '| `403` | `auth.b` |'
    )

    expect(problemsOf(readme, CATALOG)).toStrictEqual([
      'listed twice: auth.a',
      'listed twice: auth.b'
    ])
  })

  it('should fail on a table that is absent or has no row', () => {
    expect(problemsOf('# Title\n\nNo table here.', CATALOG)).toContain(
      'the status table holds no code'
    )
    expect(problemsOf(table(), CATALOG)).toContain('the status table holds no code')
  })

  it('should report a catalog entry it cannot read, whatever the table says', () => {
    const source = `export const AUTH_ERROR_STATUS = {
  'auth.a': 400,
  'auth.b': HttpStatus.FORBIDDEN,
  [KEY]: 403,
  ...OTHER
}`
    const readme = table('| `400` | `auth.a` |')

    expect(problemsOf(readme, source)).toStrictEqual([
      "unreadable catalog entry: 'auth.b': HttpStatus.FORBIDDEN",
      'unreadable catalog entry: [KEY]: 403',
      'unreadable catalog entry: ...OTHER'
    ])
  })

  it('should fail on a catalog it cannot read', () => {
    const readme = table('| `400` | `auth.a` |')

    expect(problemsOf(readme, 'export const OTHER = {}')).toContain(
      'the catalog holds no status entry'
    )
  })

  it('should read only the section under the heading', () => {
    const readme = `${table('| `400` | `auth.a` |', '| `403` | `auth.b` |')}\n| \`500\` | \`auth.z\` |`

    expect(problemsOf(readme, CATALOG)).toStrictEqual([])
  })
})
