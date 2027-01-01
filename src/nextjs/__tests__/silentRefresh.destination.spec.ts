/**
 * @fileoverview The destination the silent-refresh route may send a browser to: a dot segment that
 * normalises to a protocol-relative path is refused like the literal form.
 */

import { resolveSafeDestination } from '..'

describe('resolveSafeDestination, normalised paths', () => {
  const origin = 'https://app.example.com'
  const loginPath = '/auth/login'

  it.each(['/.//evil.example', '/a/..//evil.example/x', '/./%2e//evil.example'])(
    'returns loginPath when %s normalises to a protocol-relative path',
    (candidate) => {
      expect(resolveSafeDestination(candidate, origin, loginPath)).toBe(loginPath)
    }
  )

  it('keeps a same-origin path with a dot segment that stays rooted', () => {
    expect(resolveSafeDestination('/a/./b/../c?x=1#f', origin, loginPath)).toBe('/a/c?x=1#f')
  })
})
