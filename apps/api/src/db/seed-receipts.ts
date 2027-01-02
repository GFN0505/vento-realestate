import {
  addDays,
  createCollectionAccountInput,
  lagosTodayIso,
  recordReceiptInput,
} from '@vento/shared'
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { createCollectionAccount } from '@/modules/payments/accounts.service'
import { closeShownWrite, openShownWrite } from '@/modules/payments/accounts-rows'
import { recordReceipt } from '@/modules/payments/receipts.service'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import { createSubscription } from '@/modules/sales/subscription-create'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import {
  collectionAccounts,
  entities,
  receipts,
  scheduleRows,
  subscriptions,
  units,
} from './schema'
import {
  ACCOUNT_SEEDS,
  PAYMENT_SALE_SEEDS,
  RECEIPT_SEEDS,
  type ReceiptSeed,
  TUNDE_SIXTH_DUE_DAYS_AGO,
} from './seed-receipts-data'
import { type Person, saleInputOf, seedContextOf, taken, unitAndBuyer } from './seed-subscriptions'

// The golden thread's money (payments plan §9), through the real services: the companies' bank
// accounts and the receipts (Aisha, Finance), Tunde Bakare's and Kelechi's sales (Grace):
// Adaeze's and Chidi's deposits activate their sales, Tunde Bakare is 61–90 days behind, and
// Kelechi's ₦6m in cash is held for AML review. Aisha records, so someone else is there for the
// demo: the owner approves a reversal (Finance or Owner by default) and Ngozi (Compliance edit)
// clears the cash. Receipts are never emailed. Run after seed-subscriptions.ts. Idempotent: an account, sale or receipt already there is left alone.

export type ReceiptsSeedInput = {
  organizationId: string
  aisha: Person
  grace: Person
  storage: Storage
  today?: string
  now?: Date
  /** Units whose receipts are left out (e2e records them itself, so they stay offered). */
  skipUnits?: readonly string[]
}

export type ReceiptsSeedResult = { accounts: number; sales: number; receipts: number }

async function entityId(db: DbOrTx, organizationId: string, name: string) {
  const [e] = await db
    .select({ id: entities.id })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.name, name)))
  if (!e) throw new Error(`Seed company missing: ${name}`)
  return e.id
}

async function seedAccounts(ctx: ServiceContext): Promise<number> {
  let made = 0
  for (const a of ACCOUNT_SEEDS) {
    const entity = await entityId(ctx.db, ctx.organizationId, a.company)
    const [there] = await ctx.db
      .select({ id: collectionAccounts.id })
      .from(collectionAccounts)
      .where(
        and(
          eq(collectionAccounts.organizationId, ctx.organizationId),
          eq(collectionAccounts.entityId, entity),
          eq(collectionAccounts.accountNumber, a.accountNumber),
          isNull(collectionAccounts.archivedAt),
        ),
      )
    if (there) continue
    // Added hidden through the service, then shown: the golden thread starts with the accounts
    // its owners already approved (B7 would send Aisha's Show on letters to Olumide).
    const { row } = await createCollectionAccount(
      ctx,
      createCollectionAccountInput.parse({
        entityId: entity,
        bankCode: a.bankCode,
        bankName: a.bankName,
        accountName: `${a.company} – Collections`,
        accountNumber: a.accountNumber,
        currency: a.currency,
        showOnLetters: false,
      }),
    )
    // 0141's guard lets only a transaction that names the account show it.
    await ctx.db.transaction(async (tx) => {
      await openShownWrite(tx, row.id)
      await tx
        .update(collectionAccounts)
        .set({ showOnLetters: true })
        .where(
          and(
            eq(collectionAccounts.organizationId, ctx.organizationId),
            eq(collectionAccounts.id, row.id),
          ),
        )
      await closeShownWrite(tx)
    })
    made++
  }
  return made
}

