/**
 * @fileoverview No call that can hand back an event store's refusal discards what it returns.
 *
 * `revokeEverySession` and `recordSessionsRevoked` return the refusal of a `sessions_revoked` row
 * instead of throwing it, because the sweep sits in the middle of the caller's writes. A caller that
 * drops the result silently loses the 503 that `events.mode: 'required'` promises, and neither the
 * compiler nor a lint rule sees an unused return value. No production call may drop it.
 *
 * @layer Test
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

const SERVER = join(__dirname, '..')

/** The functions whose return value is a refusal the caller has to raise. */
const RETURNING = ['revokeEverySession', 'recordSessionsRevoked', 'evictSessions']

/** The production sources under `src/server`, relative to it, without tests. */
function sources(dir = SERVER, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const relative = `${prefix}${entry.name}`
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sources(join(dir, entry.name), `${relative}/`)
    }
    const production = relative.endsWith('.ts') && !/\.(spec|e2e-spec)\.ts$|harness/.test(relative)
    return production ? [relative] : []
  })
}

/** Whether the value of `node` is used: returned, bound, passed on, or awaited into one of those. */
function discarded(node: ts.Node): boolean {
  let current: ts.Node = node
  for (;;) {
    const parent = current.parent
    if (ts.isAwaitExpression(parent) || ts.isParenthesizedExpression(parent)) {
      current = parent
    } else if (
      ts.isCallExpression(parent) &&
      ts.isIdentifier(parent.expression) &&
      parent.expression.text === 'pinned' &&
      parent.arguments[0] === current
    ) {
      current = parent
    } else {
      return ts.isExpressionStatement(parent) || ts.isVoidExpression(parent)
    }
  }
}

/** The calls of {@link RETURNING} in `text` whose result is dropped. */
function dropped(text: string): string[] {
  const found: string[] = []
  const file = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true)
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ((ts.isIdentifier(node.expression) && RETURNING.includes(node.expression.text)) ||
        (ts.isPropertyAccessExpression(node.expression) &&
          RETURNING.includes(node.expression.name.text))) &&
      discarded(node)
    ) {
      found.push(node.getText(file))
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('the refusal a revocation returns', () => {
  /**
   * Scenario: three calls whose result is thrown away (a bare await, an await inside `pinned`, a `void`), and three that keep it.
   * Expected: only the three dropped ones are reported.
   * Why: this is the scan itself; if it cannot see a dropped call, the list below proves nothing.
   */
  it('is seen to be dropped by the scan', () => {
    const text = `
      async function f() {
        await revokeEverySession(a)
        await pinned(revokeEverySession(b))
        void recordSessionsRevoked(c)
        const kept = await revokeEverySession(d)
        raiseRefusal(await pinned(revokeEverySession(e)))
        return revokeEverySession(g)
      }`

    expect(dropped(text)).toStrictEqual([
      'revokeEverySession(a)',
      'revokeEverySession(b)',
      'recordSessionsRevoked(c)'
    ])
  })

  /**
   * Scenario: the production sources are scanned for calls that drop the result.
   * Expected: no call drops the result.
   * Why: a caller that drops the result loses the 503 without a sound.
   */
  it('is dropped by no production caller', () => {
    const counts = Object.fromEntries(
      sources()
        .map((file) => [file, dropped(readFileSync(join(SERVER, file), 'utf8')).length] as const)
        .filter(([, count]) => count > 0)
    )

    expect(counts).toStrictEqual({})
  })
})
