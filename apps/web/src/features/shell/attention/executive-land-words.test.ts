import type { LandBlocker } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { blockerRows } from './executive-land-words'

const TODAY = '2026-11-28'

const blocker = (overrides: Partial<LandBlocker>): LandBlocker => ({
  parcelId: '0193a000-0000-7000-8000-000000000001',
  parcelName: 'Plot 22, Folu Ayo',
  type: 'court_order',
  reference: 'FHC/L/CS/1182/2026',
  others: 0,
  since: '2026-11-04',
  ...overrides,
})

describe("the executive home's blocked parcels", () => {
  it('says what blocks sales on which parcel, since when, with Review', () => {
    const [row] = blockerRows([blocker({})], TODAY)
    expect(row).toMatchObject({
      title: 'Court order blocks sales on Plot 22, Folu Ayo',
      meta: 'FHC/L/CS/1182/2026',
      due: { text: 'Since 4 Nov', tone: 'rose', badge: 'Blocker' },
      action: 'Review',
    })
  })

  it('counts the other claims on the parcel, and dates an older block with its year', () => {
    const [row] = blockerRows([blocker({ others: 1, since: '2025-06-10' })], TODAY)
    expect(row?.meta).toBe('FHC/L/CS/1182/2026 · and 1 more')
    expect(row?.due.text).toBe('Since 10 Jun 2025')
  })

  it('reads plainly without a reference', () => {
    const rows = blockerRows([blocker({ type: 'caveat', reference: null })], TODAY)
    expect(rows.map((r) => [r.title, r.meta])).toEqual([
      ['Caveat blocks sales on Plot 22, Folu Ayo', 'Active encumbrance'],
    ])
  })
})
