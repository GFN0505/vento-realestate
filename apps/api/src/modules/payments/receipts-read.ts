import {
  accountTail,
  allocate,
  allocationDigest,
  type Currency,
  collectionAccountLabel,
  Decimal,
  defaultMethodFor,
  hasPermission,
  type listReceiptsInput,
  maskEmail,
  RECORDED_BY_PAYSTACK,
  type ReceiptDetail,
  type ReceiptDraft,
  type ReceiptRow,
  type ReceiptStatementLine,
  receiptRef,
  type receiptSubscriptionsInput,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { and, asc, count, desc, eq, gte, ilike, lte, or, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { pendingRequestId } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import {
  collectionAccounts,
  contacts,
  entities,
  paystackTransactions,
  projects,
  receiptAllocations,
  receiptReversals,
  receipts,
  scheduleRows,
  subscriptions,
  units,
  users,
} from '@/db/schema'
import { bankNumber, bankOnly } from '@/lib/collection-accounts'
import { notFound } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { fxTolerancePercent } from '@/modules/sales/seam'
import { allocationNotMoved } from './allocations-sql'
import { amlDraft, cashRuleOn, type PayerKind } from './aml-cash'
import { scheduleOf, subscriptionMoney } from './money-read'
import { moneyScope, RECEIPT_TARGET, type ScopeCtx, subscriptionInScope } from './receipt-access'
import { neverIssued } from './receipt-delivery'
import { allocatable, assertTakesMoney } from './receipt-parts'
import { cbnRateRef } from './receipt-rate'

// Reading receipts (payments plan §5): the Receipts list and detail (finance.view), the Record
// receipt sheet's draft and picker (finance.create), and Sales' view of a subscription's receipts
// (sales.view). Every read reaches receipts through their subscription's scope: company and
// project limits. Another organization's or company's id is NOT_FOUND.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

// Paystack's receipts have no recorder (decision 0089): the name reads "Paystack".
const recorder = sql<string>`case when ${receipts.recordedByUserId} is null then ${RECORDED_BY_PAYSTACK}
  else (select u.name from users u where u.id = ${receipts.recordedByUserId}) end`

const rowColumns = {
  id: receipts.id,
  number: receipts.number,
  receivedOn: receipts.receivedOn,
  subscriptionId: receipts.subscriptionId,
  subscriptionNo: subscriptions.number,
  buyerName: contacts.name,
  unitNumber: units.number,
  projectName: projects.name,
  entityId: receipts.entityId,
  amount: receipts.amount,
  currency: receipts.currency,
  amountNgn: receipts.amountNgn,
  method: receipts.method,
  status: receipts.status,
  paystackReference: paystackTransactions.reference,
  paystackChannel: paystackTransactions.channel,
  paystackPaidOn: paystackTransactions.receivedOn,
  // Matched from the queue: the person who matched it is its recorder.
  matchedBy: sql<string | null>`case when ${receipts.unmatchedMoneyId} is not null
    then (select u.name from users u where u.id = ${receipts.recordedByUserId}) end`,
}

type RowSelected = Awaited<ReturnType<ReturnType<typeof joined>['where']>>[number]

function toRow(r: RowSelected): ReceiptRow {
  // Every read here filters `numbered`: only an opening position (paid before Vento Real Estate)
  // has no method, and openings never reach these rows (receipts_kind_fields pins the pair).
  if (r.method === null) throw new Error('receipts-read: a numbered receipt has no method')
  return {
    id: r.id,
    number: receiptRef(r.number ?? 0),
    receivedOn: r.receivedOn,
    subscriptionId: r.subscriptionId,
    subscriptionNumber: subscriptionRef(r.subscriptionNo),
    buyerName: r.buyerName,
    unitNumber: r.unitNumber,
    projectName: r.projectName,
    entityId: r.entityId,
    amount: r.amount,
    currency: r.currency as ReceiptRow['currency'],
    amountNgn: r.amountNgn,
    method: r.method,
    status: r.status,
    paystack:
      r.paystackReference && r.paystackChannel && r.paystackPaidOn
        ? {
            reference: r.paystackReference,
            channel: r.paystackChannel,
            paidOn: r.paystackPaidOn,
            matchedBy: r.matchedBy ?? null,
          }
        : null,
  }
}

/** Receipts joined to their subscription (for scope), buyer, unit and project. */
function joined(db: DbOrTx) {
  return (
    db
      .select(rowColumns)
      .from(receipts)
      .innerJoin(
        subscriptions,
        and(
          eq(subscriptions.organizationId, receipts.organizationId),
          eq(subscriptions.id, receipts.subscriptionId),
        ),
      )
      .innerJoin(
        contacts,
        and(
          eq(contacts.organizationId, receipts.organizationId),
          eq(contacts.id, receipts.contactId),
        ),
      )
      .innerJoin(
        units,
        and(eq(units.organizationId, receipts.organizationId), eq(units.id, subscriptions.unitId)),
      )
      .innerJoin(
        projects,
        and(
          eq(projects.organizationId, receipts.organizationId),
          eq(projects.id, subscriptions.projectId),
        ),
      )
      // Finance slice 12: a Paystack receipt's reference and channel (left: most have none).
      .leftJoin(
        paystackTransactions,
        and(
          eq(paystackTransactions.organizationId, receipts.organizationId),
          eq(paystackTransactions.id, receipts.paystackTransactionId),
        ),
      )
  )
}

/** Only numbered receipts appear on Finance's screens (slice 3's opening lines don't). */
const numbered = sql`${receipts.number} is not null`

/** One receipt in the member's scope, as a list row (NOT_FOUND otherwise). */
export async function scopedReceipt(db: DbOrTx, ctx: Ctx, id: string): Promise<ReceiptRow> {
  const [row] = await joined(db).where(and(moneyScope(ctx), numbered, eq(receipts.id, id)))
  if (!row) throw notFound()
  return toRow(row)
}

/** The first day of `today`'s Lagos month. */
const monthStart = (today: string) => `${today.slice(0, 7)}-01`

/**
 * Receipts that count on Finance's month figures (Receipts' month line, the overview's Collected
 * tile, Home's *Collected this month*): numbered receipts (`kind = 'receipt'`: openings have no
 * number), not reversed (held cash counts), received from `from` to `to` inclusive, within the
 * member's companies and projects. A condition on `receipts` joined to `subscriptions`.
 */
export function countedReceiptsWhere(ctx: ScopeCtx, from: string, to: string): SQL {
  return and(
    moneyScope(ctx),
    numbered,
    sql`${receipts.status} <> 'reversed'`,
    gte(receipts.receivedOn, from),
    lte(receipts.receivedOn, to),
  ) as SQL
}

export async function listReceipts(
  ctx: Ctx,
  input: z.output<typeof listReceiptsInput>,
  today: string,
) {
  const q = input.q?.trim()
  const search = q
    ? or(
        ilike(contacts.name, likePattern(q)),
        ilike(units.number, likePattern(q)),
        ilike(receipts.bankReference, likePattern(q)),
        /^rct-?\d+$/i.test(q) ? eq(receipts.number, Number(q.replace(/\D/g, ''))) : undefined,
        /^sub-?\d+$/i.test(q) ? eq(subscriptions.number, Number(q.replace(/\D/g, ''))) : undefined,
      )
    : undefined
  const where = and(
    moneyScope(ctx),
    numbered,
    input.entityId ? eq(receipts.entityId, input.entityId) : undefined,
    input.status ? eq(receipts.status, input.status) : undefined,
    input.from ? gte(receipts.receivedOn, input.from) : undefined,
    input.to ? lte(receipts.receivedOn, input.to) : undefined,
    search,
  )
  const order =
    input.sort === 'oldest'
      ? [asc(receipts.receivedOn), asc(receipts.number)]
      : [desc(receipts.receivedOn), desc(receipts.number)]
  const { limit, offset } = pageOffset(input)
  // The month line counts receipts that count (not reversed), in naira, within the same scope.
  const month = and(
    countedReceiptsWhere(ctx, monthStart(today), today),
    input.entityId ? eq(receipts.entityId, input.entityId) : undefined,
  )
  const counted = (where: SQL | undefined) =>
    ctx.db
      .select({
        n: count(),
        total: sql<string>`coalesce(sum(${receipts.amountNgn}), 0)::numeric(14, 2)::text`,
        held: sql<string>`coalesce(sum(${receipts.amountNgn}) filter (where ${receipts.status} = 'held'), 0)::numeric(14, 2)::text`,
      })
      .from(receipts)
      .innerJoin(
        subscriptions,
        and(
          eq(subscriptions.organizationId, receipts.organizationId),
          eq(subscriptions.id, receipts.subscriptionId),
        ),
      )
      .innerJoin(
        contacts,
        and(
          eq(contacts.organizationId, receipts.organizationId),
          eq(contacts.id, receipts.contactId),
        ),
      )
      .innerJoin(
        units,
        and(eq(units.organizationId, receipts.organizationId), eq(units.id, subscriptions.unitId)),
      )
      .where(where)
  const [items, [total], [monthly]] = await Promise.all([
    joined(ctx.db)
      .where(where)
      .orderBy(...order)
      .limit(limit)
      .offset(offset),
    counted(where),
    counted(month),
  ])
  return {
    ...toPage(items.map(toRow), input, total?.n ?? 0),
    monthTotalNgn: monthly?.total ?? '0.00',
    monthHeldNgn: monthly?.held ?? '0.00',
    monthCount: monthly?.n ?? 0,
  }
}

/** Why `ctx` can't clear this held receipt, or null when they can (nobody-else is checked on Clear). */
export function clearRefusal(
  ctx: Pick<Ctx, 'user'>,
  r: { recordedByUserId: string | null; agentUserId: string },
): string | null {
  if (r.recordedByUserId !== null && r.recordedByUserId === ctx.user.id) {
    return 'You recorded this receipt, so someone else with Compliance access clears it.'
  }
  if (r.agentUserId === ctx.user.id)
    return 'You sold this unit, so someone else with Compliance access clears its cash.'
  return null
}

export async function receiptDetail(
  ctx: Ctx & Partial<Pick<ServiceContext, 'features'>>,
  id: string,
  today: string,
): Promise<ReceiptDetail> {
  const row = await scopedReceipt(ctx.db, ctx, id)
  const [r] = await ctx.db
    .select({
      entityName: entities.name,
      fxRate: receipts.fxRate,
      fxRateSource: receipts.fxRateSource,
      fxRateDate: receipts.fxRateDate,
      bankName: collectionAccounts.bankName,
      accountNumber: collectionAccounts.accountNumber,
      bankReference: receipts.bankReference,
      note: receipts.note,
      recordedByUserId: receipts.recordedByUserId,
      recordedByName: recorder,
      recordedAt: receipts.createdAt,
      heldAt: receipts.heldAt,
      holdReason: receipts.holdReason,
      clearedAt: receipts.clearedAt,
      clearedByName: sql<
        string | null
      >`(select u.name from users u where u.id = ${receipts.clearedByUserId})`,
      clearNote: receipts.clearNote,
      noOtherClearer: receipts.noOtherClearer,
      duplicateOfId: receipts.duplicateOfReceiptId,
      duplicateOfNumber: sql<
        number | null
      >`(select d.number from receipts d where d.organization_id = ${receipts.organizationId} and d.id = ${receipts.duplicateOfReceiptId})`,
      agentUserId: subscriptions.salesAgentUserId,
      buyerEmail: contacts.email,
      amount: receipts.amount,
    })
    .from(receipts)
    .innerJoin(
      entities,
      and(eq(entities.organizationId, receipts.organizationId), eq(entities.id, receipts.entityId)),
    )
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, receipts.organizationId),
        eq(subscriptions.id, receipts.subscriptionId),
      ),
    )
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, receipts.organizationId),
        eq(contacts.id, receipts.contactId),
      ),
    )
    .leftJoin(
      collectionAccounts,
      and(
        eq(collectionAccounts.organizationId, receipts.organizationId),
        eq(collectionAccounts.id, receipts.collectionAccountId),
      ),
    )
    .where(and(eq(receipts.organizationId, ctx.organizationId), eq(receipts.id, id)))
  if (!r) throw notFound()
  const rows = await scheduleOf(ctx.db, ctx.organizationId, row.subscriptionId, today)
  const statusOf = new Map(rows.map((x) => [x.id, x.status]))
  const applied = await ctx.db
    .select({
      scheduleRowId: receiptAllocations.scheduleRowId,
      label: scheduleRows.label,
      amount: receiptAllocations.amount,
      position: scheduleRows.position,
    })
    .from(receiptAllocations)
    .innerJoin(
      scheduleRows,
      and(
        eq(scheduleRows.organizationId, receiptAllocations.organizationId),
        eq(scheduleRows.id, receiptAllocations.scheduleRowId),
      ),
    )
    .where(
      and(
        eq(receiptAllocations.organizationId, ctx.organizationId),
        eq(receiptAllocations.receiptId, id),
        // A reschedule's split moved some to a part row of the same label: count it once (0054).
        allocationNotMoved(),
      ),
    )
    .orderBy(asc(scheduleRows.dueOn), asc(scheduleRows.position))
  const allocated = applied.reduce((s, a) => s.plus(a.amount), new Decimal(0))
  const [reversal] = await ctx.db
    .select({
      reason: receiptReversals.reason,
      note: receiptReversals.note,
      requestedByName: users.name,
      at: receiptReversals.createdAt,
      approvedBy: receiptReversals.approvedBy,
    })
    .from(receiptReversals)
    .innerJoin(users, eq(users.id, receiptReversals.requestedByUserId))
    .where(
      and(
        eq(receiptReversals.organizationId, ctx.organizationId),
        eq(receiptReversals.receiptId, id),
      ),
    )
  const waitingId =
    row.status === 'reversed'
      ? null
      : await pendingRequestId(ctx.db, ctx.organizationId, 'finance.receipt.reverse', {
          type: RECEIPT_TARGET,
          id,
        })
  const perms = ctx.member.permissions
  const issued = !neverIssued({ status: row.status, heldAt: r.heldAt, clearedAt: r.clearedAt })
  const clearRefused =
    row.status === 'held'
      ? clearRefusal(ctx, { recordedByUserId: r.recordedByUserId, agentUserId: r.agentUserId })
      : null
  const reverseRefusal =
    row.status === 'reversed'
      ? 'This receipt is already reversed.'
      : waitingId
        ? 'A reversal is already waiting for approval.'
        : null
  return {
    ...row,
    entityName: r.entityName,
    statementLine: await statementLineOf(ctx, id),
    fx:
      r.fxRate && r.fxRateSource && r.fxRateDate
        ? { rate: r.fxRate, source: r.fxRateSource, date: r.fxRateDate }
        : null,
    account: {
      bankName: r.bankName ?? '',
      accountTail: r.accountNumber ? accountTail(r.accountNumber) : '',
    },
    bankReference: r.bankReference,
    note: r.note,
    recordedByName: r.recordedByName,
    recordedBy: r.recordedByUserId === null ? 'paystack' : { name: r.recordedByName },
    recordedAt: r.recordedAt.toISOString(),
    appliedTo: applied.map((a) => ({
      scheduleRowId: a.scheduleRowId,
      label: a.label,
      amount: a.amount,
      status: statusOf.get(a.scheduleRowId) ?? 'void',
    })),
    credit: toMoneyString(new Decimal(r.amount).minus(allocated)),
    held: r.heldAt
      ? {
          reason: r.holdReason ?? 'cash_limit',
          clearedAt: r.clearedAt?.toISOString() ?? null,
          clearedByName: r.clearedByName,
          clearNote: r.clearNote,
          noOtherClearer: r.noOtherClearer,
        }
      : null,
    reversal: reversal
      ? {
          reason: reversal.reason,
          note: reversal.note,
          requestedByName: reversal.requestedByName,
          reversedAt: reversal.at.toISOString(),
          approvedBy: approverNames(reversal.approvedBy),
        }
      : null,
    waiting: waitingId ? { requestId: waitingId } : null,
    duplicateOf:
      r.duplicateOfId && r.duplicateOfNumber !== null
        ? { id: r.duplicateOfId, number: receiptRef(r.duplicateOfNumber) }
        : null,
    emailTo: r.buyerEmail ? maskEmail(r.buyerEmail) : null,
    can: {
      reverse: hasPermission(perms, 'finance', 'edit') && reverseRefusal === null,
      clear: row.status === 'held' && hasPermission(perms, 'compliance', 'edit') && !clearRefused,
      email: issued && row.status !== 'reversed' && Boolean(r.buyerEmail),
    },
    refusals: { reverse: reverseRefusal, clear: clearRefused },
  }
}

