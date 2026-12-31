/**
 * @fileoverview The reference every library service holds to the host's hooks. The hooks class of a
 * host may itself inject a library service, so a service that took the hooks in its constructor
 * would close a cycle that Nest resolves by leaving one end empty. The reference is injected in
 * their place and reads the hooks from the auth module's own binding when a hook is first needed.
 *
 * @layer Utility
 */

import { Inject, Injectable } from '@nestjs/common'
import type { OnApplicationBootstrap, OnModuleInit } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'

import { BYMAX_AUTH_HOOKS } from '../bymax-auth.constants'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'

/** Where a helper object reads the hooks from, each time it needs them. */
export interface HooksSource {
  get(): IAuthHooks | null
}

/** The name Nest gives the error raised for a token no provider binds. */
const UNKNOWN_ELEMENT = 'UnknownElementException'

/**
 * Reads the `BYMAX_AUTH_HOOKS` provider of the module that declares it, never another module's
 * binding of the same token.
 *
 * Nothing is kept before the application has bootstrapped: while providers are still being built
 * the hooks instance may not be complete, so each read asks the container again. After bootstrap
 * the instance is final and is kept. A hooks provider that is request scoped, transient, or that
 * depends on one is refused at bootstrap, because a singleton service cannot hold one per request.
 */
@Injectable()
export class AuthHooksRef implements OnModuleInit, OnApplicationBootstrap {
  private built = false
  private settled: { hooks: IAuthHooks | null } | null = null

  constructor(@Inject(ModuleRef) private readonly moduleRef: ModuleRef) {}

  /** Notes that every provider is built, so a binding that answers nothing now means no hooks. */
  onModuleInit(): void {
    this.built = true
  }

  /**
   * Fixes the hooks for the life of the application.
   *
   * @throws {Error} When the `BYMAX_AUTH_HOOKS` provider is not a singleton.
   */
  onApplicationBootstrap(): void {
    this.built = true
    this.settled = { hooks: this.lookup() }
  }

  /**
   * The host's hooks.
   *
   * While the providers are still being built, a binding that answers nothing is a provider not yet
   * ready, so the read throws rather than report that no hooks exist; once they are built the same
   * answer means the host bound no hooks. A class provider that is still being built answers an
   * instance that is not yet complete, and that cannot be told apart.
   *
   * @returns The hooks instance, or `null` when no provider binds the token.
   * @throws {Error} When the provider is not a singleton, or is bound but still being built.
   */
  get(): IAuthHooks | null {
    return this.settled === null ? this.lookup() : this.settled.hooks
  }

  /**
   * The host's hooks, for a service that needs them present.
   *
   * @returns The hooks instance.
   * @throws {Error} When no provider binds the token, or when it is not a singleton.
   */
  require(): IAuthHooks {
    const hooks = this.get()
    if (hooks === null) throw new Error('[BymaxAuthModule] BYMAX_AUTH_HOOKS has no provider.')
    return hooks
  }

  private lookup(): IAuthHooks | null {
    let hooks: IAuthHooks | null | undefined
    try {
      hooks = this.moduleRef.get<IAuthHooks | null | undefined>(BYMAX_AUTH_HOOKS, { strict: true })
    } catch (error: unknown) {
      if (error instanceof Error && error.constructor.name === UNKNOWN_ELEMENT) return null
      throw new Error(
        '[BymaxAuthModule] BYMAX_AUTH_HOOKS must be a singleton provider: it is request scoped, ' +
          'transient, or depends on a provider that is. Read per-request data from the HookContext ' +
          'argument, or from an AsyncLocalStorage that your own middleware fills.',
        { cause: error }
      )
    }
    if (hooks === null || hooks === undefined) {
      if (!this.built) {
        throw new Error(
          '[BymaxAuthModule] BYMAX_AUTH_HOOKS is not ready: the hooks are not available while the ' +
            'providers are still being built, so a provider factory must not call a library service.'
        )
      }
      return null
    }
    return hooks
  }
}
