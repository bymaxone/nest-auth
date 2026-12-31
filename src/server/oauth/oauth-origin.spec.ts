/**
 * Which origin a request names, and which the rules refuse.
 *
 * @layer Test
 */

import { originOfRequest, vetOrigin, vetStoredOrigin, type OriginRules } from './oauth-origin'

function rules(central: Partial<OriginRules['central']> = {}, secureCookies = true): OriginRules {
  return {
    logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    secureCookies,
    tenantGate: null,
    central: {
      enabled: true,
      allowedHosts: ['app.example.com', '*.tenants.example.com', 'dev.example.com:3000'],
      handoffTtlSeconds: 60,
      handoffPath: '/auth/oauth/handoff',
      ...central
    }
  }
}

describe('vetOrigin', () => {
  it.each([
    ['https', 'app.example.com', 'https://app.example.com'],
    ['https', 'APP.example.com:443', 'https://app.example.com'],
    ['https', 'a.tenants.example.com', 'https://a.tenants.example.com'],
    ['https', 'dev.example.com:3000', 'https://dev.example.com:3000']
  ])('answers the canonical origin of %s://%s', async (scheme, host, expected) => {
    await expect(vetOrigin(rules(), scheme, host)).resolves.toBe(expected)
  })

  it.each([
    ['a host that is not listed', 'https', 'evil.example.com'],
    ['the apex of a wildcard', 'https', 'tenants.example.com'],
    ['two labels under a wildcard', 'https', 'a.b.tenants.example.com'],
    ['another port', 'https', 'app.example.com:8443'],
    ['a host that does not parse', 'https', 'app.example.com/x'],
    ['an empty host', 'https', ''],
    ['a scheme that is not http(s)', 'javascript', 'app.example.com'],
    ['a scheme named after an inherited member', 'constructor', 'app.example.com'],
    ['a scheme named toString', 'toString', 'app.example.com'],
    ['a scheme named __proto__', '__proto__', 'app.example.com']
  ])('refuses %s', async (_name, scheme, host) => {
    await expect(vetOrigin(rules(), scheme, host)).resolves.toBeNull()
  })

  it('refuses http when the cookies are secure, and judges the port by the scheme otherwise', async () => {
    await expect(vetOrigin(rules(), 'http', 'app.example.com')).resolves.toBeNull()
    await expect(vetOrigin(rules({}, false), 'http', 'app.example.com')).resolves.toBe(
      'http://app.example.com'
    )
    await expect(
      vetOrigin(
        rules({ allowedHosts: ['app.example.com:443'] }, false),
        'http',
        'app.example.com:80'
      )
    ).resolves.toBeNull()
  })

  it('drops the port of http when it is 80 and keeps another', async () => {
    const plain = rules({ allowedHosts: ['app.example.com', 'app.example.com:8080'] }, false)

    await expect(vetOrigin(plain, 'http', 'app.example.com:80')).resolves.toBe(
      'http://app.example.com'
    )
    await expect(vetOrigin(plain, 'http', 'app.example.com:8080')).resolves.toBe(
      'http://app.example.com:8080'
    )
  })

  it('judges the port against the scheme the server redirects to, not the entry alone', async () => {
    const withPort = rules({ allowedHosts: ['app.example.com:443'] }, false)
    await expect(vetOrigin(withPort, 'https', 'app.example.com')).resolves.toBe(
      'https://app.example.com'
    )
    await expect(vetOrigin(withPort, 'http', 'app.example.com')).resolves.toBeNull()
  })

  describe('isAllowedHost', () => {
    const only = (isAllowedHost: (host: string) => boolean | Promise<boolean>): OriginRules =>
      rules({ allowedHosts: [], isAllowedHost })

    it('allows on a strict true, called with the host and port as written', async () => {
      const ask = jest.fn().mockResolvedValue(true)
      await expect(vetOrigin(only(ask), 'https', 'X.example.org:8443')).resolves.toBe(
        'https://x.example.org:8443'
      )
      expect(ask).toHaveBeenCalledWith('x.example.org:8443')
    })

    it('is called with the host alone when the request had no port', async () => {
      const ask = jest.fn().mockResolvedValue(true)

      await vetOrigin(only(ask), 'https', 'x.example.org')

      expect(ask).toHaveBeenCalledWith('x.example.org')
    })

    it('is not asked when the list already allows the host', async () => {
      const ask = jest.fn().mockResolvedValue(false)
      await expect(
        vetOrigin(rules({ isAllowedHost: ask }), 'https', 'app.example.com')
      ).resolves.toBe('https://app.example.com')
      expect(ask).not.toHaveBeenCalled()
    })

    it('refuses when it throws', async () => {
      const ask = jest.fn(() => {
        throw new Error('boom')
      })
      await expect(vetOrigin(only(ask), 'https', 'x.example.org')).resolves.toBeNull()
    })

    it('refuses when it rejects', async () => {
      const ask = jest.fn().mockRejectedValue(new Error('boom'))
      await expect(vetOrigin(only(ask), 'https', 'x.example.org')).resolves.toBeNull()
    })

    it.each([
      [
        'throws',
        () =>
          jest.fn(() => {
            throw new Error('secret-text')
          })
      ],
      ['rejects', () => jest.fn().mockRejectedValue(new Error('secret-text'))]
    ])('logs one refusal when it %s, naming neither the host nor the error', async (_n, make) => {
      const checked = only(make())
      const { logger } = checked
      await expect(vetOrigin(checked, 'https', 'x.example.org')).resolves.toBeNull()
      expect(logger.warn).toHaveBeenCalledTimes(1)
      const text = JSON.stringify(jest.mocked(logger.warn).mock.calls)
      expect(text).toContain('AUTH_OAUTH_ORIGIN_REFUSED')
      expect(text).toContain('host_check_failed')
      expect(text).not.toContain('x.example.org')
      expect(text).not.toContain('secret-text')
    })

    it.each([
      ['answers false', false, null],
      ['answers true', true, 'https://x.example.org']
    ])('logs nothing when it %s', async (_n, answer, expected) => {
      const checked = only(jest.fn().mockResolvedValue(answer))
      await expect(vetOrigin(checked, 'https', 'x.example.org')).resolves.toBe(expected)
      expect(checked.logger.warn).not.toHaveBeenCalled()
      expect(checked.logger.log).not.toHaveBeenCalled()
      expect(checked.logger.error).not.toHaveBeenCalled()
    })

    it.each([[false], ['yes'], [1], [{}], [undefined]])('refuses the answer %p', async (answer) => {
      const ask = jest.fn().mockResolvedValue(answer)
      await expect(vetOrigin(only(ask as never), 'https', 'x.example.org')).resolves.toBeNull()
    })
  })

  it('keeps an entry that does not parse out of the list', async () => {
    await expect(
      vetOrigin(rules({ allowedHosts: ['https://app.example.com'] }), 'https', 'app.example.com')
    ).resolves.toBeNull()
  })
})

