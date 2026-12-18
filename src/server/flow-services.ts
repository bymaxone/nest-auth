/**
 * @fileoverview The services a host calls from its own routes, and the token the optional `admin`
 * subpath reaches account creation through.
 *
 * @layer Config
 */

import type { Provider } from '@nestjs/common'

import { BYMAX_AUTH_ACCOUNT_PROVISIONER } from './bymax-auth.constants'
import { AuthService } from './services/auth.service'
import { CodeDeliveryService } from './services/code-delivery.service'
import { provisionerOf } from './utils/account-creator'

/**
 * The services a host calls from its own routes, registered and exported whatever is enabled.
 *
 * The last is the narrow door the optional `admin` subpath creates accounts through: the
 * provisioner of that `AuthService`, under a token that names only what that subpath may call,
 * so `AuthService` itself carries no method that opens an account outside a request.
 */
export const FLOW_SERVICES: Provider[] = [
  AuthService,
  CodeDeliveryService,
  {
    provide: BYMAX_AUTH_ACCOUNT_PROVISIONER,
    inject: [AuthService],
    useFactory: (auth: AuthService) => provisionerOf(auth)
  }
]
