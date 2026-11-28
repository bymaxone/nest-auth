/**
 * @fileoverview The exact contents of the baseline tables that no other spec states. The suites that
 * walk these lists take their cases from the lists themselves, so an entry that disappears takes its
 * own case with it. Here each list is written out a second time.
 *
 * @layer Test
 */

import {
  BASELINED_GLOBALS,
  BASELINED_ITERATORS,
  BASELINED_REGEXP_ACCESSORS,
  PROTOCOL_HOLDERS,
  SPECIES_CONSTRUCTORS
} from './builtin-baseline'

const ITERATORS = {
  'Array.prototype': ['@@iterator'],
  'String.prototype': ['@@iterator'],
  'Map.prototype': ['@@iterator'],
  'Set.prototype': ['@@iterator'],
  'ArrayIterator.prototype': ['next'],
  'StringIterator.prototype': ['next'],
  'MapIterator.prototype': ['next'],
  'SetIterator.prototype': ['next']
}

const GLOBALS = [
  'Array',
  'Boolean',
  'Buffer',
  'DataView',
  'Error',
  'Function',
  'JSON',
  'Map',
  'Math',
  'Number',
  'Object',
  'Proxy',
  'RangeError',
  'Reflect',
  'RegExp',
  'Set',
  'String',
  'Symbol',
  'TypeError',
  'Uint8Array',
  'URL',
  'URLSearchParams',
  'WeakMap',
  'isFinite',
  'isNaN',
  'parseFloat',
  'parseInt',
  'structuredClone'
]

describe('the contents of the baseline tables', () => {
  // The iterator protocol the language calls on its own: each holder with the function compared on it.
  it('holds exactly the iterator functions of each holder', () => {
    expect(BASELINED_ITERATORS).toStrictEqual(ITERATORS)
  })

  // A holder left out is one whose protocol members are no longer compared.
  it('holds exactly the prototypes the protocols read', () => {
    expect(PROTOCOL_HOLDERS).toStrictEqual([
      'Array.prototype',
      'Date.prototype',
      'Map.prototype',
      'Number.prototype',
      'RegExp.prototype',
      'Set.prototype',
      'String.prototype',
      'TypedArray.prototype'
    ])
  })

  // The compiler ties this list to the table of constructors, so only this notices both losing a name.
  it('holds exactly the constructors whose species is compared', () => {
    expect(SPECIES_CONSTRUCTORS).toStrictEqual([
      'Array',
      'ArrayBuffer',
      'Map',
      'Promise',
      'RegExp',
      'Set',
      'TypedArray'
    ])
  })

  // The accessors a regular expression answers about itself through.
  it('holds exactly the compared accessors of RegExp.prototype', () => {
    expect(BASELINED_REGEXP_ACCESSORS).toStrictEqual([
      'dotAll',
      'flags',
      'global',
      'hasIndices',
      'ignoreCase',
      'multiline',
      'source',
      'sticky',
      'unicode',
      'unicodeSets'
    ])
  })

  // Some bindings are named by no source this repository scans, so no scan can ask for them back.
  it('holds exactly the compared global bindings', () => {
    expect(BASELINED_GLOBALS).toStrictEqual(GLOBALS)
  })
})
