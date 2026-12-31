import {
  collectionAccountLabel,
  journalRef,
  type SettlementCheck,
  type SettlementList,
  type SettlementRow,
  settlementCheckWords,
  type settlementsInput,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { paystackCompany } from '../connections'

// The Paystack settlements panel (Finance slice 13 plan §7; Finance view): one company's
// settlements, newest first (paystack_settlements_list_idx; *Flagged* on the partial index), 25 a
// page, each with the bank it reached, its journal entry and its note. A company outside the
// member's scope, or a project-limited member, is NOT_FOUND. Two queries a page whatever its size.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

type Row = {
  id: string
  settled_on: string
  effective_amount: string
  currency: string
  payments: number
  expected: string
  difference: string
  deductions: string | null
  check: SettlementCheck
  unknown_references: string[]
  bank_account_id: string
  bank_name: string
  account_name: string
  account_number: string | null
  entry_id: string | null
  entry_number: number | null
  explained_note: string | null
  explained_by: string | null
  explained_at: string | null
}

const SELECT = sql`
  s.id, s.settled_on::text as settled_on, s.effective_amount::text as effective_amount,
  s.currency, s.payments, s.expected::text as expected, s.difference::text as difference,
  s.deductions::text as deductions, s."check"::text as "check", s.unknown_references,
  s.bank_account_id, a.bank_name, a.account_name, a.account_number, l.entry_id,
  j.number as entry_number, s.explained_note, u.name as explained_by,
  s.explained_at::text as explained_at`

const JOINS = sql`
  from paystack_settlements s
  join collection_accounts a on a.organization_id = s.organization_id and a.id = s.bank_account_id
  left join posting_links l on l.organization_id = s.organization_id
    and l.source_type = 'paystack_settlement' and l.source_id = s.id and l.event = 'settled'
  left join journal_entries j on j.organization_id = l.organization_id and j.id = l.entry_id
  left join users u on u.id = s.explained_by_user_id`

export function toSettlementRow(r: Row): SettlementRow {
  return {
    id: r.id,
    settledOn: r.settled_on,
    paid: r.effective_amount,
    currency: r.currency,
    payments: r.payments,
    expected: r.expected,
    difference: r.difference,
    deductions: r.deductions,
    check: r.check,
    checkWords: settlementCheckWords({
      check: r.check,
      difference: r.difference,
      currency: r.currency,
      deductions: r.deductions,
      unknownCount: r.unknown_references.length,
    }),
    unknownReferences: r.unknown_references,
    bankAccount: {
      id: r.bank_account_id,
      label: collectionAccountLabel({
        kind: 'bank',
        bankName: r.bank_name,
        accountName: r.account_name,
        accountNumber: r.account_number,
      }),
    },
    entry:
      r.entry_id && r.entry_number !== null
        ? { id: r.entry_id, number: journalRef(r.entry_number) }
        : null,
    explained:
      r.explained_note && r.explained_at
        ? {
            note: r.explained_note,
            by: r.explained_by ?? 'Someone',
            at: new Date(r.explained_at).toISOString(),
          }
        : null,
  }
}

/** One settlement of the company, or null (the caller has checked the company's scope). */
export async function settlementRowOf(
  db: DbOrTx,
  organizationId: string,
  entityId: string,
  id: string,
): Promise<SettlementRow | null> {
  const r = await db.execute<Row>(sql`select ${SELECT} ${JOINS}
    where s.organization_id = ${organizationId} and s.entity_id = ${entityId} and s.id = ${id}`)
  const row = r.rows[0]
  return row ? toSettlementRow(row) : null
}

export async function listSettlements(
  ctx: Ctx,
  input: z.output<typeof settlementsInput>,
): Promise<SettlementList> {
  const company = await paystackCompany(ctx.db, ctx, input.entityId, { write: false })
  // *Flagged* is what still needs a look: not explained yet, as the card counts them.
  const flagged: SQL = input.flagged
    ? sql`and s."check" <> 'agrees' and s.explained_at is null`
    : sql``
  const where = sql`where s.organization_id = ${ctx.organizationId}
    and s.entity_id = ${company.id} ${flagged}`
  const { limit, offset } = pageOffset(input)
  const count = await ctx.db.execute<{ total: number }>(
    sql`select count(*)::int as total from paystack_settlements s ${where}`,
  )
  const result = await ctx.db.execute<Row>(sql`select ${SELECT} ${JOINS} ${where}
    order by s.settled_on desc, s.id desc
    limit ${limit} offset ${offset}`)
  return toPage(result.rows.map(toSettlementRow), input, count.rows[0]?.total ?? 0)
}

/** A settlement in a company the member reaches, for Mark explained; NOT_FOUND otherwise. */
export async function settlementCompany(
  db: DbOrTx,
  ctx: Ctx,
  id: string,
): Promise<{ entityId: string }> {
  const r = await db.execute<{ entity_id: string }>(sql`select entity_id from paystack_settlements
    where organization_id = ${ctx.organizationId} and id = ${id}`)
  const entityId = r.rows[0]?.entity_id
  if (!entityId) throw notFound()
  await paystackCompany(db, ctx, entityId, { write: true })
  return { entityId }
}