describe('originOfRequest', () => {
  it('reads the scheme and host the server decided, never a forwarded header', async () => {
    const req = {
      protocol: 'http',
      host: 'app.example.com',
      headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'evil.example.net' }
    }
    await expect(
      originOfRequest(req as never, rules({ allowedHosts: ['app.example.com:443'] }, false))
    ).resolves.toBeNull()
    await expect(
      originOfRequest(
        { ...req, protocol: 'https' } as never,
        rules({ allowedHosts: ['app.example.com'] }, false)
      )
    ).resolves.toBe('https://app.example.com')
  })

  it('answers the origin of an allowed request', async () => {
    await expect(
      originOfRequest({ protocol: 'https', host: 'app.example.com' } as never, rules())
    ).resolves.toBe('https://app.example.com')
  })

  it('refuses a request without a host', async () => {
    await expect(
      originOfRequest({ protocol: 'https', host: undefined } as never, rules())
    ).resolves.toBeNull()
  })
})

describe('vetStoredOrigin', () => {
  it.each([
    ['https://app.example.com', 'https://app.example.com'],
    ['https://a.tenants.example.com', 'https://a.tenants.example.com'],
    ['https://dev.example.com:3000', 'https://dev.example.com:3000'],
    ['https://app.example.com:443', 'https://app.example.com']
  ])('answers the canonical origin of the stored %s', async (stored, expected) => {
    await expect(vetStoredOrigin(rules(), stored)).resolves.toBe(expected)
  })

  it('answers http for a stored http origin when the cookies are not secure', async () => {
    await expect(vetStoredOrigin(rules({}, false), 'http://app.example.com')).resolves.toBe(
      'http://app.example.com'
    )
    await expect(vetStoredOrigin(rules(), 'http://app.example.com')).resolves.toBeNull()
  })

  it.each([
    ['a host the list dropped', 'https://gone.example.com'],
    ['text that is no URL', 'not a url'],
    ['a scheme that is not http(s)', 'ftp://app.example.com']
  ])('refuses %s', async (_name, stored) => {
    await expect(vetStoredOrigin(rules(), stored)).resolves.toBeNull()
  })
})

