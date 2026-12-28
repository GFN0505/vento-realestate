import { addDays, type FxRateSource, monthEndOf, postRevaluationInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import { contextFor } from '@/test/factories'
import { finishCatchUp } from '../close/close.test-world'
import { postingWorld } from '../posting.test-world'
import { addRateRow } from './fx.test-world'
import { postRevaluation } from './post-run'
import { previewRevaluation } from './preview'

// Revaluation's test world (Finance slice 7 plan §9): the posting world (Victoria Gardens Dev.
// Ltd's books started a month before today, catch-up finished; Wema GBP and USD accounts; sales
// and refunds through the real services, dated today) with Tunde (Finance) as the actor. Runs are
// for this month's end (`ON`, on or after today), and "today" is injected as that day so it has
// come; the next month-end (`NEXT`) takes the later runs. Rates are written to the table, so they
// can be dated ahead of the real clock.

export const ON = monthEndOf(TODAY)
export const NEXT = monthEndOf(addDays(ON, 1))

export async function revaluationWorld(tx: DbOrTx) {
  const w = await postingWorld(tx)
  await finishCatchUp(tx, w.org.id, w.victoria.id)
  const account = async (q: ReturnType<typeof sql>) => {
    const { rows } = await tx.execute<{ id: string }>(q)
    if (!rows[0]) throw new Error('no account')
    return rows[0].id
  }
  const bankChild = (bank: string) =>
    account(sql`select id from ledger_accounts
      where organization_id = ${w.org.id} and collection_account_id = ${bank}`)
  const code = (c: string) =>
    account(sql`select id from ledger_accounts where organization_id = ${w.org.id} and code = ${c}`)
  const ctx: ServiceContext = await contextFor(tx, w.tunde.user, w.org)
  const rate = (
    rateValue: string,
    o: { currency?: 'GBP' | 'USD' | 'EUR'; date?: string; source?: FxRateSource } = {},
  ) =>
    addRateRow(tx, w.org, {
      currency: o.currency ?? 'GBP',
      date: o.date ?? ON,
      rate: rateValue,
      source: o.source ?? 'cbn_official',
    })
  type Pick = { currency: 'GBP' | 'USD' | 'EUR'; rateId: string }
  const preview = (
    o: { on?: string; today?: string; rates?: Pick[]; entityId?: string; as?: ServiceContext } = {},
  ) =>
    previewRevaluation(
      o.as ?? ctx,
      { entityId: o.entityId ?? w.victoria.id, on: o.on ?? ON, rates: o.rates ?? [] },
      o.today ?? o.on ?? ON,
    )
  /** Previews, then posts with the preview's digest (as the page does). */
  const revalue = async (
    o: { on?: string; today?: string; rates?: Pick[]; entityId?: string; as?: ServiceContext } = {},
  ) => {
    const seen = await preview(o)
    return postRevaluation(
      o.as ?? ctx,
      postRevaluationInput.parse({
        entityId: o.entityId ?? w.victoria.id,
        on: o.on ?? ON,
        rates: o.rates ?? [],
        digest: seen.digest,
      }),
      o.today ?? o.on ?? ON,
    )
  }
  return {
    ...w,
    ctx,
    accountId: code,
    rate,
    preview,
    revalue,
    gbpAccount: await bankChild(w.vgGbp),
    usdAccount: await bankChild(w.vgUsd),
    payable: await code('2220'),
    held: await code('2200'),
    unrealised: await code('7110'),
    realised: await code('7100'),
    equity: await code('3200'),
  }
}
export type RevaluationWorld = Awaited<ReturnType<typeof revaluationWorld>>

/** The account's naira (debit − credit) and currency amount in the company, as at `on`. */
export async function accountBalance(
  tx: DbOrTx,
  w: RevaluationWorld,
  accountId: string,
  o: { on?: string; subscriptionId?: string } = {},
) {
  const { rows } = await tx.execute<{ ngn: string; amount: string }>(sql`
    select coalesce(sum(debit - credit), 0)::numeric(16, 2)::text as ngn,
      coalesce(sum(currency_amount), 0)::numeric(16, 2)::text as amount
    from journal_lines
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
      and account_id = ${accountId} and entry_date <= ${o.on ?? NEXT}
      ${o.subscriptionId ? sql`and subscription_id = ${o.subscriptionId}` : sql``}`)
  return rows[0] ?? { ngn: '0.00', amount: '0.00' }
}

/** A run's stored inputs, in position order. */
export async function inputsOf(tx: DbOrTx, organizationId: string, runId: string) {
  const { rows } = await tx.execute<{
    account_id: string
    currency: string
    subscription_id: string | null
    contact_id: string | null
    project_id: string | null
    collection_account_id: string | null
    currency_balance: string
    carrying_ngn: string
    fx_rate: string
    fx_rate_source: string
    fx_rate_date: string
    new_ngn: string
    difference_ngn: string
  }>(sql`select account_id, currency::text as currency, subscription_id, contact_id, project_id,
      collection_account_id, currency_balance::text, carrying_ngn::text, fx_rate::text,
      fx_rate_source::text, fx_rate_date::text, new_ngn::text, difference_ngn::text
    from fx_revaluation_lines where organization_id = ${organizationId}
      and revaluation_id = ${runId} order by position`)
  return rows
}
