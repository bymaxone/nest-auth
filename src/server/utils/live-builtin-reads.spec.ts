/**
 * @fileoverview A scan of the source text: the files whose decisions call the copies of `captured-builtins` do not go back to
 * calling the global by name.
 *
 * Each entry names one file and one call that must go through its copy there, with the number of bare calls allowed to remain
 * (one that runs once while the module loads, or one outside the hardened set). Comments are stripped first, so a JSDoc that
 * names the global does not count.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The root of `src/server`, which the paths below are relative to. */
const SERVER = join(__dirname, '..')

/** The bare calls, by the name the source would spell. The lookbehind keeps `toNumber(` from counting as `Number(`. */
const BARE = {
  'Buffer.from': /(?<![\w$.])Buffer\.from\(/g,
  'Object.hasOwn': /(?<![\w$.])Object\.hasOwn\(/g,
  'Object.getOwnPropertyDescriptor': /(?<![\w$.])Object\.getOwnPropertyDescriptor\(/g,
  'Object.getPrototypeOf': /(?<![\w$.])Object\.getPrototypeOf\(/g,
  'Object.create': /(?<![\w$.])Object\.create\(/g,
  'Object.defineProperty': /(?<![\w$.])Object\.defineProperty\(/g,
  'Object.freeze': /(?<![\w$.])Object\.freeze\(/g,
  'Reflect.get': /(?<![\w$.])Reflect\.get\(/g,
  'Reflect.apply': /(?<![\w$.])Reflect\.apply\(/g,
  'new URL': /\bnew URL\(/g,
  'new URLSearchParams': /\bnew URLSearchParams\(/g,
  Number: /(?<![\w$.])Number\(/g,
  parseInt: /(?<![\w$.])parseInt\(/g
} as const

type Bare = keyof typeof BARE

/**
 * The files and the calls each must make through a copy, with the bare calls allowed on purpose: in `totp.ts` the decoding of the
 * secret (outside the comparison), in `host-read.ts` the read of the typed-array prototype when the module loads.
 */
const PINNED: [file: string, name: Bare, remaining: number][] = [
  ['crypto/secure-token.ts', 'Buffer.from', 0],
  ['crypto/api-key.ts', 'Buffer.from', 0],
  ['crypto/totp.ts', 'Buffer.from', 1],
  ['utils/host-read.ts', 'Object.defineProperty', 0],
  ['utils/host-read.ts', 'Object.getPrototypeOf', 1],
  ['utils/host-read.ts', 'Object.create', 0],
  ['utils/host-read.ts', 'Object.hasOwn', 0],
  ['utils/host-read.ts', 'Object.getOwnPropertyDescriptor', 0],
  ['utils/host-read.ts', 'Reflect.get', 0],
  ['utils/roles.util.ts', 'Object.hasOwn', 0],
  ['services/membership.service.ts', 'Object.hasOwn', 0],
  ['services/invitation.service.ts', 'Object.hasOwn', 0],
  ['services/workspace-invitation-accept.service.ts', 'Object.hasOwn', 0],
  ['services/workspace-invitation-accept.service.ts', 'Object.freeze', 0],
  ['guards/api-key.guard.ts', 'Object.freeze', 0],
  ['redis/redis-outage.ts', 'Reflect.get', 0],
  ['redis/redis-outage.ts', 'Reflect.apply', 0],
  ['guards/ws-jwt.guard.ts', 'new URL', 0],
  ['oauth/oauth.controller.ts', 'new URL', 0],
  ['oauth/google/google-oauth.plugin.ts', 'new URLSearchParams', 0],
  ['redis/integer-reply.ts', 'Number', 0],
  ['utils/rate-limit-bucket.ts', 'Number', 0],
  ['utils/rate-limit-bucket.ts', 'parseInt', 0],
  ['utils/workspace-scoped.ts', 'Number', 0],
  ['services/password.service.ts', 'Number', 0],
  ['controllers/workspace-invitation.controller.ts', 'Number', 0],
  ['controllers/workspace.controller.ts', 'Number', 0]
]

/**
 * The source without its comments: block comments, and line comments that start a line. A `//` after code is left alone, since
 * it is also how a URL literal is spelled.
 */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/** The number of bare calls of `name` in `source`, comments excluded. */
function bareCalls(source: string, name: Bare): number {
  return withoutComments(source).match(BARE[name])?.length ?? 0
}

describe('live built-in reads in the hardened files', () => {
  it.each(PINNED)('%s calls %s through its copy', (file, name, remaining) => {
    // Arrange
    const source = readFileSync(join(SERVER, file), 'utf8')

    // Act
    const found = bareCalls(source, name)

    // Assert
    expect(found).toBe(remaining)
  })

  it('counts a bare call in code and ignores one in a comment', () => {
    // Arrange
    const source = [
      '/** `Object.hasOwn(a, b)` in a JSDoc */',
      '// Number(x) in a line comment',
      "const url = new URL('http://a.invalid') // Number(y) after code",
      'const n = toNumber(x) + Number(z)'
    ].join('\n')

    // Act
    const counts = [
      bareCalls(source, 'Object.hasOwn'),
      bareCalls(source, 'new URL'),
      bareCalls(source, 'Number')
    ]

    // Assert
    expect(counts).toEqual([0, 1, 2])
  })
})
