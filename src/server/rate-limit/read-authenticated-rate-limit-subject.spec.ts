/**
 * @fileoverview `readAuthenticatedRateLimitSubject`: the subject of a request the guards already
 * authenticated, with no store read.
 *
 * @layer Test
 */

import {
  AUTH_RATE_LIMIT_API_KEY_TENANT,
  AUTH_RATE_LIMIT_PLATFORM_TENANT,
  readAuthenticatedRateLimitSubject
} from './auth-rate-limit-identity'

describe('readAuthenticatedRateLimitSubject', () => {
  it('names a tenant-owned key by its tenant and id', () => {
    expect(readAuthenticatedRateLimitSubject({ apiKey: { id: 'k1', tenantId: 'acme' } })).toEqual({
      tenantId: 'acme',
      subjectId: 'k1'
    })
  })

  it('names an installation key under the reserved key tenant', () => {
    expect(readAuthenticatedRateLimitSubject({ apiKey: { id: 'k1', tenantId: null } })).toEqual({
      tenantId: AUTH_RATE_LIMIT_API_KEY_TENANT,
      subjectId: 'k1'
    })
  })

  it('names a dashboard user by tenant and sub', () => {
    expect(
      readAuthenticatedRateLimitSubject({
        user: { type: 'dashboard', sub: 'u1', tenantId: 'acme' }
      })
    ).toEqual({ tenantId: 'acme', subjectId: 'u1' })
  })

  it('names a platform operator under the reserved platform tenant', () => {
    expect(readAuthenticatedRateLimitSubject({ user: { type: 'platform', sub: 'p1' } })).toEqual({
      tenantId: AUTH_RATE_LIMIT_PLATFORM_TENANT,
      subjectId: 'p1'
    })
  })

  it('prefers the key when both a key and a user are attached', () => {
    expect(
      readAuthenticatedRateLimitSubject({
        apiKey: { id: 'k1', tenantId: 'acme' },
        user: { type: 'dashboard', sub: 'u1', tenantId: 'acme' }
      })
    ).toEqual({ tenantId: 'acme', subjectId: 'k1' })
  })

  it.each([
    ['a key owned by a reserved tenant', { apiKey: { id: 'k1', tenantId: '~acme' } }],
    [
      'a dashboard user of a reserved tenant',
      { user: { type: 'dashboard', sub: 'u', tenantId: '~platform' } }
    ],
    ['a key with no id', { apiKey: { tenantId: 'acme' } }],
    ['a user with no sub', { user: { type: 'dashboard', tenantId: 'acme' } }],
    ['a dashboard user with no tenant', { user: { type: 'dashboard', sub: 'u' } }],
    ['an anonymous user', { user: null }],
    ['a request no guard has run on', {}],
    ['a non-object request', 'text'],
    ['no request', undefined]
  ])('names nobody for %s', (_name, request) => {
    expect(readAuthenticatedRateLimitSubject(request)).toBeUndefined()
  })

  it('names a key whose tenant is absent under the installation tenant', () => {
    expect(readAuthenticatedRateLimitSubject({ apiKey: { id: 'k1' } })).toEqual({
      tenantId: AUTH_RATE_LIMIT_API_KEY_TENANT,
      subjectId: 'k1'
    })
  })

  it('names nobody for a key with an empty id', () => {
    expect(
      readAuthenticatedRateLimitSubject({ apiKey: { id: '', tenantId: 'acme' } })
    ).toBeUndefined()
  })

  it('reads the user when the apiKey is null', () => {
    expect(
      readAuthenticatedRateLimitSubject({ apiKey: null, user: { sub: 'u1', tenantId: 'acme' } })
    ).toEqual({ tenantId: 'acme', subjectId: 'u1' })
  })

  it('ignores an inherited apiKey', () => {
    const request = Object.create({ apiKey: { id: 'k1', tenantId: 'acme' } })
    expect(readAuthenticatedRateLimitSubject(request)).toBeUndefined()
  })
})
