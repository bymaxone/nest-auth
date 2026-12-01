/**
 * @fileoverview Holds every `index.ts` under `src/` to re-exports, the condition under which the
 * coverage and mutation configs may exclude it.
 *
 * `jest.config.ts`, `jest.coverage.config.ts` and `stryker.config.json` exclude `index.ts` from
 * coverage and from mutation. That is sound only while a barrel carries nothing to cover or mutate:
 * a statement other than `export … from '…'` — a declaration, an import with a side effect, a call —
 * would sit outside both gates with every check still green. This suite makes the condition a test
 * instead of a convention.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import * as ts from 'typescript'

/** Source root, from this suite's location under `test/e2e/`. */
const SRC_ROOT = join(__dirname, '../../src')

/**
 * Lists every barrel under `src/`, relative to it.
 *
 * @returns The relative paths of all files named `index.ts`.
 */
function listBarrels(): string[] {
  return readdirSync(SRC_ROOT, { recursive: true, encoding: 'utf8' }).filter(
    (file) => basename(file) === 'index.ts'
  )
}

/**
 * Names each top-level statement of a barrel that is not a re-export from another module.
 *
 * @param relativePath - The barrel's path relative to `src/`.
 * @returns One `path: statement` entry per offending statement; empty when the barrel is clean.
 */
function nonReexportStatements(relativePath: string): string[] {
  const text = readFileSync(join(SRC_ROOT, relativePath), 'utf8')
  const source = ts.createSourceFile(relativePath, text, ts.ScriptTarget.Latest, true)
  return source.statements
    .filter((statement) => !(ts.isExportDeclaration(statement) && statement.moduleSpecifier))
    .map((statement) => `${relativePath}: ${statement.getText(source).split('\n')[0] ?? ''}`)
}

describe('barrels excluded from coverage and mutation', () => {
  /*
   * Scenario: the barrels the exclusion pattern matches. Expected: at least one, so the check below
   * cannot pass by finding nothing. Why: a walker that silently matched no file would make the
   * re-export assertion vacuous.
   */
  it('finds the barrels the exclusion pattern matches', () => {
    // Arrange / Act
    const barrels = listBarrels()

    // Assert
    expect(barrels).toContain(join('server', 'index.ts'))
    expect(barrels).toContain(join('shared', 'index.ts'))
  })

  /*
   * Scenario: every top-level statement of every barrel. Expected: each is `export … from '…'`.
   * Why: anything else is code the excluded file would hide from both the coverage and the
   * mutation gate.
   */
  it('holds only re-exports from other modules', () => {
    // Arrange
    const barrels = listBarrels()

    // Act
    const offending = barrels.flatMap(nonReexportStatements)

    // Assert
    expect(offending).toEqual([])
  })
})
