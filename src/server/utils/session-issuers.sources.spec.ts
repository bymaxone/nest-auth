/**
 * @fileoverview Every place that opens a session names the epoch it read before it read the account.
 *
 * A sign-in that reads the account, and only then the token epoch, can store a session a revocation
 * has already ended. The write refuses such a session only when it is given the epoch read first, so
 * a caller that forgets it is a hole the compiler cannot see once a default appears. The issuers are
 * listed here with their call count: a new one is a failure until someone decides it reads the epoch
 * first and adds it, and a call that drops the epoch argument is a failure too.
 *
 * @layer Test
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

const SERVER = join(__dirname, '..')

/** The methods that write a session, or the half-credential that leads to one, and the argument that carries the epoch. */
const ISSUERS = { issueTokens: 3, issuePlatformTokens: 3, issueMfaTempToken: 2 } as const

/** Every production call of those methods, by file: the callers that read the epoch before the account. */
const CALLERS: Record<string, number> = {
  'oauth/oauth-mfa-challenge.ts': 1,
  'oauth/oauth.service.ts': 1,
  'services/auth.service.ts': 3,
  'services/invitation.service.ts': 1,
  'services/mfa-challenge.service.ts': 2,
  'services/platform-auth.service.ts': 2,
  'services/workspace-invitation-accept.service.ts': 1
}

/** The production sources under `src/server`, relative to it, without tests and the issuer itself. */
function sources(dir = SERVER, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const relative = `${prefix}${entry.name}`
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sources(join(dir, entry.name), `${relative}/`)
    }
    const production = relative.endsWith('.ts') && !/\.(spec|e2e-spec)\.ts$|harness/.test(relative)
    return production && relative !== 'services/token-manager.service.ts' ? [relative] : []
  })
}

/** The calls of an issuer method in a source, each with how many arguments it passes and the text of the last. */
function calls(text: string): { method: string; args: number; last: string }[] {
  const found: { method: string; args: number; last: string }[] = []
  const file = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true)
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      Object.hasOwn(ISSUERS, node.expression.name.text)
    ) {
      found.push({
        method: node.expression.name.text,
        args: node.arguments.length,
        last: node.arguments.at(-1)?.getText(file) ?? ''
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('session issuers', () => {
  const found = Object.fromEntries(
    sources()
      .map((file) => [file, calls(readFileSync(join(SERVER, file), 'utf8'))] as const)
      .filter(([, list]) => list.length > 0)
  )

  /**
   * Scenario: the production sources are scanned for calls of the three issuer methods.
   * Expected: exactly the listed files, with the listed number of calls each.
   * Why: a new issuer that skipped the epoch is the sign-in race again, and nothing else would notice.
   */
  it('are the callers that read the epoch before the account, and no others', () => {
    const counts = Object.fromEntries(
      Object.entries(found).map(([file, list]) => [file, list.length])
    )

    expect(counts).toStrictEqual(CALLERS)
  })

  /**
   * Scenario: every listed call is read for how many arguments it passes.
   * Expected: each passes at least the argument that carries the epoch.
   * Why: the epoch parameter is required by the type today; the scan keeps it required if the
   * signature is ever loosened to an optional one.
   */
  it('pass the epoch argument on every call', () => {
    const short = Object.entries(found).flatMap(([file, list]) =>
      list
        .filter(({ method, args }) => args <= ISSUERS[method as keyof typeof ISSUERS])
        .map(({ method }) => `${file}: ${method}`)
    )

    expect(short).toStrictEqual([])
  })

  /**
   * Scenario: the session-writing calls are read for the options they pass last.
   * Expected: each names the code its route answers a refusal with, except the pass-through in
   * `auth.service.ts`, whose callers name it.
   * Why: a refusal with no code of its own answers with one the route does not declare.
   */
  it('name the refusal code on every session write', () => {
    const bare = Object.entries(found).flatMap(([file, list]) =>
      list
        .filter(({ method }) => method !== 'issueMfaTempToken')
        .filter(({ last }) => !last.includes('refusedWith'))
        .map(({ method }) => `${file}: ${method}`)
    )

    expect(bare).toStrictEqual([
      'services/auth.service.ts: issueTokens',
      'services/auth.service.ts: issueTokens'
    ])
  })
})
