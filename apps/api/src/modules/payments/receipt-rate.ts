import {
  Decimal,
  type FxRateSource,
  type RateRef,
  type ReceiptRate,
  rateDifferencePercent,
  type receiptRateInput,
} from '@vento/shared'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { holdCitedRate, offeredRate, toRateRef } from '@/modules/ledger/seam'
import { type MoneySubscription, subscriptionInScope } from './receipt-access'

// Record receipt and the organization's FX rates (Finance slice 7 plan §5 "Record receipt",
// decision 0077): the sheet pre-fills the CBN rate offered for the received-on day, and the
// server writes the same comparison to the receipt's audit event, worked out from the list, never
// from the request. Nothing is refused for differing (spec Q9). Rates live in Accounting
// (`finance.ledger`): without it, Record receipt works as before and nothing here is read.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const CBN_ONLY: readonly FxRateSource[] = ['cbn_official']

/** The CBN rate offered for `on` in the sale's currency, or null (naira, none, no Accounting). */
export async function cbnRateFor(
  db: DbOrTx,
  ctx: Ctx,
  s: Pick<MoneySubscription, 'currency'>,
  on: string,
  options: { lock?: 'share' } = {},
) {
  if (s.currency === 'NGN' || !ctx.features.has('finance.ledger')) return null
  return offeredRate(db, ctx.organizationId, s.currency, on, { ...options, sources: CBN_ONLY })
}

/** `receipts.rate` (finance.create): the sale in scope (NOT_FOUND otherwise), then its CBN rate. */
export async function receiptRate(
  ctx: Ctx,
  input: z.output<typeof receiptRateInput>,
): Promise<ReceiptRate> {
  const s = await subscriptionInScope(ctx.db, ctx, input.subscriptionId)
  const cbn = await cbnRateFor(ctx.db, ctx, s, input.on)
  return { cbn: cbn ? toRateRef(cbn, input.on) : null }
}

/** The draft's pre-fill for today. */
export async function cbnRateRef(
  ctx: Ctx,
  s: Pick<MoneySubscription, 'currency'>,
  today: string,
): Promise<RateRef | null> {
  const cbn = await cbnRateFor(ctx.db, ctx, s, today)
  return cbn ? toRateRef(cbn, today) : null
}

/**
 * Inside the receipt's transaction: holds FOR SHARE the listed rates this receipt cites (its own
 * currency, date and source) and the CBN rate offered for its day, so a correction waits for the
 * receipt and then finds it used. Returns the audit metadata comparing the typed rate with CBN's:
 * `{ cbnRate, cbnDate, edited, offPercent }`, or nothing without a CBN rate in the window.
 */
export async function cbnComparison(
  tx: DbOrTx,
  ctx: Ctx,
  s: Pick<MoneySubscription, 'currency'>,
  receipt: {
    receivedOn: string
    fx?: { rate: string; source: FxRateSource; date: string } | null
  },
): Promise<Record<string, unknown>> {
  const fx = receipt.fx
  if (!fx || s.currency === 'NGN') return {}
  // Held even with Accounting off: the list outlives the feature being switched off.
  await holdCitedRate(tx, ctx.organizationId, { currency: s.currency, ...fx })
  if (!ctx.features.has('finance.ledger')) return {}
  const cbn = await cbnRateFor(tx, ctx, s, receipt.receivedOn, { lock: 'share' })
  if (!cbn) return {}
  return {
    cbnRate: cbn.rate,
    cbnDate: cbn.date,
    edited: !new Decimal(fx.rate).eq(cbn.rate),
    offPercent: rateDifferencePercent(fx.rate, cbn.rate),
  }
}
