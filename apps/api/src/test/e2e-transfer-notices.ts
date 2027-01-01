import { addDays, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Db } from '@/db/client'

/*
 * Three ways to get paid B4's e2e world, on the `paystack` fixture, for
 * `paystack-state <orgId> notices`: two buyers on Victoria Gardens have told us "I've sent it"
 * through the payment page's own service (the sale's link, the bank details shown, then the
 * notice), so it never depends on the day it runs:
 *  - the first buyer's ₦500,000.00, sent yesterday with the reference FT-E2E-01, told us 5 days
 *    ago (waiting over 3 days: amber);
 *  - the second buyer's ₦750,000.00, sent today, no reference.
 * Prints `{ today, stale, fresh }`, each `{ id, buyer, sale, amount, sentOn }`.
 */

type Sale = { id: string; number: number; name: string }

async function victoriaSales(db: Db, organizationId: string): Promise<Sale[]> {
  const r = await db.execute<Sale>(sql`
    select s.id, s.number, c.name from subscriptions s
    join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
    join entities e on e.organization_id = s.organization_id and e.id = s.entity_id
    where s.organization_id = ${organizationId} and e.name = 'Victoria Gardens Dev. Ltd'
      and s.status in ('offered', 'active') and s.currency = 'NGN'
    order by s.number limit 2`)
  if (r.rows.length < 2) throw new Error('Victoria Gardens needs two open naira sales')
  return r.rows
}

async function tell(
  db: Db,
  organizationId: string,
  sale: Sale,
  amount: string,
  sentOn: string,
  reference: string | null,
) {
  const { linkFactsBySales, payLinkOf } = await import('@/modules/finance/paystack/money/pay-links')
  const { shownBankAccounts } = await import('@/modules/payments/payment-instructions')
  const { keepShownAccounts } = await import('@/modules/payments/shown-accounts')
  const { tellTransferSent } = await import('@/modules/payments/transfer-notices/tell')
  const { subscriptionRef } = await import('@vento/shared')
  if (!(await payLinkOf(db, organizationId, sale.id))) throw new Error('no pay link')
  const [f] = await linkFactsBySales(db, organizationId, [sale.id])
  if (!f?.linkId) throw new Error('no link facts')
  const link = { ...f, linkId: f.linkId }
  const banks = await shownBankAccounts(db, organizationId, f)
  const shown = await keepShownAccounts(db, link, f.currency, banks)
  if (!shown) throw new Error('Victoria Gardens shows no bank account on letters')
  const told = await tellTransferSent(
    db,
    link,
    { shownAccountsId: shown.id, shownChanged: false, sentFrom: null },
    { amount, sentOn, bankReference: reference },
    lagosTodayIso(),
  )
  if (told.kind === 'too_many' || told.kind === 'too_often') throw new Error('too many notices')
  return { id: told.noticeId, buyer: sale.name, sale: subscriptionRef(sale.number), amount, sentOn }
}

export async function transferNoticesState(db: Db, organizationId: string) {
  const today = lagosTodayIso()
  const [first, second] = await victoriaSales(db, organizationId)
  if (!first || !second) throw new Error('two sales')
  const stale = await tell(db, organizationId, first, '500000.00', addDays(today, -1), 'FT-E2E-01')
  const fresh = await tell(db, organizationId, second, '750000.00', today, null)
  // What the buyer said never changes (0138's trigger): the age is set past it, as the API's own
  // tests do, so the list draws it amber whatever day the spec runs.
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`update transfer_notices set created_at = now() - interval '5 days'
      where organization_id = ${organizationId} and id = ${stale.id}`)
  })
  return { today, stale, fresh }
}
