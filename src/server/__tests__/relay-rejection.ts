/**
 * @fileoverview Test helpers for a send that fails by quoting what it was asked to send: the rejection with the
 * credential planted wherever an error can hold one, and the check that none of it is left on what was thrown.
 *
 * @layer Test
 */

/** A relay rejection that quotes `quoted` in its message, in an own property and in its cause. */
export function relayRejection(quoted: string): Error {
  const cause = new Error(`550 body was "${quoted}"`)
  return Object.assign(new Error(`550 rejected: "${quoted}"`, { cause }), {
    response: { body: quoted }
  })
}

/** Every own key and value reachable from `value`, non-enumerable ones such as `cause` included. */
function ownText(value: unknown, seen = new Set<object>()): string {
  if (typeof value !== 'object' || value === null) return String(value)
  if (seen.has(value)) return ''
  seen.add(value)
  return Reflect.ownKeys(value)
    .map((key) => `${String(key)}=${ownText(Reflect.get(value, key), seen)}`)
    .join('\n')
}

/** Fails when anything `thrown` owns still holds `secret`, or when it carries a cause at all. */
export function expectNothingQuotes(thrown: unknown, secret: string): void {
  // The control: the same walk finds the secret on the rejection the provider raised.
  expect(ownText(relayRejection(secret))).toContain(secret)
  expect(ownText(thrown)).not.toContain(secret)
  expect(thrown).not.toHaveProperty('cause')
}
