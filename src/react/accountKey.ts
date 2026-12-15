/**
 * The identity a signed-in account has in the React layer.
 *
 * Layer: react. Shared by the hooks that must not apply a result to a different account than the one
 * that asked for it.
 */

import type { AuthUserClient } from '@bymax-one/nest-auth/shared'

/**
 * The identity a result belongs to: the user id and its tenant, encoded so neither can move the
 * boundary between them. The same id in another tenant is another account.
 *
 * @param user - The signed-in user, or `null` when signed out.
 * @returns The key, or `null` when signed out.
 */
export function accountKey(user: AuthUserClient | null): string | null {
  return user === null ? null : JSON.stringify([user.id, user.tenantId])
}
