/**
 * No spec chooses its own test environment, except through Stryker's wrapper of it.
 *
 * A docblock that names a plain environment replaces the one `jest.stryker.config.ts` sets, so
 * Stryker's dry run gets no coverage from that spec and refuses to measure anything. The base
 * config already runs every spec on `node`; a spec that needs another environment names the path
 * under `@stryker-mutator/jest-runner/jest-env/`, which behaves as the plain one outside Stryker.
 *
 * Layer: repository tooling, tests.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = __dirname
const WRAPPER = '@stryker-mutator/jest-runner/jest-env/'

/** The tag, spelled in two parts so that this file does not name an environment itself. */
const TAG = new RegExp(`@jest-${'environment'}[ \\t]+(\\S+)`, 'g')

/** The test files under `dir`, as paths relative to `SRC`. */
function specsUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return specsUnder(path)
    return /\.(spec|test)\.tsx?$/.test(entry.name) ? [path.slice(SRC.length + 1)] : []
  })
}

/** The environments a text names that are not Stryker's wrapper of one. */
function plainEnvironments(text: string): string[] {
  return [...text.matchAll(TAG)]
    .map((match) => match[1] ?? '')
    .filter((name) => !name.startsWith(WRAPPER))
}

describe('the environment a spec runs on', () => {
  it('is never named by a spec in a way that hides it from Stryker', () => {
    // Arrange
    const specs = specsUnder(SRC)

    // Act
    const hiding = specs.filter(
      (spec) => plainEnvironments(readFileSync(join(SRC, spec), 'utf8')).length > 0
    )

    // Assert
    expect(specs).toContain('client/__tests__/tokenStore.timeout.spec.ts')
    expect(hiding).toEqual([])
  })

  it('tells a plain environment from the wrapper of one', () => {
    // Arrange
    const tag = `@jest-${'environment'}`

    // Act
    const plain = plainEnvironments(` * ${tag} node\n * ${tag} jsdom\n`)
    const wrapped = plainEnvironments(` * ${tag} ${WRAPPER}node\n * ${tag} ${WRAPPER}jsdom\n`)

    // Assert
    expect(plain).toEqual(['node', 'jsdom'])
    expect(wrapped).toEqual([])
  })
})
