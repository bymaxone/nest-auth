/**
 * @fileoverview Runs a scenario of `heard.harness.ts` in a child process and answers what that process reported. A listener for
 * `unhandledRejection` registered inside Jest is never called, so a spec that pins a rejection the library must hear counts it here.
 * Under Stryker the mutant active in the test is handed to the child, whose bundle is built from the same instrumented sources.
 *
 * @layer Test
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildSync } from 'esbuild'

/** What the child process reported: its exit code, the rejections it reported as unhandled, and what the scenario answered. */
export interface Heard {
  readonly exit: number | null
  readonly unhandled: number
  readonly outcome: string
}

/** The mutant Stryker made active for this test, for the child to activate too; nothing outside a mutation run. */
function strykerMutant(): Record<string, string> {
  const active = (globalThis as { __stryker__?: { activeMutant?: string } }).__stryker__
    ?.activeMutant
  return active === undefined ? {} : { __STRYKER_ACTIVE_MUTANT__: active }
}

/**
 * Bundles the harness before the tests of the calling file and removes it after them.
 *
 * @returns The function that runs one scenario in a child process.
 */
export function heardInChild(): (scenario: string) => Heard {
  const directory = mkdtempSync(join(tmpdir(), 'heard-'))
  const file = join(directory, 'heard.cjs')

  beforeAll(() => {
    const bundle = buildSync({
      entryPoints: [join(__dirname, 'heard.harness.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      packages: 'external',
      // A dynamic `import()` of a package is lowered to `require`, which resolves through NODE_PATH from the temporary directory.
      supported: { 'dynamic-import': false },
      write: false
    }).outputFiles[0]?.text as string
    writeFileSync(file, bundle)
  })

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  return (scenario) => {
    const child = spawnSync(process.execPath, [file], {
      encoding: 'utf8',
      timeout: 20_000,
      env: {
        ...process.env,
        ...strykerMutant(),
        SCENARIO: scenario,
        NODE_PATH: join(process.cwd(), 'node_modules')
      }
    })
    const printed = child.stdout === '' ? '{}' : child.stdout
    return { exit: child.status, ...(JSON.parse(printed) as Omit<Heard, 'exit'>) }
  }
}
