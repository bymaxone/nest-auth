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
    ['localhost:65535', { host: 'localhost', port: '65535' }]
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
    ['a label URL refuses', 'exa_mple.com\u0080']
  ])('refuses %s', (_name, input) => {
    expect(normaliseHost(input)).toBeNull()
  })

  it('accepts a host of exactly 253 characters', () => {
    const host = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`
    expect(host).toHaveLength(253)
    expect(normaliseHost(host)).toEqual({ host, port: null })
  })
})
