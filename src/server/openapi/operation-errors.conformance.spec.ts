/**
 * @fileoverview Binds the table of error sources each operation declares to the route metadata
 * the controllers carry, and `conformance/openapi-operation-errors.json` to that table.
 *
 * A layer named on a row ("origin", "jwt", ...) stands for a guard or pipe the route runs. This
 * suite reads the route back and fails on a row that names a layer the route does not carry or
 * omits one it does, so adding a guard to a handler is a red test until its codes are declared.
 * The codes a handler's own service throws are checked on the wire instead, by the end-to-end
 * run's wire-error teardown.
 *
 * The artifact is generated, never hand-edited: run the suite with `UPDATE_OPENAPI_ERRORS=1` and
 * review the diff.
 *
 * @layer Test
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { RequestMethod } from '@nestjs/common'
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'

import { TENANT_GATE_INVENTORY } from '../__tests__/tenant-gate-inventory'
import { AUTH_RATE_LIMIT_KEY } from '../decorators/auth-rate-limit.decorator'
import { REQUEST_ENCODING_KEY } from '../decorators/request-encoding.decorator'
import { OPERATIONS } from './auth-openapi-fragment'
import {
  ERROR_CODES_EXTENSION,
  OPERATION_ERRORS,
  errorResponses,
  isLayer
} from './operation-errors'
import type { ErrorLayer, ErrorSource } from './operation-errors'

const ARTIFACT = join(__dirname, '../../../conformance/openapi-operation-errors.json')
/** Every directory a shipped controller lives in. */
const CONTROLLER_DIRECTORIES = [join(__dirname, '../controllers'), join(__dirname, '../oauth')]

/** The methods `TrustedOriginGuard` lets through without an origin check. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
/** The methods `RequestEncodingGuard` lets through without reading the encoding. */
const BODYLESS_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'DELETE'])
/** The guard each token layer stands for, by class name. */
const GUARD_LAYERS: ReadonlyMap<string, ErrorLayer> = new Map<string, ErrorLayer>([
  ['JwtAuthGuard', 'jwt'],
  ['JwtPlatformGuard', 'platformJwt'],
  ['UserStatusGuard', 'accountStatus'],
  ['WorkspaceGuard', 'workspace']
])

type Constructor = abstract new (...args: never[]) => object

const ARTIFACT_COMMENT = [
  'The error codes each operation this library mounts can answer, grouped by HTTP status, as the',
  'OpenAPI fragment contributes them under `x-bymax-error-codes`.',
  '',
  'GENERATED from the table `OPERATION_ERRORS` in src/server/openapi/operation-errors.ts. Do not',
  'edit by hand: run `operation-errors.conformance.spec.ts` with UPDATE_OPENAPI_ERRORS=1 and review',
  'the diff. That suite fails when this file differs from what the code produces.',
  '',
  'Keys are `METHOD /path`, the path relative to the route prefix the host applies. The 429',
  '`auth.too_many_requests` entries are contributed only when the deployment enables `rateLimit`;',
  'this file lists them as if it did. Server errors (5xx) are not listed per operation.'
]

/** Loads every controller class the library ships, by class name. */
async function loadControllers(): Promise<Map<string, Constructor>> {
  const byName = new Map<string, Constructor>()
  for (const directory of CONTROLLER_DIRECTORIES) {
    for (const file of readdirSync(directory).filter((name) => /\.controller\.ts$/.test(name))) {
      const loaded = (await import(join(directory, file))) as Record<string, unknown>
      for (const exported of Object.values(loaded)) {
        if (typeof exported === 'function') byName.set(exported.name, exported as Constructor)
      }
    }
  }
  return byName
}

/** Joins route segments into `/a/b`. */
function joinPath(...parts: unknown[]): string {
  const segments = parts.flatMap((part) =>
    typeof part === 'string' ? part.split('/').filter((segment) => segment !== '') : []
  )
  return `/${segments.join('/')}`
}

/** One shipped handler, resolved from its `'Controller.method'` key. */
interface Route {
  readonly handler: string
  readonly controller: Constructor
  readonly method: (...args: never[]) => unknown
  readonly verb: string
  readonly path: string
}

