/**
 * @fileoverview Behaviour of `GET tenants/probe`.
 *
 * @layer Test
 */

import { stubOf } from '../__tests__/stub-of'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { TenantGateService } from '../services/tenant-gate.service'
import { TenantProbeController } from './tenant-probe.controller'

function setup(probe: jest.Mock): {
  controller: TenantProbeController
  res: { setHeader: jest.Mock }
} {
  const gate = stubOf<TenantGateService>({ probe })
  return { controller: new TenantProbeController(gate), res: { setHeader: jest.fn() } }
}

describe('TenantProbeController', () => {
  it('answers {exists} and a 60 second public cache for a host the registry knows', async () => {
    const probe = jest.fn().mockResolvedValue(true)
    const { controller, res } = setup(probe)

    await expect(controller.probe('acme.app.example.com', res)).resolves.toEqual({ exists: true })
    expect(probe).toHaveBeenCalledWith('acme.app.example.com')
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=60')
  })

  it('hands a host in any letter case to the gate, which lowers it', async () => {
    const probe = jest.fn().mockResolvedValue(true)
    const { controller, res } = setup(probe)

    await expect(controller.probe('Acme.Example.com', res)).resolves.toEqual({ exists: true })
    expect(probe).toHaveBeenCalledWith('Acme.Example.com')
  })

  it('hands a host of exactly 253 characters to the gate', async () => {
    const probe = jest.fn().mockResolvedValue(true)
    const { controller, res } = setup(probe)
    const host = 'a'.repeat(253)

    await expect(controller.probe(host, res)).resolves.toEqual({ exists: true })
    expect(probe).toHaveBeenCalledWith(host)
  })

  it('answers false for a host nobody owns', async () => {
    const { controller, res } = setup(jest.fn().mockResolvedValue(false))

    await expect(controller.probe('nobody.example', res)).resolves.toEqual({ exists: false })
  })

  it.each([
    ['a missing value', undefined],
    ['an array', ['a.com', 'b.com']],
    ['an object', { a: 1 }],
    ['a host over 253 characters', `${'a'.repeat(254)}`]
  ])('answers false with no registry call for %s', async (_name, value) => {
    const probe = jest.fn()
    const { controller, res } = setup(probe)

    await expect(controller.probe(value, res)).resolves.toEqual({ exists: false })
    expect(probe).not.toHaveBeenCalled()
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=60')
  })

  it.each([
    ['an empty string', ''],
    ['a host with a path', 'a.com/x'],
    ['a host with a port', 'a.com:80']
  ])('leaves %s to the gate, which answers false', async (_name, value) => {
    const probe = jest.fn().mockResolvedValue(false)
    const { controller, res } = setup(probe)

    await expect(controller.probe(value, res)).resolves.toEqual({ exists: false })
    expect(probe).toHaveBeenCalledWith(value)
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=60')
  })

  it('refuses to be cached when the registry is unavailable', async () => {
    const failure = new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
    const { controller, res } = setup(jest.fn().mockRejectedValue(failure))

    await expect(controller.probe('acme.example.com', res)).rejects.toBe(failure)
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store')
    expect(res.setHeader).not.toHaveBeenCalledWith('Cache-Control', 'public, max-age=60')
  })

  it('rethrows any other failure without a cache header', async () => {
    const failure = new Error('boom')
    const { controller, res } = setup(jest.fn().mockRejectedValue(failure))

    await expect(controller.probe('acme.example.com', res)).rejects.toBe(failure)
    expect(res.setHeader).not.toHaveBeenCalled()
  })
})
