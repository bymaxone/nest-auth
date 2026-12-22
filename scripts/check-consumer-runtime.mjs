#!/usr/bin/env node
/**
 * Consumer load gate (zero external dependencies).
 *
 * Every other gate reads the source or the type declarations. This one packs the
 * tarball, lays it out the way npm would, and loads every subpath from it — with
 * `import` and with `require` — asserting the values each one is supposed to export are
 * really there.
 *
 * `attw` proves the declarations *resolve*; it never runs the JavaScript. A
 * broken `exports` map, a bundler misconfiguration, or an entry that ships an
 * empty module all pass a type check and fail here.
 *
 * The server entry and the `rate-limit` subpath are loaded again with `@nestjs/throttler` unresolvable,
 * as in an application that did not install that optional peer, and again with `@bymax-one/nest-core`
 * unresolvable, since the rate-limit port it declares is imported as a type only.
 *
 * Usage: `node scripts/check-consumer-runtime.mjs` (run after `pnpm build`).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageName = '@bymax-one/nest-auth'
const consumerDir = join(rootDir, '.consumer-runtime-check')

/**
 * Subpath → the values a consumer must find on it.
 *
 * `./observability` is absent: it reads `@prometheus-io/client`, an optional peer this clean
 * consumer does not install. The dogfood smoke test loads it where the peer is present.
 */
const SUBPATHS = {
  '.': ['AuthException', 'AuthExceptionFilter', 'WsAuthExceptionFilter', 'AUTH_ERROR_CODES'],
  './shared': ['AUTH_ERROR_CODES', 'AUTH_ACCESS_COOKIE_NAME', 'AUTH_DASHBOARD_ROUTES'],
  './client': ['createAuthClient', 'createAuthFetch', 'AuthClientError'],
  './react': ['AuthProvider', 'useAuth', 'useSession', 'useAuthStatus'],
  './admin': ['BymaxAuthAdminModule'],
  './rate-limit': ['BymaxAuthRateLimitModule', 'AuthRateLimitDescriptionService'],
  './testing': [
    'runWorkspacePortConformance',
    'workspacePortConformanceCases',
    'createInMemoryWorkspaceStore'
  ]
}

/**
 * The subpaths only a server loads, probed under the `react-server` condition `server-only` asks for.
 *
 * `next` ships no `exports` map, so this also proves the built file names `next/server.js` and
 * `next/headers.js` with their extension: without it Node cannot resolve either.
 */
const SERVER_SUBPATHS = {
  './nextjs': ['createAuthProxy', 'createLogoutHandler', 'createWorkspaceAccessReader']
}

/** A preload that makes every package matching `pattern` unresolvable, as if it were not installed. */
const withoutPackage = (pattern) => `
import { registerHooks } from 'node:module'
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (${pattern}.test(specifier)) {
      throw Object.assign(new Error('Cannot find package ' + specifier), { code: 'ERR_MODULE_NOT_FOUND' })
    }
    return nextResolve(specifier, context)
  }
})
`
const WITHOUT_THROTTLER = withoutPackage(String.raw`/^@nestjs\/throttler(\/|$)/`)
const WITHOUT_CORE = withoutPackage(String.raw`/^@bymax-one\/nest-core(\/|$)/`)
const THROTTLER_FLAGS = ['--import', './without-throttler.mjs']
const CORE_FLAGS = ['--import', './without-core.mjs']
/** The entries an application without an optional peer still loads. */
const ABSENT_SUBPATHS = { '.': SUBPATHS['.'], './rate-limit': SUBPATHS['./rate-limit'] }

const probeBody = `
const failures = []
for (const [subpath, names] of Object.entries(SUBPATHS)) {
  const namespace = loaded[subpath]
  if (namespace === undefined) {
    failures.push(subpath + ' did not load')
    continue
  }
  const missing = names.filter((name) => namespace[name] === undefined)
  if (missing.length) failures.push(subpath + ' does not export: ' + missing.join(', '))
}
if (failures.length) {
  for (const failure of failures) console.error('  ✗ ' + failure)
  process.exit(1)
}
const total = Object.values(SUBPATHS).reduce((sum, names) => sum + names.length, 0)
console.log('  ✓ ' + FORMAT + ': ' + Object.keys(SUBPATHS).length + ' subpath(s), ' + total + ' export(s) present')
`