/** The engine stores approvers as `{ name, position }`; older rows may hold plain names. */
export function approverNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((a) =>
    typeof a === 'string' ? a : String((a as { name?: unknown } | null)?.name ?? ''),
  )
}

/** The Record receipt sheet's one read (finance.create). CONFLICT `subscription_closed`. */
export async function receiptDraft(
  ctx: Ctx & Pick<ServiceContext, 'features'>,
  subscriptionId: string,
  today: string,
): Promise<ReceiptDraft> {
  const s = await subscriptionInScope(ctx.db, ctx, subscriptionId)
  assertTakesMoney(s)
  const [facts] = await ctx.db
    .select({
      buyerName: contacts.name,
      buyerKind: contacts.kind,
      buyerEmail: contacts.email,
      unitNumber: units.number,
      projectName: projects.name,
      entityName: entities.name,
    })
    .from(contacts)
    .innerJoin(
      units,
      and(eq(units.organizationId, contacts.organizationId), eq(units.id, s.unitId)),
    )
    .innerJoin(
      projects,
      and(eq(projects.organizationId, contacts.organizationId), eq(projects.id, s.projectId)),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, contacts.organizationId), eq(entities.id, s.entityId)),
    )
    .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, s.contactId)))
  if (!facts) throw notFound()
  const [money, rows, accounts, lastRate, rule, aml, cbnRate] = await Promise.all([
    subscriptionMoney(ctx.db, ctx.organizationId, [s], today),
    scheduleOf(ctx.db, ctx.organizationId, s.id, today),
    ctx.db
      .select({
        id: collectionAccounts.id,
        bankName: collectionAccounts.bankName,
        accountName: collectionAccounts.accountName,
        accountNumber: collectionAccounts.accountNumber,
        currency: collectionAccounts.currency,
      })
      .from(collectionAccounts)
      .where(
        and(
          eq(collectionAccounts.organizationId, ctx.organizationId),
          eq(collectionAccounts.entityId, s.entityId),
          eq(collectionAccounts.currency, s.currency),
          // Into account: banks only; a gateway takes only Paystack's own receipts (0061).
          bankOnly(),
          sql`${collectionAccounts.archivedAt} is null`,
        ),
      )
      .orderBy(asc(collectionAccounts.createdAt), asc(collectionAccounts.id))
      .then((rows) => rows.map((a) => ({ ...a, accountNumber: bankNumber(a) }))),
    s.currency === 'NGN'
      ? Promise.resolve([])
      : ctx.db
          .select({
            rate: receipts.fxRate,
            source: receipts.fxRateSource,
            date: receipts.fxRateDate,
          })
          .from(receipts)
          .where(
            and(eq(receipts.organizationId, ctx.organizationId), eq(receipts.currency, s.currency)),
          )
          .orderBy(desc(receipts.createdAt))
          .limit(1),
    cashRuleOn(ctx.db, facts.buyerKind as PayerKind, today),
    amlDraft(ctx.db, {
      organizationId: ctx.organizationId,
      contactId: s.contactId,
      payer: facts.buyerKind as PayerKind,
      from: s.subscribedOn,
      saleRate: s.currency === 'NGN' ? null : s.fxRate,
      tolerancePercent: () => fxTolerancePercent(ctx.db, ctx),
    }),
    cbnRateRef(ctx, s, today),
  ])
  const m = money.get(s.id)
  if (!m) throw notFound()
  const last = lastRate[0]
  return {
    subscription: {
      id: s.id,
      number: subscriptionRef(s.number),
      status: s.status,
      buyerName: facts.buyerName,
      unitNumber: facts.unitNumber,
      projectName: facts.projectName,
      entityId: s.entityId,
      entityName: facts.entityName,
      createdOn: s.subscribedOn,
    },
    currency: s.currency as ReceiptDraft['currency'],
    money: m,
    rows,
    accounts: accounts.map((a) => ({ ...a, currency: a.currency as ReceiptDraft['currency'] })),
    defaultMethod: defaultMethodFor(s.currency),
    buyerEmail: facts.buyerEmail ? maskEmail(facts.buyerEmail) : null,
    lastRate:
      last?.rate && last.source && last.date
        ? { rate: last.rate, source: last.source, date: last.date }
        : // No receipt in this currency yet: the sale's own rate.
          s.fxRate && s.fxRateSource && s.fxRateDate
          ? { rate: s.fxRate, source: s.fxRateSource, date: s.fxRateDate }
          : null,
    cbnRate,
    cashRule: rule
      ? { limitNgn: toMoneyString(rule.value), verified: rule.verifiedAt !== null }
      : null,
    aml,
  }
}

