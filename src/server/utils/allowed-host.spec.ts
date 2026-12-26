/**
 * Which hosts an allow-list entry admits, and which it refuses.
 *
 * @layer Test
 */

import { allows, parseAllowedHost } from './allowed-host'
import { normaliseHost } from './normalise-host'

function read(entry: string) {
  const parsed = parseAllowedHost(entry)
  if (parsed === null) throw new Error(`entry ${entry} did not parse`)
  return parsed
}

function ask(entry: string, requested: string, defaultPort = '443'): boolean {
  const host = normaliseHost(requested)
  if (host === null) throw new Error(`host ${requested} did not parse`)
  return allows(read(entry), host, defaultPort)
}

describe('parseAllowedHost — a wildcard over a host that merely looks like an address', () => {
  it.each([['*.1password.com'], ['*.example.co1'], ['*.9lives.example.com']])(
    'reads %s as a wildcard',
    (entry) => {
      expect(parseAllowedHost(entry)?.wildcard).toBe(true)
    }
  )
})

describe('allows — a wildcard label', () => {
  const wildcard = { wildcard: true, host: 'example.com', port: null } as const

  it('refuses a request whose host is the suffix alone', () => {
    expect(allows(wildcard, { host: '.example.com', port: null }, '443')).toBe(false)
  })

  it('refuses a request with two labels in front', () => {
    expect(allows(wildcard, { host: 'a.b.example.com', port: null }, '443')).toBe(false)
  })

  it('allows a request with one label in front', () => {
    expect(allows(wildcard, { host: 'a.example.com', port: null }, '443')).toBe(true)
  })
})

describe('parseAllowedHost', () => {
  it.each(['*.com', '*.io:8443', '*.xn--p1ai', '*.example.'])(
    'refuses a wildcard over a single-label host: %s',
    (entry) => {
      expect(parseAllowedHost(entry)).toBeNull()
    }
  )

  it('keeps the wildcard over localhost, which is how a development host is written', () => {
    expect(parseAllowedHost('*.localhost:3000')).toEqual({
      wildcard: true,
      host: 'localhost',
      port: '3000'
    })
  })

  it.each([
    ['a.example.com', { wildcard: false, host: 'a.example.com', port: null }],
    ['A.Example.com.', { wildcard: false, host: 'a.example.com', port: null }],
    ['a.example.com:8443', { wildcard: false, host: 'a.example.com', port: '8443' }],
    ['*.example.com', { wildcard: true, host: 'example.com', port: null }],
    ['*.Example.com:8443', { wildcard: true, host: 'example.com', port: '8443' }],
    ['localhost:3000', { wildcard: false, host: 'localhost', port: '3000' }],
    ['*.bücher.example', { wildcard: true, host: 'xn--bcher-kva.example', port: null }]
  ])('reads %s', (entry, expected) => {
    expect(parseAllowedHost(entry)).toEqual(expected)
  })

  it.each([
    '',
    '*',
    '*.',
    '*.:80',
    'a.*.example.com',
    '*.*.example.com',
    'a*.example.com',
    '**.example.com',
    'https://a.example.com',
    'a.example.com/x',
    '*.1.2.3.4',
    '*.[::1]'
  ])('refuses %p', (entry) => {
    expect(parseAllowedHost(entry)).toBeNull()
  })
})

describe('allows', () => {
  it.each([
    ['a.example.com', 'a.example.com', true],
    ['a.example.com', 'A.EXAMPLE.COM', true],
    ['a.example.com', 'a.example.com.', true],
    ['a.example.com', 'b.example.com', false],
    ['a.example.com', 'evila.example.com', false],
    ['a.example.com', 'a.example.com.evil.example', false],
    ['example.com', 'evilexample.com', false],
    ['xn--bcher-kva.example', 'bücher.example', true]
  ])('exact %s asked %s -> %s', (entry, requested, expected) => {
    expect(ask(entry, requested)).toBe(expected)
  })

  it.each([
    ['*.example.com', 'a.example.com', true],
    ['*.example.com', 'A.Example.com', true],
    ['*.example.com', 'a.example.com.', true],
    ['*.example.com', 'example.com', false],
    ['*.example.com', 'a.b.example.com', false],
    ['*.example.com', 'evilexample.com', false],
    ['*.example.com', 'a.example.com.evil.example', false],
    ['*.example.com', '.example.com', null],
    ['*.example.com', 'xn--bcher-kva.example.com', true],
    ['*.example.com', 'bücher.example.com', true]
  ])('wildcard %s asked %s -> %s', (entry, requested, expected) => {
    if (expected === null) {
      expect(normaliseHost(requested)).toBeNull()
      return
    }
    expect(ask(entry, requested)).toBe(expected)
  })

  it.each([
    ['a.example.com', 'a.example.com', '443', true],
    ['a.example.com', 'a.example.com:443', '443', true],
    ['a.example.com', 'a.example.com:8443', '443', false],
    ['a.example.com', 'a.example.com:80', '443', false],
    ['a.example.com', 'a.example.com:80', '80', true],
    ['a.example.com:443', 'a.example.com', '443', true],
    ['a.example.com:8443', 'a.example.com:8443', '443', true],
    ['a.example.com:8443', 'a.example.com', '443', false],
    ['a.example.com:8443', 'a.example.com:9443', '443', false],
    ['*.example.com:8443', 'a.example.com:8443', '443', true],
    ['*.example.com:8443', 'a.example.com', '443', false],
    ['*.example.com', 'a.example.com:8443', '443', false]
  ])('port: entry %s asked %s over default %s -> %s', (entry, requested, defaultPort, expected) => {
    expect(ask(entry, requested, defaultPort)).toBe(expected)
  })
})
