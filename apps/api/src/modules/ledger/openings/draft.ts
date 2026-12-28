import {
  adjustNotStartedMessage,
  type Currency,
  Decimal,
  OPENING_SENT_MESSAGE,
  OPENINGS_LOCKED_MESSAGE,
  OPENINGS_POSTED_MESSAGE,
  type OpeningRound,
  type removeOpeningLineInput,
  type setOpeningLineInput,
  subscriptionRef,
  toMoneyString,
  type workedOutLinesInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { openingBalanceLines, openingBalances } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { type AuditInput, recordAudit } from '@/modules/audit/audit.service'
import { ensureLedgerReady } from '../chart-setup'
import { citeOf, holdCitedRate } from '../fx/hold'
import {
  booksFacts,
  type Company,
  companyInScope,
  latestRound,
  OPENINGS_STALE_MESSAGE,
  type OpeningsCtx,
  type RoundRow,
  readRound,
  totalsOf,
  typedDraftLine,
  typedRows,
  workedOutOf,
} from './round'
import {
  accountFacts,
  checkLine,
  companyProjects,
  groupCompanies,
  isRefusal,
  startBound,
} from './typed'

/** A typed line as the audit trail keeps it: account, side and amounts, never the memo. */
export type LineAudit = {
  account: string
  side: 'debit' | 'credit'
  ngn: string
  currency: string
  currencyAmount: string
}

export const lineAudit = (
  account: string,
  l: { debit: string; credit: string; currency: string; currencyAmount: string },
): LineAudit => {
  const debit = new Decimal(l.debit).gt(0)
  return {
    account,
    side: debit ? 'debit' : 'credit',
    ngn: toMoneyString(debit ? l.debit : l.credit),
    currency: l.currency,
    currencyAmount: toMoneyString(new Decimal(l.currencyAmount).abs()),
  }
}

type DraftAction = Extract<
  AuditInput['action'],
  | 'finance.opening_balances.line_set'
  | 'finance.opening_balances.line_removed'
  | 'finance.opening_balances.imported'
  | 'finance.opening_balances.balanced'
  | 'finance.opening_balances.adjustment_opened'
>

/** One audit event per draft change, on the company's round. */
export async function auditDraft(
  tx: DbOrTx,
  ctx: OpeningsCtx,
  company: Company,
  round: RoundRow,
  action: DraftAction,
  change: Pick<AuditInput, 'before' | 'after' | 'metadata'>,
): Promise<void> {
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action,
    actor: actorOf(ctx),
    target: { type: 'opening_balance', id: round.id, label: company.name },
    ...change,
    metadata: { entityId: company.id, round: round.round, ...change.metadata },
  })
}

/** A typed line's audit view, by id, on this round. */
async function lineBefore(tx: DbOrTx, round: RoundRow, lineId: string) {
  const rows = await typedRows(tx, round.organizationId, round.id)
  const r = rows.find((t) => t.id === lineId)
  return r
    ? lineAudit(`${r.code} ${r.account_name}`, {
        debit: r.debit,
        credit: r.credit,
        currency: r.currency,
        currencyAmount: r.currency_amount,
      })
    : null
}

// The draft (Finance slice 3 plan §4, §5): round 1 is born empty on the first open while the
// books haven't started; later rounds (adjustments) once they have and no month is locked.
// Lines change only while the round is a draft, under its row lock (FOR UPDATE, so an edit can't
// cross a send, which locks the books row and then the round), at the version the person saw.
// Nothing reads a draft but this page; send freezes it. Every change is audited, one event a call.

type SetLineInput = z.output<typeof setOpeningLineInput>
type RemoveLineInput = z.output<typeof removeOpeningLineInput>

/** The ledger, set up in its own transaction (it can lock ledger_charts, after the round). */
async function ready(ctx: OpeningsCtx) {
  await ctx.db.transaction((tx) =>
    ensureLedgerReady(tx, { organizationId: ctx.organizationId, ...actorOf(ctx) }),
  )
}

/**
 * The company's opening balances as they stand. Creates round 1 as an empty draft on the first
 * open while the books haven't started. NOT_FOUND outside the viewer's companies.
 */
export async function getOpenings(ctx: OpeningsCtx, entityId: string): Promise<OpeningRound> {
  await ready(ctx)
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, entityId)
    let round = await latestRound(tx, ctx.organizationId, company.id)
    if (!round) {
      const books = await booksFacts(tx, ctx.organizationId, company.id)
      if (!books || books.startedAt) throw notFound()
      // Two first opens at once: one inserts, the other finds it.
      await tx
        .insert(openingBalances)
        .values({
          organizationId: ctx.organizationId,
          entityId: company.id,
          round: 1,
          createdByUserId: ctx.user.id,
        })
        .onConflictDoNothing()
      round = await latestRound(tx, ctx.organizationId, company.id)
      if (!round) throw notFound()
    }
    return readRound(tx, ctx, round)
  })
}

