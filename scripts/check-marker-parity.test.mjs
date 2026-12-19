/**
 * @fileoverview Tests of the marker parity check: equal keys pass, a drift on either side fails, and a core package
 * that publishes no declaration for `./rate-limit` fails, each on a real directory tree.
 * @layer scripts
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { check, literalIn } from './check-marker-parity.mjs'

const NAME = 'BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA'
const roots = []

/** A repository root whose own marker and published core declaration hold the given texts. */
function tree({
  own,
  core,
  exports = { './rate-limit': { types: './dist/rate-limit/index.d.ts' } }
}) {
  const root = mkdtempSync(join(tmpdir(), 'marker-parity-'))
  roots.push(root)
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  put('src/server/rate-limit/auth-rate-limit-marker.ts', own)
  put('node_modules/@bymax-one/nest-core/package.json', JSON.stringify({ exports }))
  put('node_modules/@bymax-one/nest-core/dist/rate-limit/index.d.ts', core)
  return root
}

const own = (key) => `export const ${NAME} = '${key}'\n`
const declared = (key) => `declare const ${NAME} = "${key}";\n`

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('literalIn', () => {
  // Scenario: a source declaration and a declaration-file declaration. Expected: both name the string.
  it('reads the string from a source line and from a declaration line', () => {
    assert.equal(literalIn(own('a:b')), 'a:b')
    assert.equal(literalIn(declared('a:b')), 'a:b')
  })

  // Scenario: the declaration survives only inside a comment, in each form a comment can take.
  // Expected: undefined for every one, since a comment declares nothing.
  for (const [form, text] of [
    ['a line comment', `// ${declared('a:b')}`],
    ['an indented line comment', `   // ${declared('a:b')}`],
    ['a block comment with star-prefixed lines', `/**\n * ${declared('a:b')} */\n`],
    ['a block comment whose lines carry no prefix', `/*\n${declared('a:b')}*/\n`],
    ['a block comment on one line', `/* ${declared('a:b')} */\n`]
  ]) {
    it(`does not read a declaration inside ${form}`, () => {
      assert.equal(literalIn(text), undefined)
    })
  }

  // Scenario: the declaration-shaped text sits inside a template literal that follows a comment. Expected: undefined.
  it('does not read a declaration inside a template literal', () => {
    assert.equal(literalIn(`export type T = \`\n/* c */${declared('a:b')}\n\``), undefined)
  })

  // Scenario: a real declaration follows a comment that holds another one. Expected: the real one.
  it('reads the declaration that is code when a comment holds a different one', () => {
    assert.equal(literalIn(`/*\n${declared('old')}*/\n${declared('new')}`), 'new')
  })

  // Scenario: no declaration of the name. Expected: undefined.
  it('answers undefined when the name is not declared', () => {
    assert.equal(literalIn("const OTHER = 'a:b'"), undefined)
  })
})

describe('check', () => {
  // Scenario: both sides hold the same key. Expected: no problem.
  it('passes when the two keys are equal', () => {
    assert.deepEqual(check(tree({ own: own('k'), core: declared('k') })), [])
  })

  // Scenario: this library's key changed. Expected: one problem naming both strings.
  it('fails when this library writes another key', () => {
    const problems = check(tree({ own: own('k2'), core: declared('k') }))
    assert.equal(problems.length, 1)
    assert.match(problems[0], /'k2' here and 'k' in @bymax-one\/nest-core/)
  })

  // Scenario: the core key changed. Expected: one problem.
  it('fails when the core package declares another key', () => {
    assert.equal(check(tree({ own: own('k'), core: declared('k2') })).length, 1)
  })

  // Scenario: the core declaration kept the text only in a comment. Expected: a problem, not a pass.
  it('fails when the core declaration holds the constant only in a comment', () => {
    const problems = check(tree({ own: own('k'), core: `// ${declared('k')}export {}\n` }))
    assert.match(problems[0], /not declared as a string in the @bymax-one\/nest-core declaration/)
  })

  // Scenario: the core declaration no longer holds the name. Expected: a problem, not a pass.
  it('fails when the core declaration does not hold the constant', () => {
    const problems = check(tree({ own: own('k'), core: 'export {}\n' }))
    assert.match(problems[0], /not declared as a string in the @bymax-one\/nest-core declaration/)
  })

  // Scenario: the core package exposes no ./rate-limit subpath. Expected: a problem, not a pass.
  it('fails when the core package publishes no declaration for the subpath', () => {
    const problems = check(tree({ own: own('k'), core: declared('k'), exports: {} }))
    assert.match(problems[0], /publishes no declaration for \.\/rate-limit/)
  })
})
