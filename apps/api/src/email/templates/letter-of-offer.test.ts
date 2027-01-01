import { describe, expect, it } from 'vitest'
import { letterOfOfferFixture } from '@/test/letter-snapshots'
import { letterOfOfferEmail } from './letter-of-offer'

describe('letter of offer email: a letter issued before B1', () => {
  it('is emailed again in its own words, with no payment reference', () => {
    expect(letterOfOfferFixture.paymentInstructions).not.toHaveProperty('reference')
    const paymentInstructions = {
      accounts: [
        { bankName: 'Zenith Bank', accountName: 'Collections', accountNumber: '1012345678' },
      ],
      narration: 'Use SUB-0001 as the narration.',
      missing: false,
    }
    const { text } = letterOfOfferEmail({ ...letterOfOfferFixture, paymentInstructions })
    expect(text).toContain(
      `Use ${letterOfOfferFixture.subscriptionNumber} as the narration when you pay.`,
    )
    expect(text).not.toContain('Payment reference')
  })
})
