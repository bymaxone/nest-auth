/**
 * @fileoverview The one capability over one-time codes the `admin` subpath receives: dropping an
 * account's pending record. It mints and verifies nothing. The token is not public surface.
 *
 * @layer Service
 */

import type { Provider } from '@nestjs/common'

import { OtpService } from '../services/otp.service'
import { pinned } from './settle'

/**
 * Injection token of the drop. A registered symbol rather than a private one: the `admin` bundle may
 * not import this module, and declares the same key itself.
 */
export const BYMAX_AUTH_PENDING_CODE_DROP = Symbol.for('@bymax-one/nest-auth:pending-code-drop')

/** Binds the token to the drop of one pending record, a record that is absent being no error. */
export const PENDING_CODE_DROP: Provider = {
  provide: BYMAX_AUTH_PENDING_CODE_DROP,
  inject: [OtpService],
  useFactory: (otp: OtpService): ((purpose: string, identifier: string) => Promise<void>) => {
    return (purpose, identifier) => pinned(otp.invalidate(purpose, identifier))
  }
}
