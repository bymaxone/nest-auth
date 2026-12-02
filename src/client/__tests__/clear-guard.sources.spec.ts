/**
 * @fileoverview Only `tokenStore.ts` may start an unguarded clear of a token store.
 *
 * A clear that follows an await must spare a session another account started meanwhile, so every
 * such clear goes through `clearIfStill`. A second caller of `clearTokens` would clear that session
 * unguarded, so this scan fails on it before any case has to.
 *
 * @layer Test
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const CLIENT = join(__dirname, '..')

describe('token store clears', () => {
  it('are started by clearIfStill alone outside tokenStore.ts', () => {
    // Arrange
    const sources = readdirSync(CLIENT).filter((name) => name.endsWith('.ts'))

    // Act
    const callers = sources.filter(
      (name) =>
        name !== 'tokenStore.ts' && /\bclearTokens\b/.test(readFileSync(join(CLIENT, name), 'utf8'))
    )

    // Assert
    expect(sources).toContain('createBearerAuthClient.ts')
    expect(callers).toEqual([])
  })
})
