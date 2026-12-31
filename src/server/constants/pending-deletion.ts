/**
 * @fileoverview The value the per-request status cache holds for an account whose deletion is
 * scheduled.
 *
 * @layer Constant
 */

/**
 * Stored in the status cache in place of the host's status while a deletion is scheduled, so a
 * request answered from the cache refuses without a repository read.
 *
 * It is not a status any host may use: once `accountDeletion.graceDays` is above `0`, boot rejects
 * a host whose `blockedStatuses` carries it, and a host's own `status` is never rewritten to it. Its
 * leading control character keeps it out of reach of any status a person would type.
 */
export const PENDING_DELETION_STATUS_MARKER = '\u0001pending_deletion'
