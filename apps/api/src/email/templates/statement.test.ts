import { describe, expect, it } from 'vitest'
import { statementFixture } from '@/test/letter-snapshots'
import { TIPPING_OFF } from '@/test/tipping-off'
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
      '₦3,958,333.00 is overdue, since 1 Nov 2026.',
      'Next payment: ₦4,958,333.00 on 1 Dec 2026.',
    ])
    expect(email.text).toContain('We will never ask you to pay into a new account by email.')
    expect(email.html).toContain('Statement of account · SUB-0098')
  })

  it('says nothing about held cash or a review, in the text or the HTML', () => {
    const email = statementEmail(statementFixture())
    for (const word of TIPPING_OFF) {
      expect(email.text, String(word)).not.toMatch(word)
      expect(email.html, String(word)).not.toMatch(word)
      expect(email.subject, String(word)).not.toMatch(word)
    }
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