/** The open sale on a unit (offered, active or completed), by its number. */
export async function saleOn(db: DbOrTx, organizationId: string, unit: string) {
  const [s] = await db
    .select({
      id: subscriptions.id,
      entityId: subscriptions.entityId,
      fxRateDate: subscriptions.fxRateDate,
    })
    .from(subscriptions)
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .where(
      and(
        eq(subscriptions.organizationId, organizationId),
        eq(units.number, unit),
        ne(subscriptions.status, 'lapsed'),
        ne(subscriptions.status, 'cancelled'),
      ),
    )
  if (!s) throw new Error(`Seed sale missing on ${unit}`)
  return s
}

/**
 * Moves Tunde Bakare's new sale back in time so its sixth instalment fell due
 * TUNDE_SIXTH_DUE_DAYS_AGO days ago. Seed-only and local-only: no flow can back-date a sale, and
 * a price list can't start in the past, so the sale is created today and every date on it moves
 * by the same number of days (past the flow guards) before any money lands on it.
 */
async function backDate(db: DbOrTx, organizationId: string, subId: string, today: string) {
  const rows = await db
    .select({ dueOn: scheduleRows.dueOn, kind: scheduleRows.kind })
    .from(scheduleRows)
    .where(
      and(
        eq(scheduleRows.organizationId, organizationId),
        eq(scheduleRows.subscriptionId, subId),
        isNull(scheduleRows.voidedAt),
      ),
    )
    .orderBy(asc(scheduleRows.dueOn))
  const sixth = rows.filter((r) => r.kind === 'instalment')[5]
  if (!sixth) throw new Error('Tunde Bakare’s sale has fewer than six instalments')
  const target = addDays(today, -TUNDE_SIXTH_DUE_DAYS_AGO)
  await moveSaleBack(
    db,
    organizationId,
    subId,
    Math.round((Date.parse(sixth.dueOn) - Date.parse(target)) / 86_400_000),
  )
}

/**
 * Every date on a new sale, `days` earlier (seed-only, before any money lands on it). It bypasses
 * the guards, so it refuses itself anywhere but a local or CI database, whoever calls it.
 */
export async function moveSaleBack(
  db: DbOrTx,
  organizationId: string,
  subId: string,
  by: number,
  where: Parameters<typeof assertLocalOnly>[0] = { ...env, CI: process.env.CI },
): Promise<void> {
  assertLocalOnly(where)
  const days = sql.raw(String(Math.trunc(by)))
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`update subscriptions set
        subscribed_on = subscribed_on - ${days},
        offer_first_until = offer_first_until - ${days},
        offer_valid_until = offer_valid_until - ${days},
        first_instalment_on = first_instalment_on - ${days},
        fx_rate_date = fx_rate_date - ${days},
        created_at = created_at - make_interval(days => ${days})
      where organization_id = ${organizationId} and id = ${subId}`)
    await tx.execute(sql`update schedule_rows set due_on = due_on - ${days}
      where organization_id = ${organizationId} and subscription_id = ${subId}`)
    // Back on at once: under a caller's transaction (the tests) `set local` would outlive this.
    await tx.execute(sql`set local session_replication_role = origin`)
  })
}

async function counted(db: DbOrTx, organizationId: string, subId: string) {
  return db
    .select({ amount: receipts.amount, reference: receipts.bankReference, method: receipts.method })
    .from(receipts)
    .where(
      and(
        eq(receipts.organizationId, organizationId),
        eq(receipts.subscriptionId, subId),
        ne(receipts.status, 'reversed'),
      ),
    )
}

export async function accountId(
  db: DbOrTx,
  organizationId: string,
  entity: string,
  number: string,
) {
  const [a] = await db
    .select({ id: collectionAccounts.id })
    .from(collectionAccounts)
    .where(
      and(
        eq(collectionAccounts.organizationId, organizationId),
        eq(collectionAccounts.entityId, entity),
        eq(collectionAccounts.accountNumber, number),
      ),
    )
  if (!a) throw new Error(`Seed account missing: ${number}`)
  return a.id
}

