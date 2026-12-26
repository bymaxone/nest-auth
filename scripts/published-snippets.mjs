/**
 * @fileoverview The compiler half of the published-surface gate: loads the repository's TypeScript
 * as a library, compiles the throwaway consumer and sorts the diagnostics, so a test can hold each
 * rule without a built package.
 * @layer scripts
 *
 * The `tsc` command is not used. `typescript` here is an alias of `@typescript/typescript6`, whose
 * `bin/` carries `tsc6` and no `tsc`; spawning the old path exited with MODULE_NOT_FOUND, the gate
 * read no `error TS` line in that output and reported every snippet compiled. A compiler that does
 * not run must fail the gate, so every function here throws instead of returning an empty answer.
 * The command also stops after the syntax errors, so one unparsable snippet would hide the type
 * errors of every other one; the library returns the syntactic and the semantic diagnostics together.
 */

import { createRequire } from 'node:module'
import { join, relative, sep } from 'node:path'

/**
 * The repository's pinned TypeScript, loaded as a library.
 * @param {string} root Repository root, whose `package.json` pins the compiler.
 * @returns The TypeScript module.
 * @throws When the compiler cannot be loaded or does not expose the program API.
 */
export function loadCompiler(root) {
  let ts
  try {
    ts = createRequire(join(root, 'package.json'))('typescript')
  } catch (err) {
    throw new Error(`the TypeScript compiler could not be loaded from ${root}: ${err.message}`, {
      cause: err
    })
  }
  if (typeof ts?.createProgram !== 'function' || typeof ts.getPreEmitDiagnostics !== 'function') {
    throw new Error('the loaded "typescript" package does not expose createProgram')
  }
  return ts
}

/**
 * Compiles the consumer project and returns every diagnostic as a `tsc`-shaped line, syntactic and
 * semantic together.
 * @param ts The compiler returned by {@link loadCompiler}.
 * @param {string} gateDir Directory holding the consumer's `tsconfig.json`.
 * @param {string} root Repository root, the base of the paths printed in each line.
 * @returns {string[]} One `file(line,col): error TSnnnn: message` line per diagnostic.
 * @throws When the project cannot be read or lists no file, since an empty program proves nothing.
 */
export function compileGate(ts, gateDir, root) {
  const config = ts.readConfigFile(join(gateDir, 'tsconfig.json'), ts.sys.readFile)
  if (config.error) {
    throw new Error(`the consumer tsconfig could not be read: ${describe(ts, config.error, root)}`)
  }
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, gateDir)
  if (parsed.errors.length > 0) {
    throw new Error(
      `the consumer tsconfig is invalid:\n${parsed.errors.map((e) => `  ${describe(ts, e, root)}`).join('\n')}`
    )
  }
  if (parsed.fileNames.length === 0) {
    throw new Error('the consumer project lists no file, so nothing was compiled')
  }
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options })
  return ts.getPreEmitDiagnostics(program).map((d) => describe(ts, d, root))
}

/** One diagnostic as a `tsc`-shaped line. */
function describe(ts, d, root) {
  const text = ts.flattenDiagnosticMessageText(d.messageText, ' ')
  if (!d.file) return `error TS${String(d.code)}: ${text}`
  const { line, character } = d.file.getLineAndCharacterOfPosition(d.start ?? 0)
  const where = relative(root, d.file.fileName).split(sep).join('/')
  return `${where}(${String(line + 1)},${String(character + 1)}): error TS${String(d.code)}: ${text}`
}

/** The `TSnnnn` code of a diagnostic line, or undefined for a line that is not one. */
export const codeOf = (line) => (/error (TS\d+)/.exec(line) ?? [])[1]

/**
 * Splits diagnostic lines into the ones about the published API and the ones that are only context.
 * @param {string[]} lines Lines from {@link compileGate}.
 * @param {{ contextOnly: Set<string>, isIgnorable: (line: string) => boolean }} rules Codes a prose
 *   snippet cannot satisfy, and the line-level exceptions.
 * @returns {{ real: string[], context: number }} The failures and the count of ignored lines.
 */
export function judge(lines, { contextOnly, isIgnorable }) {
  const real = lines.filter((l) => !contextOnly.has(codeOf(l) ?? '') && !isIgnorable(l))
  return { real, context: lines.length - real.length }
}
