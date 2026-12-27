/**
 * @fileoverview The status-cache marker for an account whose deletion is scheduled: its value is
 * the contract, since the status cache stores it and the boot check reserves it.
 */

import { PENDING_DELETION_STATUS_MARKER } from './pending-deletion'

describe('PENDING_DELETION_STATUS_MARKER', () => {
  it('is a fixed value that starts with a control character no person types', () => {
    expect(PENDING_DELETION_STATUS_MARKER).toBe('\u0001pending_deletion')
    expect(PENDING_DELETION_STATUS_MARKER.charCodeAt(0)).toBe(1)
  })
})
