import type {
  AllocationLetterSnapshot,
  LetterOfOfferSnapshot,
  StatementSnapshot,
} from '@vento/shared'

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

/**
 * A statement of account: a 12-month NGN sale part paid with two overdue instalments, a counted
 * receipt, held cash ("receipt to follow") and a reversed receipt. `rows` makes a longer one.
 */
export function statementFixture(rows = 13): StatementSnapshot {
  const schedule = Array.from({ length: rows }, (_, i) => ({
    label: i === 0 ? 'Deposit' : `Instalment ${i}`,
    dueOn: `${2026 + Math.floor((9 + i) / 12)}-${String(((9 + i) % 12) + 1).padStart(2, '0')}-01`,
    amount: i === 0 ? '25500000.00' : '4958333.00',
    paid: i === 0 ? '25500000.00' : i === 1 ? '1000000.00' : '0.00',
    // As at 15 Dec 2026: 1 Nov and 1 Dec are overdue; 1 Jan 2027 is next.
    status: (i === 0 ? 'paid' : i <= 2 ? 'overdue' : 'upcoming') as 'paid' | 'overdue' | 'upcoming',
    part: false,
  }))
  return {
    version: 1,
    asAt: '2026-12-15',
    subscriptionNumber: 'SUB-0098',
    saleStatus: 'active',
    brand: letterOfOfferFixture.brand,
    company: letterOfOfferFixture.company,
    buyer: { name: 'Tunde Bakare', address: '3 Glover Road, Ikoyi' },
    unit: { number: 'C-09' },
    project: { name: 'Lekki Pearl', location: 'Lekki, Eti-Osa, Lagos' },
    plan: { name: '12 months' },
    currency: 'NGN',
    fx: null,
    summary: {
      contractTotal: '85000000.00',
      received: '32500000.00',
      balance: '52500000.00',
      credit: '0.00',
      nextDue: { dueOn: '2027-01-01', amount: '4958333.00' },
      overdue: { amount: '8916666.00', since: '2026-11-01', days: 44, rows: 2 },
    },
    schedule,
    revisedOn: null,
    receipts: [
      {
        number: 'RCT-0031',
        receivedOn: '2026-10-01',
        method: 'bank_transfer',
        amount: '25500000.00',
        currency: 'NGN',
        state: 'counted',
        reversedOn: null,
      },
      {
        number: null,
        receivedOn: '2026-11-03',
        method: 'cash',
        amount: '6000000.00',
        currency: 'NGN',
        state: 'to_follow',
        reversedOn: null,
      },
      {
        number: 'RCT-0035',
        receivedOn: '2026-11-04',
        method: 'bank_transfer',
        amount: '2000000.00',
        currency: 'NGN',
        state: 'reversed',
        reversedOn: '2026-11-09',
      },
      {
        number: 'RCT-0036',
        receivedOn: '2026-11-05',
        method: 'pos',
        amount: '1000000.00',
        currency: 'NGN',
        state: 'counted',
        reversedOn: null,
      },
    ],
    opening: null,
    ending: null,
    paymentInstructions: {
      accounts: [
        {
          bankName: 'Zenith Bank',
          accountName: 'Victoria Gardens Collections',
          accountNumber: '1012345678',
        },
      ],
      narration: 'Use SUB-0098 as the narration.',
      missing: false,
    },
  }
}
