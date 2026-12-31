/**
 * @fileoverview Test helper: an `AuthHooksRef` that answers with a fixed hooks object.
 * @layer Test
 */

import type { ModuleRef } from '@nestjs/core'

import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { stubOf } from './stub-of'

/** Stands in for the error Nest raises when no provider binds a token. */
class UnknownElementException extends Error {}

/**
 * Builds the reference a service reads its hooks through, answering with the given hooks.
 *
 * @param hooks - The hooks to answer with; `null` or `undefined` means no provider is bound.
 * @returns A real `AuthHooksRef` over a container that holds only these hooks.
 * @example
 * new ProfileService(userRepo, hooksRefOf({ afterProfileUpdate }))
 */
export function hooksRefOf(hooks: Partial<IAuthHooks> | null | undefined): AuthHooksRef {
  return new AuthHooksRef(
    stubOf<ModuleRef>({
      get: jest.fn().mockImplementation(() => {
        if (hooks == null) throw new UnknownElementException('no provider')
        return hooks
      })
    })
  )
}

/**
 * Builds the provider entry that binds `AuthHooksRef` to the given hooks in a testing module.
 *
 * @param hooks - The hooks to answer with; `null` or `undefined` means no provider is bound.
 * @returns A provider for `Test.createTestingModule`.
 */
export function hooksRefProvider(hooks: Partial<IAuthHooks> | null | undefined): {
  provide: typeof AuthHooksRef
  useValue: AuthHooksRef
} {
  return { provide: AuthHooksRef, useValue: hooksRefOf(hooks) }
}
