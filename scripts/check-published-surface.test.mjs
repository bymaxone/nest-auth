/**
 * @fileoverview Tests of the published-surface gate's compiler half: a snippet with a type error fails the
 * gate, a compiler that cannot run fails it, a good snippet passes, and a snippet that does not parse does not
 * hide the type errors of the others. Each case runs the real script, copied into a throwaway package that
 * holds the real TypeScript, so what is held is the exit status a pull request sees.
 * @layer scripts
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { codeOf, compileGate, judge, loadCompiler } from './published-snippets.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')
const roots = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** The fence a README snippet is written in. */
const fence = (code) => `\`\`\`ts\n${code}\n\`\`\`\n`

/** `import { greet } from '@fake/pkg'` — the line that makes a snippet a claim about the package. */
const IMPORT = "import { greet } from '@fake/pkg'\n"

/**
 * A throwaway package carrying copies of the gate and its helper, a README holding the given snippets and,
 * unless `withCompiler` is false, a link to the repository's real TypeScript.
 */
function fakePackage(snippets, { withCompiler = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'published-gate-'))
  roots.push(root)
  mkdirSync(join(root, 'scripts'))
  for (const file of ['check-published-surface.mjs', 'published-snippets.mjs']) {
    copyFileSync(join(HERE, file), join(root, 'scripts', file))
  }
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: '@fake/pkg',
      version: '1.0.0',
      type: 'module',
      exports: { '.': { types: './index.d.ts' } }
    })
  )
  writeFileSync(join(root, 'index.d.ts'), 'export declare function greet(name: string): string\n')
  writeFileSync(
    join(root, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        skipLibCheck: true
      }
    })
  )
  writeFileSync(join(root, 'README.md'), `# Fake\n\n${snippets.map(fence).join('\n')}`)
  writeFileSync(
    join(root, 'CHANGELOG.md'),
    '# Changelog\n\n## [1.0.0] - 2026-01-01\n\n- The first release of the fake package, with notes.\n\n' +
      '[1.0.0]: https://example.com/fake/releases/tag/v1.0.0\n'
  )
  if (withCompiler) {
    mkdirSync(join(root, 'node_modules'))
    symlinkSync(join(REPO, 'node_modules', 'typescript'), join(root, 'node_modules', 'typescript'))
  }
  // A git repository with no tag and no remote: the changelog check lists tags and finds none.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
  checked(spawnSync('git', ['init', '--quiet'], { cwd: root, env, timeout: 60_000 }))
  return root
}

/** A finished child, or its error: a timeout fails the case by name, not as a bare status. */
function checked(result) {
  if (result.error) throw result.error
  return result
}

/** Runs the copied gate and returns its status and everything it printed. */
function runGate(root) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
  const r = checked(
    spawnSync(process.execPath, [join(root, 'scripts', 'check-published-surface.mjs')], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 120_000,
      killSignal: 'SIGKILL'
    })
  )
  return { status: r.status, out: `${r.stdout}${r.stderr}` }
}

