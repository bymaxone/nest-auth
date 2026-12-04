import { defineConfig } from 'tsup'

// Only the server entry is built with decorator metadata, which Nest's dependency injection reads.
// The other four have no decorators, and building them with `emitDecoratorMetadata` makes tsup's
// swc plugin switch `keepNames` on: every function is then followed by a top-level `__name(...)`
// call, which a consumer's bundler must keep, so nothing in the entry can be tree-shaken. They use
// `tsconfig.build.web.json` for that reason.

export default defineConfig([
  // Server entry (main) — Node.js only
  {
    entry: { 'server/index': 'src/server/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: ({ format }) => ({
      js: format === 'esm' ? '.mjs' : '.cjs'
    }),
    external: [
      /^@nestjs\//,
      'reflect-metadata',
      'class-transformer',
      'class-validator',
      'ioredis',
      'express',
      'rxjs',
      // Loaded with a dynamic import at start-up, and optional: the server bundle must never inline it.
      '@opentelemetry/api'
    ],
    target: 'node24',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Observability entry — the metrics contributor and the readiness indicator. It reads the main entry,
  // which therefore stays external: bundled in, the tally class would be a second one and the module
  // would inject a different instance from the one the flows count into.
  {
    entry: { 'observability/index': 'src/observability/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: ({ format }) => ({
      js: format === 'esm' ? '.mjs' : '.cjs'
    }),
    external: [/^@nestjs\//, 'reflect-metadata', '@bymax-one/nest-auth', 'prom-client'],
    target: 'node24',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Testing entry — the workspace port's conformance kit and its in-memory reference store. It reads
  // only types from the server tree and has no runtime dependency, so nothing is external to it.
  {
    entry: { 'testing/index': 'src/testing/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: ({ format }) => ({
      js: format === 'esm' ? '.mjs' : '.cjs'
    }),
    target: 'node24',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Shared entry — types + constants (no peer deps)
  {
    entry: { 'shared/index': 'src/shared/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    tsconfig: 'tsconfig.build.web.json',
    outDir: 'dist',
    outExtension: ({ format }) => ({
      js: format === 'esm' ? '.mjs' : '.cjs'
    }),
    external: ['class-transformer', 'class-validator'],
    target: 'node24',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Client entry — fetch-based auth client (depends on shared)
  {
    entry: { 'client/index': 'src/client/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    tsconfig: 'tsconfig.build.web.json',
    outDir: 'dist',
    outExtension: ({ format }) => ({
      js: format === 'esm' ? '.mjs' : '.cjs'
    }),
    external: ['@bymax-one/nest-auth/shared'],
    target: 'es2022',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // React entry — hooks + AuthProvider (depends on client + shared)
  {
    entry: { 'react/index': 'src/react/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    tsconfig: 'tsconfig.build.web.json',
    outDir: 'dist',
    outExtension: ({ format }) => ({
      js: format === 'esm' ? '.mjs' : '.cjs'
    }),
    external: ['react', 'react-dom', '@bymax-one/nest-auth/shared', '@bymax-one/nest-auth/client'],
    target: 'es2022',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false,
    esbuildOptions(options) {
      options.jsx = 'automatic'
    }
  },
  // Next.js entry — proxy factory + route handlers (depends on react + client + shared)
  {
    entry: { 'nextjs/index': 'src/nextjs/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    tsconfig: 'tsconfig.build.web.json',
    outDir: 'dist',
    outExtension: ({ format }) => ({
      js: format === 'esm' ? '.mjs' : '.cjs'
    }),
    external: [
      'react',
      'react-dom',
      'next',
      // Must stay external: bundling the marker in would resolve it here, at build time,
      // instead of in the consumer's bundler — where the `react-server` condition is what
      // decides whether the import is allowed. Inlined, the guard stops guarding.
      'server-only',
      '@bymax-one/nest-auth/shared',
      '@bymax-one/nest-auth/client',
      '@bymax-one/nest-auth/react'
    ],
    target: 'es2022',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false,
    esbuildOptions(options) {
      options.jsx = 'automatic'
    }
  }
])
