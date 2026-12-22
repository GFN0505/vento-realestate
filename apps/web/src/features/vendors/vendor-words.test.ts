import type { RegistrationSummary, VendorScorecard } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  basedOn,
  chipOf,
  expiryBanner,
  openPosLine,
  pageLine,
  registrationWords,
  rolesLine,
  scoreLine,
  searchForChip,
  signedWholePercent,
  tradesLine,
  vendorStatus,
  wholePercent,
} from './vendor-words'

const reg = (state: RegistrationSummary['state'], expiresOn: string): RegistrationSummary => ({
  id: '0193a000-0000-7000-8000-000000000001',
  body: 'coren',
  bodyOther: null,
  number: 'R.48213',
  expiresOn,
  state,
})

const score = (patch: Partial<VendorScorecard>): VendorScorecard => ({
  basedOn: 0,
  onTimePercent: null,
  priceVsLibraryPercent: null,
  acceptedPercent: null,
  ...patch,
})

describe('vendor words', () => {
  it('reads a registration by its state from the server, never the clock', () => {
    expect(registrationWords(reg('valid', '2027-03-31'))).toEqual({
      body: 'COREN',
      when: 'Expires 31 Mar 2027',
      tone: null,
    })
    expect(registrationWords(reg('expiring', '2026-12-12')).tone).toBe('amber')
    expect(registrationWords(reg('expired', '2026-10-01'))).toMatchObject({
      when: 'Expired 1 Oct 2026',
      tone: 'rose',
    })
    expect(
      registrationWords({ ...reg('valid', '2027-03-31'), body: 'other', bodyOther: 'NIOB' }).body,
    ).toBe('NIOB')
  })

  it('shows the scorecard in one line, or says there is not enough history', () => {
    expect(scoreLine(score({ basedOn: 2, onTimePercent: '100.0' }))).toBe('Not enough history')
    expect(
      scoreLine(
        score({
          basedOn: 4,
          onTimePercent: '91.7',
          priceVsLibraryPercent: '-2.4',
          acceptedPercent: '99.0',
        }),
      ),
    ).toBe('On time 92% · Price −2% · Accepted 99%')
    expect(scoreLine(score({ basedOn: 3 }))).toBe('Based on 3 POs')
  })

  it("says the list's status, the registration's state winning over Active", () => {
    expect(vendorStatus({ registration: null, archivedAt: null })).toEqual({
      label: 'Active',
      tone: 'emerald',
    })
    expect(
      vendorStatus({ registration: reg('expired', '2026-10-01'), archivedAt: null }).label,
    ).toBe('Expired')
    expect(
      vendorStatus({ registration: reg('expiring', '2026-12-12'), archivedAt: null }).tone,
    ).toBe('amber')
    expect(
      vendorStatus({
        registration: reg('expired', '2026-10-01'),
        archivedAt: '2026-11-01T09:00:00Z',
      }).label,
    ).toBe('Archived')
  })

  it('counts the page line, leaving out what is zero', () => {
    expect(pageLine(18, 2, 0)).toBe('18 vendors · 2 with a registration expiring in 30 days')
    expect(pageLine(1, 1, 1)).toBe(
      '1 vendor · 1 with a registration expiring in 30 days · 1 with one expired',
    )
    expect(pageLine(6, 0, 1)).toBe('6 vendors · 1 with a registration expired')
    expect(pageLine(0, 0, 0)).toBe('0 vendors')
  })

  it('writes roles, trades and open POs', () => {
    expect(rolesLine(['vendor', 'contractor'])).toBe('Vendor + contractor')
    expect(rolesLine(['contractor'])).toBe('Contractor')
    expect(tradesLine(['cement_blocks', 'steel'])).toBe('Cement and blocks, Steel')
    expect(openPosLine({ count: 0, total: '0.00' })).toBeNull()
    expect(openPosLine({ count: 2, total: '31400000.00' })).toBe('2 · ₦31.4m')
  })

  it('maps each chip to the address and back', () => {
    for (const chip of [
      'all',
      'vendor',
      'contractor',
      'expiring',
      'expired',
      'archived',
    ] as const) {
      expect(chipOf(searchForChip(chip))).toBe(chip)
    }
  })

  it('warns about expiry with what it means for purchase orders', () => {
    expect(expiryBanner(reg('valid', '2027-03-31'), 'Lagos Roofing Co.')).toBeNull()
    expect(expiryBanner(reg('expired', '2026-10-01'), 'Ikeja Piling Services')).toEqual({
      tone: 'rose',
      title: 'COREN registration expired on 1 Oct 2026.',
      body: 'New purchase orders to Ikeja Piling Services are refused until a renewed certificate is added.',
    })
    expect(expiryBanner(reg('expiring', '2026-12-12'), 'Bayo')?.title).toBe(
      'COREN registration expires on 12 Dec 2026.',
    )
  })

  it('writes percents whole, with a real minus sign, and one PO in the singular', () => {
    expect(signedWholePercent('0.4')).toBe('0%')
    expect(signedWholePercent('-0.4')).toBe('0%')
    expect(signedWholePercent('2.5')).toBe('+3%')
    expect(signedWholePercent('-2.6')).toBe('−3%')
    expect(wholePercent('99.5')).toBe('100%')
    expect(basedOn(1)).toBe('Based on 1 PO')
  })

  it('says each filter chip for the address it came from, archived over the rest', () => {
    expect(chipOf({ archived: true, role: 'vendor' })).toBe('archived')
    expect(chipOf({ registration: 'expiring', role: 'vendor' })).toBe('expiring')
    expect(chipOf({})).toBe('all')
    expect(searchForChip('archived')).toMatchObject({ archived: true, role: undefined })
  })

  it('leaves out the measures that are missing and falls back to the PO count', () => {
    expect(scoreLine(score({ basedOn: 5, onTimePercent: '80.0' }))).toBe('On time 80%')
    expect(vendorStatus({ registration: null, archivedAt: null }).label).toBe('Active')
    expect(registrationWords({ ...reg('valid', '2027-03-31'), body: 'arcon' }).body).toBe('ARCON')
  })
})
