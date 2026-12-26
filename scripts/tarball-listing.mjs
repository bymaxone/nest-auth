/**
 * @fileoverview What the dogfood smoke test reads from a package listing: the member names of
 * `npm pack --dry-run`, and the verdict on a list of names. An empty list is a failure, since a
 * listing that cannot be read would otherwise pass as a tarball with nothing unexpected in it.
 * @layer scripts
 */

// Match B, kB, KB, MB etc. in lines that list tarball file entries
const SIZE_RE = /\s+[\d.]+\s*(?:[Mm][Bb]|[Kk][Bb]?|[Bb])\s+\S+/
const SIZE_STRIP_RE = /.*npm notice\s+[\d.]+\s*(?:[Mm][Bb]|[Kk][Bb]?|[Bb])\s+/

/**
 * The member names in the output of `npm pack --dry-run`.
 * @param {string} packOut The combined output of the command.
 * @returns {string[]} One name per listed file; empty when the output has no line in the listed form.
 */
export function parseDryRun(packOut) {
  return packOut
    .split('\n')
    .filter((l) => l.includes('npm notice') && SIZE_RE.test(l))
    .map((l) => l.replace(SIZE_STRIP_RE, '').trim())
    .filter((l) => Boolean(l) && !l.startsWith('npm notice') && !/^sha\d+:/i.test(l))
}

/**
 * Judges a list of member names against the paths a package may contain.
 * @param {string[]} contentLines The member names.
 * @param {string[]} allowed Exact names or prefixes that are allowed.
 * @returns {{ empty: boolean, unexpected: string[] }} Whether nothing was listed, and the names outside `allowed`.
 */
export function judgeListing(contentLines, allowed) {
  return {
    empty: contentLines.length === 0,
    unexpected: contentLines.filter(
      (f) => !allowed.some((prefix) => f === prefix || f.startsWith(prefix))
    )
  }
}
