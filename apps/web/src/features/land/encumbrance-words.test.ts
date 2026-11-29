import { describe, expect, it } from 'vitest'
import {
  clearChainLine,
  clearedLine,
  clearFirstText,
  encumbranceBadge,
  encumbranceTitle,
  mortgageBannerLine,
  nextDateRelative,
  nextDateText,
  parcelEncumbranceBadge,
  recordedToast,
  recordLabel,
} from './encumbrance-words'

const NOW = new Date('2026-11-28T10:00:00+01:00')
const top = (
  type: 'court_order' | 'caveat' | 'mortgage',
  blocksSales: boolean,
  claimant = null,
) => ({
  type,
  blocksSales,
  claimant: claimant as string | null,
})

describe('the list’s encumbrance badge', () => {
  it('names the most serious blocking one in rose, with how many more', () => {
    expect(encumbranceBadge({ blocked: true, top: top('court_order', true), count: 1 })).toEqual({
      label: 'Court order',
      short: 'Court order',
      tone: 'rose',
    })
    expect(encumbranceBadge({ blocked: true, top: top('caveat', true), count: 2 })).toEqual({
      label: 'Caveat + 1',
      short: 'Caveat + 1',
      tone: 'rose',
    })
  })

  it('shows a mortgage that doesn’t block in amber, with the lender when it may be seen', () => {
    const lender = { type: 'mortgage' as const, blocksSales: false, claimant: 'Sterling Bank' }
    expect(encumbranceBadge({ blocked: false, top: lender, count: 1 })).toEqual({
      label: 'Mortgaged to Sterling Bank',
      short: 'Mortgaged',
      tone: 'amber',
    })
    expect(encumbranceBadge({ blocked: false, top: top('mortgage', false), count: 1 })?.label).toBe(
      'Mortgaged',
    )
  })

  it('shows nothing for a parcel without one', () => {
    expect(encumbranceBadge(null)).toBeNull()
    expect(parcelEncumbranceBadge({ encumbrance: null })).toBeNull()
  })

  it('reads Encumbered on the parcel header, or Mortgaged when nothing blocks', () => {
    expect(
      parcelEncumbranceBadge({
        encumbrance: { blocked: true, top: top('caveat', true), count: 1 },
      }),
    ).toEqual({ label: 'Encumbered', tone: 'rose' })
    expect(
      parcelEncumbranceBadge({
        encumbrance: { blocked: false, top: top('mortgage', false), count: 1 },
      }),
    ).toEqual({ label: 'Mortgaged', tone: 'amber' })
  })
})

describe('encumbrance sentences', () => {
  it('names one by its reference, or its type alone', () => {
    expect(encumbranceTitle('court_order', 'FHC/L/CS/1182/2026')).toBe(
      'Court order FHC/L/CS/1182/2026',
    )
    expect(encumbranceTitle('family_dispute', null)).toBe('Family dispute')
  })

  it('calls a court order’s next date a hearing', () => {
    expect(nextDateText('court_order', '2027-01-14')).toBe('Hearing: 14 Jan 2027')
    expect(nextDateText('caveat', '2027-02-03')).toBe('Next date: 3 Feb 2027')
  })

  it('reads a next date against today in Lagos', () => {
    expect(nextDateRelative('court_order', '2026-11-28', NOW)).toBe('Hearing today')
    expect(nextDateRelative('court_order', '2026-11-29', NOW)).toBe('Hearing tomorrow')
    expect(nextDateRelative('lien', '2026-12-10', NOW)).toBe('Next date in 12 days')
    expect(nextDateRelative('court_order', '2026-11-25', NOW)).toBe('Hearing was 3 days ago')
  })

  it('says a mortgage doesn’t block sales', () => {
    expect(mortgageBannerLine('Sterling Bank')).toBe(
      "Mortgaged to Sterling Bank · sales aren't blocked",
    )
  })

  it('names the approvers, and when sales unblock for a blocking one', () => {
    const chain = 'Needs approval by Land & legal, Finance or Admin, then Owner.'
    expect(clearChainLine(chain, true)).toBe(`${chain} Sales unblock once it's approved.`)
    expect(clearChainLine(chain, false)).toBe(chain)
  })

  it('says who approved a cleared one', () => {
    expect(clearedLine('2027-01-14', ['Aisha Bello', 'Olumide Bankole'])).toBe(
      'Cleared 14 Jan 2027 · approved by Aisha Bello, Olumide Bankole',
    )
    expect(clearedLine('2027-01-14', [])).toBe('Cleared 14 Jan 2027')
  })

  it('words the record button and toast by whether sales are blocked', () => {
    expect(recordLabel(true)).toBe('Record and block sales')
    expect(recordLabel(false)).toBe('Record mortgage')
    expect(recordedToast('caveat', true)).toBe('Caveat recorded. Sales on this parcel are blocked.')
    expect(recordedToast('mortgage', false)).toBe('Mortgage recorded')
  })

  it('explains why Archive is off', () => {
    expect(clearFirstText('caveat')).toBe('Clear the caveat first')
  })
})
