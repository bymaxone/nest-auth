/**
 * @fileoverview Tests of the public-declaration gate's command line: a changed declaration with no
 * CHANGELOG note fails whether Node is started on the script or on a symlink to it.
 * @layer scripts
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('./check-api-surface.mjs', import.meta.url))
const roots = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function scratch() {
  const root = mkdtempSync(join(tmpdir(), 'api-surface-test-'))
  roots.push(root)
  return root
}

function packageAt(root, version, declaration) {
  mkdirSync(join(root, 'dist'), { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', version }))
  writeFileSync(join(root, 'dist', 'index.d.ts'), declaration)
  return root
}

const cli = (script) => {
  const previous = packageAt(scratch(), '1.0.0', 'export declare const kept: string\n')
  const current = packageAt(scratch(), '1.0.1', 'export declare const kept: number\n')
  return spawnSync(process.execPath, [script, '--against', previous], {
    cwd: current,
    encoding: 'utf8'
  })
}

describe('the command line', () => {
  it('fails a changed declaration that has no note', () => {
    const result = cli(SCRIPT)

    assert.equal(result.status, 1)
    assert.match(result.stderr, /The public declarations changed: kept/)
  })

  it('gives the same verdict when started on a symlink to the script', () => {
    const link = join(scratch(), 'linked-check.mjs')
    symlinkSync(SCRIPT, link)

    const result = cli(link)

    assert.equal(result.status, 1)
    assert.match(result.stderr, /The public declarations changed: kept/)
  })

  it('reports a change spread across a very large declaration file', () => {
    const names = Array.from({ length: 4500 }, (_, index) => `member${index}`)
    const declare = (type) =>
      names.map((name) => `export declare const ${name}: ${type}\n`).join('')
    const previous = packageAt(scratch(), '1.0.0', declare('string'))
    const current = packageAt(scratch(), '1.0.1', declare('number'))

    const result = spawnSync(process.execPath, [SCRIPT, '--against', previous], {
      cwd: current,
      encoding: 'utf8'
    })

    assert.equal(result.status, 1)
    assert.match(result.stderr, /The public declarations changed: member0, member1,/)
    assert.doesNotMatch(result.stderr, /RangeError/)
  })
})
