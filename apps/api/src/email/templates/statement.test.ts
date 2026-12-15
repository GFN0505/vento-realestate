import { describe, expect, it } from 'vitest'
import { statementFixture } from '@/test/letter-snapshots'
import { tippingOffIn } from '@/test/tipping-off'
import { statementEmail } from './statement'

// The statement email to the buyer (Sales slice 7 plan §8): the company's name, the balance and
// what is overdue in the first lines, the safety line, and never a word about a payment under
// review, even when held cash is on the statement.

describe('statement email', () => {
  it('names the company, the unit, the balance and what is overdue', () => {
    const email = statementEmail(statementFixture())
    expect(email.subject).toBe('Adeyemi Homes: statement of account for Unit C-09')
    expect(email.text.split('\n').slice(0, 4)).toEqual([
      'Hello Tunde, here is your statement of account for Unit C-09, Lekki Pearl, as at 15 Dec 2026.',
      'Received: ₦32,500,000.00. Balance: ₦52,500,000.00.',
      '₦8,916,666.00 is overdue, since 1 Nov 2026.',
      'Next payment: ₦4,958,333.00 on 1 Jan 2027.',
    ])
    // No reply-to (the brand has no email): no promise that replies reach anyone.
    expect(email.text).not.toContain('reply to this email')
    expect(email.text).toContain('We will never ask you to pay into a new account by email.')
    expect(email.html).toContain('Statement of account · SUB-0098')
  })

  it('says nothing about held cash or a review, in the text or the HTML', () => {
    const email = statementEmail(statementFixture())
    expect(tippingOffIn(email.text)).toEqual([])
    expect(tippingOffIn(email.html)).toEqual([])
    expect(tippingOffIn(email.subject)).toEqual([])
  })

  it('asks for a reply only when the brand has an email to reply to', () => {
    const base = statementFixture()
    const email = statementEmail({
      ...base,
      brand: {
        ...base.brand,
        contact: { phone: null, email: 'sales@vg.example', address: null, website: null },
      },
    })
    expect(email.text).toContain('If anything doesn’t match your records, reply to this email.')
  })

  it('leaves out the overdue line when nothing is overdue, and escapes names', () => {
    const base = statementFixture()
    const email = statementEmail({
      ...base,
      buyer: { name: '<b>Ada</b> Obi', address: null },
      summary: { ...base.summary, overdue: null },
    })
    expect(email.text).not.toContain('overdue')
    expect(email.html).not.toContain('<b>Ada</b>')
    expect(email.html).toContain('&lt;b&gt;Ada&lt;/b&gt;')
  })
})