describe('check-published-surface: the snippet compiler', () => {
  /**
   * Baseline. A snippet that matches the package passes, which also shows the consumer project compiles
   * without `baseUrl`: the pinned TypeScript 6 refuses it with TS5101 and the gate would fail here.
   */
  it('passes a snippet that matches the published types', () => {
    const { status, out } = runGate(fakePackage([`${IMPORT}greet('world')`]))
    assert.equal(status, 0, out)
    assert.match(out, /snippets: 1 compiled against dist\//)
  })

  /**
   * A wrong call in a documented snippet fails the gate with the snippet, line and TS code; the
   * compiler must really run for that, which is what this case holds.
   */
  it('fails a snippet with a type error', () => {
    const { status, out } = runGate(fakePackage([`${IMPORT}greet(42)`]))
    assert.equal(status, 1, out)
    assert.match(out, /snippet-01\.ts\(2,7\): error TS2345/)
  })

  /** A compiler that is absent is a failed gate, not an empty list of errors. */
  it('fails when the compiler cannot be loaded', () => {
    const { status, out } = runGate(
      fakePackage([`${IMPORT}greet('world')`], { withCompiler: false })
    )
    assert.equal(status, 1, out)
    assert.match(out, /could not be compiled: the TypeScript compiler could not be loaded/)
    assert.doesNotMatch(out, /snippets: \d+ compiled/)
  })

  /**
   * A snippet that does not parse is prose and its parse codes are ignored, but it must not stop the type
   * errors of the snippet after it from being reported: the `tsc` command stops after syntax errors.
   */
  it('reports a type error in one snippet although another does not parse', () => {
    const { status, out } = runGate(
      fakePackage([`${IMPORT}const unfinished = `, `${IMPORT}greet(42)`])
    )
    assert.equal(status, 1, out)
    assert.match(out, /snippet-02\.ts\(2,7\): error TS2345/)
  })

  /** A snippet that does not parse and is otherwise correct is reported as a note. */
  it('keeps an unparsable snippet as a note when nothing else is wrong', () => {
    const { status, out } = runGate(fakePackage([`${IMPORT}const unfinished = `]))
    assert.equal(status, 0, out)
    assert.match(out, /diagnostic\(s\) ignored/)
  })
})

describe('published-snippets: the helper', () => {
  /** The loader names the missing compiler instead of returning something falsy. */
  it('loadCompiler throws when the package has no TypeScript', () => {
    const root = mkdtempSync(join(tmpdir(), 'published-nots-'))
    roots.push(root)
    writeFileSync(join(root, 'package.json'), '{}')
    assert.throws(() => loadCompiler(root), /could not be loaded/)
  })

  /** The repository's own compiler loads and exposes the program API. */
  it('loadCompiler returns the repository compiler', () => {
    assert.equal(typeof loadCompiler(REPO).createProgram, 'function')
  })

  /** The code is read from a diagnostic line, and a line that is not one has none. */
  it('codeOf reads the TS code of a line', () => {
    assert.equal(codeOf("a.ts(1,2): error TS2345: Argument of type 'x'"), 'TS2345')
    assert.equal(codeOf('no diagnostic here'), undefined)
  })

  /** Context-only codes and line-level exceptions leave the failures, and are counted. */
  it('judge separates the failures from the context', () => {
    const lines = [
      'a.ts(1,1): error TS2304: x',
      'b.ts(1,1): error TS2345: y',
      'c.ts(1,1): error TS2307: z'
    ]
    const { real, context } = judge(lines, {
      contextOnly: new Set(['TS2304']),
      isIgnorable: (l) => l.includes('TS2307')
    })
    assert.deepEqual(real, ['b.ts(1,1): error TS2345: y'])
    assert.equal(context, 2)
  })
})

describe('published-snippets: compileGate', () => {
  /** A consumer tsconfig that is not valid JSON stops the gate with the reason, not with an empty program. */
  it('throws naming the tsconfig when it cannot be read', () => {
    const gate = mkdtempSync(join(tmpdir(), 'published-badcfg-'))
    roots.push(gate)
    writeFileSync(join(gate, 'tsconfig.json'), '{ "compilerOptions": ')

    assert.throws(
      () => compileGate(loadCompiler(REPO), gate, gate),
      /the consumer tsconfig could not be read: .*tsconfig\.json/
    )
  })

  /** A readable tsconfig that holds an option the compiler refuses is reported with each reason. */
  it('throws listing the errors of a tsconfig that is readable but invalid', () => {
    const gate = mkdtempSync(join(tmpdir(), 'published-invalidcfg-'))
    roots.push(gate)
    writeFileSync(
      join(gate, 'tsconfig.json'),
      '{ "compilerOptions": { "target": "not-a-target" } }'
    )

    assert.throws(
      () => compileGate(loadCompiler(REPO), gate, gate),
      /the consumer tsconfig is invalid:\n {2}error TS6046/
    )
  })

  /** A project that lists no file compiles nothing, which must not read as a clean compile. */
  it('throws when the consumer project lists no file', () => {
    const gate = mkdtempSync(join(tmpdir(), 'published-nofiles-'))
    roots.push(gate)
    // An empty `files` list is itself an error unless the project has references, which is the shape
    // that parses cleanly and still names nothing to compile.
    writeFileSync(
      join(gate, 'tsconfig.json'),
      '{ "files": [], "references": [{ "path": "./elsewhere" }] }'
    )

    assert.throws(
      () => compileGate(loadCompiler(REPO), gate, gate),
      /the consumer project lists no file, so nothing was compiled/
    )
  })
})