/** Records one seed receipt on the unit's open sale through the real service; false if there. */
export async function record(
  ctx: ServiceContext,
  r: ReceiptSeed & { receivedOn: string; currency: 'NGN' | 'GBP' },
): Promise<boolean> {
  const sale = await saleOn(ctx.db, ctx.organizationId, r.unit)
  const there = await counted(ctx.db, ctx.organizationId, sale.id)
  if (
    there.some((x) => x.amount === r.amount && x.reference === r.reference && x.method === r.method)
  ) {
    return false
  }
  await recordReceipt(
    ctx,
    recordReceiptInput.parse({
      subscriptionId: sale.id,
      amount: r.amount,
      currency: r.currency,
      receivedOn: r.receivedOn,
      method: r.method,
      collectionAccountId: await accountId(ctx.db, ctx.organizationId, sale.entityId, r.account),
      bankReference: r.reference,
      note: null,
      fx: r.fx
        ? { rate: r.fx.rate, source: 'cbn_official', date: sale.fxRateDate ?? r.receivedOn }
        : null,
      expectedAllocation: await expectedAllocation(
        ctx.db,
        ctx.organizationId,
        sale.id,
        r.amount,
        r.receivedOn,
      ),
      emailReceipt: false,
    }),
    { today: r.receivedOn },
  )
  return true
}

/** Tunde Bakare: the deposit and instalments 1–5, each paid on its due date. */
async function tundeBakare(ctx: ServiceContext): Promise<number> {
  const sale = await saleOn(ctx.db, ctx.organizationId, 'C-09')
  const rows = await ctx.db
    .select({ kind: scheduleRows.kind, dueOn: scheduleRows.dueOn, amount: scheduleRows.amount })
    .from(scheduleRows)
    .where(
      and(
        eq(scheduleRows.organizationId, ctx.organizationId),
        eq(scheduleRows.subscriptionId, sale.id),
        isNull(scheduleRows.voidedAt),
      ),
    )
    .orderBy(asc(scheduleRows.dueOn), asc(scheduleRows.position))
  const paid = rows.slice(0, 6)
  let made = 0
  for (const [i, row] of paid.entries()) {
    const ok = await record(ctx, {
      buyer: 'Tunde Bakare',
      unit: 'C-09',
      amount: row.amount,
      currency: 'NGN',
      method: 'bank_transfer',
      account: '1012345678',
      reference: `FT-TB-${String(i).padStart(2, '0')}`,
      receivedOn: row.dueOn,
    })
    if (ok) made++
  }
  return made
}

export async function seedReceipts(
  db: DbOrTx,
  input: ReceiptsSeedInput,
): Promise<ReceiptsSeedResult> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = input.today ?? lagosTodayIso()
  const now = input.now ?? new Date()
  const base = { organizationId: input.organizationId, storage: input.storage }
  const aisha = await seedContextOf(db, { ...base, grace: input.aisha })
  const grace = await seedContextOf(db, { ...base, grace: input.grace })
  const out: ReceiptsSeedResult = { accounts: await seedAccounts(aisha), sales: 0, receipts: 0 }

  const mailer = createMemoryTransport()
  for (const seed of PAYMENT_SALE_SEEDS) {
    const ids = await unitAndBuyer(grace, seed.project, seed.unit, seed.buyer)
    if (await taken(grace, ids.unitId)) continue
    const sale = await saleInputOf(grace, seed, ids, today)
    const made = await createSubscription(grace, sale, { mailer }, { now, today })
    if (made.status !== 'created') throw new Error(`Seed sale not created: ${seed.unit}`)
    if (seed.unit === 'C-09') await backDate(db, input.organizationId, made.subscription.id, today)
    out.sales++
  }

  out.receipts += await tundeBakare(aisha)
  for (const r of RECEIPT_SEEDS) {
    if (input.skipUnits?.includes(r.unit)) continue
    const ok = await record(aisha, { ...r, currency: r.fx ? 'GBP' : 'NGN', receivedOn: today })
    if (ok) out.receipts++
  }
  return out
}
