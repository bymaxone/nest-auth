/**
 * A relative path given to `createAuthFetch` with no `baseUrl` is sent and matched as written.
 *
 * Prefixing it with the absent base would send `undefinedauth/login`, and that pathname misses the
 * skip suffix, so a failed sign-in would start a refresh.
 */
import { createAuthFetch } from '../createAuthFetch'

describe('createAuthFetch, relative path without baseUrl', () => {
  let spy: jest.SpiedFunction<typeof fetch>

  beforeEach(() => {
    spy = jest.spyOn(globalThis, 'fetch')
  })

  afterEach(() => {
    spy.mockRestore()
  })

  it('does NOT refresh on a 401 from a relative skip-listed path', async () => {
    spy.mockResolvedValueOnce(new Response('', { status: 401 }))

    const authFetch = createAuthFetch()
    const res = await authFetch('auth/login')

    expect(res.status).toBe(401)
    expect(spy).toHaveBeenCalledTimes(1) // no refresh attempt
    expect(spy.mock.calls[0]?.[0]).toBe('auth/login')
  })
})
