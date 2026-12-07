/**
 * @fileoverview The message-transport cases on the lowest `@nestjs/microservices` the peer range allows.
 *
 * Its default exception filter does not answer every exception as later releases do.
 *
 * @layer Test
 */

import { describeFilterOnTcp } from '../support/filter-on-tcp'

jest.mock('@nestjs/microservices', () => jest.requireActual<object>('microservices-floor'))

describeFilterOnTcp('AuthExceptionFilter on the floor of @nestjs/microservices (E2E)')
