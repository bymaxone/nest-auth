/**
 * @fileoverview The core options key this library looks for is bound by core's limiter module and by
 * nothing else, so a bound key means a core limiter reads the external-limiter port.
 *
 * @layer Test
 */

import { BYMAX_RATE_LIMIT_OPTIONS, BymaxRateLimitModule } from '@bymax-one/nest-core/rate-limit'
import { Module } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { Test } from '@nestjs/testing'

import { BYMAX_RATE_LIMIT_OPTIONS_TOKEN } from './auth-rate-limit-external-limiter'

async function refOf(withCore: boolean): Promise<ModuleRef> {
  @Module({ imports: withCore ? [BymaxRateLimitModule.forRoot({})] : [] })
  class Host {}
  const module = await Test.createTestingModule({ imports: [Host] }).compile()
  return module.get(ModuleRef, { strict: false })
}

describe('the core options key', () => {
  // Scenario: the key is spelled out here because core is an optional peer. Expected: it is core's key.
  it('is the key core publishes', () => {
    expect(BYMAX_RATE_LIMIT_OPTIONS_TOKEN).toBe(BYMAX_RATE_LIMIT_OPTIONS)
  })

  // Scenario: core's limiter module is registered, and then it is not. Expected: the key resolves only in
  // the first application.
  it('resolves with core limiter module registered and not without it', async () => {
    const withCore = await refOf(true)
    const without = await refOf(false)

    expect(() => withCore.get(BYMAX_RATE_LIMIT_OPTIONS_TOKEN, { strict: false })).not.toThrow()
    expect(() => without.get(BYMAX_RATE_LIMIT_OPTIONS_TOKEN, { strict: false })).toThrow()
  })
})
