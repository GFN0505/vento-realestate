import {
  adjustNotStartedMessage,
  isMonthEnd,
  lagosTodayIso,
  MONEY_LIMIT,
  moneyText,
  NOTHING_TO_SEND_MESSAGE,
  notBalancedMessage,
  OPENING_SENT_MESSAGE,
  OPENINGS_LOCKED_MESSAGE,
  OPENINGS_POSTED_MESSAGE,
  type OpeningRound,
  START_NOT_PAST_MESSAGE,
  START_NOT_SET_MESSAGE,
  type sendOpeningsInput,
  TOO_MANY_LINES_MESSAGE,
  TOTALS_TOO_LARGE_MESSAGE,
  toMoneyString,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { requestOrRun } from '@/approvals/engine'
import type { AfterCommit } from '@/approvals/plugin'
import { openingBalances } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { ensureLedgerReady } from '../chart-setup'
import { openingsPlugin } from './approvals'
import {
  booksFacts,
  companyInScope,
  latestRound,
  OPENINGS_STALE_MESSAGE,
  readRound,
  totalsOf,
  typedDraftLine,
  typedRows,
} from './round'
import { lockCompanyExclusive } from './start'
import { fxAfterStart, rateAfterStart } from './typed'
import { countedGrnIds, fingerprint, workedOutLines } from './worked-out'

// Send for approval (Finance slice 3 plan §5 "Send", decision 0068):
//   1. The company's posting lock, exclusive: waits for postings in flight and holds new ones, so
//      a receipt recorded at the same moment either commits first and is counted, or waits and is
//      refused by the freeze.
//   2. The books row and the round, FOR UPDATE; the round a draft at the version the person saw,
//      with something on it, balanced, its start a month-end before today; round 1 before the
//      books start, adjustments after, with no month locked.
//   3. Round 1: the worked-out lines counted now; the counted deliveries, the fingerprint, the
//      start and the total frozen on the round; `opening_sent_at` set (the freeze).
//   4. requestOrRun: a request waits for the owner, or (a sole owner) the approval runs now.

/** `journal_entries.line_count` is a smallint (plan §12). */
const MAX_LINES = 30_000

type Input = z.output<typeof sendOpeningsInput>

export type Sent = {
  round: OpeningRound
  notice: string
  emails: EmailMessage[]
  afterCommit: AfterCommit | null
}

/**
 * Sends the open round for approval. CONFLICT `stale`, `opening_sent`, `opening_posted`,
 * `not_balanced`, `start_not_set`, `nothing_to_send`, `books_locked`, `not_started`,
 * `too_many_lines`, and the engine's `no_rule`; BAD_REQUEST `start_not_past`, `fx_after_start`,
 * `reason_required`.
 */
export async function sendOpenings(ctx: ServiceContext, input: Input): Promise<Sent> {
  await ctx.db.transaction((tx) =>
    ensureLedgerReady(tx, { organizationId: ctx.organizationId, ...actorOf(ctx) }),
  )
  return ctx.db.transaction(async (tx) => {
    const org = ctx.organizationId
    const company = await companyInScope(tx, ctx, input.entityId)
    await lockCompanyExclusive(tx, org, company.id)
    const books = await booksFacts(tx, org, company.id, true)
    const round = await latestRound(tx, org, company.id, true)
    if (!books || !round) throw conflict('stale', OPENINGS_STALE_MESSAGE)
    if (round.status === 'sent') throw conflict('opening_sent', OPENING_SENT_MESSAGE)
    if (round.status === 'posted') throw conflict('opening_posted', OPENINGS_POSTED_MESSAGE)
    if (round.version !== input.version) throw conflict('stale', OPENINGS_STALE_MESSAGE)
    const first = round.round === 1
    const startOn = books.ledgerStartOn
    if (!startOn) throw conflict('start_not_set', START_NOT_SET_MESSAGE)
    if (first) {
      if (!isMonthEnd(startOn) || startOn >= lagosTodayIso()) {
        throw badRequest('start_not_past', START_NOT_PAST_MESSAGE)
      }
    } else {
      if (!books.startedAt) throw conflict('not_started', adjustNotStartedMessage(company.name))
      if (books.lockedThrough) throw conflict('books_locked', OPENINGS_LOCKED_MESSAGE)
    }
    const scope = { organizationId: org, entityId: company.id, startOn }
    const counted = first ? await countedGrnIds(tx, scope) : []
    const worked = first
      ? await workedOutLines(tx, { ...scope, countedGrnIds: counted })
      : { lines: [] }
    const typed = await typedRows(tx, org, round.id)
    // A line typed before the start moved later: its rate can't value a balance at the start.
    if (typed.some((r) => rateAfterStart(r.fx_rate_date, startOn))) throw fxAfterStart(startOn)
    const lines = [...typed.map(typedDraftLine), ...worked.lines]
    if (lines.length === 0) throw conflict('nothing_to_send', NOTHING_TO_SEND_MESSAGE)
    if (lines.length > MAX_LINES) throw conflict('too_many_lines', TOO_MANY_LINES_MESSAGE)
    const totals = totalsOf(lines)
    if (totals.debits.gt(MONEY_LIMIT) || totals.credits.gt(MONEY_LIMIT)) {
      throw badRequest('amount_too_large', TOTALS_TOO_LARGE_MESSAGE, { field: 'amount' })
    }
    if (!totals.net.isZero()) {
      throw conflict('not_balanced', notBalancedMessage(moneyText(totals.net.abs(), 'NGN')))
    }
    const [sent] = await tx
      .update(openingBalances)
      .set({
        status: 'sent',
        sentAt: sql`now()`,
        sentByUserId: ctx.user.id,
        startOn,
        fingerprint: first ? fingerprint(worked.lines) : null,
        countedGrnIds: counted,
        totalDebits: toMoneyString(totals.debits),
        version: sql`${openingBalances.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(openingBalances.organizationId, org), eq(openingBalances.id, round.id)))
      .returning()
    if (!sent) throw new Error('opening round vanished under its lock')
    if (first) {
      await tx.execute(sql`update books_settings set opening_sent_at = now(), updated_at = now()
        where organization_id = ${org} and entity_id = ${company.id}`)
    }
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.opening_balances.requested',
      actor: actorOf(ctx),
      target: { type: 'opening_balance', id: round.id, label: company.name },
      metadata: {
        entityId: company.id,
        round: round.round,
        startOn,
        typedLines: typed.length,
        workedOutLines: worked.lines.length,
        countedDeliveries: counted.length,
        totalDebits: toMoneyString(totals.debits),
      },
    })
    const outcome = await requestOrRun(tx, ctx, openingsPlugin, {
      payload: { openingId: round.id, version: sent.version },
      reason: input.note ?? null,
    })
    if (!outcome.ran) {
      await tx
        .update(openingBalances)
        .set({ approvalRequestId: outcome.requestId })
        .where(and(eq(openingBalances.organizationId, org), eq(openingBalances.id, round.id)))
    }
    const after = await latestRound(tx, org, company.id)
    if (!after) throw new Error('opening round vanished under its lock')
    return {
      round: await readRound(tx, ctx, after),
      notice: outcome.ran ? outcome.result.notice : outcome.notice,
      emails: outcome.ran ? outcome.result.emails : outcome.emails,
      afterCommit: outcome.ran ? outcome.result.afterCommit : null,
    }
  })
}
