import {
  type Currency,
  type DraftList,
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  JOURNAL_SOURCE_LABELS,
  type JournalList,
  type JournalRow,
  type JournalSourceFilter,
  type LedgerFx,
  moneyText,
  NO_CURRENCY_AMOUNT,
  type SourceTarget,
} from '@vento/shared'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'

/*
 * Journals' and the entry's words (Finance slice 4 plan §7, spec UI copy). The sentences the
 * server and the web share are in `packages/shared/src/ledger/words.ts`. "Company", never "entity".
 */

export const JOURNALS_COPY = {
  title: 'Journals',
  pickCompany: 'Pick a company to see its journals.',
  searchLabel: 'Search journals',
  loadError: "The journals couldn't load. Check your connection and try again.",
  entryLoadError: "This entry couldn't load. Check your connection and try again.",
  linesLoadError: "The lines couldn't load. Check your connection and try again.",
  clearFilters: 'Clear filters',
  notFoundTitle: 'Entry not found',
  entryTitle: 'Journal entry',
  sourceLabel: 'Source',
  sortLabel: 'Sort',
  sortDate: 'Entry date',
  sortPosted: 'Order posted',
  postingEmpty: 'Entries appear as records post.',
  newJournal: 'New journal',
  draftsLoadError: "The drafts couldn't load. Check your connection and try again.",
  waitingEmpty: 'Nothing is waiting for approval. Journals sent for approval show here.',
  draftsNote: 'Journals get their JE number when they post.',
} as const

/** The Drafts and Waiting for approval chips sit beside the sources (plan §7, owner Q9). */
export type JournalChip = JournalSourceFilter | 'all' | 'drafts' | 'waiting'

/** The chip's draft status in the address (`drafts=draft|sent`). */
export const CHIP_DRAFTS = { drafts: 'draft', waiting: 'sent' } as const

const n = (v: number) => v.toLocaleString('en-NG')

/**
 * The source chips with their counts in the period ("All · 214", "Receipts · 120"), then the
 * drafts' ("Drafts · 2", "Waiting for approval · 1").
 */
export function journalChips(
  counts: JournalList['counts'] | undefined,
  drafts: DraftList['counts'] | undefined,
) {
  const label = (text: string, count: number | undefined) =>
    count === undefined ? text : `${text} · ${n(count)}`
  return [
    { value: 'all' as const, label: label('All', counts?.all) },
    // What needs someone first: the drafts and those waiting, then where entries came from.
    { value: 'drafts' as const, label: label('Drafts', drafts?.draft) },
    { value: 'waiting' as const, label: label('Waiting for approval', drafts?.sent) },
    ...(Object.keys(JOURNAL_SOURCE_LABELS) as JournalSourceFilter[]).map((key) => ({
      value: key,
      label: label(JOURNAL_SOURCE_LABELS[key], counts?.[key]),
    })),
  ]
}

/** A side's first account and how many others: "Wema Bank ··6789 +1". */
export const sideText = (side: JournalRow['debit']): string =>
  side.more > 0 ? `${side.name} +${n(side.more)}` : side.name

/** The source under the description says nothing new when the description already names it. */
export const sourceRepeats = (row: Pick<JournalRow, 'description' | 'source'>): boolean =>
  row.description.toLowerCase().includes(row.source.label.toLowerCase())

/** "JE-0214 · 12 Dec 2026". */
export const entryTitle = (row: Pick<JournalRow, 'number' | 'entryDate'>): string =>
  `${row.number} · ${dueDateText(row.entryDate)}`

/** Foreign lines' own money under the naira: "£12,600.00". */
export const foreignText = (foreign: JournalRow['foreign']): string[] =>
  foreign.map((f) => moneyText(f.amount, f.currency))

/** The header's source line: "From receipt RCT-0031", "From opening balances". */
/** Names that keep their capital at the start of a source ("From Paystack settlement · …"). */
const NAMES = ['Paystack']

export function fromSourceText(label: string): string {
  const first = label.slice(0, 1)
  // A reference ("RCT-…") or a name keeps its capitals; a sentence's first word doesn't.
  const named = NAMES.some((n) => label === n || label.startsWith(`${n} `))
  const lower = !named && /^[A-Z][a-z]/.test(label) ? first.toLowerCase() + label.slice(1) : label
  return `From ${lower}`
}

/** The source's link words, by where it opens. */
export const SOURCE_ACTIONS: Readonly<Record<SourceTarget['kind'], string>> = {
  receipt: 'Open receipt',
  subscription: 'Open subscription',
  purchase_order: 'Open purchase order',
  opening_balances: 'Open opening balances',
  vendor_bill: 'Open bill',
}

/** An instant as Lagos reads it: "12 Dec 2026, 10:41". */
export const postedAtText = (iso: string): string => formatDateTimeYear(iso)

/** "£12,600.00 at ₦1,960.00 · CBN · 13 Dec 2026"; an adjustment line has no currency amount. */
export function fxText(currency: Currency, currencyAmount: string, fx: LedgerFx): string {
  const rate = `${moneyText(fx.rate, 'NGN')} · ${FX_RATE_SOURCE_LABELS[fx.source]} · ${dueDateText(fx.date)}`
  if (/^-?0+(\.0+)?$/.test(currencyAmount)) return `${NO_CURRENCY_AMOUNT} · ${rate}`
  return `${moneyText(currencyAmount.replace(/^-/, ''), currency)} at ${rate}`
}

/** "Lines 1–100 of 10,214". */
export function linesRangeText(page: number, pageSize: number, total: number): string {
  const from = (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)
  return `Lines ${n(from)}–${n(to)} of ${n(total)}`
}
