import type { AllocationLetterSnapshot, LetterOfOfferSnapshot } from '@vento/shared'

// Fictional letter snapshots for PDF and letter-kind tests: no database, no golden-thread data.
// Thirteen schedule rows, so the letter of offer runs to its annex on page 2.

export const letterOfOfferFixture: LetterOfOfferSnapshot = {
  version: 1,
  number: 'LO-0001',
  letterVersion: 1,
  subscriptionNumber: 'SUB-0001',
  issuedOn: '2026-12-01',
  issuedByName: 'Grace Okafor',
  brand: {
    primary: '#121A3F',
    onPrimary: '#FFFFFF',
    accent: '#2F6FED',
    logoFileId: null,
    tagline: null,
    contact: { phone: '+234 801 234 5678', email: null, address: null, website: null },
  },
  company: {
    name: 'Victoria Gardens Dev. Ltd',
    rcNumber: 'RC 1652310',
    tin: null,
    organizationName: 'Adeyemi Homes',
  },
  buyer: { name: 'Chidi Eze', address: '12 Admiralty Way, Lekki' },
  unit: { number: 'B12', typeName: '3-bed terrace', sizeSqm: '180', block: 'B' },
  project: { name: 'Victoria Gardens Phase 2', location: 'Lekki, Lagos' },
  titleStage: null,
  price: {
    currency: 'NGN',
    listPrice: '85000000.00',
    discountAmount: '0.00',
    discountReason: null,
    planName: '12 months',
    planChangePercent: '0',
    planChangeAmount: '0.00',
    contractPriceNgn: '85000000.00',
    contractPrice: '85000000.00',
    fx: null,
    charges: [],
  },
  deposit: { amount: '25000000.00', dueOn: '2026-12-08' },
  plan: { months: 12, firstInstalmentOn: '2027-01-08' },
  schedule: {
    rows: Array.from({ length: 13 }, (_, i) => ({
      label: i === 0 ? 'Deposit' : `Instalment ${i}`,
      dueOn: `20${i === 0 ? '26-12' : `27-${String(i).padStart(2, '0')}`}-08`,
      amount: i === 0 ? '25000000.00' : '5000000.00',
      amountNgn: null,
    })),
    total: '85000000.00',
    totalNgn: null,
  },
  paymentInstructions: { accounts: [], narration: 'B12 Chidi Eze', missing: true },
  terms: { body: 'The usual terms.', isPlaceholder: false },
}

/** An allocation letter for Chidi's B12 at 52%, the same letterhead (one page). */
export const allocationLetterFixture: AllocationLetterSnapshot = {
  version: 1,
  number: 'AL-0001',
  letterVersion: 1,
  subscriptionNumber: 'SUB-0001',
  issuedOn: '2026-12-15',
  issuedByName: 'Grace Okafor',
  brand: letterOfOfferFixture.brand,
  company: letterOfOfferFixture.company,
  buyer: letterOfOfferFixture.buyer,
  unit: letterOfOfferFixture.unit,
  project: letterOfOfferFixture.project,
  titleStage: 'C of O granted',
  money: {
    currency: 'NGN',
    contractPrice: '85000000.00',
    contractPriceNgn: '85000000.00',
    fx: null,
    contractTotal: '89250000.00',
    received: '46450000.00',
    percentPaid: 52,
    cleared: '46450000.00',
    clearedPercentPaid: 52,
    held: '0.00',
    balance: '42800000.00',
    nextDue: { dueOn: '2027-01-14', amount: '2479200.00' },
    asAt: '2026-12-15',
  },
  terms: { body: 'The usual terms.', isPlaceholder: false },
}

/** The same letter for a GBP sale at ₦1,960/£ (CBN, 1 Dec 2026). */
export const allocationLetterGbpFixture: AllocationLetterSnapshot = {
  ...allocationLetterFixture,
  money: {
    currency: 'GBP',
    contractPrice: '42000.00',
    contractPriceNgn: '82320000.00',
    fx: { rate: '1960.000000', source: 'cbn_official', date: '2026-12-01' },
    contractTotal: '42000.00',
    received: '27300.00',
    percentPaid: 65,
    cleared: '27300.00',
    clearedPercentPaid: 65,
    held: '0.00',
    balance: '14700.00',
    nextDue: null,
    asAt: '2026-12-15',
  },
}

/** Allocated at 55% cleared with ₦5,000,000 more held for AML review (61% counting it). */
export const allocationLetterHeldFixture: AllocationLetterSnapshot = {
  ...allocationLetterFixture,
  money: {
    ...allocationLetterFixture.money,
    received: '54087500.00',
    percentPaid: 60,
    cleared: '49087500.00',
    clearedPercentPaid: 55,
    held: '5000000.00',
    balance: '35162500.00',
  },
}
