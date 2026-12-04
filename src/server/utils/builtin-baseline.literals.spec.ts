/**
 * Unit tests for the whole value of the baselined tables.
 *
 * Layer: unit.
 * Goal: each table is pinned entry by entry against the literal, so a dropped, renamed or added name
 * fails here and not only in the suites that happen to read that name.
 * Mocks: none.
 */
import { BASELINED_DEPENDENCIES, BASELINED_PROTOTYPES, BASELINED_STATICS } from './builtin-baseline'

describe('the baselined tables, as written', () => {
  it('lists the functions of the namespaces the sources call', () => {
    expect(BASELINED_STATICS).toStrictEqual({
      Object: [
        'assign',
        'create',
        'defineProperty',
        'entries',
        'freeze',
        'fromEntries',
        'getOwnPropertyDescriptor',
        'getOwnPropertyDescriptors',
        'getPrototypeOf',
        'hasOwn',
        'keys',
        'values'
      ],
      Reflect: ['deleteProperty', 'get', 'set'],
      Array: ['from', 'isArray'],
      Number: ['isFinite', 'isInteger', 'isNaN', 'isSafeInteger', 'parseFloat'],
      Math: ['abs', 'ceil', 'floor', 'log2', 'max', 'min', 'round'],
      JSON: ['parse', 'stringify'],
      Symbol: ['for'],
      Buffer: [
        'alloc',
        'allocUnsafe',
        'allocUnsafeSlow',
        'byteLength',
        'concat',
        'from',
        'isBuffer'
      ]
    })
  })

  it('lists the functions and accessors of the prototypes the sources call or read', () => {
    expect(BASELINED_PROTOTYPES).toStrictEqual({
      'Array.prototype': [
        'at',
        'concat',
        'fill',
        'find',
        'findIndex',
        'lastIndexOf',
        'push',
        'reverse',
        'slice',
        'sort',
        'splice',
        'includes',
        'indexOf',
        'join',
        'keys',
        'entries',
        'values',
        'forEach',
        'filter',
        'flat',
        'flatMap',
        'map',
        'every',
        'some',
        'reduce',
        'toString'
      ],
      'String.prototype': [
        'at',
        'charAt',
        'charCodeAt',
        'concat',
        'endsWith',
        'includes',
        'indexOf',
        'lastIndexOf',
        'localeCompare',
        'match',
        'padStart',
        'repeat',
        'replace',
        'replaceAll',
        'search',
        'slice',
        'split',
        'sub',
        'substring',
        'startsWith',
        'toString',
        'trim',
        'toLowerCase',
        'toUpperCase',
        'valueOf'
      ],
      'Map.prototype': [
        'get',
        'set',
        'has',
        'delete',
        'entries',
        'forEach',
        'keys',
        'size',
        'values'
      ],
      'Set.prototype': ['has', 'add', 'delete', 'entries', 'forEach', 'size', 'values', 'keys'],
      'WeakMap.prototype': ['get', 'set', 'has', 'delete'],
      'RegExp.prototype': ['exec', 'flags', 'source', 'toString', 'test'],
      'Function.prototype': ['apply', 'bind', 'call', 'toString'],
      'Number.prototype': ['toFixed', 'toString', 'valueOf'],
      'URL.prototype': [
        'toString',
        'origin',
        'password',
        'host',
        'hostname',
        'port',
        'pathname',
        'search',
        'searchParams',
        'hash'
      ],
      'URLSearchParams.prototype': [
        'size',
        'get',
        'getAll',
        'has',
        'set',
        'delete',
        'sort',
        'entries',
        'forEach',
        'keys',
        'values',
        'toString'
      ],
      'Buffer.prototype': [
        'readUInt8',
        'writeUInt32BE',
        'copy',
        'toString',
        'compare',
        'indexOf',
        'lastIndexOf',
        'includes',
        'fill',
        'write',
        'slice'
      ],
      'TypedArray.prototype': [
        'buffer',
        'byteLength',
        'length',
        'entries',
        'keys',
        'values',
        'at',
        'every',
        'fill',
        'filter',
        'find',
        'findIndex',
        'forEach',
        'includes',
        'indexOf',
        'join',
        'lastIndexOf',
        'map',
        'reverse',
        'reduce',
        'set',
        'slice',
        'some',
        'sort',
        'toString'
      ],
      'DataView.prototype': ['buffer', 'byteLength'],
      'Date.prototype': ['toString', 'toISOString', 'getTime', 'valueOf']
    })
  })

  it('lists the functions of the dependencies the sources call', () => {
    expect(BASELINED_DEPENDENCIES).toStrictEqual({
      'node:crypto': [
        'KeyObject',
        'createHmac',
        'createPrivateKey',
        'createPublicKey',
        'createSecretKey',
        'createSign',
        'createVerify',
        'timingSafeEqual'
      ],
      'JwtService.prototype': ['sign', 'verify'],
      Reflect: ['getMetadata'],
      'Reflector.prototype': ['get', 'getAllAndOverride'],
      'Cipheriv.prototype': ['final', 'getAuthTag', 'update'],
      'Decipheriv.prototype': ['final', 'setAuthTag', 'update'],
      'Hash.prototype': ['digest', 'update'],
      'Hmac.prototype': ['digest', 'update'],
      'Sign.prototype': ['sign', 'update'],
      'Verify.prototype': ['update', 'verify']
    })
  })
})
