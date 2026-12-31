/**
 * @fileoverview Changes the caller's own display name.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'

import { GUARDED_USER_REPOSITORY } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import type {
  AccountView,
  IUserRepository,
  SafeAuthUser
} from '../interfaces/user-repository.interface'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { toAccountView, toSafeUser } from '../utils/mfa-safe-user'
import { runDetached } from '../utils/run-detached'
import { checked, pinned, PinnedAll } from '../utils/settle'

/**
 * Renames an account on its owner's request.
 *
 * Registered only when `controllers.profile` is on, so its presence is the route being enabled.
 * Nothing about the session changes: the name is not part of any token.
 */
@PinnedAll()
@Injectable()
export class ProfileService implements OnModuleInit {
  private readonly logger = new Logger(ProfileService.name)

  constructor(
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef
  ) {}

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks | null {
    return this.hooksRef.get()
  }

  /**
   * Refuses to boot when the route is enabled but the repository cannot write a name.
   *
   * @throws When the configured {@link IUserRepository} has no callable `updateProfile`: absent,
   *   `null`, or any value that is not a function. Anything short of that would boot and then
   *   answer a rename it never wrote.
   */
  onModuleInit(): void {
    if (typeof this.userRepo.updateProfile !== 'function') {
      throw new Error(
        'BymaxAuthModule: controllers.profile is enabled but the configured user repository ' +
          'implements no updateProfile.'
      )
    }
  }

  /**
   * Sets the caller's display name and answers with the account as `GET me` would.
   *
   * A name equal to the stored one writes nothing and calls no hook.
   *
   * @param userId - Subject claim from the verified JWT.
   * @param tenantId - Tenant claim from the same token.
   * @param data - The validated body.
   * @param context - Request metadata for the hook.
   * @returns The account with its current name, without credential fields, plus `hasPassword`.
   * @throws {AuthException} `auth.token_invalid` when the account no longer exists.
   */
  async updateProfile(
    userId: string,
    tenantId: string,
    data: { name: string },
    context: HookContext
  ): Promise<AccountView> {
    const ref = { id: userId, tenantId }
    const before = await pinned(this.userRepo.findById(ref))
    if (before === null) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    if (before.name === data.name) return checked(toAccountView(before))

    await pinned(this.userRepo.updateProfile?.({ ...ref, name: data.name }))
    const after = await pinned(this.userRepo.findById(ref))
    if (after === null) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)

    const safe = toSafeUser(after)
    const notify = this.hooks?.afterProfileUpdated?.bind(this.hooks)
    if (notify !== undefined) {
      runDetached(
        this.logger,
        () => notify(safe, { name: before.name }, context),
        'afterProfileUpdated'
      )
    }
    return checked(toAccountView(after))
  }
}
