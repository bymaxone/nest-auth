/**
 * @fileoverview The global bindings a decision calls are the ones taken when the module loaded, not the ones a later read of the
 * global finds.
 *
 * Each case replaces a global with an accessor that answers the root guard's read with the runtime's own value and every other
 * read with a stand-in. The guard passes; the code that runs after it then decides with whatever it calls. A module that calls
 * its own copy is untouched by the stand-in, so the decision is the runtime's.
 *
 * @layer Test
 */

import { timingSafeCompare } from '../crypto/secure-token'
import { integerReply } from '../redis/integer-reply'
import { assertRootIsStandard } from './object-prototype-guard'
import { hasRole } from './roles.util'

// The spec's own copies, taken before any global is replaced.
const define = Object.defineProperty
const getDescriptor = Object.getOwnPropertyDescriptor
const ErrorOf = Error
const ProxyOf = Proxy
const realHasOwn = Object.hasOwn
const realFrom = Buffer.from
const world = globalThis as Record<string, unknown>

/** The descriptors of the globals a case replaced, restored after it. */
const saved: [string, PropertyDescriptor][] = []

/**
 * Replaces the global `name` with an accessor: the read made by the baseline of the root guard gets `original`, every other read
 * gets `standIn`.
 */
function plantStateful(name: string, original: unknown, standIn: unknown): void {
  const descriptor = getDescriptor(globalThis, name)
  if (descriptor === undefined) throw new ErrorOf(`no global ${name}`)
  saved.push([name, descriptor])
  let busy = false
  define(globalThis, name, {
    configurable: true,
    enumerable: false,
    get(): unknown {
      if (busy) return original
      busy = true
      try {
        const stack = String(new ErrorOf().stack)
        return stack.includes('builtin-baseline') ? original : standIn
      } finally {
        busy = false
      }
    }
  })
}

afterEach(() => {
  for (let entry = saved.pop(); entry !== undefined; entry = saved.pop())
    define(globalThis, entry[0], entry[1])
})

describe('built-in reads after the root guard passed', () => {
  it('compares secrets with the Buffer.from taken at load, not the one the global Buffer answers later', () => {
    // Arrange — a Buffer whose `from` turns both test strings into the same bytes
    const original = world['Buffer'] as typeof Buffer
    let calls = 0
    const standIn = new ProxyOf(original, {
      get(target, key, receiver): unknown {
        if (key !== 'from') return Reflect.get(target, key, receiver) as unknown
        return (value: unknown, encoding: BufferEncoding): Buffer => {
          calls += 1
          return value === 'left' || value === 'right'
            ? realFrom('same', 'utf8')
            : realFrom(value as string, encoding)
        }
      }
    })
    plantStateful('Buffer', original, standIn)

    // Act
    const equal = timingSafeCompare('left', 'right')
    const standInCalls = calls

    // Assert
    expect({ equal, standInCalls }).toEqual({ equal: false, standInCalls: 0 })
  })

  it('judges a role with the Object.hasOwn taken at load, not the one the global Object answers later', () => {
    // Arrange — a role inherited through the prototype, which only a stand-in `hasOwn` would accept as own
    const hierarchy = Object.create({ ROGUE: ['ADMIN'] }) as Record<string, string[]>
    const original = world['Object'] as typeof Object
    let calls = 0
    const standIn = new ProxyOf(original, {
      get(target, key, receiver): unknown {
        if (key !== 'hasOwn') return Reflect.get(target, key, receiver) as unknown
        return (holder: object, property: PropertyKey): boolean => {
          calls += 1
          return property === 'ROGUE' || realHasOwn(holder, property)
        }
      }
    })
    plantStateful('Object', original, standIn)

    // Act
    assertRootIsStandard()
    const granted = hasRole('ROGUE', 'ADMIN', hierarchy)
    const standInCalls = calls

    // Assert
    expect({ granted, standInCalls }).toEqual({ granted: false, standInCalls: 0 })
  })

  it('reads an integer reply with the Number taken at load, not the one the global Number answers later', () => {
    // Arrange — a Number that misreads the reply '12'
    const original = world['Number'] as typeof Number
    let calls = 0
    const standIn = new ProxyOf(original, {
      apply(target, self, args: unknown[]): unknown {
        calls += 1
        return args[0] === '12' ? 99 : Reflect.apply(target, self, args)
      }
    })
    plantStateful('Number', original, standIn)

    // Act
    assertRootIsStandard()
    let read: unknown
    try {
      read = integerReply('12')
    } catch (error) {
      read = error
    }
    const standInCalls = calls

    // Assert
    expect({ read, standInCalls }).toEqual({ read: 12, standInCalls: 0 })
  })
})
