/**
 * @fileoverview The message-transport cases on the lowest `@nestjs/microservices` the peer range allows.
 *
 * The same cases as the suite on the installed release, so a difference at the floor fails here.
 *
 * @layer Test
 */

import { describeFilterOnTcp } from '../support/filter-on-tcp'

jest.mock('@nestjs/microservices', () => jest.requireActual<object>('microservices-floor'))

describeFilterOnTcp('AuthExceptionFilter on the floor of @nestjs/microservices (E2E)')
