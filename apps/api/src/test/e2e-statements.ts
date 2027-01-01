import { sql } from 'drizzle-orm'
import type { Db } from '@/db/client'

/*
 * Finance slice 14's e2e world (plan §9 "e2e"), on the `paystack` fixture, for
 * `paystack-state <orgId> …` (e2e-paystack.ts). It never depends on the day it runs: Victoria
 * Gardens' books start at last month's end (slice 13's `started`), every receipt is dated the
 * Lagos day the world is made, and the world prints that day, the Wema ··6789 balance in the
 * books and what each sale has next due, so the spec writes the statement file for that day
 * (apps/web/e2e/support/e2e-statements.ts).
 *  - `statements <matching|bare>`: books started; `matching` also records, as Aisha through the
 *    real service and into Wema ··6789, Emeka Obi's ₦500,000.00 (reference FT-EME-01) and two of
 *    Halima Sani's ₦250,000.00 (FT-HAL-01, FT-HAL-02): money already in the books that the
 *    statement's lines link to. Prints `{ today, startOn, opening, wema, victoria, sales,
 *    receipts }`, where `opening` is Wema's balance in the books before those receipts.
 *  - `statement-receipt <unit> <naira> <reference>`: a receipt into Wema ··6789 on the unit's
 *    open sale, dated today, recorded "elsewhere" (as if typed on the receipt screen) for
 *    **Check again**.
 */

type Person = { id: string; name: string; email: string }

async function aishaOf(db: Db, organizationId: string) {
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const { createStorage } = await import('@/storage')
  const { env } = await import('@/env')
  const r = await db.execute<Person>(sql`
    select u.id, u.name, u.email from members m
    join users u on u.id = m.user_id
    join roles ro on ro.id = m.role_id
    where m.organization_id = ${organizationId} and ro.key = 'finance'
    order by m.created_at limit 1`)
  const aisha = r.rows[0]
  if (!aisha) throw new Error('No Finance member')
  return seedContextOf(db, { organizationId, grace: aisha, storage: createStorage(env) })
}

async function wemaOf(db: Db, organizationId: string) {
  const r = await db.execute<{ id: string; entity_id: string }>(sql`
    select a.id, a.entity_id from collection_accounts a
    join entities e on e.organization_id = a.organization_id and e.id = a.entity_id
    where a.organization_id = ${organizationId} and e.name = 'Victoria Gardens Dev. Ltd'
      and a.account_number = '0123456789'`)
  const wema = r.rows[0]
  if (!wema) throw new Error('No Wema ··6789 at Victoria Gardens')
  return wema
}

/** Wema's balance in the books on `day` (debit less credit on its ledger account). */
async function booksBalance(db: Db, organizationId: string, wema: string, day: string) {
  const r = await db.execute<{ b: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::numeric(14, 2)::text as b
    from journal_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${organizationId} and a.collection_account_id = ${wema}
      and l.entry_date <= ${day}`)
  return r.rows[0]?.b ?? '0.00'
}

/** Victoria's open sales by buyer: the SUB number and what's next due (plan §13 Q3). */
async function salesOf(db: Db, organizationId: string, entityId: string, today: string) {
  const { subscriptionRef } = await import('@vento/shared')
  const { schedulesOf } = await import('@/modules/payments/money-read')
  const { allocatable } = await import('@/modules/payments/receipt-parts')
  const { dueOn } = await import('@/modules/finance/statements/due')
  const r = await db.execute<{ id: string; number: number; name: string; unit: string }>(sql`
    select s.id, s.number, c.name, u.number as unit from subscriptions s
    join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
    join units u on u.organization_id = s.organization_id and u.id = s.unit_id
    where s.organization_id = ${organizationId} and s.entity_id = ${entityId}
      and s.status in ('offered', 'active') and s.currency = 'NGN'
    order by s.number`)
  const schedules = await schedulesOf(
    db,
    organizationId,
    r.rows.map((s) => s.id),
    today,
  )
  return Object.fromEntries(
    r.rows.map((s) => {
      const next = dueOn(allocatable(schedules.get(s.id) ?? []), today).next
      return [
        s.name,
        { id: s.id, sub: subscriptionRef(s.number), unit: s.unit, nextDue: next?.amount ?? null },
      ]
    }),
  )
}

async function receipt(db: Db, organizationId: string, unit: string, naira: string, ref: string) {
  const { lagosTodayIso } = await import('@vento/shared')
  const { record } = await import('@/db/seed-receipts')
  const aisha = await aishaOf(db, organizationId)
  const digits = naira.replace(/,/g, '')
  const amount = digits.includes('.') ? digits : `${digits}.00`
  await record(aisha, {
    buyer: '',
    unit,
    amount,
    currency: 'NGN',
    method: 'bank_transfer',
    account: '0123456789',
    reference: ref,
    receivedOn: lagosTodayIso(),
  })
  const r = await db.execute<{ number: number }>(sql`
    select number from receipts where organization_id = ${organizationId}
      and bank_reference = ${ref} order by created_at desc limit 1`)
  const number = r.rows[0]?.number
  if (!number) throw new Error(`No receipt ${ref}`)
  const { receiptRef } = await import('@vento/shared')
  return { number: receiptRef(number), amount, reference: ref }
}

async function statements(db: Db, organizationId: string, kind: string | undefined) {
  if (kind !== 'matching' && kind !== 'bare') throw new Error('Use: statements <matching|bare>')
  const { lagosTodayIso } = await import('@vento/shared')
  const { paystackSettlements } = await import('./e2e-paystack-settlements')
  const { startOn } = (await paystackSettlements(db, organizationId, ['started'])) as {
    startOn: string
  }
  const today = lagosTodayIso()
  const wema = await wemaOf(db, organizationId)
  const opening = await booksBalance(db, organizationId, wema.id, today)
  const receipts =
    kind === 'matching'
      ? {
          emeka: await receipt(db, organizationId, 'A-02', '500,000', 'FT-EME-01'),
          halima1: await receipt(db, organizationId, 'A-05', '250,000', 'FT-HAL-01'),
          halima2: await receipt(db, organizationId, 'A-05', '250,000', 'FT-HAL-02'),
        }
      : {}
  return {
    today,
    startOn,
    opening,
    wema: wema.id,
    victoria: wema.entity_id,
    sales: await salesOf(db, organizationId, wema.entity_id, today),
    receipts,
  }
}

export function statementsState(
  db: Db,
  organizationId: string,
  [state, a, b, c]: (string | undefined)[],
): Promise<unknown> | null {
  if (state === 'statements') return statements(db, organizationId, a)
  if (state === 'statement-receipt') {
    if (!a || !b || !c) throw new Error('Use: statement-receipt <unit> <naira> <reference>')
    return receipt(db, organizationId, a, b, c)
  }
  return null
}