/** The Record receipt picker: SUB number, buyer name or phone, unit (finance.create). */
export async function receiptSubscriptions(
  ctx: Ctx,
  input: z.output<typeof receiptSubscriptionsInput>,
  today: string,
) {
  const q = input.q.trim()
  const like = likePattern(q)
  const subNumber = /^(sub-?)?\d+$/i.test(q) ? Number(q.replace(/\D/g, '')) : null
  const found = await ctx.db
    .select({
      id: subscriptions.id,
      number: subscriptions.number,
      currency: subscriptions.currency,
      buyerName: contacts.name,
      unitNumber: units.number,
      projectName: projects.name,
      entityName: entities.name,
    })
    .from(subscriptions)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, subscriptions.organizationId),
        eq(projects.id, subscriptions.projectId),
      ),
    )
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, subscriptions.organizationId),
        eq(entities.id, subscriptions.entityId),
      ),
    )
    .where(
      and(
        moneyScope(ctx),
        // Narrowed before the limit, so a busy other company can't push these off the page.
        input.entityId ? eq(subscriptions.entityId, input.entityId) : undefined,
        input.currency ? eq(subscriptions.currency, input.currency) : undefined,
        sql`${subscriptions.status} in ('offered', 'active', 'completed')`,
        or(
          ilike(contacts.name, like),
          ilike(contacts.phone, like),
          ilike(units.number, like),
          subNumber !== null ? eq(subscriptions.number, subNumber) : undefined,
        ),
      ),
    )
    .orderBy(desc(subscriptions.number))
    .limit(input.pageSize)
  const money = await subscriptionMoney(ctx.db, ctx.organizationId, found, today)
  return {
    items: found.map((f) => ({
      id: f.id,
      number: subscriptionRef(f.number),
      buyerName: f.buyerName,
      unitNumber: f.unitNumber,
      projectName: f.projectName,
      entityName: f.entityName,
      currency: f.currency as ReceiptDraft['currency'],
      balance: money.get(f.id)?.balance ?? '0.00',
    })),
  }
}

