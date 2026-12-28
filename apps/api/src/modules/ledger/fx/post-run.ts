import {
  lagosTodayIso,
  type PostRevaluationInput,
  type PostRevaluationResult,
  REVALUATION_CHANGED_MESSAGE,
  revaluationArchivedMessage,
  revaluationDateLabel,
  revaluationPostedNotice,
} from '@vento/shared'
import { actorOf, type ServiceContext } from '@/access/context'
import { eachChunk } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import { fxRevaluationLines, fxRevaluations } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks } from '../books'
import { booksForUpdate } from '../close/lock'
import { type Company, companyInScopeForRead } from '../openings/round'
import { post } from '../post'
import type { WorkedOut } from './figures'
import { workOut } from './figures'
import { assertHeld, holdUnitRows } from './hold-units'
import { assertFewEnough } from './preview'
import { runSummaries } from './runs-read'
import { booksBlock, figuresBlock, kindOf, type RevaluationBooks, refusal } from './state'
import { readUnits } from './units'

// `fx.revaluation.post` (Finance slice 7 plan §5 "Post", decision 0078). One write transaction:
//   1. The company in scope and live; the date's kind.
//   2. The company's posting lock, shared (holdBooks); the units' projects, buyers and sales FOR
//      KEY SHARE (hold-units.ts: holdBooks' order, so no deadlock with project writers or money
//      paths); then the books row FOR UPDATE: postings in
//      flight finish first (each holds it FOR SHARE) and new ones wait the few milliseconds the
//      run takes, so the balances read here are the ones posted against (slice 6's lock order).
//   3. Re-checked under it: started, catch-up finished and not stopped; a month-end not locked,
//      after the start and reached in Lagos; the start with nothing locked.
//   4. The rates chosen, held FOR SHARE (a correction or withdrawal waits for this run).
//   5. The figures again; the preview's digest must match.
//   6. The run, then every unit examined as its inputs (before the posting link: 0105 refuses an
//      input once the run has posted), then the entry built from those inputs alone.
//   7. The audit, in the same transaction.

export type PostRunCtx = ServiceContext

type BooksRow = NonNullable<Awaited<ReturnType<typeof booksForUpdate>>>

function booksOf(company: Company, b: BooksRow | null): RevaluationBooks {
  const state = !b?.started_at
    ? 'not_started'
    : b.catch_up_stopped_at
      ? 'stopped'
      : b.catch_up_finished_at
        ? 'ready'
        : 'posting'
  return {
    companyName: company.name,
    ledgerStartOn: b?.ledger_start_on ?? null,
    state,
    lockedThrough: b?.locked_through ?? null,
  }
}

/** The run and its inputs (every unit examined, in the preview's order). */
async function writeRun(
  tx: DbOrTx,
  ctx: PostRunCtx,
  company: Company,
  kind: 'month_end' | 'start',
  on: string,
  w: WorkedOut,
): Promise<string> {
  const [run] = await tx
    .insert(fxRevaluations)
    .values({
      organizationId: ctx.organizationId,
      entityId: company.id,
      kind,
      revaluedOn: on,
      postedByUserId: ctx.user.id,
    })
    .returning({ id: fxRevaluations.id })
  if (!run) throw new Error('revaluation: the run was not written')
  const rows = w.units.map((u, i) => {
    // figuresBlock refused a unit without a rate or figures before this point.
    if (!u.rate || u.newNgn === null || u.difference === null) {
      throw new Error('revaluation: a unit without figures')
    }
    return {
      organizationId: ctx.organizationId,
      entityId: company.id,
      revaluationId: run.id,
      position: i + 1,
      accountId: u.accountId,
      currency: u.currency,
      subscriptionId: u.subscriptionId,
      contactId: u.contactId,
      projectId: u.projectId,
      collectionAccountId: u.collectionAccountId,
      currencyBalance: u.balance,
      carryingNgn: u.carrying,
      fxRateId: u.rate.id,
      fxRate: u.rate.rate,
      fxRateSource: u.rate.source,
      fxRateDate: u.rate.date,
      newNgn: u.newNgn,
      differenceNgn: u.difference,
    }
  })
  await eachChunk(rows, (chunk) => tx.insert(fxRevaluationLines).values(chunk))
  return run.id
}

/** The company in scope, refusing an archived one in words (its books stay readable). */
async function liveCompany(tx: DbOrTx, ctx: PostRunCtx, entityId: string): Promise<Company> {
  const company = await companyInScopeForRead(tx, ctx, entityId)
  if (company.archived) {
    throw conflict('entity_archived', revaluationArchivedMessage(company.name))
  }
  return { id: company.id, name: company.name }
}

export async function postRevaluation(
  ctx: PostRunCtx,
  input: PostRevaluationInput,
  today: string = lagosTodayIso(),
): Promise<PostRevaluationResult> {
  const org = ctx.organizationId
  const done = await ctx.db.transaction(async (tx) => {
    const company = await liveCompany(tx, ctx, input.entityId)
    await holdBooks(tx, org, company.id)
    const held = await holdUnitRows(tx, org, await readUnits(tx, org, company.id, input.on))
    const books = booksOf(company, await booksForUpdate(tx, org, company.id))
    const kind = kindOf(input.on, books.ledgerStartOn)
    const early = booksBlock(books, kind, input.on, today)
    if (early) throw refusal(early, books, input.on, null)
    const w = await workOut(
      tx,
      { organizationId: org, entityId: company.id, on: input.on },
      input.rates ?? [],
      { lock: true },
    )
    assertFewEnough(w)
    assertHeld(held, w.units)
    const late = figuresBlock(w)
    if (late) throw refusal(late, books, input.on, w)
    if (w.digest !== input.digest) {
      throw conflict('revaluation_changed', REVALUATION_CHANGED_MESSAGE)
    }
    const runId = await writeRun(tx, ctx, company, kind, input.on, w)
    const posted = await post(
      tx,
      { organizationId: org, ...actorOf(ctx) },
      {
        source: kind === 'start' ? 'opening_revaluation' : 'fx_revaluation',
        id: runId,
        event: 'posted',
      },
    )
    if (posted.outcome !== 'posted') throw new Error(`revaluation: posting ${posted.outcome}`)
    const [run] = await runSummaries(tx, {
      organizationId: org,
      entityId: company.id,
      runId,
      limit: 1,
    })
    if (!run) throw new Error('revaluation: the run was not read back')
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.revaluation.posted',
      actor: actorOf(ctx),
      target: { type: 'entity', id: company.id, label: company.name },
      after: { revaluedOn: input.on, kind, entry: run.number, net: w.net },
      metadata: {
        entityId: company.id,
        revaluationId: runId,
        entryId: run.entryId,
        entryNumber: run.number,
        kind,
        revaluedOn: input.on,
        onText: revaluationDateLabel(kind, input.on),
        changed: w.changed,
        net: w.net,
        currencies: w.rates.map((r) => ({
          currency: r.currency,
          rate: r.chosen?.rate ?? null,
          source: r.chosen?.source ?? null,
          date: r.chosen?.date ?? null,
          net: w.totals.find((t) => t.currency === r.currency)?.net ?? '0.00',
        })),
      },
    })
    return { run, kind }
  })
  return {
    run: done.run,
    notice: revaluationPostedNotice(done.kind, input.on, done.run.number, done.run.net),
  }
}
