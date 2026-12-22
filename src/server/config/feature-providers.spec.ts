/**
 * @fileoverview The flag-and-provider pairing checks of the optional repositories.
 *
 * @layer Test
 */

import { assertApiKeyProvider, assertEventProvider } from './feature-providers'
import type { ResolvedOptions } from './resolved-options'

const options = (apiKeys: boolean, events: boolean): ResolvedOptions =>
  ({ apiKeys: { enabled: apiKeys }, events: { enabled: events } }) as ResolvedOptions

describe('assertEventProvider', () => {
  it('accepts the flag and the provider together, and neither', () => {
    expect(() => {
      assertEventProvider(options(false, true), true)
    }).not.toThrow()
    expect(() => {
      assertEventProvider(options(false, false), false)
    }).not.toThrow()
  })

  it('refuses the provider without events.enabled', () => {
    expect(() => {
      assertEventProvider(options(false, false), true)
    }).toThrow('BYMAX_AUTH_EVENT_REPOSITORY is provided but events.enabled is not true')
  })

  it('refuses events.enabled without the provider', () => {
    expect(() => {
      assertEventProvider(options(false, true), false)
    }).toThrow('events.enabled: true requires BYMAX_AUTH_EVENT_REPOSITORY')
  })
})

describe('assertApiKeyProvider', () => {
  it('keeps the two messages of the service-key pairing', () => {
    expect(() => {
      assertApiKeyProvider(options(false, false), true)
    }).toThrow('BYMAX_AUTH_API_KEY_REPOSITORY is provided but apiKeys.enabled is not true')
    expect(() => {
      assertApiKeyProvider(options(true, false), false)
    }).toThrow('apiKeys.enabled: true requires BYMAX_AUTH_API_KEY_REPOSITORY')
    expect(() => {
      assertApiKeyProvider(options(true, false), true)
    }).not.toThrow()
  })
})
