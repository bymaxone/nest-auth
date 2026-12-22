/**
 * @fileoverview The warning for an external-limiter marker nothing reads, against the real limiter module
 * of `@bymax-one/nest-core`: the options key this library looks for is bound by that module, so an
 * application that registers it stays silent and one that does not is told. A change in core that binds
 * the key elsewhere, or stops binding it, turns this red.
 *
 * @layer Test
 */

import { BymaxRateLimitModule } from '@bymax-one/nest-core/rate-limit'
import { Logger } from '@nestjs/common'

import { bootstrapTestApp } from './setup'

const WARNED = Symbol.for('@bymax-one/nest-auth:rate-limit-marker-unread-warned')

async function unreadWarnings(withCore: boolean): Promise<number> {
  Reflect.deleteProperty(globalThis, WARNED)
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  const booted = await bootstrapTestApp(
    { rateLimit: { enabled: true, clientIpSource: 'peer', writeExternalMarker: false } },
    { hostImports: withCore ? [BymaxRateLimitModule.forRoot({})] : [] }
  )
  await booted.app.close()
  const count = warn.mock.calls.filter(
    ([entry]) => (entry as { event?: string }).event === 'AUTH_RATE_LIMIT_MARKER_UNREAD'
  ).length
  warn.mockRestore()
  return count
}

describe('the unread marker warning beside the real core limiter module', () => {
  // Scenario: the application registers core's limiter module and leaves the marker off. Expected: core's
  // module is what binds the options key, so no warning is written.
  it('stays silent when core limiter module is registered', async () => {
    expect(await unreadWarnings(true)).toBe(0)
  })

  // Scenario: the same application without core's limiter module. Expected: one warning.
  it('warns once when core limiter module is not registered', async () => {
    expect(await unreadWarnings(false)).toBe(1)
  })
})