/**
 * The open round, locked, checked as a draft at the version the person saw. CONFLICT
 * `opening_sent` while it waits for approval, `opening_posted` once posted with no adjustment
 * open, `stale` at another version.
 */
export async function lockDraft(
  tx: DbOrTx,
  ctx: OpeningsCtx,
  company: Company,
  version: number,
): Promise<RoundRow> {
  const round = await latestRound(tx, ctx.organizationId, company.id, true)
  if (!round) throw conflict('stale', OPENINGS_STALE_MESSAGE)
  if (round.status === 'sent') throw conflict('opening_sent', OPENING_SENT_MESSAGE)
  if (round.status === 'posted') throw conflict('opening_posted', OPENINGS_POSTED_MESSAGE)
  if (round.version !== version) throw conflict('stale', OPENINGS_STALE_MESSAGE)
  return round
}

/** One more change to the draft. */
export async function bumpVersion(tx: DbOrTx, round: RoundRow): Promise<RoundRow> {
  const [after] = await tx
    .update(openingBalances)
    .set({ version: sql`${openingBalances.version} + 1`, updatedAt: sql`now()` })
    .where(
      and(
        eq(openingBalances.organizationId, round.organizationId),
        eq(openingBalances.id, round.id),
      ),
    )
    .returning()
  if (!after) throw new Error('opening round vanished under its lock')
  return after
}

async function nextPosition(tx: DbOrTx, round: RoundRow): Promise<number> {
  const result = await tx.execute<{ n: number }>(sql`
    select coalesce(max(position), 0)::int + 1 as n from opening_balance_lines
    where organization_id = ${round.organizationId} and opening_id = ${round.id}
  `)
  return result.rows[0]?.n ?? 1
}

const lineWhere = (round: RoundRow, lineId: string) =>
  and(
    eq(openingBalanceLines.organizationId, round.organizationId),
    eq(openingBalanceLines.openingId, round.id),
    eq(openingBalanceLines.id, lineId),
  )

/**
 * Adds a typed line, or changes one (`line.id`). CONFLICT `stale`, `opening_sent`,
 * `control_account`, `account_off`; BAD_REQUEST `project_needed`, `fx_needed`; NOT_FOUND for an
 * account or line that isn't this organization's or this round's.
 */
export async function setOpeningLine(ctx: OpeningsCtx, input: SetLineInput): Promise<OpeningRound> {
  await ready(ctx)
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, input.entityId)
    const round = await lockDraft(tx, ctx, company, input.version)
    const { line } = input
    const [account] = await accountFacts(
      tx,
      ctx.organizationId,
      company.id,
      sql`a.id = ${line.accountId}`,
    )
    if (!account) throw notFound()
    const books = await booksFacts(tx, ctx.organizationId, company.id)
    const scope = {
      company,
      projects: new Set((await companyProjects(tx, ctx.organizationId, company.id)).keys()),
      companies: await groupCompanies(tx, ctx.organizationId),
      rateOnOrBefore: startBound(round.startOn ?? books?.ledgerStartOn ?? null),
    }
    const checked = checkLine(account, scope, {
      side: line.side,
      amount: line.amount,
      fx: line.fx ?? null,
      projectId: line.projectId ?? null,
      counterpartyEntityId: line.counterpartyEntityId ?? null,
      memo: line.memo || null,
    })
    if (isRefusal(checked)) throw checked.error
    const before = line.id ? await lineBefore(tx, round, line.id) : null
    if (line.id && !before) throw notFound()
    // The listed rate the line copies stays put until this commits (decision 0077).
    await holdCitedRate(tx, ctx.organizationId, citeOf(checked))
    if (line.id) {
      const changed = await tx
        .update(openingBalanceLines)
        .set({ ...checked, fileRow: null, updatedAt: sql`now()` })
        .where(lineWhere(round, line.id))
        .returning({ id: openingBalanceLines.id })
      if (changed.length === 0) throw notFound()
    } else {
      await tx.insert(openingBalanceLines).values({
        organizationId: ctx.organizationId,
        entityId: company.id,
        openingId: round.id,
        position: await nextPosition(tx, round),
        ...checked,
      })
    }
    await auditDraft(tx, ctx, company, round, 'finance.opening_balances.line_set', {
      before,
      after: lineAudit(`${account.code} ${account.name}`, checked),
    })
    return readRound(tx, ctx, await bumpVersion(tx, round))
  })
}

