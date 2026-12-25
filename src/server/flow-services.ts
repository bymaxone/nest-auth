/**
 * @fileoverview The services a host calls from its own routes, and the token the optional `admin`
 * subpath reaches account creation through.
 *
 * @layer Config
 */

import type { Provider } from '@nestjs/common'

import {
  BYMAX_AUTH_ACCOUNT_PROVISIONER,
  BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER
} from './bymax-auth.constants'
import { AuthService } from './services/auth.service'
import { CodeDeliveryService } from './services/code-delivery.service'
import { PasswordService } from './services/password.service'
import { provisionerOf } from './utils/account-creator'
import { preparerOf } from './utils/platform-password-preparer'

/**
 * The services a host calls from its own routes, registered and exported whatever is enabled.
 *
 * The last is the narrow door the optional `admin` subpath creates accounts through: the
 * provisioner of that `AuthService`, under a token that names only what that subpath may call,
 * so `AuthService` itself carries no method that opens an account outside a request. The one after it
 * is the door for a platform administrator's password hash, for the same reason.
 */
export const FLOW_SERVICES: Provider[] = [
  AuthService,
  CodeDeliveryService,
  {
    provide: BYMAX_AUTH_ACCOUNT_PROVISIONER,
    inject: [AuthService],
    useFactory: (auth: AuthService) => provisionerOf(auth)
  },
  {
    provide: BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER,
    inject: [PasswordService],
    useFactory: (passwords: PasswordService) => preparerOf(passwords)
  }
]
