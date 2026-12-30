import {
  type accountLedgerExportInput,
  type BooksStatus,
  CSV_BOM,
  csvCell,
  Decimal,
  EXPORT_BOOKED_RATES,
  LEDGER_EXPORT_MAX_LINES,
  tooManyLinesToExportMessage,
  type trialBalanceExportInput,
} from '@vento/shared'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { consistentRead } from '@/db/consistent-read'
import { badRequest } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { companyInScopeForRead } from '../openings/round'
import {
  closingOf,
  ledgerRows,
  ledgerSummary,
  openingOf,
  rowSources,
  toAccountLines,
} from './account-ledger'
import { assertPeriod } from './journals'
import { type DayTotals, signedText } from './running'
import { booksStatus } from './status'
import { readTrialBalance } from './trial-balance'

// CSV exports of the account ledger and the trial balance (Finance slice 4 owner Q2): plain
// numbers ("29750000.00", no ₦, never a leading apostrophe), a header block naming the company,
// the period and the books' state, and the account ledger's running balance. Up to 50,000 lines,
// with the count in the refusal. Each export is audited with what was exported and how many
// rows, never the amounts.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

/** A number cell, unquoted: digits only, so a spreadsheet can't read it as a formula. */
export type Cell = string | null | { num: string }
export const num = (v: string): Cell => ({ num: v })
const PLAIN_NUMBER = /^-?\d+\.\d{2}$/

function csvRow(cells: readonly Cell[]): string {
  return cells
    .map((c) => {
      if (c !== null && typeof c === 'object') {
        if (!PLAIN_NUMBER.test(c.num)) throw new Error('ledger: a CSV number that is not a number')
        return c.num
      }
      return csvCell(c)
    })
    .join(',')
}

export const toCsvFile = (rows: readonly (readonly Cell[])[], name: string) =>
  new File([`${CSV_BOM}${rows.map(csvRow).join('\r\n')}\r\n`], name, {
    type: 'text/csv;charset=utf-8',
  })

const BOOKS_WORDS: Record<BooksStatus['state'], string> = {
  not_started: "Books haven't started",
  sent: 'Opening balances waiting for approval',
  posting: 'Still posting records since the books started',
  stopped: 'Posting stopped',
  ready: 'Up to date',
}

const lockedText = (b: BooksStatus) =>
  b.lockedThrough ? `Locked through ${b.lockedThrough}` : 'Not locked'

/** The days of the period in runs of about 5,000 lines (a bigger day is a run of its own). */
function chunks(days: readonly DayTotals[], size = 5_000): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = []
  let n = 0
  let start: string | null = null
  let end = ''
  for (const d of days) {
    start ??= d.day
    end = d.day
    n += d.n
    if (n >= size) {
      out.push({ from: start, to: end })
      start = null
      n = 0
    }
  }
  if (start) out.push({ from: start, to: end })
  return out
}

/**
 * The account's lines in ledger order with their running balances. BAD_REQUEST `too_many_lines`
 * over 50,000, `period_order`; NOT_FOUND as the account ledger.
 */
