/**
 * @fileoverview The letter-case change the spelling cases apply to a blocked status, and the one
 * directory that tells their other-holder seed from a missing one.
 *
 * @layer Test
 */

import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import { userDirectoryPortConformanceCases } from './user-directory-conformance'
import { respelled, spellingCases } from './user-directory-spelling-cases'

describe('respelled', () => {
  it('upper-cases a status that is not already upper case', () => {
    expect(respelled('banned')).toBe('BANNED')
    expect(respelled('Banned')).toBe('BANNED')
  })

  it('lower-cases a status that is already upper case', () => {
    expect(respelled('BANNED')).toBe('banned')
  })

  it('returns a status whose other spelling does not lower-case back to it unchanged', () => {
    expect(respelled('ß')).toBe('ß')
    expect(respelled('straße')).toBe('straße')
  })

  it('returns a status with no letters unchanged', () => {
    expect(respelled('42')).toBe('42')
  })
})

/**
 * Runs every spelling case against a directory whose guarded status write matches the written status
 * ignoring case but counts the other holders by exact case, and answers each case's failure message
 * (or `'passed'`).
 */
async function outcomesWithExactHolders(): Promise<Record<string, string>> {
  const store = createInMemoryUserDirectoryStore()
  const exactHolders = store.directory.updateStatusGuarded
  if (exactHolders === undefined) throw new Error('the store has no guarded status write')
  const directory = {
    ...store.directory,
    updateStatusGuarded: async (
      p: Parameters<typeof exactHolders>[0]
    ): Promise<Awaited<ReturnType<typeof exactHolders>>> => {
      const entries = p.blockedStatuses ?? []
      const blocksWritten = entries.some((e) => e.toLowerCase() === p.status.toLowerCase())
      if (blocksWritten && p.expectedRole === p.protectedRole) {
        const { items } = await store.directory.list({ tenantId: p.tenantId, limit: 100 })
        const live = items.filter(
          (r) => r.id !== p.userId && r.role === p.protectedRole && !entries.includes(r.status)
        )
        if (live.length === 0) return 'last_admin'
      }
      return await exactHolders({ ...p, blockedStatuses: [] })
    }
  }
  const named = new Set(spellingCases.map((c) => c.name))
  const cases = userDirectoryPortConformanceCases(
    { ...store.adapter, directory },
    { requireAll: true }
  ).filter((c) => named.has(c.name))
  const outcomes: Record<string, string> = {}
  for (const c of cases) {
    outcomes[c.name] = await c.run().then(
      () => 'passed',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )
  }
  return outcomes
}

describe('the spelling cases against a directory that counts the other holders by exact case', () => {
  it('fails only the status write case that seeds another holder, with its full message', async () => {
    const failed = Object.fromEntries(
      Object.entries(await outcomesWithExactHolders()).filter(([, outcome]) => outcome !== 'passed')
    )
    expect(failed).toEqual({
      'write.status.spelling-other-holder':
        'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so blocking the only other admin must answer last_admin'
    })
  })
})
