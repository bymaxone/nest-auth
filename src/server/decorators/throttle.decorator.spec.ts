/**
 * @fileoverview The library's `@Throttle` against the one of `@nestjs/throttler`, route by route. The
 * library writes the throttler's metadata itself, under key names the package does not publish, so a
 * renamed key or a missed route has to fail here.
 *
 * @layer Test
 */

import 'reflect-metadata'

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { Throttle } from './throttle.decorator'

const SERVER_DIR = join(__dirname, '..')

/** Every source file of the server subpath, specs and test helpers left out. */
const sources = (readdirSync(SERVER_DIR, { recursive: true }) as string[])
  .filter((file) => file.endsWith('.ts') && !/\.spec\.ts$|__tests__/.test(file))
  .map((file) => join(SERVER_DIR, file))

const controllers = sources.filter((file) => file.endsWith('.controller.ts'))

/** The throttler metadata of every controller class and method, keyed by `file Class.method`. */
function throttleMetadata(): Record<string, Record<string, unknown>> {
  const found: Record<string, Record<string, unknown>> = {}
  const read = (name: string, target: object): void => {
    const keys = (Reflect.getMetadataKeys(target) as unknown[])
      .filter((key): key is string => typeof key === 'string' && key.startsWith('THROTTLER:'))
      .sort()
    if (keys.length > 0) {
      found[name] = Object.fromEntries(keys.map((key) => [key, Reflect.getMetadata(key, target)]))
    }
  }
  for (const file of controllers) {
    const exported = jest.requireActual<Record<string, unknown>>(file)
    for (const value of Object.values(exported)) {
      if (typeof value !== 'function') continue
      const label = `${relative(SERVER_DIR, file)} ${value.name}`
      read(label, value)
      for (const method of Object.getOwnPropertyNames(value.prototype)) {
        const handler: unknown = Object.getOwnPropertyDescriptor(value.prototype, method)?.value
        if (typeof handler === 'function') read(`${label}.${method}`, handler)
      }
    }
  }
  return found
}

/** Loads the controllers in a fresh registry, so the decorator in force is the one asked for. */
function load(useThrottlerPackage: boolean): Record<string, Record<string, unknown>> {
  let metadata: Record<string, Record<string, unknown>> = {}
  jest.isolateModules(() => {
    if (useThrottlerPackage) {
      jest.doMock('./throttle.decorator', () => ({
        Throttle:
          jest.requireActual<typeof import('@nestjs/throttler')>('@nestjs/throttler').Throttle
      }))
    } else {
      jest.dontMock('./throttle.decorator')
    }
    metadata = throttleMetadata()
  })
  return metadata
}

describe('Throttle', () => {
  // Scenario: every controller, decorated once by the library and once by the package. Expected: the
  // same routes carry the same keys and values. Why: the host's `ThrottlerGuard` reads only these.
  it('writes on every route what the throttler decorator writes', () => {
    const own = load(false)
    const theirs = load(true)

    expect(Object.keys(theirs).length).toBeGreaterThan(50)
    expect(own).toStrictEqual(theirs)
  })

  // Scenario: a throttler with every option set, which no route of the library uses. Expected: the
  // same keys and values from both decorators. Why: the route comparison leaves those three unset.
  it('writes every option of a named throttler as the throttler decorator does', () => {
    const { Throttle: theirs } =
      jest.requireActual<typeof import('@nestjs/throttler')>('@nestjs/throttler')
    const route = {
      short: {
        limit: 1,
        ttl: 2,
        blockDuration: 3,
        getTracker: (): string => 'tracker',
        generateKey: (): string => 'key'
      }
    }
    const written = (
      decorate: (options: typeof route) => ClassDecorator
    ): Record<string, unknown> => {
      class Probe {}
      decorate(route)(Probe)
      return Object.fromEntries(
        (Reflect.getMetadataKeys(Probe) as string[]).map((key) => [
          key,
          Reflect.getMetadata(key, Probe) as unknown
        ])
      )
    }

    expect(Object.keys(written(theirs))).toHaveLength(5)
    expect(written(Throttle)).toStrictEqual(written(theirs))
  })

  // Scenario: the server sources. Expected: none imports `@nestjs/throttler`. Why: it is an optional
  // peer, and one import makes the entry fail to load without it.
  it('leaves the server sources free of any throttler import', () => {
    const importing = sources.filter((file) =>
      /(from\s+|import\(|require\()\s*'@nestjs\/throttler/.test(
        readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      )
    )

    expect(importing.map((file) => relative(SERVER_DIR, file))).toEqual([])
  })
})
