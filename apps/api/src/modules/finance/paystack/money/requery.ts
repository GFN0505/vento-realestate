import {
  lagosTodayIso,
  notConnectedMessage,
  noVirtualAccountMessage,
  PAID_ON_FUTURE_MESSAGE,
  PAYSTACK_UNAVAILABLE_MESSAGE,
  paidOnBeforeSaleMessage,
  type RequeryOutput,
  receiptRef,
  type requeryInput,
  requeryTooSoonMessage,
  subscriptionRef,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { paystackFor } from '@/integrations/paystack/client'
import { badRequest, conflict, providerUnavailable } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { subscriptionInScope } from '@/modules/payments/receipt-access'
import { type EventDeps, processDueEvents } from './events'
import { lineageKey } from './lineage'

// Check for a missed transfer (Finance slice 12 plan §2 rule 14; Finance create, 6 a minute per
// member). For a sale whose buyer has a virtual account on the company's live Paystack account:
// first the buyer's own stored events still waiting are settled (a webhook that arrived but wasn't
// processed yet); if they made receipts, Paystack isn't asked. Otherwise one conditional update
// (`requeried_at` null or older than 10 minutes) is the lock, the ask is audited (the buyer and
// the day, never the account number), and Paystack's Requery is called with nothing held. Whatever
// Paystack finds arrives as a webhook. Paystack down keeps `requeried_at`, so it isn't hammered.

export const REQUERY_EVERY_MINUTES = 10

/** "14:32" in Lagos. */
const lagosTime = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d)

type Live = { id: string; account_ref: string; mode: 'test' | 'live'; company: string }
type Va = {
  id: string
  account_number: string
  bank_slug: string
  paystack_customer_code: string | null
  buyer: string
}

export async function requery(
  ctx: ServiceContext,
  deps: Omit<EventDeps, 'db'>,
  input: z.output<typeof requeryInput>,
): Promise<RequeryOutput> {
  const sale = await subscriptionInScope(ctx.db, ctx, input.subscriptionId)
  if (input.paidOn > lagosTodayIso()) throw badRequest('date_in_future', PAID_ON_FUTURE_MESSAGE)
  if (input.paidOn < sale.subscribedOn) {
    throw badRequest(
      'date_before_sale',
      paidOnBeforeSaleMessage(subscriptionRef(sale.number), sale.subscribedOn),
    )
  }
  const live = (
    await ctx.db.execute<Live>(sql`select c.id, c.account_ref, c.mode::text as mode,
        e.name as company
      from entities e
      left join paystack_connections c on c.organization_id = e.organization_id
        and c.entity_id = e.id and c.status = 'live'
      where e.organization_id = ${ctx.organizationId} and e.id = ${sale.entityId}`)
  ).rows[0]
  if (!live?.id)
    throw conflict('not_connected', notConnectedMessage(live?.company ?? 'This company'))
  const va = (
    await ctx.db.execute<Va>(sql`select va.id, va.account_number, va.bank_slug,
        va.paystack_customer_code, k.name as buyer
      from virtual_accounts va
      join paystack_connections c on c.organization_id = va.organization_id
        and c.id = va.connection_id
      join contacts k on k.organization_id = va.organization_id and k.id = va.contact_id
      where va.organization_id = ${ctx.organizationId} and va.entity_id = ${sale.entityId}
        and va.contact_id = ${sale.contactId} and va.status = 'active'
        and c.account_ref = ${live.account_ref} and c.mode = ${live.mode}
      order by va.created_at desc limit 1`)
  ).rows[0]
  if (!va) {
    const buyer = await ctx.db.execute<{ name: string }>(sql`select name from contacts
      where organization_id = ${ctx.organizationId} and id = ${sale.contactId}`)
    throw conflict(
      'no_virtual_account',
      noVirtualAccountMessage(buyer.rows[0]?.name ?? 'This buyer', live.company),
    )
  }
  // The buyer's stored events first: a transfer that already reached us needs no requery.
  const run = await processDueEvents(
    { ...deps, db: ctx.db },
    {
      limit: 20,
      scope: {
        organizationId: ctx.organizationId,
        entityId: sale.entityId,
        buyer: { customerCode: va.paystack_customer_code, accountNumber: va.account_number },
      },
    },
  )
  if (run.receiptIds.length > 0) {
    const numbers = await ctx.db.execute<{ id: string; number: number }>(sql`select id, number
      from receipts where organization_id = ${ctx.organizationId}
        and id in (${sql.join(
          run.receiptIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
      order by number`)
    return {
      status: 'found',
      receipts: numbers.rows.map((r) => ({ id: r.id, number: receiptRef(r.number) })),
    }
  }
  await ctx.db.transaction(async (tx) => {
    const claimed = await tx.execute(sql`update virtual_accounts set requeried_at = now(),
        updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${va.id}
        and (requeried_at is null
          or requeried_at <= now() - make_interval(mins => ${REQUERY_EVERY_MINUTES}))`)
    if ((claimed.rowCount ?? 0) === 0) {
      const last = await tx.execute<{ at: Date | string }>(sql`select requeried_at + make_interval(
          mins => ${REQUERY_EVERY_MINUTES}) as at
        from virtual_accounts where organization_id = ${ctx.organizationId} and id = ${va.id}`)
      const at = new Date(last.rows[0]?.at ?? Date.now())
      throw conflict('requery_too_soon', requeryTooSoonMessage(lagosTime(at)), {
        retryAt: at.toISOString(),
      })
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.paystack.requeried',
      actor: actorOf(ctx),
      target: { type: 'subscription', id: sale.id, label: subscriptionRef(sale.number) },
      metadata: {
        entityId: sale.entityId,
        subscriptionId: sale.id,
        contactId: sale.contactId,
        paidOn: input.paidOn,
      },
    })
  })
  const key = await lineageKey(ctx.db, {
    organizationId: ctx.organizationId,
    entityId: sale.entityId,
    accountRef: live.account_ref,
    mode: live.mode,
  })
  if (!key?.secretKey) throw providerUnavailable(PAYSTACK_UNAVAILABLE_MESSAGE)
  const gateway = await paystackFor(
    ctx.db,
    { organizationId: ctx.organizationId, id: key.connectionId, secretKey: key.secretKey },
    { transport: deps.transport },
  )
  const answer = await gateway.requeryDedicatedAccount({
    accountNumber: va.account_number,
    providerSlug: va.bank_slug,
    date: input.paidOn,
  })
  if (!answer.ok) throw providerUnavailable(PAYSTACK_UNAVAILABLE_MESSAGE)
  return { status: 'asked' }
}
