import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { allocationLetterEmail } from '@/email/templates/allocation-letter'
import {
  allocationLetterFixture,
  allocationLetterGbpFixture,
  allocationLetterHeldFixture,
} from '@/test/letter-snapshots'
import { pdfText } from '@/test/pdf-text'
import { tippingOffIn } from '../../test/tipping-off'
import { AllocationLetterDocument } from './allocation-letter'

// The allocation letter (slice 6 plan §8): drawn from its snapshot only, in the developer's
// branding, saying what it confirms and what it doesn't.

// Text runs come out one per line; joined, a sentence reads as the buyer sees it.
const draw = (s = allocationLetterFixture, isVoid = false) =>
  pdfText(createElement(AllocationLetterDocument, { snapshot: s, logo: null, isVoid })).replace(
    /\n/g,
    '',
  )

describe('allocation letter PDF', () => {
  it('confirms the unit, what was paid and that title does not pass yet', () => {
    const text = draw()
    for (const words of [
      'Letter of allocation',
      'AL-0001',
      'SUB-0001',
      'Dear Chidi Eze,',
      'B12 · 3-bed terrace · 180 sqm · B',
      'Victoria Gardens Phase 2, Lekki, Lagos',
      'C of O granted',
      'Paid to date (52%)',
      '₦46,450,000.00',
      '₦89,250,000.00',
      '₦2,479,200.00 by 14 Jan 2027',
      'does not transfer title',
      'If the contract of sale ends, this allocation is withdrawn.',
      'Keep this letter with your contract of sale.',
      'The usual terms.',
      'Grace Okafor',
      'For Victoria Gardens Dev. Ltd',
    ]) {
      expect(text).toContain(words)
    }
    expect(text).not.toContain('Vento')
    expect(text).not.toContain('VOID')
  })

  it('prints what cleared, as the allocation was made, and the held cash apart', () => {
    const text = draw(allocationLetterHeldFixture)
    expect(text).toContain('Paid to date (55%)₦49,087,500.00')
    expect(text).toContain('₦5,000,000.00 more is received, its receipt to follow.')
    expect(text).not.toContain('54,087,500')
    expect(text).not.toContain('(60%)')
    // Never tip the buyer off that cash is under AML review (MLPPA 2022).
    expect(tippingOffIn(text)).toEqual([])
    expect(draw()).not.toContain('receipt to follow')
  })

  it('prints a GBP sale in pounds with the naira line and its rate', () => {
    const text = draw(allocationLetterGbpFixture)
    expect(text).toContain('£42,000.00')
    expect(text).toContain('£27,300.00')
    expect(text).toContain('In naira at ₦1,960/GBP (CBN, 1 Dec 2026)')
    expect(text).toContain('₦82,320,000.00')
  })

  it('uses the company’s own branding: its band colour and its name', () => {
    const s = {
      ...allocationLetterFixture,
      brand: { ...allocationLetterFixture.brand, primary: '#0B6E4F' },
      company: { ...allocationLetterFixture.company, name: 'Parkview Residences SPV Ltd' },
    }
    const doc = createElement(AllocationLetterDocument, { snapshot: s, logo: null, isVoid: false })
    expect(JSON.stringify(doc.props)).toContain('#0B6E4F')
    expect(pdfText(doc)).toContain('Parkview Residences SPV Ltd')
  })

  it('marks a void letter VOID and shows the version when reissued', () => {
    const text = draw({ ...allocationLetterFixture, letterVersion: 2 }, true)
    expect(text).toContain('VOID')
    expect(text).toContain('AL-0001 · version 2')
  })
})

describe('allocation letter email', () => {
  it('says the unit is allocated and what was paid, from the letter alone', () => {
    const email = allocationLetterEmail(allocationLetterFixture)
    expect(email.subject).toBe(
      'Adeyemi Homes: your allocation letter for Unit B12, Victoria Gardens Phase 2',
    )
    expect(email.text).toContain(
      "Unit B12 is allocated to you. You've paid ₦46,450,000.00 of ₦89,250,000.00 (52%).",
    )
    expect(email.text).toContain('Your next instalment of ₦2,479,200.00 is due on 14 Jan 2027.')
    expect(email.text).toContain('Your allocation letter (AL-0001) is attached.')
    expect(email.html).not.toContain('Vento')
  })

  it('says what cleared and the held cash apart', () => {
    const email = allocationLetterEmail(allocationLetterHeldFixture)
    expect(email.text).toContain("You've paid ₦49,087,500.00 of ₦89,250,000.00 (55%).")
    expect(email.text).toContain('₦5,000,000.00 more is received, its receipt to follow.')
    expect(tippingOffIn(`${email.subject}\n${email.text}\n${email.html}`)).toEqual([])
  })

  it('leaves out the next instalment when there is none, and escapes names', () => {
    const email = allocationLetterEmail({
      ...allocationLetterGbpFixture,
      buyer: { name: '<b>Chidi</b> Eze', address: null },
    })
    expect(email.text).not.toContain('next instalment')
    expect(email.html).not.toContain('<b>Chidi</b>')
  })
})