/**
 * Sales' view: the subscription's receipts, newest first (sales.view, subscription scope), and its
 * opening position when it was imported ("Paid before Vento Real Estate", payments slice 3).
 */
export async function subscriptionReceiptList(ctx: Ctx, subscriptionId: string) {
  await subscriptionInScope(ctx.db, ctx, subscriptionId)
  const [rows, [opening]] = await Promise.all([
    joined(ctx.db)
      .where(and(moneyScope(ctx), numbered, eq(receipts.subscriptionId, subscriptionId)))
      .orderBy(desc(receipts.receivedOn), desc(receipts.number)),
    // One at most (receipts_one_opening_per_subscription); the scope was checked above.
    ctx.db
      .select({ amount: receipts.amount, currency: receipts.currency, asAt: receipts.receivedOn })
      .from(receipts)
      .where(
        and(
          eq(receipts.organizationId, ctx.organizationId),
          eq(receipts.subscriptionId, subscriptionId),
          eq(receipts.kind, 'opening'),
        ),
      ),
  ])
  return {
    opening: opening
      ? { amount: opening.amount, currency: opening.currency as Currency, asAt: opening.asAt }
      : null,
    items: rows.map(toRow).map((r) => ({
      id: r.id,
      number: r.number,
      receivedOn: r.receivedOn,
      amount: r.amount,
      currency: r.currency,
      method: r.method,
      status: r.status,
    })),
  }
}