/** Removes a typed line. CONFLICT `stale`, `opening_sent`; NOT_FOUND for another round's line. */
export async function removeOpeningLine(
  ctx: OpeningsCtx,
  input: RemoveLineInput,
): Promise<OpeningRound> {
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, input.entityId)
    const round = await lockDraft(tx, ctx, company, input.version)
    const before = await lineBefore(tx, round, input.lineId)
    const gone = await tx
      .delete(openingBalanceLines)
      .where(lineWhere(round, input.lineId))
      .returning({ id: openingBalanceLines.id })
    if (gone.length === 0 || !before) throw notFound()
    await auditDraft(tx, ctx, company, round, 'finance.opening_balances.line_removed', {
      before,
      after: null,
    })
    return readRound(tx, ctx, await bumpVersion(tx, round))
  })
}

/** Opening balance equity (3200), by its role. */
async function equityAccount(tx: DbOrTx, organizationId: string): Promise<string> {
  const result = await tx.execute<{ account_id: string }>(sql`
    select account_id from ledger_posting_roles
    where organization_id = ${organizationId} and role = 'opening_balance_equity'
  `)
  const id = result.rows[0]?.account_id
  if (!id) throw new Error('ledger: no opening balance equity account')
  return id
}

/** "3200 Opening balance equity", for the audit trail. */
async function nameOf(tx: DbOrTx, accountId: string): Promise<string> {
  const result = await tx.execute<{ label: string }>(sql`
    select code || ' ' || name as label from ledger_accounts where id = ${accountId}
  `)
  return result.rows[0]?.label ?? 'Opening balance equity'
}

/**
 * Puts the difference on opening balance equity: changes the last typed 3200 line without a
 * project (or adds one) so debits equal credits, worked-out lines included. Balanced already:
 * the round as it is, unchanged.
 */
export async function balanceWithEquity(
  ctx: OpeningsCtx,
  input: { entityId: string; version: number },
): Promise<OpeningRound> {
  await ready(ctx)
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, input.entityId)
    const round = await lockDraft(tx, ctx, company, input.version)
    const books = await booksFacts(tx, ctx.organizationId, company.id)
    const typed = await typedRows(tx, ctx.organizationId, round.id)
    const worked = await workedOutOf(tx, ctx.organizationId, round, books?.ledgerStartOn ?? null)
    const { net } = totalsOf([...typed.map(typedDraftLine), ...worked.lines])
    if (net.isZero()) return readRound(tx, ctx, round)
    const equity = await equityAccount(tx, ctx.organizationId)
    const existing = typed.filter((t) => t.account_id === equity && t.project_id === null).at(-1)
    const equityName = existing
      ? `${existing.code} ${existing.account_name}`
      : await nameOf(tx, equity)
    const before = existing
      ? lineAudit(equityName, {
          debit: existing.debit,
          credit: existing.credit,
          currency: existing.currency,
          currencyAmount: existing.currency_amount,
        })
      : null
    // The line's own net (debit positive) moves by the difference the other way.
    const own = existing ? new Decimal(existing.debit).minus(existing.credit) : new Decimal(0)
    const next = own.minus(net)
    const values = {
      debit: next.gt(0) ? toMoneyString(next) : '0',
      credit: next.lt(0) ? toMoneyString(next.abs()) : '0',
      currency: 'NGN',
      currencyAmount: next.toFixed(2),
      updatedAt: sql`now()`,
    }
    if (existing && next.isZero()) {
      await tx.delete(openingBalanceLines).where(lineWhere(round, existing.id))
    } else if (existing) {
      await tx.update(openingBalanceLines).set(values).where(lineWhere(round, existing.id))
    } else {
      await tx.insert(openingBalanceLines).values({
        organizationId: ctx.organizationId,
        entityId: company.id,
        openingId: round.id,
        position: await nextPosition(tx, round),
        accountId: equity,
        memo: 'Difference put on opening balance equity',
        ...values,
      })
    }
    const after = next.isZero()
      ? null
      : lineAudit(equityName, {
          debit: values.debit,
          credit: values.credit,
          currency: 'NGN',
          currencyAmount: values.currencyAmount,
        })
    await auditDraft(tx, ctx, company, round, 'finance.opening_balances.balanced', {
      before,
      after,
      metadata: { difference: toMoneyString(net.abs()) },
    })
    return readRound(tx, ctx, await bumpVersion(tx, round))
  })
}

/**
 * Opens an adjustment (round 2+) once the books have started, while no month is locked. An
 * adjustment already open is returned as it is. CONFLICT `not_started`, `books_locked`.
 */
