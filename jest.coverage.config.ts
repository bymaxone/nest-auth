import type { Config } from 'jest'

/**
 * Aggregated Jest configuration for unit + E2E coverage.
 *
 * Discovers both unit specs in `src/` and E2E specs in `test/e2e/` in a single
 * Jest run, and instruments every source file under `src/` regardless of which
 * suite touched it. Lines covered exclusively by E2E tests count toward the
 * 100% threshold, and vice-versa.
 *
 * Use this for release-time validation (`pnpm test:cov:all`) and CI gates.
 * Day-to-day development should still prefer the faster `pnpm test:cov`,
 * which only runs the unit suite.
 */
const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: [
    '<rootDir>/src/**/*.spec.ts',
    '<rootDir>/src/**/*.spec.tsx',
    '<rootDir>/test/e2e/**/*.e2e-spec.ts'
  ],
  // This config scans the whole project (rootDir '.'), so exclude build output
  // and Stryker sandboxes: both hold copies of `src/` that share the package's
  // Haste module name, which otherwise crashes jest-haste-map with
  // "dupMap.get is not a function" on the `@bymax-one/nest-auth` alias.
  modulePathIgnorePatterns: ['<rootDir>/dist/', '<rootDir>/.stryker-tmp/'],
  // `test/e2e/real-redis/` needs a container runtime and runs under `jest.e2e.redis.config.ts`.
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/test/e2e/real-redis/'],
  // The e2e specs of this run bind their listeners to 127.0.0.1 (see `jest.e2e.config.ts`).
  setupFiles: ['<rootDir>/test/jest.loopback-listen.ts', '<rootDir>/test/jest.build-version.ts'],
  // The wire-error check of `jest.e2e.config.ts`, on the e2e specs of this run.
  setupFilesAfterEnv: ['<rootDir>/test/jest.wire-errors.setup.ts'],
  globalSetup: '<rootDir>/test/jest.wire-errors.global-setup.ts',
  globalTeardown: '<rootDir>/test/jest.wire-errors.teardown.ts',
  moduleFileExtensions: ['ts', 'tsx', 'js', 'json'],
  // Mirror the subpath aliases declared in tsconfig.json "paths" so tests and
  // production code resolve the same module instance — a dual-package hazard
  // would make `instanceof AuthClientError` return false across subpath
  // boundaries.
  moduleNameMapper: {
    '^@bymax-one/nest-auth$': '<rootDir>/src/server/index.ts',
    '^@bymax-one/nest-auth/shared$': '<rootDir>/src/shared/index.ts',
    '^@bymax-one/nest-auth/client$': '<rootDir>/src/client/index.ts',
    '^@bymax-one/nest-auth/react$': '<rootDir>/src/react/index.ts',
    '^@bymax-one/nest-auth/nextjs$': '<rootDir>/src/nextjs/index.ts',
    '^@bymax-one/nest-auth/observability$': '<rootDir>/src/observability/index.ts',
    '^@bymax-one/nest-auth/admin$': '<rootDir>/src/admin/index.ts',
    '^@bymax-one/nest-auth/rate-limit$': '<rootDir>/src/rate-limit/index.ts',
    '^@bymax-one/nest-auth/testing$': '<rootDir>/src/testing/index.ts',
    '^server-only$': '<rootDir>/test/stubs/server-only.ts'
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.e2e.json'
      }
    ]
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    'src/**/*.tsx',
    '!src/**/*.spec.ts',
    '!src/**/*.spec.tsx',
    '!src/**/*.test.ts',
    '!src/**/__tests__/**',
    '!src/**/index.ts'
  ],
  coverageReporters: ['text', 'lcov', 'clover'],
  coverageThreshold: {
    global: {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100
    }
  },
  testTimeout: 30_000,
  // Bound peak memory for the aggregated unit+E2E coverage run (the CI gate):
  // cap the worker pool at half the cores and recycle any worker past ~1GB, so
  // ts-jest's per-worker module graph cannot multiply memory unboundedly.
  maxWorkers: '50%',
  workerIdleMemoryLimit: '1GB',
  clearMocks: true,
  restoreMocks: true,
  passWithNoTests: process.env['CI'] !== 'true'
}

export default config
