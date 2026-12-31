/**
 * @fileoverview No library class under `src/server` takes `BYMAX_AUTH_HOOKS` as a constructor
 * dependency: they hold the hooks reference, which reads the provider after bootstrap. Taking the
 * token directly would close a cycle with a hooks class that injects a library service.
 *
 * @layer Test
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Every non-spec TypeScript file under a directory. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path)
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : []
  })
}

describe('constructor injection of the hooks token', () => {
  // Scenario: scan the server sources for `@Inject(BYMAX_AUTH_HOOKS)`.
  // Expected: none, outside the module wiring that provides the token.
  it('is not used by any server class', () => {
    const root = join(__dirname)
    const hits = sources(root).filter((file) =>
      /@Inject\(\s*BYMAX_AUTH_HOOKS\s*\)/.test(readFileSync(file, 'utf8'))
    )

    expect(hits).toEqual([])
  })
})
