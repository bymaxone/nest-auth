/**
 * @fileoverview Jest configuration for `scripts/mutate-const-tables.mjs`.
 * @layer config
 *
 * The same unit tests as `jest.config.ts`, with ts-jest's type check turned off. The script removes
 * entries from `as const` tables one at a time and counts a mutant as killed only when the output
 * shows a failed test; a type check would fail to compile on a removed property that other code
 * reads, so that mutant would be listed as a LOAD-FAILURE, which is not a kill, instead of being
 * judged by a test. Not used by `pnpm test`.
 */
import type { Config } from 'jest'

import base from './jest.config.ts'

const config: Config = {
  ...base,
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.jest.json', diagnostics: false }]
  }
}

export default config