/** The digest of what a receipt of `amount` would do now: for tests and the seed (no browser). */
export async function expectedAllocation(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  amount: string,
  today: string,
): Promise<string> {
  const rows = await scheduleOf(db, organizationId, subscriptionId, today)
  return allocationDigest(allocate(allocatable(rows), amount))
}

/**
 * Finance slice 14: the bank statement line the receipt explains (linked to it or recorded from
 * it), for "From Wema Bank ··6789 statement · 28 Dec 2026". Only with `finance.bank_import`.
 */
async function statementLineOf(
  ctx: Pick<ServiceContext, 'db' | 'organizationId'> & Partial<Pick<ServiceContext, 'features'>>,
  receiptId: string,
): Promise<ReceiptStatementLine | null> {
  if (ctx.features && !ctx.features.has('finance.bank_import')) return null
  const r = await ctx.db.execute<{
    statement_id: string
    line_on: string
    kind: 'bank' | 'gateway'
    bank_name: string
    account_name: string
    account_number: string | null
  }>(sql`
    select l.statement_id, l.line_on::text as line_on, a.kind::text as kind, a.bank_name,
      a.account_name, a.account_number
    from bank_statement_lines l
    join collection_accounts a on a.organization_id = l.organization_id
      and a.id = l.collection_account_id
    where l.organization_id = ${ctx.organizationId} and l.receipt_id = ${receiptId}
      and l.match in ('receipt_linked', 'receipt_recorded')`)
  const l = r.rows[0]
  if (!l) return null
  return {
    statementId: l.statement_id,
    lineOn: l.line_on,
    account: collectionAccountLabel({
      kind: l.kind,
      bankName: l.bank_name,
      accountName: l.account_name,
      accountNumber: l.account_number,
    }),
  }
}
