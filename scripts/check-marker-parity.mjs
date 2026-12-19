#!/usr/bin/env node
/**
 * @fileoverview Fails when the external-limiter metadata key this library writes differs from the one
 * `@bymax-one/nest-core/rate-limit` declares. The two limiters split the work through that key, so a drift on
 * either side makes a route count twice or not at all. The core package is never imported: its declaration file is
 * located through the `exports` map of its `package.json` and parsed with the repository's own TypeScript dependency.
 *
 *   node scripts/check-marker-parity.mjs [<repository root>]
 *
 * Exit status: 0 the two literals are equal, 1 they differ or either cannot be read.
 * @layer scripts
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const CORE = '@bymax-one/nest-core'
const OWN_FILE = 'src/server/rate-limit/auth-rate-limit-marker.ts'
const NAME = 'BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA'
/**
 * The string `NAME` is declared as in `text`, read from its syntax tree, or `undefined` when no top-level constant
 * of that name holds a string literal. Text that only looks like a declaration, in a comment or a template, is not one.
 */
export const literalIn = (text) => {
  const source = ts.createSourceFile('declaration.ts', text, ts.ScriptTarget.Latest)
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(name) &&
        name.text === NAME &&
        initializer !== undefined &&
        ts.isStringLiteral(initializer)
      ) {
        return initializer.text
      }
    }
  }
  return undefined
}

/** The declaration file the core package publishes for its `./rate-limit` subpath, or `undefined`. */
const coreDeclaration = (root) => {
  const dir = join(root, 'node_modules', CORE)
  const manifest = join(dir, 'package.json')
  if (!existsSync(manifest)) return undefined
  const entry = JSON.parse(readFileSync(manifest, 'utf8')).exports?.['./rate-limit']
  const types = typeof entry === 'string' ? undefined : entry?.types
  return typeof types === 'string' ? join(dir, types) : undefined
}

/** The problems found under `root`; empty when the two keys are the same string. */
export function check(root) {
  const own = join(root, OWN_FILE)
  const core = coreDeclaration(root)
  const problems = []
  if (!existsSync(own)) problems.push(`${OWN_FILE} is missing`)
  if (core === undefined || !existsSync(core))
    problems.push(`${CORE} publishes no declaration for ./rate-limit`)
  if (problems.length > 0) return problems
  const ours = literalIn(readFileSync(own, 'utf8'))
  const theirs = literalIn(readFileSync(core, 'utf8'))
  if (ours === undefined) problems.push(`${NAME} is not declared as a string in ${OWN_FILE}`)
  if (theirs === undefined)
    problems.push(`${NAME} is not declared as a string in the ${CORE} declaration`)
  if (ours !== undefined && theirs !== undefined && ours !== theirs) {
    problems.push(`${NAME} is '${ours}' here and '${theirs}' in ${CORE}`)
  }
  return problems
}

if (
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const problems = check(resolve(process.argv[2] ?? '.'))
  for (const problem of problems) console.error(`  ✗ ${problem}`)
  if (problems.length === 0) console.log(`✓ ${NAME} equals the ${CORE} constant`)
  process.exit(problems.length === 0 ? 0 : 1)
}