export async function adjustOpenings(ctx: OpeningsCtx, entityId: string): Promise<OpeningRound> {
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, entityId)
    // The books row first (the plan's lock order, as send and execute): two Adjust presses at
    // once queue here, and the second finds the first's round instead of inserting round N again.
    const books = await booksFacts(tx, ctx.organizationId, company.id, true)
    const latest = await latestRound(tx, ctx.organizationId, company.id, true)
    if (latest && latest.status !== 'posted') return readRound(tx, ctx, latest)
    if (!books?.startedAt || !latest) {
      throw conflict('not_started', adjustNotStartedMessage(company.name))
    }
    if (books.lockedThrough) throw conflict('books_locked', OPENINGS_LOCKED_MESSAGE)
    const [round] = await tx
      .insert(openingBalances)
      .values({
        organizationId: ctx.organizationId,
        entityId: company.id,
        round: latest.round + 1,
        createdByUserId: ctx.user.id,
      })
      .returning()
    if (!round) throw new Error('adjustment not written')
    await auditDraft(tx, ctx, company, round, 'finance.opening_balances.adjustment_opened', {})
    return readRound(tx, ctx, round)
  })
}

type DetailRow = {
  label: string
  projectName: string | null
  side: 'debit' | 'credit'
  currency: Currency
  amount: string
  ngn: string
}

/** "SUB-0142 · Adaeze Okonkwo", "BUA Distributors Ltd": what each line names. */
async function labels(
  tx: DbOrTx,
  organizationId: string,
  subs: string[],
  contacts: string[],
  projectIds: string[],
) {
  const ids = (list: string[]) =>
    list.length
      ? sql.join(
          list.map((v) => sql`${v}::uuid`),
          sql`, `,
        )
      : sql`null::uuid`
  const s = await tx.execute<{ id: string; number: number }>(sql`
    select id, number from subscriptions where organization_id = ${organizationId}
      and id in (${ids(subs)})`)
  const c = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from contacts where organization_id = ${organizationId}
      and id in (${ids(contacts)})`)
  const p = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from projects where organization_id = ${organizationId}
      and id in (${ids(projectIds)})`)
  return {
    sub: new Map(s.rows.map((r) => [r.id, subscriptionRef(r.number)])),
    contact: new Map(c.rows.map((r) => [r.id, r.name])),
    project: new Map(p.rows.map((r) => [r.id, r.name])),
  }
}

/** One worked-out line's detail, a page at a time: sale (or vendor), project, amount. */
export async function workedOutDetail(
  ctx: OpeningsCtx,
  input: z.output<typeof workedOutLinesInput>,
) {
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, input.entityId)
    const round = await latestRound(tx, ctx.organizationId, company.id)
    const books = await booksFacts(tx, ctx.organizationId, company.id)
    const empty = { items: [] as DetailRow[], page: input.page, pageSize: input.pageSize, total: 0 }
    if (!round) return empty
    // Round 1 holds the worked-out lines; an adjustment shows round 1's.
    const first =
      round.round === 1
        ? round
        : (
            await tx
              .select()
              .from(openingBalances)
              .where(
                and(
                  eq(openingBalances.organizationId, ctx.organizationId),
                  eq(openingBalances.entityId, company.id),
                  eq(openingBalances.round, 1),
                ),
              )
          )[0]
    if (!first) return empty
    const startOn = first.startOn ?? books?.ledgerStartOn ?? null
    // With the undone imports' offsets once posted, so a sale taken out nets to nothing.
    const worked = await workedOutOf(tx, ctx.organizationId, first, startOn, { undone: true })
    const mine = worked.lines.filter((l) => l.kind === input.kind)
    const offset = (input.page - 1) * input.pageSize
    const page = mine.slice(offset, offset + input.pageSize)
    const names = await labels(
      tx,
      ctx.organizationId,
      [...new Set(page.flatMap((l) => (l.dims.subscriptionId ? [l.dims.subscriptionId] : [])))],
      [...new Set(page.flatMap((l) => (l.dims.contactId ? [l.dims.contactId] : [])))],
      [...new Set(page.flatMap((l) => (l.dims.projectId ? [l.dims.projectId] : [])))],
    )
    const items = page.map((l) => {
      const sale = l.dims.subscriptionId ? names.sub.get(l.dims.subscriptionId) : undefined
      const who = l.dims.contactId ? names.contact.get(l.dims.contactId) : undefined
      const label = [sale, who].filter(Boolean).join(' · ') || 'Removed by import undo'
      return {
        label,
        projectName: l.dims.projectId ? (names.project.get(l.dims.projectId) ?? null) : null,
        side: l.side,
        currency: l.currency as Currency,
        amount: l.amount,
        ngn: l.ngn,
      }
    })
    return { ...empty, items, total: mine.length }
  })
}
