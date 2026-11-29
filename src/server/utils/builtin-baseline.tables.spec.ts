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
  it('holds exactly these entries in BASELINED_ITERATORS', () => {
    expect(BASELINED_ITERATORS).toStrictEqual(ITERATORS)
  })

  // A symbol key added to a holder is counted only while the holder is on this list.
  it('holds exactly these entries in PROTOCOL_HOLDERS', () => {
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

  // The compiler ties this list to the table of constructors; a name removed from both compiles.
  it('holds exactly these entries in SPECIES_CONSTRUCTORS', () => {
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
  it('holds exactly these entries in BASELINED_REGEXP_ACCESSORS', () => {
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

  // The source scan does not ask for every one of these back once it is removed.
  it('holds exactly these entries in BASELINED_GLOBALS', () => {
    expect(BASELINED_GLOBALS).toStrictEqual(GLOBALS)
  })
})
