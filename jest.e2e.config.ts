import type { Config } from 'jest'

/**
 * Jest configuration for end-to-end tests.
 *
 * Lives separately from the unit-test config (`jest.config.ts`) so that the
 * coverage thresholds enforced for the unit suite never interfere with E2E
 * runs, and so that E2E specs can be discovered under `test/e2e/` rather than
 * inside `src/`.
 */
const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'test/e2e',
  testMatch: ['**/*.e2e-spec.ts'],
  // The suites under `real-redis/` need a container runtime and run only under
  // `jest.e2e.redis.config.ts`.
  testPathIgnorePatterns: ['/node_modules/', '/real-redis/'],
  // Binds every port-only `listen` of the suite to 127.0.0.1; the reasoning is in
  // `test/support/loopback-listen.ts`.
  setupFiles: ['<rootDir>/../jest.loopback-listen.ts', '<rootDir>/../jest.build-version.ts'],
  // Records every error code the suites put on the wire and, after the run, compares it with the
  // codes the OpenAPI fragment declares per operation (`test/support/wire-error-check.ts`).
  setupFilesAfterEnv: ['<rootDir>/../jest.wire-errors.setup.ts'],
  globalSetup: '<rootDir>/../jest.wire-errors.global-setup.ts',
  globalTeardown: '<rootDir>/../jest.wire-errors.teardown.ts',
  moduleFileExtensions: ['ts', 'js', 'json'],
  // Mirror the subpath aliases declared in tsconfig.json "paths" so e2e tests
  // and production code resolve the same module instance.
  moduleNameMapper: {
    '^@bymax-one/nest-auth$': '<rootDir>/../../src/server/index.ts',
    '^@bymax-one/nest-auth/shared$': '<rootDir>/../../src/shared/index.ts',
    '^@bymax-one/nest-auth/client$': '<rootDir>/../../src/client/index.ts',
    '^@bymax-one/nest-auth/react$': '<rootDir>/../../src/react/index.ts',
    '^@bymax-one/nest-auth/nextjs$': '<rootDir>/../../src/nextjs/index.ts',
    '^@bymax-one/nest-auth/observability$': '<rootDir>/../../src/observability/index.ts',
    '^@bymax-one/nest-auth/admin$': '<rootDir>/../../src/admin/index.ts',
    '^@bymax-one/nest-auth/rate-limit$': '<rootDir>/../../src/rate-limit/index.ts',
    '^@bymax-one/nest-auth/testing$': '<rootDir>/../../src/testing/index.ts',
    '^server-only$': '<rootDir>/../stubs/server-only.ts'
  },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/../../tsconfig.e2e.json'
      }
    ]
  },
  testTimeout: 30_000,
  // The same bounds `jest.config.ts` and `jest.coverage.config.ts` carry, from #41 ("bound
  // mutation and jest memory to stop OOM restarts"). This config was the one place they were
  // never applied, and E2E is where they matter most: every spec boots a full Nest application
  // with its own ioredis-mock, so per-worker memory grows with the number of spec files rather
  // than with the number of tests.
  //
  // The symptom is not an assertion failure. Adding E2E specs made three unrelated suites fail
  // intermittently — password reset, platform MFA, refresh-token reuse — alongside `Test suite
  // failed to run`, which is a worker dying rather than a test disagreeing. Which suites break
  // depends on how Jest happens to distribute files across workers, so it reads as a flake in
  // whatever spec was added last.
  maxWorkers: '50%',
  workerIdleMemoryLimit: '1GB',
  clearMocks: true,
  restoreMocks: true,
  passWithNoTests: process.env['CI'] !== 'true'
}

export default config
