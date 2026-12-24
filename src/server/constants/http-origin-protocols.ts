/**
 * @fileoverview The URL schemes an allow-listed origin and the origin of a `Referer` may use.
 *
 * @layer Constants
 */

/** The URL schemes of an origin the platform plane accepts: `http:` and `https:`. */
export const HTTP_ORIGIN_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:'])
