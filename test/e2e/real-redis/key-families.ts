/**
 * @fileoverview The key families of the library, for a suite that refuses writes to some by ACL.
 *
 * @layer Test
 */

/** Every key family the library writes, so one can be left read-only while the rest stay open. */
export const FAMILIES = (
  'account cf dashboard ec pcf ep fam inv invidx lf lp mfa mfalock os otp pep pfam platform plp prp ' +
  'prt prvs psd psess ra rcu resend revoked rl rp rt rv rvs sd sess tu uev us wad wads wie winv ' +
  'winvidx winvrl winvset wir wm wms wmv wsp wst wsv'
).split(' ')
