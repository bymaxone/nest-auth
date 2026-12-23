/**
 * @fileoverview The capabilities the main entry hands the `admin` subpath: the providers to register and
 * the tokens to export, kept in one place so the module names neither.
 *
 * @layer Service
 */

import type { Provider } from '@nestjs/common'

import { ACCOUNT_REMOVAL, BYMAX_AUTH_ACCOUNT_REMOVAL } from './account-removal'
import { BYMAX_AUTH_PENDING_CODE_DROP, PENDING_CODE_DROP } from './pending-code-drop'
import { BYMAX_AUTH_VERIFICATION_SEND, VERIFICATION_SEND } from './verification-send'

/** The providers of the capabilities. */
export const ADMIN_CAPABILITIES: Provider[] = [
  PENDING_CODE_DROP,
  ACCOUNT_REMOVAL,
  VERIFICATION_SEND
]

/** The tokens of the capabilities, which the module exports. */
export const ADMIN_CAPABILITY_TOKENS: symbol[] = [
  BYMAX_AUTH_PENDING_CODE_DROP,
  BYMAX_AUTH_ACCOUNT_REMOVAL,
  BYMAX_AUTH_VERIFICATION_SEND
]