const specifier = (subpath) => (subpath === '.' ? packageName : packageName + subpath.slice(1))

/** A program that loads every one of `subpaths` in one format and checks what each exports. */
const probeFor = (subpaths, format) => {
  const names = Object.keys(subpaths)
  const load = (s, i) =>
    format === 'import'
      ? `import * as m${i} from '${specifier(s)}'`
      : `const m${i} = require('${specifier(s)}')`
  return `${names.map(load).join('\n')}
const SUBPATHS = ${JSON.stringify(subpaths)}
const loaded = { ${names.map((s, i) => `'${s}': m${i}`).join(', ')} }
const FORMAT = '${format}'
${probeBody}`
}

/**
 * The admin subpath beside the server entry. It must throw the server entry's own exception class (an `AuthExceptionFilter`
 * tests `instanceof`) and must not carry a copy of the error table, so the built file is read as well as run.
 */
const ADMIN_PROBE = `
import { readFileSync } from 'node:fs'
import { AuthException } from '${packageName}'
import { BymaxAuthAdminModule } from '${packageName}/admin'

const built = readFileSync(new URL(import.meta.resolve('${packageName}/admin')), 'utf8')
const failures = []
// A code that only the error table holds: a bundled copy of the table would carry it.
if (built.includes('auth.token_missing')) failures.push('the admin bundle holds a copy of the error table')
if (!built.includes("from '${packageName}'")) failures.push('the admin bundle does not import the server entry')

const [Runner] = BymaxAuthAdminModule.forRoot({ auth: { module: class {} } }).providers
const refused = await new Runner({}).run(
  { action: 'probe', actor: { id: 'a' }, target: { type: 'probe' } },
  async () => 'never'
).then(() => undefined, (error) => error)
if (!(refused instanceof AuthException)) failures.push('the admin runner did not throw the server entry AuthException')
else if (refused.getStatus() !== 503) failures.push('the admin runner refused with status ' + refused.getStatus())

if (failures.length) {
  for (const failure of failures) console.error('  ✗ ' + failure)
  process.exit(1)
}
console.log('  ✓ admin: bundled without the error table, throws the server entry exception')
`

/**
 * The capability contribution carries the version the build wrote into the server bundle. The
 * identifier is a build-time constant: a bundle that still names it throws when the contribution
 * is read, and a unit run never sees that because the test setup defines it. The injected value is
 * matched with optional whitespace around the colon and either quote style, since the bundler's
 * spacing is not part of what the package promises.
 */
const VERSION_PROBE = `
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = dirname(new URL(import.meta.resolve('${packageName}/package.json')).pathname)
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\\.(mjs|cjs|js)$/.test(e.name) ? [join(dir, e.name)] : []
  )
const built = files(join(root, 'dist')).map((file) => [file, readFileSync(file, 'utf8')])
const failures = []
for (const [file, text] of built) {
  if (text.includes('__BYMAX_AUTH_VERSION__')) failures.push(file + ' still names __BYMAX_AUTH_VERSION__')
}
const escaped = version.replace(/[^0-9A-Za-z]/g, (c) => '\\\\' + c)
const injected = new RegExp('\\\\bversion\\\\s*:\\\\s*[\\'"]' + escaped + '[\\'"]')
if (!built.some(([, text]) => injected.test(text))) {
  failures.push('no bundle carries the package version ' + version)
}
if (failures.length) {
  for (const failure of failures) console.error('  ✗ ' + failure)
  process.exit(1)
}
console.log('  ✓ capabilities: the build wrote the package version into the server bundle')
`

