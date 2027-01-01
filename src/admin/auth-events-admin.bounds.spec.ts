/**
 * @fileoverview The bounds of `listEvents` and `listEventsAcrossTenants`: a window, a limit, a type or a reason outside them is
 * refused at the call, with the store never asked and nothing audited.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { MEMBER, PLATFORM, QUERY, record, refusal, rig } from './auth-events-admin.rig.spec'

const { tenantId: _tenant, ...WINDOW_ONLY } = QUERY

/** Every bound at its edge: 31 days, the ceiling of 200 rows, and a reason `login_failed` carries. */
const ON_THE_BOUNDS = {
  to: '2027-01-19T00:00:00.000Z',
  limit: 200,
  types: ['login_failed'],
  reasons: ['locked_out']
} as const

// The window the rig allows is 31 days, the limit ceiling is 200, and `login_failed` carries
// four reasons, none of them `mfa_enabled`.
const REFUSED: readonly (readonly [string, Record<string, unknown>])[] = [
  ['a window over the maximum', { to: '2027-01-20T00:00:00.000Z' }],
  ['a limit above the ceiling', { limit: 201 }],
  ['a limit of zero', { limit: 0 }],
  ['a type outside the vocabulary', { types: ['nope'] }],
  ['a reason outside the vocabulary', { reasons: ['nope'] }],
  ['a reason of another type than the one asked', { types: ['login'], reasons: ['locked_out'] }]
]

describe('the bounds of the event log reads', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // Scenario: one bound broken at a time.
  // Expected: 400, and neither the store nor the audit hook is reached.
  it.each(REFUSED)('refuses %s in listEvents with no store call', async (_name, extra) => {
    const r = rig({ items: [record(1)] })
    const refused = await refusal(r.service.listEvents({ ...QUERY, ...extra } as never, MEMBER))
    expect(refused.status).toBe(400)
    expect(r.calls).toHaveLength(0)
    expect(r.seen).toHaveLength(0)
  })

  it.each(REFUSED)(
    'refuses %s in listEventsAcrossTenants with no store call',
    async (_name, extra) => {
      const r = rig({ items: [record(1)] })
      const refused = await refusal(
        r.service.listEventsAcrossTenants({ ...WINDOW_ONLY, ...extra } as never, PLATFORM)
      )
      expect(refused.status).toBe(400)
      expect(r.calls).toHaveLength(0)
      expect(r.seen).toHaveLength(0)
    }
  )

  // The same reads on each bound itself (a window of exactly 31 days, a limit of 200, a type with
  // one of its own reasons) reach the store: the bounds are inclusive, and the table above refuses
  // for the bound it names and not for a fault of the request.
  it.each([
    [
      'listEvents',
      (r: ReturnType<typeof rig>) => r.service.listEvents({ ...QUERY, ...ON_THE_BOUNDS }, MEMBER)
    ],
    [
      'listEventsAcrossTenants',
      (r: ReturnType<typeof rig>) =>
        r.service.listEventsAcrossTenants({ ...WINDOW_ONLY, ...ON_THE_BOUNDS }, PLATFORM)
    ]
  ])('answers %s with every bound at its edge', async (_name, read) => {
    const r = rig({ items: [record(1)] })
    await read(r)
    expect(r.calls).toHaveLength(1)
  })
})
