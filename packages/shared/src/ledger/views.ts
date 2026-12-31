import { z } from 'zod'
import { ledgerTotal, money } from '../common/money'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { fxRate } from '../payments/schedule-schema'
import { fxRateSource } from '../sales/subscriptions-schema'
import { catchUp } from './books'
import { LEDGER_EVENTS, LEDGER_SOURCES } from './enums'
import { accountClass } from './schema'

// The ledger's read models (Finance slice 4 plan §2, §4; decisions 0072 and 0073): journals,
// entries, account ledgers, the trial balance, bank balances and the overview's Cash. Everything
// is worked out from journal lines on each read; nothing here is stored. Amounts are 2-dp text,
// naira unless a currency sits beside them. Sums can pass numeric(14,2), so they get 18 digits.

/** A balance or a signed sum (debit positive): may pass numeric(14,2). */
export const signedTotal = z.string().regex(/^-?\d{1,18}\.\d{2}$/)

export const ledgerSourceType = z.enum(LEDGER_SOURCES)
export const ledgerEventType = z.enum(LEDGER_EVENTS)

const count = z.number().int().min(0)
const at = z.iso.datetime({ offset: true })
const entryRef = z.object({ id, number: z.string() })
/** A link to another entry: its id and "JE-0214". */
export type EntryRef = z.infer<typeof entryRef>
/** A reversal link, with the other entry's date: "Reverses JE-0214 of 12 Dec 2026". */
const datedEntryRef = entryRef.extend({ on: isoDate })

/** A line's rate, its source and date: foreign lines only. */
export const ledgerFx = z.object({ rate: fxRate, source: fxRateSource, date: isoDate })
export type LedgerFx = z.infer<typeof ledgerFx>

// --- Books status (plan §2): what every view says about the company's books -----------------

export const BOOKS_VIEW_STATES = ['not_started', 'sent', 'posting', 'stopped', 'ready'] as const
export type BooksViewState = (typeof BOOKS_VIEW_STATES)[number]
export const booksViewState = z.enum(BOOKS_VIEW_STATES)

export const booksStatus = z.object({
  entityId: id,
  companyName: z.string(),
  state: booksViewState,
  /** The last day before the books in Vento Real Estate begin. */
  ledgerStartOn: isoDate.nullable(),
  /** Null until the books start. */
  catchUp: catchUp.nullable(),
  lockedThrough: isoDate.nullable(),
})
export type BooksStatus = z.infer<typeof booksStatus>

// --- Sources (plan §5 "Sources") --------------------------------------------------------------

/** Where an entry came from, for its link. Null when the record is gone or there is none. */
export const sourceTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('receipt'), receiptId: id }),
  z.object({ kind: z.literal('subscription'), subscriptionId: id }),
  z.object({ kind: z.literal('purchase_order'), purchaseOrderId: id, goodsReceiptId: id }),
  z.object({ kind: z.literal('opening_balances'), entityId: id }),
  /** A vendor bill's entry and its void's mirror open the bill (Finance slice 8). */
  z.object({ kind: z.literal('vendor_bill'), billId: id }),
])
export type SourceTarget = z.infer<typeof sourceTarget>

export const sourceRef = z.object({
  type: ledgerSourceType,
  event: ledgerEventType,
  /** "Receipt RCT-0031", "Sales register import · removed by import undo". */
  label: z.string(),
  target: sourceTarget.nullable(),
})
export type SourceRef = z.infer<typeof sourceRef>

// --- Journals (plan §4 `journals.*`) ----------------------------------------------------------

/** The source chips (`manual`: Finance slice 5). */
export const JOURNAL_SOURCE_FILTERS = [
  'receipts',
  'refunds',
  'goods',
  'openings',
  'manual',
] as const
export type JournalSourceFilter = (typeof JOURNAL_SOURCE_FILTERS)[number]
export const journalSourceFilter = z.enum(JOURNAL_SOURCE_FILTERS)

/** The source types behind each chip. */
export const JOURNAL_FILTER_SOURCES = {
  receipts: ['receipt'],
  refunds: ['refund', 'refund_payment'],
  goods: ['grn'],
  openings: ['opening_balance', 'opening_position'],
  manual: ['manual_journal'],
} as const satisfies Record<JournalSourceFilter, readonly (typeof LEDGER_SOURCES)[number][]>

export const journalSort = z.enum(['date', 'posted'])

/** The longest search Journals takes. */
export const JOURNAL_SEARCH_MAX = 20

