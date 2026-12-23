/**
 * @fileoverview The host labels no tenant may take, because they are the library's own and the host's
 * infrastructure names.
 *
 * @layer Constants
 */

/**
 * The built-in reserved labels. A deployment adds its own through `tenants.reservedLabels`; this list
 * cannot be shortened. A label starting with `xn--` is refused too, which no list entry can express.
 */
export const RESERVED_TENANT_LABELS: readonly string[] = Object.freeze([
  'www',
  'api',
  'app',
  'auth',
  'admin',
  'platform',
  'login',
  'signup',
  'account',
  'billing',
  'status',
  'support',
  'help',
  'docs',
  'mail',
  'smtp',
  'static',
  'assets',
  'cdn',
  'ws',
  'internal',
  'localhost',
  'test'
])
