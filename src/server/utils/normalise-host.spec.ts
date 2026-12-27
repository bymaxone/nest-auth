/**
 * @fileoverview Behaviour of `normaliseHost`: what it reads as a host and what it refuses.
 *
 * @layer Test
 */

import { normaliseHost } from './normalise-host'

describe('normaliseHost', () => {
  it.each([
    ['example.com', { host: 'example.com', port: null }],
    ['EXAMPLE.com', { host: 'example.com', port: null }],
    ['example.com.', { host: 'example.com', port: null }],
    ['example.com:8443', { host: 'example.com', port: '8443' }],
    ['example.com:443', { host: 'example.com', port: '443' }],
    ['example.com:80', { host: 'example.com', port: '80' }],
    ['bücher.example', { host: 'xn--bcher-kva.example', port: null }],
    ['[::1]', { host: '[::1]', port: null }],
    ['[::1]:3000', { host: '[::1]', port: '3000' }],
    ['127.1', { host: '127.0.0.1', port: null }],
    ['127.0.0.1:8080', { host: '127.0.0.1', port: '8080' }],
    ['localhost:65535', { host: 'localhost', port: '65535' }],
    ['example.com:1', { host: 'example.com', port: '1' }],
    ['ACME.Example.COM', { host: 'acme.example.com', port: null }],
    ['acme.example.com:00080', { host: 'acme.example.com', port: '00080' }],
    ['Bücher.example', { host: 'xn--bcher-kva.example', port: null }],
    ['0x7f.1', { host: '127.0.0.1', port: null }],
    ['127.0.0.1', { host: '127.0.0.1', port: null }],
    ['my_container:3000', { host: 'my_container', port: '3000' }]
  ])('reads %s', (input, expected) => {
    expect(normaliseHost(input)).toEqual(expected)
  })

  it.each([
    ['empty', ''],
    ['userinfo', 'user@example.com'],
    ['path', 'example.com/x'],
    ['query', 'example.com?x=1'],
    ['fragment', 'example.com#x'],
    ['backslash', 'example.com\\x'],
    ['percent', 'ex%61mple.com'],
    ['space', 'exa mple.com'],
    ['tab', 'example.com\t'],
    ['newline', 'exam\nple.com'],
    ['control', 'example\u0000.com'],
    ['empty label', 'a..b'],
    ['trailing empty label', 'a..'],
    ['leading dot', '.example.com'],
    ['only a dot', '.'],
    ['port without digits', 'example.com:'],
    ['port with letters', 'example.com:80a'],
    ['port too long', 'example.com:123456'],
    ['port above 65535', 'example.com:65536'],
    ['port zero', 'example.com:0'],
    ['unbracketed IPv6', '::1'],
    ['unbracketed IPv6 with port', '2001:db8::1:80'],
    ['bad bracket', '[::1'],
    ['bracket then junk', '[::1]x'],
    ['scheme', 'https://example.com'],
    [
      'host over 253 characters',
      `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`
    ],
    ['a label URL refuses', 'exa_mple.com\u0080'],
    ['userinfo with password', 'user:pw@acme.example.com'],
    ['leading space', ' acme.example.com'],
    ['signed port', 'acme.example.com:+80'],
    ['two ports', 'acme.example.com:80:90'],
    ['bracketed non-IPv6', '[acme]'],
    ['wildcard', '*.example.com'],
    ['a no-break space', 'acme\u00a0.example.com'],
    ['an ideographic space', 'acme.example.com\u3000'],
    ['a zero-width no-break space URL would drop', 'acme\ufeff.example.com'],
    ['a comma in the host', 'a,b.example.com'],
    ['a semicolon in the host', 'a;b.example.com'],
    ['an asterisk inside a label', 'a*b.example.com'],
    ['a control character URL strips at the end', 'acme.example.com\u0001'],
    ['a control character URL strips at the start', '\u0001acme.example.com'],
    ['the last C0 control before the space', 'acme.example.com\u001f'],
    ['a delete character', 'acme.example.com\u007f'],
    ['a C1 control character', 'acme.example.com\u0085'],
    ['text after a bracketed literal that holds a port-like tail', '[::1]x80'],
    ['a port of six digits with leading zeros', 'example.com:000080'],
    ['an empty port', 'example.com:'],
    ['port zero', 'example.com:0'],
    ['a port above 65535', 'example.com:99999'],
    ['a port with a sign', 'example.com:+80'],
    ['a port with fullwidth digits', 'example.com:８０'],
    ['a port with no host', ':80'],
    ['a bracketed port with no host', '[]:80'],
    ['two ideographic full stops', 'a\u3002\u3002b'],
    ['a leading ideographic full stop', '\u3002example.com'],
    ['a trailing pair of ideographic full stops', 'example.com\u3002\u3002']
  ])('refuses %s', (_name, input) => {
    expect(normaliseHost(input)).toBeNull()
  })

  it.each([[undefined], [null], [42], [{}], [['a.example.com']]])(
    'answers null for the non-string %p, without throwing',
    (input) => {
      expect(Reflect.apply(normaliseHost, undefined, [input])).toBeNull()
    }
  )

  it('accepts a host of exactly 253 characters', () => {
    const host = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`
    expect(host).toHaveLength(253)
    expect(normaliseHost(host)).toEqual({ host, port: null })
  })
})
