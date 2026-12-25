/**
 * @fileoverview The host labels no tenant may take, because they are the library's own and the host's
 * infrastructure names.
 *
 * @layer Constants
 */

/**
 * The built-in reserved labels. A caller that admits a label as a tenant's `hostLabel` must refuse each
 * of these, and any label that starts with `xn--`, which no list entry can express. A deployment may
 * add labels of its own; none may be removed from this list.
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