export async function exportAccountLedger(
  ctx: Ctx,
  input: z.output<typeof accountLedgerExportInput>,
): Promise<File> {
  assertPeriod(input.from, input.to)
  const read = await consistentRead(ctx.db, async (tx) => {
    const company = await companyInScopeForRead(tx, ctx, input.entityId)
    const s = await ledgerSummary(tx, ctx, company, input)
    if (s.total > LEDGER_EXPORT_MAX_LINES) {
      throw badRequest(
        'too_many_lines',
        tooManyLinesToExportMessage(s.total.toLocaleString('en-NG')),
      )
    }
    const books = await booksStatus(tx, ctx.organizationId, company)
    const currency = s.account.currency
    const lines: Cell[][] = []
    // The own lines ahead of each chunk; the year roll is added per row (decision 0072).
    let before = s.ownBefore
    for (const run of chunks(s.days)) {
      const rows = await ledgerRows(tx, s.where, {
        fromDay: run.from,
        toDay: run.to,
        skip: 0,
        limit: null,
      })
      const sources = await rowSources(tx, ctx.organizationId, rows)
      const out = toAccountLines(rows, sources, before, currency, s.roll)
      for (const l of out) {
        lines.push([
          l.entryDate,
          l.number,
          l.description,
          l.source.label,
          num(l.debit),
          num(l.credit),
          l.currency,
          num(l.currencyAmount),
          l.fx?.rate ?? null,
          l.fx?.source ?? null,
          l.fx?.date ?? null,
          l.sale?.ref ?? null,
          l.sale?.buyer ?? null,
          l.project?.name ?? null,
          l.memo,
          num(l.balance.ngn),
          ...(l.balance.currency ? [num(l.balance.currency.amount)] : []),
        ])
      }
      for (const r of rows) {
        before = {
          net: before.net.plus(r.debit).minus(r.credit),
          currency: before.currency.plus(r.currency_amount),
        }
      }
    }
    const opening = openingOf(s, input.from)
    const closing = closingOf(s, input.to)
    const head: Cell[][] = [
      ['Company', company.name],
      ['Account', `${s.account.code} ${s.account.name}`],
      ['From', input.from],
      ['To', input.to],
      ['Books', BOOKS_WORDS[books.state]],
      ['Period', lockedText(books)],
      ['Amounts', currency ? `Naira ${EXPORT_BOOKED_RATES}; ${currency} beside` : 'Naira'],
      ['Opening balance', num(signedText(opening.net))],
      ['Closing balance', num(signedText(closing.net))],
      [],
      [
        'Date',
        'Entry',
        'Description',
        'Source',
        'Debit',
        'Credit',
        'Currency',
        'Currency amount',
        'Rate',
        'Rate source',
        'Rate date',
        'Sale',
        'Buyer',
        'Project',
        'Memo',
        'Balance',
        ...(currency ? [`Balance (${currency})`] : []),
      ],
    ]
    return { company, code: s.account.code, rows: [...head, ...lines], count: lines.length }
  })
  await recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'finance.account_ledger.exported',
    actor: actorOf(ctx),
    target: { type: 'entity', id: read.company.id, label: read.company.name },
    metadata: { count: read.count, account: read.code, from: input.from, to: input.to },
  })
  return toCsvFile(read.rows, `account-ledger-${read.code}-${input.from}-to-${input.to}.csv`)
}

/** The trial balance's rows (accounts with a balance, or all) and its totals. */
export async function exportTrialBalance(
  ctx: Ctx,
  input: z.output<typeof trialBalanceExportInput>,
): Promise<File> {
  const tb = await consistentRead(ctx.db, (tx) => readTrialBalance(tx, ctx, input))
  const dr = (v: string) => num(new Decimal(v).gt(0) ? v : '0.00')
  const cr = (v: string) => num(new Decimal(v).lt(0) ? new Decimal(v).negated().toFixed(2) : '0.00')
  const rows: Cell[][] = [
    ['Company', tb.company.name],
    ['As at', tb.asAt],
    ['From', tb.from],
    ['Financial year from', tb.yearStart],
    ['Books', BOOKS_WORDS[tb.books.state]],
    ['Period', lockedText(tb.books)],
    ['Amounts', `Naira; foreign accounts ${EXPORT_BOOKED_RATES}`],
    [],
    [
      'Code',
      'Account',
      'Class',
      'Opening Dr',
      'Opening Cr',
      'Debits',
      'Credits',
      'Closing Dr',
      'Closing Cr',
      'Currency',
      'Currency closing',
      'Earlier years in opening',
    ],
    ...tb.rows.map((r) => [
      r.account.code,
      r.account.name,
      r.account.class,
      dr(r.opening),
      cr(r.opening),
      num(r.debits),
      num(r.credits),
      dr(r.closing),
      cr(r.closing),
      r.currencyClosing?.code ?? null,
      r.currencyClosing ? num(r.currencyClosing.amount) : null,
      r.earlierYears === null ? null : num(r.earlierYears),
    ]),
    [
      'Total',
      null,
      null,
      num(tb.totals.openingDr),
      num(tb.totals.openingCr),
      num(tb.totals.debits),
      num(tb.totals.credits),
      num(tb.totals.closingDr),
      num(tb.totals.closingCr),
      null,
      null,
      null,
    ],
  ]
  await recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'finance.trial_balance.exported',
    actor: actorOf(ctx),
    target: { type: 'entity', id: tb.company.id, label: tb.company.name },
    metadata: {
      count: tb.rows.length,
      asAt: tb.asAt,
      from: tb.from,
      period: input.period,
      show: input.show,
    },
  })
  return toCsvFile(rows, `trial-balance-${input.asAt}.csv`)
}
