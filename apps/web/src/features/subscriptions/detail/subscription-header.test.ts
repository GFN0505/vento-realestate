import { describe, expect, it } from 'vitest'
import { stateLine } from './subscription-header'

const base = {
  status: 'active' as const,
  offer: { validUntil: '2026-12-20', firstUntil: '2026-12-20', extension: null },
  importedOn: null,
  activatedAt: null,
  lapsedAt: null,
  subscribedOn: '2026-12-01',
  ending: null,
}

describe('the subscription header’s date line', () => {
  it('reads when it became active as the day in Lagos, not in UTC', () => {
    expect(stateLine({ ...base, activatedAt: '2026-12-14T23:30:00.000Z' })).toBe(
      'Active since 15 Dec 2026',
    )
  })

  it('reads the lapse day in Lagos too', () => {
    expect(stateLine({ ...base, status: 'lapsed', lapsedAt: '2026-12-14T23:30:00.000Z' })).toBe(
      'Lapsed on 15 Dec 2026',
    )
  })

  it('says when an imported sale was sold, not when the import made it active', () => {
    expect(
      stateLine({
        ...base,
        importedOn: '2026-12-15',
        subscribedOn: '2025-04-02',
        activatedAt: '2026-12-14T23:30:00.000Z',
      }),
    ).toBe('Sold 2 Apr 2025 · imported')
  })
  it('gives an ended sale its span, since the chip and banner say how it ended', () => {
    const ending = {
      kind: 'defaulted' as const,
      reason: 'missed_payments' as const,
      note: 'Unreachable',
      endedOn: '2026-12-15',
      endedAt: '2026-12-15T09:00:00.000Z',
      byName: 'Grace Umeh',
      approvers: [],
    }
    expect(
      stateLine({ ...base, status: 'defaulted', activatedAt: '2026-12-08T23:30:00.000Z', ending }),
    ).toBe('Active 9 Dec – 15 Dec 2026')
    expect(stateLine({ ...base, status: 'cancelled', subscribedOn: '2025-12-30', ending })).toBe(
      'Offered 30 Dec 2025 – 15 Dec 2026',
    )
  })
})
