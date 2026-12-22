import type { ReceiptMethod } from '@vento/shared'
import type { SaleSeed } from './seed-subscriptions-data'

// The golden thread's money (payments plan §9). Fictional accounts and references.

export type AccountSeed = {
  company: string
  bankCode: string | null
  bankName: string
  accountNumber: string
  currency: 'NGN' | 'GBP'
}

export const ACCOUNT_SEEDS: readonly AccountSeed[] = [
  {
    company: 'Victoria Gardens Dev. Ltd',
    bankCode: '035',
    bankName: 'Wema Bank',
    accountNumber: '0123456789',
    currency: 'NGN',
  },
  {
    company: 'Parkview Residences SPV Ltd',
    bankCode: '044',
    bankName: 'Access Bank',
    accountNumber: '0690000031',
    currency: 'NGN',
  },
  // The GBP domiciliary account: same bank, its own number.
  {
    company: 'Parkview Residences SPV Ltd',
    bankCode: '044',
    bankName: 'Access Bank',
    accountNumber: '1234567890',
    currency: 'GBP',
  },
  {
    company: 'Lekki Pearl Estates Ltd',
    bankCode: '057',
    bankName: 'Zenith Bank',
    accountNumber: '1012345678',
    currency: 'NGN',
  },
]

/** Sales the receipts need beyond seed-subscriptions.ts (slice 3 plan §10's last two). */
export const PAYMENT_SALE_SEEDS: readonly SaleSeed[] = [
  { buyer: 'Tunde Bakare', project: 'Lekki Pearl', unit: 'C-09', plan: '12 months' },
  { buyer: 'Kelechi Nwosu', project: 'Lekki Pearl', unit: 'C-04', plan: '12 months' },
]

/**
 * Tunde Bakare's sale is moved back so his sixth instalment fell due this many days ago: the
 * deposit and five instalments paid on their due dates, the sixth to eighth unpaid → 61–90 days.
 */
export const TUNDE_SIXTH_DUE_DAYS_AGO = 75

export type ReceiptSeed = {
  buyer: string
  unit: string
  amount: string
  method: ReceiptMethod
  /** Account number (the company's account in the plan's currency). */
  account: string
  reference: string | null
  /** GBP: the rate per pound, CBN official, dated the sale's rate date. */
  fx?: { rate: string }
}

export const RECEIPT_SEEDS: readonly ReceiptSeed[] = [
  // Deposit ₦25,500,000 + legal fee ₦4,250,000 → active.
  {
    buyer: 'Adaeze Okonkwo',
    unit: 'A-14',
    amount: '29750000.00',
    method: 'bank_transfer',
    account: '0123456789',
    reference: 'FT26343ADZ01',
  },
  // 30% of £42,000 = £12,600.00 at ₦1,960/£ = ₦24,696,000.00 → active.
  {
    buyer: 'Chidi Eze',
    unit: 'B-02',
    amount: '12600.00',
    method: 'foreign_transfer',
    account: '1234567890',
    reference: 'SWIFT-CE-12600',
    fx: { rate: '1960' },
  },
  // Deposit by transfer → active; then ₦6,000,000 in cash, over the ₦5m individual limit → held.
  {
    buyer: 'Kelechi Nwosu',
    unit: 'C-04',
    amount: '21600000.00',
    method: 'bank_transfer',
    account: '1012345678',
    reference: 'FT26340KN001',
  },
  {
    buyer: 'Kelechi Nwosu',
    unit: 'C-04',
    amount: '6000000.00',
    method: 'cash',
    account: '1012345678',
    reference: null,
  },
]
