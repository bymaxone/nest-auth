/**
 * @fileoverview A time span whose unit is a name every object inherits is not a time span.
 *
 * @layer Test
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { durationToSeconds } from './duration'
import { resolveOptions } from './resolved-options'

const OPTIONS: BymaxAuthModuleOptions = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' }
}

describe.each(['15constructor', '15__proto__'])('the time span %p', (span) => {
  // No number of seconds can be read from it.
  it('converts to nothing', () => {
    expect(durationToSeconds(span)).toBeUndefined()
  })

  // The application does not start with it.
  it('is refused at startup', () => {
    const options = { ...OPTIONS, jwt: { ...OPTIONS.jwt, accessExpiresIn: span } }

    expect(() => resolveOptions(options)).toThrow(
      /accessExpiresIn must be a time span such as '15m', '1h' or '900s'/
    )
  })
})
