/**
 * @fileoverview The lookups of the tenant registry port are exact: a text that only resembles a stored id,
 * domain or label answers nothing. Each case stores one tenant and asks for values one edit away from its own.
 *
 * @layer Testing
 */

import { expectThat, type TenantKit, type TenantKitCase } from './tenant-registry-case-kit'

/** A text that only resembles a stored one, with what is different about it. */
type Near = readonly [what: string, text: string]

/** Fails unless the lookup answers null for every text. */
async function expectNone(
  find: (text: string) => Promise<unknown>,
  near: readonly Near[],
  lookup: string
): Promise<void> {
  for (const [what, text] of near)
    expectThat(
      (await find(text)) === null,
      `${lookup} must answer null for ${what}, which is not a stored value`
    )
}

/** The patterns a lookup that builds a `LIKE` from its text would match, and an exact one must not. */
const patterns = (text: string): Near[] => [
  ['a text whose last character is a `_` pattern', `${text.slice(0, -1)}_`],
  ['a text that ends in a `%` pattern', `${text.slice(0, 4)}%`],
  ['a `%` alone', '%'],
  ['a `_` alone', '_']
]

/** The cases that ask for a value near one that is stored. */
export const nearMissCases: readonly TenantKitCase[] = [
  {
    name: 'read.near-miss.id',
    run: async (kit: TenantKit): Promise<void> => {
      const id = `${kit.fresh().id}-`.padEnd(128, 'x')
      await kit.store({ id })
      await expectNone(
        async (text) => await kit.registry.findById(text),
        [
          ['an id with a trailing space', `${id} `],
          ['an id with a leading space', ` ${id}`],
          ['an id one character longer than a stored id of 128 characters', `${id}x`],
          ...patterns(id)
        ],
        'findById'
      )
    }
  },
  {
    name: 'read.near-miss.domain',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const domain = String(row.domains[0])
      await expectNone(
        async (text) => await kit.registry.findByDomain(text),
        [
          ['a subdomain of a stored domain', `x.${domain}`],
          ['the parent of a stored domain', domain.slice(domain.indexOf('.') + 1)],
          ['a stored domain with a label after it', `${domain}.x`],
          ['a stored domain behind `www.`', `www.${domain}`],
          ['a stored label under an unrelated domain', `${String(row.hostLabel)}.unrelated.test`],
          ...patterns(domain)
        ],
        'findByDomain'
      )
    }
  },
  {
    name: 'read.near-miss.label',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const label = String(row.hostLabel)
      await expectNone(
        async (text) => await kit.registry.findByHostLabel(text),
        [
          ['a proper prefix of a stored label', label.slice(0, -1)],
          ['a stored label with one more character', `${label}x`],
          ['a stored label under an unrelated domain', `${label}.unrelated.test`],
          ...patterns(label)
        ],
        'findByHostLabel'
      )
    }
  }
]
