/**
 * @fileoverview The local copy of the core capability contract against the core's own. The source
 * cannot import `@bymax-one/nest-core`, so the revision and the marker key are written out here;
 * this proves the copy still matches the installed core and that the names stay inside its grammar.
 *
 * @layer Test
 */

import {
  BYMAX_CAPABILITY_CONTRACT_VERSION,
  BYMAX_CAPABILITY_CONTRIBUTOR_METADATA
} from '@bymax-one/nest-core/capabilities'

import {
  CAPABILITY_CONTRACT_VERSION,
  CAPABILITY_CONTRIBUTOR_METADATA
} from '../../src/server/capabilities/capability-contract'

describe('the local capability contract', () => {
  // Scenario: the core's contract moves. Expected: this fails before a consumer's boot does.
  it('carries the revision and the marker key of the installed core', () => {
    expect(CAPABILITY_CONTRACT_VERSION).toBe(BYMAX_CAPABILITY_CONTRACT_VERSION)
    expect(CAPABILITY_CONTRIBUTOR_METADATA).toBe(BYMAX_CAPABILITY_CONTRIBUTOR_METADATA)
  })
})
