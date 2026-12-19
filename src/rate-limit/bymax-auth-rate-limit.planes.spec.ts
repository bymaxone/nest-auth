/**
 * @fileoverview The `planes` option of `BymaxAuthRateLimitModule.forRoot`: a value outside the three
 * planes is refused at registration, and the refusal names the option and the allowed values.
 *
 * @layer Test
 */

import type { DynamicModule } from '@nestjs/common'

import type { AuthRateLimitPlane } from '@bymax-one/nest-auth'

import { BymaxAuthRateLimitModule } from './bymax-auth-rate-limit.module'

class AuthStub {}
const auth: DynamicModule = { module: AuthStub }

const register = (planes: unknown): DynamicModule =>
  BymaxAuthRateLimitModule.forRoot({ auth, planes: planes as readonly AuthRateLimitPlane[] })

describe('BymaxAuthRateLimitModule.forRoot planes', () => {
  it.each([
    ['a misspelled plane', ['apiKey']],
    ['an empty string', ['']],
    ['a number', [42]],
    ['a plane among valid ones', ['dashboard', 'Platform']],
    ['an object that reads as a plane name', [{ toString: () => 'api-key' }]],
    ['a string instead of a list', 'api-key'],
    ['an object', { 'api-key': true }],
    ['null', null]
  ])('refuses %s', (_what, planes) => {
    expect(() => register(planes)).toThrow(/planes/)
  })

  it('names the option and the allowed planes, and never the value it refused', () => {
    let message = ''
    try {
      register(['secret-typo'])
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toBe(
      "BymaxAuthRateLimitModule: `planes` must list only 'api-key', 'dashboard' or 'platform'"
    )
  })

  it.each([
    ['one plane', ['dashboard']],
    ['all three planes', ['api-key', 'dashboard', 'platform']],
    ['an empty list', []],
    ['no option', undefined]
  ])('accepts %s', (_what, planes) => {
    expect(register(planes).module).toBe(BymaxAuthRateLimitModule)
  })
})