describe('vetOrigin with the registry', () => {
  const gateOf = (answer: () => Promise<boolean>) => {
    const isHostAllowed = jest.fn(answer)
    return { isHostAllowed }
  }
  const registryRules = (
    tenantGate: OriginRules['tenantGate'],
    central: Partial<OriginRules['central']> = {}
  ): OriginRules => ({ ...rules({ allowedHosts: ['app.example.com'], ...central }), tenantGate })

  it('admits a host a tenant owns and answers its canonical origin', async () => {
    const gate = gateOf(() => Promise.resolve(true))

    await expect(vetOrigin(registryRules(gate), 'https', 'ACME.app.example.com:443')).resolves.toBe(
      'https://acme.app.example.com'
    )
    expect(gate.isHostAllowed).toHaveBeenCalledWith('acme.app.example.com')
  })

  it('refuses a host no tenant owns', async () => {
    const gate = gateOf(() => Promise.resolve(false))

    await expect(
      vetOrigin(registryRules(gate), 'https', 'ghost.app.example.com')
    ).resolves.toBeNull()
  })

  it('does not ask the registry about a listed host', async () => {
    const gate = gateOf(() => Promise.resolve(false))

    await expect(vetOrigin(registryRules(gate), 'https', 'app.example.com')).resolves.toBe(
      'https://app.example.com'
    )
    expect(gate.isHostAllowed).not.toHaveBeenCalled()
  })

  it('refuses without asking when no gate is wired', async () => {
    await expect(
      vetOrigin(registryRules(null), 'https', 'acme.app.example.com')
    ).resolves.toBeNull()
  })

  it.each([
    ['a port other than the scheme default', 'https', 'acme.app.example.com:8443'],
    ['the port of the other scheme', 'https', 'acme.app.example.com:80'],
    ['a port on plain http', 'http', 'acme.app.example.com:8080']
  ])('refuses a tenant host with %s, and never asks the registry', async (_name, scheme, host) => {
    const gate = gateOf(() => Promise.resolve(true))

    await expect(vetOrigin(registryRules(gate), scheme, host)).resolves.toBeNull()
    expect(gate.isHostAllowed).not.toHaveBeenCalled()
  })

  it('refuses an http tenant host while cookies are secure, even on port 80', async () => {
    const gate = gateOf(() => Promise.resolve(true))

    await expect(
      vetOrigin(registryRules(gate), 'http', 'acme.app.example.com:80')
    ).resolves.toBeNull()
  })

  it('admits a tenant host on the default port, written out', async () => {
    const gate = gateOf(() => Promise.resolve(true))

    await expect(
      vetOrigin({ ...registryRules(gate), secureCookies: false }, 'http', 'acme.app.example.com:80')
    ).resolves.toBe('http://acme.app.example.com')
  })

  it.each([
    ['false', () => Promise.resolve(false)],
    ['a throw', () => Promise.reject(new Error('boom'))],
    ['a value that is not true', () => Promise.resolve<boolean>(JSON.parse('"yes"'))]
  ])('keeps the decision with the host function when it answers %s', async (_name, answer) => {
    const gate = gateOf(() => Promise.resolve(true))
    const isAllowedHost = jest.fn(answer)

    await expect(
      vetOrigin(registryRules(gate, { isAllowedHost }), 'https', 'acme.app.example.com')
    ).resolves.toBeNull()
    expect(isAllowedHost).toHaveBeenCalledTimes(1)
    expect(gate.isHostAllowed).not.toHaveBeenCalled()
  })

  it('admits what the host function admits, without asking the registry', async () => {
    const gate = gateOf(() => Promise.resolve(false))
    const isAllowedHost = jest.fn(() => true)

    await expect(
      vetOrigin(registryRules(gate, { isAllowedHost }), 'https', 'acme.app.example.com')
    ).resolves.toBe('https://acme.app.example.com')
    expect(gate.isHostAllowed).not.toHaveBeenCalled()
  })

  it('refuses and logs once as host_check_failed when the registry cannot answer', async () => {
    const gate = gateOf(() => Promise.reject(new Error('db down')))
    const origin = registryRules(gate)

    await expect(vetOrigin(origin, 'https', 'acme.app.example.com')).resolves.toBeNull()

    expect(origin.logger.warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify((origin.logger.warn as jest.Mock).mock.calls)).toContain(
      'host_check_failed'
    )
  })
})