/** A JE, RCT, GRN or SUB number as people type it: "rct-0031", "RCT 31", "JE-0214". */
export const JOURNAL_REFERENCE = /^(JE|RCT|GRN|SUB)[\s-]?0*(\d{1,9})$/i

/** Whether Journals can search by this text (anything else says how to search). */
export const isJournalReference = (q: string): boolean => JOURNAL_REFERENCE.test(q.trim())

/** Pages of 50 (up to 100). `q` is a JE, RCT, GRN or SUB number. */
export const listJournalsInput = paginationInput
  .extend({
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
    entityId: id,
    from: isoDate.optional(),
    to: isoDate.optional(),
    source: journalSourceFilter.optional(),
    q: z.string().trim().max(JOURNAL_SEARCH_MAX).optional(),
    sort: journalSort.default('date'),
  })
  .strict()
export type ListJournalsInput = z.input<typeof listJournalsInput>

/** The first account on a side and how many others: "Wema Bank ··6789 → Buyer money held +1". */
const sideAccount = z.object({ code: z.string(), name: z.string(), more: count })

export const journalRow = z.object({
  id,
  /** "JE-0214". */
  number: z.string(),
  entryDate: isoDate,
  postedAt: at,
  description: z.string(),
  source: sourceRef,
  /** Σ debits in naira. */
  totalNgn: ledgerTotal,
  /** The debits of foreign lines in their own money, per currency A–Z. */
  foreign: z.array(z.object({ currency, amount: ledgerTotal })),
  debit: sideAccount,
  credit: sideAccount,
  reversedBy: datedEntryRef.nullable(),
  reverses: datedEntryRef.nullable(),
})
export type JournalRow = z.infer<typeof journalRow>

export const journalCounts = z.object({
  all: count,
  receipts: count,
  refunds: count,
  goods: count,
  openings: count,
  manual: count,
})

export const journalList = paginated(journalRow).extend({
  books: booksStatus,
  /** Per chip, in the period (the chip and the search left out). */
  counts: journalCounts,
  /** `q` isn't a JE, RCT, GRN or SUB number: the page is empty and says how to search. */
  notAReference: z.boolean(),
})
export type JournalList = z.infer<typeof journalList>

export const journalEntryInput = z.strictObject({ id })

export const entryDetail = journalRow.extend({
  entityId: id,
  companyName: z.string(),
  /** The person who posted it; null = "Posted automatically". */
  postedBy: z.string().nullable(),
  lineCount: count,
  /** Opening balances and manual journals: who approved them (the last approval). */
  approvedBy: z.string().nullable(),
  /** Manual journals: who drafted it ("Drafted by Tunde Ola · approved by Aisha Bello"). */
  draftedBy: z.string().nullable(),
  /**
   * Manual journals that aren't a reversal (Finance slice 5): the reversal waiting for approval,
   * if any, and whether the viewer can ask for one now. Null on system entries and reversals.
   */
  reversal: z.object({ waitingRequestId: id.nullable(), canReverse: z.boolean() }).nullable(),
  /** The reversal's reason (as the source recorded it). */
  reason: z.string().nullable(),
  /** A reversal posted fresh because its original was in the opening balances. */
  covered: z
    .object({
      /** "receipt RCT-0007", "goods received GRN-0003". */
      label: z.string(),
      on: isoDate,
      openingEntry: entryRef.nullable(),
    })
    .nullable(),
  /**
   * Finance slice 13: a reversal of a receipt that came through Paystack, posted fresh rather
   * than mirrored. `to_suspense`: back into suspense and Unmatched money in; `to_gateway`: a
   * matched receipt's money out of Paystack clearing, not back in the queue. Names the receipt
   * and its own recorded entry.
   */
  paystackReversal: z
    .object({
      kind: z.enum(['to_suspense', 'to_gateway']),
      receipt: z.object({ id, number: z.string() }),
      recorded: entryRef.nullable(),
    })
    .nullable(),
  /** On an original posted early by a live reversal: that reversal. */
  postedWithReversal: entryRef.nullable(),
  /** On that reversal: the original posted just before it. */
  postedEarlyFor: entryRef.nullable(),
  totals: z.object({ debits: ledgerTotal, credits: ledgerTotal }),
})
export type EntryDetail = z.infer<typeof entryDetail>

