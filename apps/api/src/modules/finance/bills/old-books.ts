import { Decimal, oldBooksOverMessage } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { conflict } from '@/lib/errors'

// Invoices from the old books (decision 0080, slice 3 Q5): the openings put suppliers' unpaid
// invoices on 2110 Accrued expenses as one company balance, usually with no contact on the line,
// so what an old-books line may clear is the company's 2110 balance over every contact. Approved
// lines have already debited 2110, so they are inside that balance; draft and waiting lines hold
// their amount on top (plan Q5: drafts hold what they bill), so two drafts can't both clear the
// same invoice. One transaction-scoped lock per company makes the hold and the check atomic.

/** Serializes old-books claims in one company. Taken after the bill and PO locks. */
async function lockOldBooks(tx: DbOrTx, organizationId: string, entityId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`bill-old-books:${organizationId}:${entityId}`}::text, 0))`,
  )
}

/**
 * The company's 2110 balance (credit less debit, every contact) less what draft and waiting
 * old-books lines hold, leaving `excludeBillId` out (the bill being written or approved).
 */
export async function oldBooksLeft(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  excludeBillId: string | null,
): Promise<Decimal> {
  const result = await tx.execute<{ balance: string; held: string }>(sql`
    select
      (select coalesce(sum(l.credit - l.debit), 0)
        from ledger_posting_roles r
        join journal_lines l on l.organization_id = r.organization_id
          and l.account_id = r.account_id
        where r.organization_id = ${organizationId} and r.role::text = 'accrued_expenses'
          and l.entity_id = ${entityId})::text as balance,
      (select coalesce(sum(bl.amount), 0)
        from vendor_bill_lines bl
        join vendor_bills b on b.organization_id = bl.organization_id and b.id = bl.bill_id
        where bl.organization_id = ${organizationId} and b.entity_id = ${entityId}
          and bl.kind::text = 'old_books' and b.status::text in ('draft', 'waiting')
          and (${excludeBillId}::uuid is null or b.id <> ${excludeBillId}::uuid))::text as held
  `)
  const r = result.rows[0]
  return new Decimal(r?.balance ?? '0').minus(r?.held ?? '0')
}

/**
 * What is left when old-books lines (in position order) ask for more than 2110 has left in the
 * company, else null. Takes the company's old-books lock first, so it holds until commit.
 */
export async function oldBooksShortfall(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  lines: readonly { amount: string }[],
  excludeBillId: string | null,
): Promise<string | null> {
  if (lines.length === 0) return null
  const wanted = lines.reduce((t, l) => t.plus(l.amount), new Decimal(0))
  await lockOldBooks(tx, organizationId, entityId)
  const left = Decimal.max(await oldBooksLeft(tx, organizationId, entityId, excludeBillId), 0)
  return wanted.gt(left) ? left.toFixed(2) : null
}

/** Refuses a draft's old-books lines above what is left (CONFLICT `old_books_over`, `left`). */
export async function assertOldBooksLeft(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  lines: readonly { position: number; amount: string }[],
  excludeBillId: string | null,
): Promise<void> {
  const left = await oldBooksShortfall(tx, organizationId, entityId, lines, excludeBillId)
  if (left === null) return
  throw conflict('old_books_over', oldBooksOverMessage(left), {
    position: lines[0]?.position,
    field: 'amount',
    left,
  })
}
