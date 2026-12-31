/**
 * @fileoverview Whether a nullable date column holds a date.
 *
 * @layer Utility
 */

/**
 * Whether a nullable date column holds a date; a column an adapter leaves out holds none.
 *
 * @param value - The column as the repository returned it.
 * @returns `true` for a date, `false` for `null` and `undefined`.
 * @example
 * isDateSet(user.deletionStartedAt) // false for an adapter that omits the column
 */
export function isDateSet(value: Date | null | undefined): value is Date {
  return value !== null && value !== undefined
}
