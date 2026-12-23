/**
 * @fileoverview The user directory kit run with ids that sort in the reverse of the order they are
 * drawn in, so the order a case lists rows in and the order it sorts them into never agree.
 *
 * @layer Testing
 */

import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import { runUserDirectoryPortConformance } from './user-directory-conformance'

let drawn = 0

jest.mock('node:crypto', () => ({
  ...jest.requireActual<typeof import('node:crypto')>('node:crypto'),
  randomUUID: (): string => {
    drawn += 1
    return `00000000-0000-4000-8000-${(0xffffffffffff - drawn).toString(16).padStart(12, '0')}`
  }
}))

describe('user directory conformance kit with ids that sort against the creation order', () => {
  it('passes every case on a correct store', async () => {
    // Arrange: each id sorts below the one drawn before it, so two rows created at the same
    // instant are listed in creation order and an unsorted list of ids is in creation order too.
    const { adapter } = createInMemoryUserDirectoryStore()

    // Act
    const report = await runUserDirectoryPortConformance(adapter, { requireAll: true })

    // Assert
    expect(drawn).toBeGreaterThan(0)
    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report).toMatchObject({ failed: 0, skipped: 0 })
  })
})
