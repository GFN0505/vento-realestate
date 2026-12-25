import type { ImportFields, ImportMapping } from '@/features/import/import-fields'

/*
 * The old books' trial balance as Map columns knows it (plan §8): Code, Project, Other company,
 * Debit and Credit (or one signed Amount), and for a foreign bank account its currency amount,
 * rate, rate date and source; a memo. Cells go to the server as text (decision 0033).
 */

export type TbField =
  | 'code'
  | 'project'
  | 'otherCompany'
  | 'debit'
  | 'credit'
  | 'amount'
  | 'currencyAmount'
  | 'rate'
  | 'rateDate'
  | 'rateSource'
  | 'memo'

const ORDER: readonly TbField[] = [
  'code',
  'project',
  'otherCompany',
  'debit',
  'credit',
  'amount',
  'currencyAmount',
  'rate',
  'rateDate',
  'rateSource',
  'memo',
]

export const TB_LABELS: Readonly<Record<TbField, string>> = {
  code: 'Account code',
  project: 'Project',
  otherCompany: 'Other company',
  debit: 'Debit',
  credit: 'Credit',
  amount: 'Amount (debit +, credit −)',
  currencyAmount: 'Currency amount',
  rate: 'Rate',
  rateDate: 'Rate date',
  rateSource: 'Rate source',
  memo: 'Memo',
}

/** The cells' limits, as `trialBalanceRow` takes them (the signed amount becomes debit or credit). */
const LIMITS: Readonly<Record<TbField, number>> = {
  code: 20,
  project: 120,
  otherCompany: 200,
  debit: 30,
  credit: 30,
  amount: 31,
  currencyAmount: 30,
  rate: 30,
  rateDate: 30,
  rateSource: 30,
  memo: 200,
}

function mappingProblem(m: ImportMapping<TbField>): string | null {
  if (!m.code) return 'Map a column to Account code.'
  if (!m.amount && !m.debit && !m.credit) return 'Map a column to Debit and Credit, or to Amount.'
  return null
}

export const TB_FIELDS: ImportFields<TbField> = {
  order: ORDER,
  labels: TB_LABELS,
  synonyms: {
    code: [
      'code',
      'account code',
      'acct code',
      'a/c code',
      'gl code',
      'account no',
      'account number',
      'account',
    ],
    project: ['project', 'project name', 'estate', 'site'],
    otherCompany: ['other company', 'related company', 'counterparty', 'intercompany'],
    debit: ['debit', 'dr', 'debits', 'debit (₦)', 'debit ngn'],
    credit: ['credit', 'cr', 'credits', 'credit (₦)', 'credit ngn'],
    amount: ['amount', 'balance', 'net', 'closing balance', 'amount (₦)'],
    currencyAmount: ['currency amount', 'foreign amount', 'fc amount', 'amount in currency'],
    rate: ['rate', 'fx rate', 'exchange rate'],
    rateDate: ['rate date', 'fx date'],
    rateSource: ['rate source', 'source', 'fx source'],
    // Not the account's name: the code says which account, and a memo of its name says nothing.
    memo: ['memo', 'narration', 'description', 'note', 'notes'],
  },
  limits: LIMITS,
  maxRows: 2000,
  mappingProblem,
  template: {
    fileName: 'trial-balance-template.csv',
    rows: [
      ['1240', '', '', '2000000.00', '', '', '', '', '', '', 'Insurance paid for 2027'],
      [
        '1420',
        'Victoria Gardens Phase 2',
        '',
        '845000000.00',
        '',
        '',
        '',
        '',
        '',
        '',
        'Construction to date',
      ],
      [
        '1150-01',
        '',
        '',
        '24696000.00',
        '',
        '',
        '12600.00',
        '1960',
        '2026-11-30',
        'CBN',
        'Sterling account',
      ],
      ['3100', '', '', '', '120000000.00', '', '', '', '', '', 'Retained earnings'],
    ],
  },
}
