import { readFileSync } from 'node:fs'

import { defineConfig } from 'tsup'

const manifest = JSON.parse(readFileSync('./package.json', 'utf8')) as { version: string }

// Decorator metadata is what Nest's dependency injection reads. The browser-facing entries have no
// decorators, and building them with `emitDecoratorMetadata` makes tsup's
// swc plugin switch `keepNames` on: every function is then followed by a top-level `__name(...)`
// call, which a consumer's bundler must keep, so nothing in the entry can be tree-shaken. They use
// `tsconfig.build.web.json` for that reason.

export default defineConfig([
  // Server entry (main) — Node.js only
  {
    entry: { 'server/index': 'src/server/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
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
    target: 'node26',
    // The package's own version, for the capability contribution: the bundle never reads a file for it.
    define: { __BYMAX_AUTH_VERSION__: JSON.stringify(manifest.version) },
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
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', '@bymax-one/nest-auth', '@prometheus-io/client'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Admin entry — the administrative services. Like the observability entry it reads the main entry, which
  // stays external: a bundled copy would be a second instance of the services and of their tokens.
  {
    entry: { 'admin/index': 'src/admin/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', '@bymax-one/nest-auth'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Rate-limit entry — the description service. It reads the main entry, which stays external for the same
  // reason as the admin entry: a bundled copy would be a second instance of the services and of their tokens.
  {
    entry: { 'rate-limit/index': 'src/rate-limit/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', '@bymax-one/nest-auth'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Testing entry — the conformance kits of the ports and their in-memory reference stores. It reads types
  // from the server tree, and the platform user store throws the library's own `AuthException` for a taken
  // address, which it reads from the main entry: bundled in, that error would be a second class, and a host
  // that checks `instanceof` on it would not recognise it.
  {
    entry: { 'testing/index': 'src/testing/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    external: [/^@nestjs\//, '@bymax-one/nest-auth'],
    outExtension: () => ({ js: '.mjs' }),
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Shared entry — types + constants (no peer deps)
  {
    entry: { 'shared/index': 'src/shared/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.web.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: ['class-transformer', 'class-validator'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Client entry — fetch-based auth client (depends on shared)
  {
    entry: { 'client/index': 'src/client/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.web.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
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
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.web.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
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
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.web.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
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
