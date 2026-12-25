/**
 * normaliseHost — unit tests
 *
 * The normaliser is the one place a host string becomes a lookup key, so the cases pin what is
 * accepted, what is returned as written, and every shape that must answer `null`.
 */

import { normaliseHost } from './normalise-host'

describe('normaliseHost', () => {
  // Scenario: plain hosts in any case, with and without a trailing dot. Expected: lower case,
  // one dot stripped, no port.
  it.each([
    ['acme.example.com', 'acme.example.com'],
    ['ACME.Example.COM', 'acme.example.com'],
    ['acme.example.com.', 'acme.example.com'],
    ['localhost', 'localhost']
  ])('should normalise %p to host %p', (input, host) => {
    expect(normaliseHost(input)).toStrictEqual({ host, port: null })
  })

  // Scenario: a port is present. Expected: returned as written, a default port is not removed.
  it.each([
    ['acme.example.com:8080', '8080'],
    ['acme.example.com:443', '443'],
    ['acme.example.com:0', '0'],
    ['acme.example.com:00080', '00080'],
    ['acme.example.com:65535', '65535']
  ])('should return the port of %p as written', (input, port) => {
    expect(normaliseHost(input)).toStrictEqual({ host: 'acme.example.com', port })
  })

  // Scenario: an internationalised host. Expected: its ASCII (punycode) form.
  it('should convert an internationalised host to ASCII', () => {
    expect(normaliseHost('Bücher.example')).toStrictEqual({
      host: 'xn--bcher-kva.example',
      port: null
    })
  })

  // Scenario: IP hosts. Expected: a numeric host comes back as URL canonicalises it, a bracketed
  // IPv6 keeps its brackets.
  it.each([
    ['127.0.0.1', '127.0.0.1', null],
    ['0x7f.1', '127.0.0.1', null],
    ['[::1]', '[::1]', null],
    ['[::1]:8080', '[::1]', '8080']
  ])('should canonicalise the IP host %p', (input, host, port) => {
    expect(normaliseHost(input)).toStrictEqual({ host, port })
  })

  // Scenario: shapes that are not a bare host[:port]. Expected: null, never a partial answer.
  it.each([
    ['empty', ''],
    ['userinfo', 'user@acme.example.com'],
    ['userinfo with password', 'user:pw@acme.example.com'],
    ['path', 'acme.example.com/path'],
    ['query', 'acme.example.com?x=1'],
    ['fragment', 'acme.example.com#x'],
    ['scheme', 'https://acme.example.com'],
    ['backslash', 'acme.example.com\\evil.com'],
    ['percent', 'acme%2eexample.com'],
    ['space', 'acme example.com'],
    ['leading space', ' acme.example.com'],
    ['tab', 'acme.example.com\t'],
    ['newline', 'acme.example.com\n'],
    ['null byte', 'acme.example.com\u0000'],
    ['control character', 'acme\u0007.example.com'],
    ['empty label', 'a..b'],
    ['two trailing dots', 'a..'],
    ['only a dot', '.'],
    ['leading dot', '.acme.example.com'],
    ['empty port', 'acme.example.com:'],
    ['non-digit port', 'acme.example.com:80a'],
    ['signed port', 'acme.example.com:+80'],
    ['six-digit port', 'acme.example.com:123456'],
    ['port above 65535', 'acme.example.com:65536'],
    ['two ports', 'acme.example.com:80:90'],
    ['unbracketed IPv6', '::1'],
    ['unbracketed IPv6 with port', '2001:db8::1:80'],
    ['bracket not closed', '[::1'],
    ['text after the bracket', '[::1]x'],
    ['bracketed non-IPv6', '[acme]'],
    ['wildcard', '*.example.com'],
    ['space inside a label', 'a b.example.com']
  ])('should answer null for %s', (_name, input) => {
    expect(normaliseHost(input)).toBeNull()
  })

  // Scenario: length of an ASCII host. Expected: 253 characters pass, 254 do not.
  it('should accept an ASCII host of 253 characters and refuse one of 254', () => {
    const label = 'a'.repeat(63)
    const ok = `${label}.${label}.${label}.${'a'.repeat(61)}`
    expect(ok).toHaveLength(253)
    expect(normaliseHost(ok)).toStrictEqual({ host: ok, port: null })
    expect(normaliseHost(`${ok}a`)).toBeNull()
  })

  // Scenario: input that is not a string, from a host that lies about types. Expected: null.
  it.each([[undefined], [null], [42], [{}]])('should answer null for non-string %p', (input) => {
    expect(normaliseHost(input as unknown as string)).toBeNull()
  })
})