/** Each probe file, its program, and the flags `node` runs it with. */
const PROBES = [
  ['probe.mjs', probeFor(SUBPATHS, 'import'), []],
  ['probe.cjs', probeFor(SUBPATHS, 'require'), []],
  ['absent.mjs', probeFor(ABSENT_SUBPATHS, 'import'), THROTTLER_FLAGS],
  ['absent.cjs', probeFor(ABSENT_SUBPATHS, 'require'), THROTTLER_FLAGS],
  ['no-core.mjs', probeFor(ABSENT_SUBPATHS, 'import'), CORE_FLAGS],
  ['no-core.cjs', probeFor(ABSENT_SUBPATHS, 'require'), CORE_FLAGS],
  ['server.mjs', probeFor(SERVER_SUBPATHS, 'import'), ['--conditions=react-server']],
  ['server.cjs', probeFor(SERVER_SUBPATHS, 'require'), ['--conditions=react-server']],
  ['admin.mjs', ADMIN_PROBE, []],
  ['version.mjs', VERSION_PROBE, []]
]

function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe', ...options })
}

function cleanup() {
  rmSync(consumerDir, { recursive: true, force: true })
}

console.log('Consumer load gate')

// With `PACKAGE_TARBALL` the gate inspects that file, so a working tree without `dist/` is fine.
if (!process.env['PACKAGE_TARBALL'] && !existsSync(join(rootDir, 'dist'))) {
  console.error('✗ dist/ is missing — run `pnpm build` first')
  process.exit(1)
}

cleanup()
const packDir = mkdtempSync(join(tmpdir(), 'pack-'))
let failed = false

try {
  // `PACKAGE_TARBALL` names the tarball a release gate has already packed, so the file inspected
  // here is the file that is published. Without it the gate packs one itself.
  let tarball = process.env['PACKAGE_TARBALL']
  if (tarball === undefined || tarball === '') {
    // `--ignore-scripts` keeps `prepublishOnly` from rebuilding underneath the
    // artifact this gate is meant to inspect.
    //
    // `npm publish --dry-run` exports `npm_config_dry_run`, which this nested pack
    // would inherit — and a dry pack writes no file, so the gate would fail on the
    // one path it most needs to hold: the publish that runs it. The variable is
    // dropped for the child only.
    const packEnv = { ...process.env }
    delete packEnv['npm_config_dry_run']
    run('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', packDir], {
      cwd: rootDir,
      env: packEnv
    })
    // Read the directory rather than parse stdout: npm writes notices there too, and
    // the last line is not reliably the filename.
    const packed = readdirSync(packDir).filter((name) => name.endsWith('.tgz'))
    if (packed.length !== 1) {
      throw new Error(`expected one tarball in ${packDir}, found ${packed.length}`)
    }
    tarball = join(packDir, packed[0])
  }

  const packageDir = join(consumerDir, 'node_modules', packageName)
  mkdirSync(packageDir, { recursive: true })
  run('tar', ['-xzf', tarball, '-C', packageDir, '--strip-components=1'])

  writeFileSync(
    join(consumerDir, 'package.json'),
    `${JSON.stringify({ name: 'consumer-runtime-check', private: true, version: '0.0.0', type: 'module' }, null, 2)}\n`
  )
  writeFileSync(join(consumerDir, 'without-throttler.mjs'), WITHOUT_THROTTLER)
  writeFileSync(join(consumerDir, 'without-core.mjs'), WITHOUT_CORE)
  for (const [probe, program, flags] of PROBES) {
    writeFileSync(join(consumerDir, probe), program)
    try {
      process.stdout.write(run('node', [...flags, probe], { cwd: consumerDir, stdio: 'pipe' }))
    } catch (error) {
      process.stdout.write(error.stdout ?? '')
      process.stderr.write(error.stderr ?? '')
      failed = true
    }
  }
} catch (error) {
  console.error(`✗ gate setup failed: ${error.message}`)
  if (error.stderr) process.stderr.write(error.stderr)
  failed = true
} finally {
  cleanup()
  rmSync(packDir, { recursive: true, force: true })
}

if (failed) {
  console.error('\n✗ The published artifact does not load for a consumer.')
  process.exit(1)
}

console.log('✓ Every subpath loads with import and with require.')
