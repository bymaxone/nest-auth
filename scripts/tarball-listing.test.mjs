/**
 * @fileoverview Tests of the package listing the dogfood smoke test reads: the names parsed from
 * `npm pack --dry-run`, the paths that are allowed, and the rule that a listing with no name is a
 * failure and not a package with nothing unexpected in it.
 * @layer scripts
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { judgeListing, parseDryRun } from './tarball-listing.mjs'

const ALLOWED = ['package.json', 'README.md', 'dist/']

describe('tarball-listing: parseDryRun', () => {
  /** Each listed file keeps its name and loses its size column and the notice prefix. */
  it('reads the member names of the listed form', () => {
    const out = [
      'npm notice Tarball Contents',
      'npm notice 1.2kB package.json',
      'npm notice 40.5kB dist/server/index.mjs',
      'npm notice shasum: 0123456789abcdef'
    ].join('\n')

    assert.deepEqual(parseDryRun(out), ['package.json', 'dist/server/index.mjs'])
  })

  /** Output in a form the parser does not know yields no name at all. */
  it('answers an empty list for output without a listed file', () => {
    assert.deepEqual(parseDryRun('npm notice something changed\nno listing here'), [])
  })
})

describe('tarball-listing: judgeListing', () => {
  /** Exact names and prefixes are both allowed; anything else is named. */
  it('names the members outside the allowed paths', () => {
    const verdict = judgeListing(['package.json', 'dist/a.mjs', 'src/secret.ts'], ALLOWED)

    assert.deepEqual(verdict, { empty: false, unexpected: ['src/secret.ts'] })
  })

  /** A clean listing is not empty and has nothing unexpected. */
  it('passes a listing of allowed members', () => {
    assert.deepEqual(judgeListing(['README.md', 'dist/x.d.ts'], ALLOWED), {
      empty: false,
      unexpected: []
    })
  })

  /** A listing with no member checked nothing, so it must be told apart from a clean one. */
  it('reports an empty listing as empty', () => {
    assert.deepEqual(judgeListing([], ALLOWED), { empty: true, unexpected: [] })
  })
})
