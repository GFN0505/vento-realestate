import {
  BANK_ITEM_DIRECTIONS,
  BANK_ITEM_LABELS,
  type BankItemOutput,
  type bankItemInput,
  journalRef,
  moneyText,
  type ReceiptFx,
  STATEMENT_MESSAGES,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  type Books,
  firstOpenDay,
  holdBooks,
  holdCitedRate,
  liveClearing,
  offeredRate,
  post,
  readBooks,
  sourceClosedError,
} from '@/modules/ledger/seam'
import { accountInScope } from './access'
import { STATEMENT_TARGET } from './commit'
import { assertLineOpen, type LineRow, lineInScope, lockLine } from './line'
import { lineRow } from './line-rows'

// **Record bank item** (Finance slice 14 plan §2 rule 10; decision 0095; spec line 172, Q11): on
// one statement line, by its direction, one of three templates that post at once with no
// approval, because the bank statement is the evidence: interest received (money in); bank
// charges, or WHT the bank deducted (money out). The amount is always the line's: no rate is
// coded, Vento posts what the bank took or paid.
//   - Dated the first open day on or after the bank's day (owner §13 Q2): a ₦50 charge in a locked
//     month never forces a reopen. Refused with the books not started, and on a line on or before
//     the books' start (inside the opening bank balance).
//   - A foreign account posts at the rate the person gave, else the rate offered for the bank's
//     day ("Add the GBP rate for 22 Nov 2026 first."); the bank's side stays in its currency so
//     the statement's balance check agrees.
//   - Refused while a clearing journal for the line waits for approval.
// One transaction, lock order: company posting lock (shared) → the line FOR UPDATE → books FOR
// SHARE → rates FOR SHARE → chart (post). The line is matched for good (0135), and the entry is
// the source `bank_item · recorded`, keyed on the line.

type Input = z.output<typeof bankItemInput>

/** A retried submit by the same person for the same template answers the entry already made. */
function replayOf(line: LineRow, ctx: ServiceContext, kind: Input['kind']): boolean {
  return (
    line.match === 'bank_item' && line.bankItemKind === kind && line.matchedByUserId === ctx.user.id
  )
}

async function entryOf(tx: DbOrTx, organizationId: string, lineId: string) {
  const r = await tx.execute<{ id: string; number: number }>(sql`
    select id, number from journal_entries
    where organization_id = ${organizationId} and source_type = 'bank_item'
      and source_id = ${lineId} and event = 'recorded'`)
  const e = r.rows[0]
  if (!e) throw new Error('bank item: the line is matched but its entry is missing')
  return { id: e.id, number: journalRef(e.number) }
}

/** The rate a foreign bank item posts at: the one given (dated by the bank's day), or offered. */
async function rateFor(
  tx: DbOrTx,
  organizationId: string,
  line: LineRow,
  given: ReceiptFx | null | undefined,
): Promise<ReceiptFx | null> {
  if (line.currency === 'NGN') {
    if (given) throw badRequest('fx_not_needed', 'Naira needs no rate.', { field: 'rate' })
    return null
  }
  if (given) {
    if (given.date > line.lineOn) {
      throw badRequest('fx_after_date', STATEMENT_MESSAGES.fx_after_line, { field: 'rate' })
    }
    return given
  }
  const offered = await offeredRate(tx, organizationId, line.currency, line.lineOn, {
    lock: 'share',
  })
  if (!offered) {
    throw conflict(
      'fx_rate_missing',
      STATEMENT_MESSAGES.fx_rate_missing(line.currency, line.lineOn),
    )
  }
  return { rate: offered.rate, source: offered.source, date: offered.date }
}

function assertItemable(line: LineRow, kind: Input['kind'], books: Books | null, company: string) {
  if (BANK_ITEM_DIRECTIONS[kind] !== line.direction) {
    throw conflict('template_direction', STATEMENT_MESSAGES.template_direction(kind))
  }
  if (!books?.startedAt) {
    throw conflict('books_not_started', STATEMENT_MESSAGES.books_not_started(company))
  }
  if (books.ledgerStartOn && line.lineOn <= books.ledgerStartOn) {
    throw conflict('line_before_start', STATEMENT_MESSAGES.line_before_start)
  }
}

/** Records the bank item. See the rules above. */
export async function recordBankItem(ctx: ServiceContext, input: Input): Promise<BankItemOutput> {
  return ctx.db
    .transaction(async (tx) => {
      const org = ctx.organizationId
      const seen = await lineInScope(tx, ctx, input.lineId)
      const account = await accountInScope(tx, ctx, seen.collectionAccountId)
      await holdBooks(tx, org, seen.entityId)
      const line = await lockLine(tx, ctx, input.lineId)
      if (replayOf(line, ctx, input.kind)) {
        return { line: await lineRow(tx, org, line.id), entry: await entryOf(tx, org, line.id) }
      }
      assertLineOpen(line)
      const live = await liveClearing(tx, org, { kind: 'statement_line', id: line.id })
      if (live?.waiting)
        throw conflict('clearing_waiting', STATEMENT_MESSAGES.clearing_waiting(live.by))
      const books = await readBooks(tx, org, line.entityId)
      assertItemable(line, input.kind, books, account.companyName)
      if (!books) throw new Error('bank item: the books were checked a moment ago')
      const postedOn = firstOpenDay(books, line.lineOn)
      const fx = await rateFor(tx, org, line, input.fx)
      if (fx)
        await holdCitedRate(tx, org, { currency: line.currency, date: fx.date, source: fx.source })
      await tx.execute(sql`update bank_statement_lines set match = 'bank_item',
        bank_item_kind = ${input.kind}::bank_item_kind, posted_on = ${postedOn}::date,
        fx_rate = ${fx?.rate ?? null}, fx_rate_source = ${fx?.source ?? null}::fx_rate_source,
        fx_rate_date = ${fx?.date ?? null}::date, matched_by_user_id = ${ctx.user.id},
        matched_at = now(), updated_at = now()
      where organization_id = ${org} and id = ${line.id} and match is null`)
      const actor = { organizationId: org, ...actorOf(ctx) }
      const posted = await post(tx, actor, { source: 'bank_item', id: line.id, event: 'recorded' })
      if (posted.outcome !== 'posted') throw new Error(`bank item: posting gave ${posted.outcome}`)
      const number = journalRef(posted.number)
      await recordAudit(tx, {
        organizationId: org,
        action: 'finance.bank_item.recorded',
        actor: actorOf(ctx),
        target: { type: STATEMENT_TARGET, id: line.statementId, label: account.label },
        after: {
          item: BANK_ITEM_LABELS[input.kind],
          amount: moneyText(line.amount, line.currency),
          journal: number,
        },
        // Ids and amounts only: never the narration (NDPA).
        metadata: {
          lineId: line.id,
          entityId: line.entityId,
          kind: input.kind,
          amount: line.amount,
          currency: line.currency,
          postedOn,
          entryId: posted.entryId,
          ...(fx && { fxRate: fx.rate, fxSource: fx.source, fxDate: fx.date }),
        },
      })
      return { line: await lineRow(tx, org, line.id), entry: { id: posted.entryId, number } }
    })
    .catch((error: unknown) => {
      // The month-locking trigger (0135 bank_item_open) in the same words as the service's check.
      throw sourceClosedError(error) ?? error
    })
}
