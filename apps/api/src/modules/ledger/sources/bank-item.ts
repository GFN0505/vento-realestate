import {
  type BankItemKind,
  bankItemDescription,
  collectionAccountLabel,
  type FxRateSource,
  type PostingRole,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type Books, movedWords } from '../books'
import { type DraftLine, LedgerBuildError, line, ngnLine, present, type Side } from '../lines'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// Record bank item on a bank statement line (Finance slice 14 plan §2 rule 10, decision 0095):
// what the bank took or paid, the line's own amount, posted once, never a coded rate.
//   - Interest received (money in): Dr the bank's own ledger account / Cr interest income (4300).
//   - Bank charges (money out: charges, SMS alerts, the transfer levy and the VAT on them):
//     Dr bank charges (6400) / Cr the bank.
//   - WHT the bank deducted (money out): Dr WHT receivable (1310) / Cr the bank.
// Dated the line's `posted_on`, which the service set to the first open day on or after the
// bank's day (owner §13 Q2); the service refuses a line on or before the books' start, so this
// never builds `covered`. On a foreign account the bank's line is in its currency at the stored
// rate (so the statement's balance check compares like with like) and the other side is the
// naira it converts to, rounded once half up.

type Row = {
  line_on: string
  posted_on: string | null
  direction: 'credit' | 'debit'
  amount: string
  currency: string
  collection_account_id: string
  bank_item_kind: BankItemKind | null
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  bank_name: string
  account_name: string
  account_number: string | null
}

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<Row> {
  const result = await tx.execute<Row>(sql`
    select l.line_on::text as line_on, l.posted_on::text as posted_on,
      l.direction::text as direction, l.amount::text as amount, l.currency,
      l.collection_account_id, l.bank_item_kind::text as bank_item_kind, l.fx_rate::text as fx_rate,
      l.fx_rate_source::text as fx_rate_source, l.fx_rate_date::text as fx_rate_date,
      a.bank_name, a.account_name, a.account_number
    from bank_statement_lines l
    join collection_accounts a on a.organization_id = l.organization_id
      and a.id = l.collection_account_id
    where l.organization_id = ${organizationId} and l.id = ${id}
  `)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: no such bank statement line')
  return r
}

/** The account the other side posts to, and the side the bank takes, per template. */
const TEMPLATE: Readonly<Record<BankItemKind, { role: PostingRole; bank: Side }>> = {
  interest_received: { role: 'interest_income', bank: 'debit' },
  bank_charges: { role: 'bank_charges', bank: 'credit' },
  wht_deducted: { role: 'wht_receivable', bank: 'credit' },
}

/** Pure: the two lines of a bank item. */
export function bankItemLines(r: {
  kind: BankItemKind
  amount: string
  currency: string
  bankAccountId: string
  fx: { rate: string; source: FxRateSource; date: string } | null
}): DraftLine[] {
  const t = TEMPLATE[r.kind]
  const dims = { collectionAccountId: r.bankAccountId }
  const bank = line({ bank: r.bankAccountId }, t.bank, r.currency, r.amount, r.fx, dims)
  if (!bank) throw new LedgerBuildError('A bank item needs an amount above zero')
  // The bank dimension sits on the bank's line only (its FK names the account's currency).
  const other = ngnLine({ role: t.role }, t.bank === 'debit' ? 'credit' : 'debit', bank.ngn, {})
  return present(t.bank === 'debit' ? [bank, other] : [other, bank])
}

async function build(
  tx: DbOrTx,
  organizationId: string,
  key: LedgerKey,
  books: Books,
): Promise<Built> {
  if (key.event !== 'recorded') throw new Error(`ledger: a bank item doesn't post ${key.event}`)
  const r = await facts(tx, organizationId, key.id)
  // The service writes the template and its day with the match, in the same transaction.
  if (!r.bank_item_kind || !r.posted_on) {
    throw new Error('ledger: a bank item posts only once it is recorded')
  }
  const fx =
    r.fx_rate && r.fx_rate_source && r.fx_rate_date
      ? { rate: r.fx_rate, source: r.fx_rate_source, date: r.fx_rate_date }
      : null
  const account = collectionAccountLabel({
    kind: 'bank',
    bankName: r.bank_name,
    accountName: r.account_name,
    accountNumber: r.account_number,
  })
  const head = bankItemDescription(r.bank_item_kind, account, r.line_on)
  const moved = movedWords(books, r.line_on, r.posted_on)
  const description = moved ? `${head} · ${moved}` : head
  return {
    kind: 'entry',
    event: 'recorded',
    entryDate: r.posted_on,
    description: description.length <= 200 ? description : `${description.slice(0, 199)}…`,
    ...fresh,
    lines: bankItemLines({
      kind: r.bank_item_kind,
      amount: r.amount,
      currency: r.currency,
      bankAccountId: r.collection_account_id,
      fx,
    }),
  }
}

export const bankItemSource: LedgerSourceDef = { table: 'bank_statement_lines', build }
