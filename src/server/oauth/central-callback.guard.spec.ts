/**
 * @fileoverview Tests for {@link CentralCallbackGuard}.
 *
 * @layer Test
 */
import { NotFoundException } from '@nestjs/common'

import type { ResolvedOptions } from '../config/resolved-options'
import { partial } from './__tests__/partial'
import { CentralCallbackGuard } from './central-callback.guard'

const guardFor = (oauth: unknown): CentralCallbackGuard =>
  new CentralCallbackGuard(partial<ResolvedOptions>({ oauth } as Partial<ResolvedOptions>))

describe('CentralCallbackGuard', () => {
  it('lets the request through while the mode is on', () => {
    expect(guardFor({ centralCallback: { enabled: true } }).canActivate()).toBe(true)
  })

  it.each([
    ['no oauth options', undefined],
    ['no centralCallback', {}],
    ['a mode that is configured but off', { centralCallback: { enabled: false } }]
  ])('answers 404 with %s', (_name, oauth) => {
    expect(() => guardFor(oauth).canActivate()).toThrow(NotFoundException)
  })
})