/** Resolves every handler `OPERATIONS` names to its controller, method, verb and path. */
function routes(controllers: Map<string, Constructor>): Route[] {
  return Object.values(OPERATIONS).flatMap((handlers) =>
    Object.keys(handlers).map((handler) => {
      const [className = '', methodName = ''] = handler.split('.')
      const controller = controllers.get(className)
      if (controller === undefined) throw new Error(`${handler} names no shipped controller`)
      const method: unknown = (controller.prototype as Record<string, unknown>)[methodName]
      if (typeof method !== 'function') throw new Error(`${handler} names no method`)
      const verb: unknown = Reflect.getMetadata(METHOD_METADATA, method)
      const verbName = typeof verb === 'number' ? RequestMethod[verb] : undefined
      if (verbName === undefined) throw new Error(`${handler} is not a route handler`)
      const path = joinPath(
        Reflect.getMetadata(PATH_METADATA, controller),
        Reflect.getMetadata(PATH_METADATA, method)
      )
      return {
        handler,
        controller,
        method: method as Route['method'],
        verb: verbName,
        path
      }
    })
  )
}

/** The layers a route's metadata says it runs, sorted. */
function layersOf(route: Route): ErrorLayer[] {
  const layers: ErrorLayer[] = []
  if (!SAFE_METHODS.has(route.verb)) layers.push('origin')
  const policy: unknown = Reflect.getMetadata(REQUEST_ENCODING_KEY, route.method)
  if (!BODYLESS_METHODS.has(route.verb) && policy !== 'unchecked') layers.push('encoding')
  const parameters = (Reflect.getMetadata(
    'design:paramtypes',
    route.controller.prototype,
    route.method.name
  ) ?? []) as unknown[]
  if (parameters.some((type) => typeof type === 'function' && type.name.endsWith('Dto')))
    layers.push('dto')
  if (Reflect.getMetadata(AUTH_RATE_LIMIT_KEY, route.method) !== undefined) layers.push('throttle')
  const guards = [
    ...((Reflect.getMetadata(GUARDS_METADATA, route.controller) ?? []) as { name?: string }[]),
    ...((Reflect.getMetadata(GUARDS_METADATA, route.method) ?? []) as { name?: string }[])
  ]
  for (const guard of guards) {
    const layer = GUARD_LAYERS.get(guard.name ?? '')
    if (layer !== undefined) layers.push(layer)
  }
  return layers.sort()
}

/** Every row of the table, by `'Controller.method'`. */
const ROWS: ReadonlyMap<string, readonly ErrorSource[]> = new Map(
  Object.values(OPERATION_ERRORS).flatMap((handlers) => Object.entries(handlers))
)

/** The table's row for a handler. */
function rowOf(handler: string): readonly ErrorSource[] {
  const row = ROWS.get(handler)
  if (row === undefined) throw new Error(`${handler} has no row in OPERATION_ERRORS`)
  return row
}

/** Derives the artifact's `operations` map: `METHOD /path` to status to codes, sorted by key. */
function deriveOperations(
  controllers: Map<string, Constructor>
): Record<string, Record<string, unknown>> {
  const derived: Record<string, Record<string, unknown>> = {}
  for (const route of routes(controllers)) {
    const responses = errorResponses(rowOf(route.handler), true, 'none', {
      mode: 'enforce',
      registry: false
    })
    derived[`${route.verb} ${route.path}`] = Object.fromEntries(
      Object.entries(responses).map(([status, response]) => [
        status,
        response[ERROR_CODES_EXTENSION]
      ])
    )
  }
  return Object.fromEntries(Object.entries(derived).sort(([a], [b]) => a.localeCompare(b)))
}

/** The repository's Prettier `printWidth`. */
const PRINT_WIDTH = 100

/**
 * Serializes the artifact as Prettier formats JSON, so `format:check` and the byte comparison
 * below agree on one form: every object expanded, and an array of strings on one line when that
 * line, with its key and trailing comma, fits {@link PRINT_WIDTH}. Prettier itself cannot run here:
 * it loads its parsers with a dynamic import, which this Jest setup does not enable.
 *
 * @param value - An object, an array of strings or a string.
 * @param indent - The indentation of the line the value starts on.
 * @param used - The columns that line already takes before the value, plus its trailing comma.
 */