/** An entry's lines, 100 a page by default: the opening entry can hold 10,000+. */
export const entryLinesInput = paginationInput
  .extend({
    pageSize: z.coerce.number().int().min(1).max(100).default(100),
    id,
  })
  .strict()

const named = z.object({ id, name: z.string() })

/** A sale named on a line. Its row may be gone (register Undo, decision 0066). */
export const lineSale = z.object({
  id,
  /** "SUB-0142"; null when removed. */
  ref: z.string().nullable(),
  buyer: z.string().nullable(),
  removed: z.boolean(),
})

export const entryLine = z.object({
  position: z.number().int().min(1),
  account: z.object({ id, code: z.string(), name: z.string() }),
  debit: money,
  credit: money,
  currency,
  /** In `currency`, signed (debit positive). 0 on a foreign adjustment line. */
  currencyAmount: signedTotal,
  fx: ledgerFx.nullable(),
  project: named.nullable(),
  phase: z.string().nullable(),
  sale: lineSale.nullable(),
  /** The vendor or buyer; `name` null when the contact was removed. */
  contact: z.object({ id, name: z.string().nullable() }).nullable(),
  otherCompany: z.string().nullable(),
  /** "Wema Bank ··6789". */
  bankAccount: z.string().nullable(),
  memo: z.string().nullable(),
})
export type EntryLine = z.infer<typeof entryLine>
export const entryLines = paginated(entryLine)

// --- Account ledger (plan §4 `ledger.*`) ------------------------------------------------------

/** Naira, and the account's own currency for a foreign bank account's own account. */
export const ledgerBalance = z.object({
  ngn: signedTotal,
  currency: z.object({ code: currency, amount: signedTotal }).nullable(),
})
export type LedgerBalance = z.infer<typeof ledgerBalance>

/**
 * The account ledger's deepest page. Its page cost doesn't grow with the offset (the page is
 * placed from per-day counts, plan §5), so it isn't held to the lists' MAX_PAGE: at the default 50
 * a page reaches 50 million lines, past the plan's 1,000,000 on one account at any page size.
 */
export const ACCOUNT_LEDGER_MAX_PAGE = 1_000_000

export const accountLinesInput = paginationInput
  .extend({
    page: z.coerce.number().int().min(1).max(ACCOUNT_LEDGER_MAX_PAGE).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
    entityId: id,
    accountId: id,
    from: isoDate,
    to: isoDate,
  })
  .strict()
export type AccountLinesInput = z.input<typeof accountLinesInput>

export const accountLedgerExportInput = z.strictObject({
  entityId: id,
  accountId: id,
  from: isoDate,
  to: isoDate,
})

export const accountLine = z.object({
  lineId: id,
  entryId: id,
  number: z.string(),
  entryDate: isoDate,
  description: z.string(),
  source: sourceRef,
  debit: money,
  credit: money,
  currency,
  currencyAmount: signedTotal,
  fx: ledgerFx.nullable(),
  sale: lineSale.nullable(),
  project: named.nullable(),
  memo: z.string().nullable(),
  /** The balance after this line in ledger order, the same on any page. */
  balance: ledgerBalance,
})
export type AccountLine = z.infer<typeof accountLine>

export const accountLedger = paginated(accountLine).extend({
  account: z.object({
    id,
    code: z.string(),
    name: z.string(),
    class: accountClass,
    currency: currency.nullable(),
    /** Switched on in this company (an account never on lists nothing). */
    on: z.boolean(),
  }),
  from: isoDate,
  to: isoDate,
  opening: ledgerBalance,
  closing: ledgerBalance,
  /**
   * Pages after the first: the balance after the line before the page (the year roll applied as
   * on that line) and that line's entry date. Null on page 1 and past the last line.
   */
  broughtForward: z.object({ balance: ledgerBalance, entryDate: isoDate }).nullable(),
  debits: ledgerTotal,
  credits: ledgerTotal,
  books: booksStatus,
})
export type AccountLedger = z.infer<typeof accountLedger>

// --- Trial balance (plan §4 `trialBalance.*`, owner Q8) ---------------------------------------

export const trialBalancePeriod = z.enum(['year', 'month'])
export const trialBalanceShow = z.enum(['with_balance', 'all'])

export const trialBalanceInput = z.strictObject({
  entityId: id,
  asAt: isoDate,
  period: trialBalancePeriod.default('year'),
  show: trialBalanceShow.default('with_balance'),
  page: z.coerce.number().int().min(1).max(100).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(500),
})
export type TrialBalanceInput = z.input<typeof trialBalanceInput>

