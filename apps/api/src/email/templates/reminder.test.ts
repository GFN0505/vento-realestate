import type { ReminderFacts } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { tippingOffIn } from '@/test/tipping-off'
import { reminderEmail } from './reminder'

// The reminder email (Sales slice 7 plan §8): the developer's branding and words, a reply line
// only with a reply-to, names escaped, and never a word about a payment under review.

const facts: ReminderFacts = {
  version: 1,
  wording: 'overdue',
  subscriptionNumber: 'SUB-0098',
  unitNumber: 'C-09',
  projectName: 'Lekki Pearl',
  companyName: 'Lekki Pearl Dev. Ltd',
  currency: 'NGN',
  rows: [
    {
      id: '0193a0e0-0000-7000-8000-000000000001',
      label: 'Instalment 3',
      dueOn: '2026-10-01',
      owing: '12600000.00',
      status: 'overdue',
    },
  ],
  overdue: { amount: '12600000.00', since: '2026-10-01' },
  account: {
    bankName: 'Zenith Bank',
    accountNumber: '1012345678',
    accountName: 'Lekki Pearl Dev. Ltd',
  },
  narration: 'SUB-0098',
}

const brand = (email: string | null) => ({
  primary: '#123456',
  onPrimary: '#ffffff',
  contact: email ? { phone: '+2348010000000', email, address: null } : null,
})

describe('reminder email', () => {
  it('is the developer’s, with the overdue amount first and no reply line without a reply-to', () => {
    const email = reminderEmail({
      facts,
      buyerName: 'Tunde Bakare',
      buyerKind: 'individual',
      organizationName: 'Adeyemi Homes',
      sentOn: '2026-12-15',
      brand: brand(null),
    })
    expect(email.subject).toBe('Adeyemi Homes: payment reminder for Unit C-09')
    expect(email.text.split('\n')[0]).toBe(
      'Hello Tunde, ₦12,600,000.00 for Unit C-09, Lekki Pearl is overdue since 1 Oct 2026.',
    )
    expect(email.text).not.toMatch(/reply/i)
    expect(email.html).toContain('Payment reminder · SUB-0098')
    expect(email.text).not.toMatch(/Vento/)
  })

  it('asks for the transfer reference when replies reach the developer', () => {
    const email = reminderEmail({
      facts,
      buyerName: 'Tunde Bakare',
      buyerKind: 'individual',
      organizationName: 'Adeyemi Homes',
      sentOn: '2026-12-15',
      brand: brand('accounts@lekkipearl.example'),
    })
    expect(email.text).toContain('Already paid? Reply with the transfer reference.')
    expect(email.text).toContain(
      'Lekki Pearl Dev. Ltd · +2348010000000 · accounts@lekkipearl.example',
    )
  })

  it('escapes names and never tips anyone off', () => {
    const email = reminderEmail({
      facts,
      buyerName: '<b>Tunde</b> Bakare',
      buyerKind: 'individual',
      organizationName: 'Adeyemi Homes',
      sentOn: '2026-12-15',
      brand: brand(null),
    })
    expect(email.html).not.toContain('<b>Tunde</b>')
    for (const part of [email.subject, email.text, email.html])
      expect(tippingOffIn(part)).toEqual([])
  })

  // Finance slice 12 (decision 0090): the sale's card payment link as a line and a button.
  it('adds the card payment link as a line and a Pay now button when the reminder has one', () => {
    const url = 'https://app.example.com/pay/abcDEF0123456789abcdef'
    const email = reminderEmail({
      facts: { ...facts, payLink: true },
      payUrl: url,
      buyerName: 'Tunde Bakare',
      buyerKind: 'individual',
      organizationName: 'Adeyemi Homes',
      sentOn: '2026-12-15',
      brand: brand(null),
    })
    expect(email.text).toContain(`Or pay by card: ${url}`)
    expect(email.html).toContain(`href="${url}"`)
    expect(email.html).toContain('>Pay now</a>')
    const without = reminderEmail({
      facts,
      buyerName: 'Tunde Bakare',
      buyerKind: 'individual',
      organizationName: 'Adeyemi Homes',
      sentOn: '2026-12-15',
      brand: brand(null),
    })
    expect(without.html).not.toContain('Pay now')
    expect(without.text).not.toContain('pay by card')
  })
})
