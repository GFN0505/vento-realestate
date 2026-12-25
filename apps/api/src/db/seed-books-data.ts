// The golden thread's books (Finance spec, "Seed data"; slice 3 plan §10 row 3). Fictional
// figures, each company's lines balancing on their own, so nothing lands on opening balance
// equity (3200). Vento Homes Ltd is the organization; its companies are Victoria Gardens Dev. Ltd
// (the holding, with the spec's Wema ··6789 ₦150,000,000 and land held ₦420,000,000 on Victoria
// Gardens Phase 2), Parkview Residences SPV Ltd and Lekki Pearl Estates Ltd.
//
// The one intercompany pair: Parkview owes Victoria Gardens ₦50,000,000 (Parkview Cr 2510 due to
// related companies, Victoria Gardens Dr 1710 due from related companies), so the two start on
// the same day. Each company has a small share capital (3010) and the rest is funded by
// shareholder and director loans (2430).
//
// Not seeded: the holding's investment in its subsidiaries (the SPVs' share capital). The chart
// template has no investments account (decision 0059's template v1); the accountant confirms
// whether the group holds the SPVs' shares and where that sits (plan, "For the accountant to
// confirm").
//
// A line names its account by code, or by the bank account number its own ledger account belongs
// to; intercompany lines name the other company, and land the project.

export type BooksLineSeed = {
  /** A chart code, or `bank:{account number}` for a bank account's own ledger account. */
  account: string
  side: 'debit' | 'credit'
  amount: string
  counterparty?: string
  project?: string
  memo?: string
}

export type BooksSeed = {
  company: string
  /** Companies that must start on the same day (an intercompany pair): the earliest suggestion. */
  startsWith?: string
  lines: readonly BooksLineSeed[]
  note: string
}

export const BOOKS_SEEDS: readonly BooksSeed[] = [
  {
    company: 'Victoria Gardens Dev. Ltd',
    lines: [
      { account: 'bank:0123456789', side: 'debit', amount: '150000000.00' },
      {
        account: '1410',
        side: 'debit',
        amount: '420000000.00',
        project: 'Victoria Gardens Phase 2',
        memo: 'Plot 22, Lekki Phase 1',
      },
      {
        account: '1710',
        side: 'debit',
        amount: '50000000.00',
        counterparty: 'Parkview Residences SPV Ltd',
      },
      { account: '3010', side: 'credit', amount: '10000000.00' },
      { account: '2430', side: 'credit', amount: '610000000.00' },
    ],
    note: 'From the audited trial balance at the start date',
  },
  {
    company: 'Parkview Residences SPV Ltd',
    startsWith: 'Victoria Gardens Dev. Ltd',
    lines: [
      { account: 'bank:0690000031', side: 'debit', amount: '60000000.00' },
      {
        account: '2510',
        side: 'credit',
        amount: '50000000.00',
        counterparty: 'Victoria Gardens Dev. Ltd',
      },
      { account: '3010', side: 'credit', amount: '10000000.00' },
    ],
    note: 'From the trial balance at the start date',
  },
  {
    company: 'Lekki Pearl Estates Ltd',
    lines: [
      { account: 'bank:1012345678', side: 'debit', amount: '35000000.00' },
      { account: '3010', side: 'credit', amount: '10000000.00' },
      { account: '2430', side: 'credit', amount: '25000000.00' },
    ],
    note: 'From the trial balance at the start date',
  },
]
