/**
 * @fileoverview Behaviour of `GET tenants/probe`: the route hands the query value and the response
 * to the gate and returns what the gate answers.
 *
 * @layer Test
 */

import { stubOf } from '../__tests__/stub-of'
import type { TenantGateService } from '../services/tenant-gate.service'
import { TenantProbeController } from './tenant-probe.controller'

describe('TenantProbeController', () => {
  it('hands the query value and the response to the gate and returns its answer', async () => {
    const respondToProbe = jest.fn().mockResolvedValue({ exists: true })
    const controller = new TenantProbeController(stubOf<TenantGateService>({ respondToProbe }))
    const res = { setHeader: jest.fn() }

    await expect(controller.probe('acme.app.example.com', res)).resolves.toEqual({ exists: true })
    expect(respondToProbe).toHaveBeenCalledWith('acme.app.example.com', res)
  })

  it('lets a failure of the gate through unchanged', async () => {
    const failure = new Error('boom')
    const respondToProbe = jest.fn().mockRejectedValue(failure)
    const controller = new TenantProbeController(stubOf<TenantGateService>({ respondToProbe }))

    await expect(controller.probe('a.com', { setHeader: jest.fn() })).rejects.toBe(failure)
  })
})
