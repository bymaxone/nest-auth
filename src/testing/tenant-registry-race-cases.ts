/**
 * @fileoverview A create and an update race for one value only one of them may hold.
 *
 * @layer Testing
 */

import type { TenantKit, TenantKitCase } from './tenant-registry-case-kit'
import { expectOneWinner, freshDomain } from './tenant-registry-write-helpers'

/** The cases that race a create against an update. */
export const raceCases: readonly TenantKitCase[] = [
  {
    name: 'write.race.create-update.domain',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const domain = freshDomain(kit)
      await expectOneWinner(
        [
          kit.creator()(kit.fresh({ domains: [domain] })),
          kit.updater()(row.id, row.version, { domains: [domain] })
        ],
        'domain'
      )
    }
  },
  {
    name: 'write.race.create-update.host-label',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const label = String(kit.fresh().hostLabel)
      await expectOneWinner(
        [
          kit.creator()(kit.fresh({ hostLabel: label })),
          kit.updater()(row.id, row.version, { hostLabel: label })
        ],
        'hostLabel'
      )
    }
  }
]