export const trialBalanceExportInput = trialBalanceInput.omit({ page: true, pageSize: true })

export const trialBalanceAccount = z.object({
  account: z.object({
    id,
    code: z.string(),
    name: z.string(),
    class: accountClass,
    parentId: id.nullable(),
    isControl: z.boolean(),
    /** Opening balance equity: a closing that isn't nil is flagged (close checklist). */
    openingEquity: z.boolean(),
  }),
  opening: signedTotal,
  debits: ledgerTotal,
  credits: ledgerTotal,
  closing: signedTotal,
  /** The retained earnings row only: earlier years' result inside its opening. */
  earlierYears: signedTotal.nullable(),
  currencyClosing: z.object({ code: currency, amount: signedTotal }).nullable(),
})
export type TrialBalanceAccount = z.infer<typeof trialBalanceAccount>

export const trialBalance = paginated(trialBalanceAccount).extend({
  companyName: z.string(),
  asAt: isoDate,
  from: isoDate,
  yearStart: isoDate,
  totals: z.object({
    openingDr: ledgerTotal,
    openingCr: ledgerTotal,
    debits: ledgerTotal,
    credits: ledgerTotal,
    closingDr: ledgerTotal,
    closingCr: ledgerTotal,
  }),
  balanced: z.boolean(),
  books: booksStatus,
})
export type TrialBalance = z.infer<typeof trialBalance>

// --- Bank balances and Cash (plan §4, decision 0073) ------------------------------------------

/** A started company still posting its records since the start (or stopped on one). */
export const unfinishedCompany = z.object({
  entityId: id,
  name: z.string(),
  state: z.enum(['posting', 'stopped']),
  done: count,
  total: count,
})
export type UnfinishedCompany = z.infer<typeof unfinishedCompany>

/**
 * Foreign bank accounts' own money in one currency, with how its naira reads (Finance slice 7):
 * `revaluedOn` is the earliest of the accounts' latest revaluations when every one holding money
 * was revalued, else null ("at booked rates"); `laterBooked` when money moved since, or the
 * accounts were revalued on different days.
 */
export const foreignCash = z.object({
  currency,
  amount: signedTotal,
  revaluedOn: isoDate.nullable(),
  laterBooked: z.boolean(),
})
export type ForeignCash = z.infer<typeof foreignCash>

export const bankBalancesInput = z.strictObject({ ids: z.array(id).min(1).max(100) })

export const bankBalances = z.object({
  items: z.array(
    z.object({
      collectionAccountId: id,
      /** At booked rates (each line's own), adjusted at each revaluation. */
      balance: ledgerBalance,
      lastEntryOn: isoDate.nullable(),
      /** A foreign account's latest revaluation on or before the day (Finance slice 7); else null. */
      revaluedOn: isoDate.nullable(),
      /** Money moved on it after that revaluation (at booked rates since). */
      laterBooked: z.boolean(),
    }),
  ),
  /** Companies of the asked accounts whose books haven't started. */
  notStarted: z.array(z.object({ entityId: id, name: z.string() })),
  /**
   * Per started company of the asked accounts, every bank account counted as Cash counts it (an
   * archived one while it holds money), so a company's total and Cash agree.
   */
  companies: z.array(
    z.object({
      entityId: id,
      amountNgn: signedTotal,
      accounts: count,
      byCurrency: z.array(foreignCash),
    }),
  ),
  /** Started companies still posting their records since the start, or stopped. */
  unfinished: z.array(unfinishedCompany),
})
export type BankBalances = z.infer<typeof bankBalances>

/** The Finance overview's Cash tile (`financeOverview.cash`): absent when unavailable. */
export const cashTile = z.object({
  /** Σ bank balances in scope, naira at booked rates. */
  amountNgn: signedTotal,
  accounts: count,
  /** Foreign bank accounts' own money, per currency A–Z. */
  byCurrency: z.array(foreignCash),
  /** Per company, largest first; empty with ?entity=. */
  byEntity: z.array(
    z.object({ entityId: id, name: z.string(), amountNgn: signedTotal, accounts: count }),
  ),
  notStarted: z.array(z.object({ entityId: id, name: z.string() })),
  unfinished: z.array(unfinishedCompany),
})
export type CashTile = z.infer<typeof cashTile>

/** CSV exports stop here (owner Q2), naming the count in the refusal. */
export const LEDGER_EXPORT_MAX_LINES = 50_000
