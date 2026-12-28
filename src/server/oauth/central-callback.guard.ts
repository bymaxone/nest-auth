/**
 * @fileoverview Hides the handoff route while the central callback mode is off.
 *
 * @layer Guard
 */
import { Inject, Injectable, NotFoundException } from '@nestjs/common'
import type { CanActivate } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'

/**
 * Answers `404` for a route that exists only in the central callback mode.
 *
 * A guard runs before the pipes, so a malformed or missing `code` is a `404` too, and the handler
 * never runs: the state cookie is left as it was.
 */
@Injectable()
export class CentralCallbackGuard implements CanActivate {
  constructor(@Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions) {}

  /**
   * @returns `true` when `oauth.centralCallback.enabled` is `true`.
   * @throws {@link NotFoundException} otherwise.
   */
  canActivate(): boolean {
    if (this.options.oauth?.centralCallback?.enabled !== true) throw new NotFoundException()
    return true
  }
}
