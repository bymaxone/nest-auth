/**
 * @fileoverview The message-transport cases on the lowest `@nestjs/microservices` the peer range allows.
 *
 * The same cases as the suite on the installed release, so a difference at the floor fails here.
 *
 * @layer Test
 */

import { describeFilterOnTcp } from '../support/filter-on-tcp'

/** The floor release, handed to both ways of loading the transport: this suite's imports and Nest's `import()`. */
function floor(): object {
  return jest.requireActual<object>('microservices-floor')
}

jest.mock('@nestjs/microservices', floor)
// `@types/jest` does not declare this one, which is what reaches an `import()` made by an ES module.
;(
  jest as typeof jest & { unstable_mockModule(name: string, factory: () => object): void }
).unstable_mockModule('@nestjs/microservices', floor)

describeFilterOnTcp('AuthExceptionFilter on the floor of @nestjs/microservices (E2E)')
