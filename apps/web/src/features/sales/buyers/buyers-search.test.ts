import { describe, expect, it } from 'vitest'
import { validateBuyersSearch } from './buyers-search'

describe('the buyers address', () => {
  it('keeps the KYC chip, the segment, the archived toggle, sort and page', () => {
    expect(
      validateBuyersSearch({
        q: ' chidi ',
        kyc: 'pending',
        segment: 'diaspora_uk',
        archived: 'true',
        sort: 'since',
        dir: 'desc',
        page: '4',
      }),
    ).toEqual({
      q: 'chidi',
      kyc: 'pending',
      segment: 'diaspora_uk',
      archived: true,
      sort: 'since',
      dir: 'desc',
      page: 4,
    })
  })

  it('reads an expired ID as a KYC chip of its own, and Add buyer as a sheet', () => {
    expect(validateBuyersSearch({ kyc: 'expired', sheet: 'add' })).toEqual({
      kyc: 'expired',
      sheet: 'add',
    })
  })

  it('drops what it does not know, never failing on a hand-edited link', () => {
    expect(
      validateBuyersSearch({
        kyc: 'approved',
        segment: 'diaspora_ng',
        archived: 'yes',
        sort: 'phone',
        sheet: 'edit',
        page: '0',
      }),
    ).toEqual({})
  })
})