function toJson(value: unknown, indent: string, used: number): string {
  if (typeof value === 'string') return JSON.stringify(value)
  const inner = `${indent}  `
  if (Array.isArray(value)) {
    const items = value.map((item) => JSON.stringify(item))
    const inline = `[${items.join(', ')}]`
    if (used + inline.length <= PRINT_WIDTH) return inline
    return `[\n${items.map((item) => `${inner}${item}`).join(',\n')}\n${indent}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
  const lines = entries.map(([key, item], index) => {
    const head = `${inner}${JSON.stringify(key)}: `
    const comma = index < entries.length - 1 ? 1 : 0
    return `${head}${toJson(item, inner, head.length + comma)}`
  })
  return `{\n${lines.join(',\n')}\n${indent}}`
}

/** The layers the tenant inventory decides, which route metadata does not carry. */
const TENANT_LAYERS: ReadonlySet<string> = new Set(['tenant', 'tenantHost'])

describe('OpenAPI operation errors — table against routes', () => {
  // The routes the tenant gate can refuse are the ones the inventory files under A or B as wired.
  // Which of them resolve the tenant from the request is measured by the inventory spec, which
  // drives each one in `observe` with an unknown host.
  it('names the tenant layer on exactly the routes the tenant gate refuses', async () => {
    const refused = Object.entries(TENANT_GATE_INVENTORY)
      .filter(([, row]) => row.bucket !== 'D' && row.wired)
      .map(([route]) => route)
      .sort()
    const named = routes(await loadControllers())
      .filter((route) => rowOf(route.handler).includes('tenant'))
      .map((route) => `${route.verb} ${route.path}`)
      .sort()

    expect(named).toEqual(refused)
  })

  it('names the request-resolved layer only on routes whose tenant the request names', async () => {
    const requestNamed = new Set(
      Object.entries(TENANT_GATE_INVENTORY)
        .filter(([, row]) => row.bucket === 'A' && row.wired)
        .map(([route]) => route)
    )
    const marked = routes(await loadControllers())
      .filter((route) => rowOf(route.handler).includes('tenantHost'))
      .map((route) => `${route.verb} ${route.path}`)

    expect(marked.length).toBeGreaterThan(0)
    expect(marked.filter((route) => !requestNamed.has(route))).toEqual([])
  })

  // Each row names exactly the layers the route's metadata says it runs: a guard added to a handler
  // without its codes, or a layer left on a row after its guard was removed, is a red test.
  it('names on every row exactly the layers its route runs', async () => {
    const mismatches = routes(await loadControllers()).flatMap((route) => {
      const declared = rowOf(route.handler)
        .filter((source) => isLayer(source) && !TENANT_LAYERS.has(source))
        .sort()
      const actual = layersOf(route)
      return JSON.stringify(declared) === JSON.stringify(actual)
        ? []
        : [`${route.handler}: declares [${declared.join(', ')}], runs [${actual.join(', ')}]`]
    })

    expect(mismatches).toEqual([])
  })

  // The table has a row for every operation the fragment describes and none for anything else.
  it('has a row for every operation and no other, under the same family', () => {
    const keys = (table: Readonly<Record<string, Readonly<Record<string, unknown>>>>): string[] =>
      Object.entries(table)
        .flatMap(([family, handlers]) => Object.keys(handlers).map((key) => `${family} ${key}`))
        .sort()

    expect(keys(OPERATION_ERRORS)).toEqual(keys(OPERATIONS))
  })
})

describe('OpenAPI operation errors — generated artifact', () => {
  // The committed artifact is exactly what the table produces. UPDATE_OPENAPI_ERRORS=1 rewrites it.
  it('matches the committed conformance artifact, byte for byte', async () => {
    const operations = deriveOperations(await loadControllers())
    const expected = `${toJson({ $comment: ARTIFACT_COMMENT, operations }, '', 0)}\n`

    if (process.env['UPDATE_OPENAPI_ERRORS'] === '1') writeFileSync(ARTIFACT, expected, 'utf8')

    expect(readFileSync(ARTIFACT, 'utf8')).toBe(expected)
  })
})
