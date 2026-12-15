import { createElement, isValidElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { statementFixture } from '@/test/letter-snapshots'
import { pdfText, renderedPageTexts } from '@/test/pdf-text'
import { TIPPING_OFF } from '@/test/tipping-off'
import { StatementDocument } from './statement'

// The statement of account PDF (Sales slice 7 plan §8): every schedule row with what was paid,
// every receipt (a reversed one struck and dated), held cash as "receipt to follow" and never a
// word about why, the balance and what is overdue, the plan's currency and its account, and
// "SUB-0098 · statement as at 15 Dec 2026 · Page n of N" on every page.

/** The texts drawn with line-through: function components expanded, react-pdf's TEXT read. */
function struckTexts(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(struckTexts)
  if (!isValidElement(node)) return []
  const props = node.props as { children?: ReactNode; style?: { textDecoration?: string } }
  if (typeof node.type === 'function') {
    return struckTexts((node.type as (p: object) => ReactNode)(props))
  }
  if (node.type === 'TEXT' && props.style?.textDecoration === 'line-through') {
    return [pdfText(createElement('TEXT', null, props.children))]
  }
  return struckTexts(props.children)
}

const doc = (s = statementFixture()) =>
  createElement(StatementDocument, { snapshot: s, logo: null })

describe('statement of account PDF', () => {
  it('prints every row with what was paid, every receipt, the balance and what is overdue', () => {
    const text = pdfText(doc())
    for (const words of [
      'Statement of account',
      'SUB-0098 · as at 15 Dec 2026',
      'Tunde Bakare',
      'C-09 · Lekki Pearl, Lekki, Eti-Osa, Lagos',
      'Deposit',
      'Instalment 12',
      '₦4,958,333.00',
      '₦1,000,000.00',
      'Overdue',
      '₦3,958,333.00 · since 1 Nov 2026 (44 days)',
      '₦52,500,000.00',
      'RCT-0031',
      'RCT-0036',
      'Zenith Bank',
      'Victoria Gardens Collections · 1012345678',
      'Use SUB-0098 as the narration.',
    ]) {
      expect(text, words).toContain(words)
    }
  })

  it('shows held cash as a payment with its receipt to follow, and no AML words anywhere', () => {
    const text = pdfText(doc())
    expect(text).toContain('Payment received · receipt to follow')
    for (const word of TIPPING_OFF) expect(text, String(word)).not.toMatch(word)
  })

  it('strikes a reversed receipt and dates its reversal', () => {
    expect(pdfText(doc())).toContain('RCT-0035 · Reversed 9 Nov 2026')
    expect(struckTexts(doc())).toEqual(['4 Nov 2026', 'Bank transfer', '₦2,000,000.00'])
  })

  it('prints a GBP plan in GBP, its fixed rate and the GBP account', () => {
    const base = statementFixture()
    const text = pdfText(
      doc({
        ...base,
        currency: 'GBP',
        fx: { rate: '1960.000000', source: 'cbn_official', date: '2026-10-01' },
        summary: { ...base.summary, balance: '26785.71' },
        paymentInstructions: {
          accounts: [
            {
              bankName: 'Zenith Bank GBP',
              accountName: 'Victoria Gardens Collections',
              accountNumber: 'GB29NWBK60161331926819',
            },
          ],
          narration: 'Use SUB-0098 as the narration.',
          missing: false,
        },
      }),
    )
    expect(text).toContain('GBP, fixed at ₦1,960/GBP (CBN, 1 Oct 2026)')
    expect(text).toContain('£26,785.71')
    expect(text).toContain('GB29NWBK60161331926819')
    expect(text).not.toContain('1012345678')
  })

  it('reads an imported sale’s opening line, and leaves out How to pay once nothing is owed', () => {
    const base = statementFixture()
    const text = pdfText(
      doc({
        ...base,
        opening: { amount: '30000000.00', asAt: '2026-12-02' },
        summary: { ...base.summary, balance: '0.00', overdue: null, nextDue: null },
      }),
    )
    expect(text).toContain('Paid to date as at 2 Dec 2026')
    expect(text).toContain('₦30,000,000.00')
    expect(text).not.toContain('How to pay')
  })

  it('prints its page number on every page of a 60-row statement', {
    timeout: 60_000,
  }, async () => {
    const pages = await renderedPageTexts(doc(statementFixture(60)))
    expect(pages.length).toBeGreaterThanOrEqual(2)
    pages.forEach((text, i) => {
      expect(text).toContain(
        `SUB-0098 · statement as at 15 Dec 2026 · Page ${i + 1} of ${pages.length}`,
      )
    })
    // The schedule's header row repeats on the next page the table runs onto.
    expect(pages[1]).toContain('Payment\nDue\nAmount\nPaid\nStatus')
  })
})
