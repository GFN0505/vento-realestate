import {
  isMonthStart,
  type LockResult,
  lagosTodayIso,
  lockChangedMessage,
  lockNotStartedMessage,
  monthsText,
  NOT_MONTH_START_MESSAGE,
  notLockedMessage,
  type ReopenInput,
  reopenWaitingMessage,
} from '@vento/shared'
import { actorOf, type ServiceContext } from '@/access/context'
import { expireOnRead, requestOrRun } from '@/approvals/engine'
import type { AfterCommit } from '@/approvals/plugin'
import type { EmailMessage } from '@/email/mailer'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks } from '../books'
import { companyInScopeForRead } from '../openings/round'
import { reopenPlugin } from './approvals'
import { booksForUpdate, liveCompany } from './lock'
import { companyLockFor, pendingReopen } from './status'

// **Reopen** from a month (Finance slice 6 plan §5 "Reopen request", decision 0075): Accounting
// edit asks, with a reason; *Reopen a month* decides (Owner by default, refused with no rule, a
// sole owner confirms their own). The request carries the lock date seen, so its execute lands
// only on that lock. One pending reopen per company (the engine's subject). Nothing else is
// stored while it waits; the lock can't move forward meanwhile (lock.ts refuses `reopen_waiting`).

export type Reopened = LockResult & { emails: EmailMessage[]; afterCommit: AfterCommit | null }

export async function requestReopen(
  ctx: ServiceContext,
  input: ReopenInput,
  today: string = lagosTodayIso(),
): Promise<Reopened> {
  if (!isMonthStart(input.from)) throw badRequest('not_month_start', NOT_MONTH_START_MESSAGE)
  const outcome = await ctx.db.transaction(async (tx) => {
    // An unswept request past its 7 days doesn't count as the company's pending reopen.
    await expireOnRead(tx, ctx.organizationId)
    const company = await liveCompany(tx, ctx, input.entityId)
    // Lock's order (lock.ts): the posting lock shared, then the books row FOR UPDATE. A sole
    // owner's request runs at once and writes the date; taking only FOR SHARE here would let two
    // such requests deadlock on the upgrade.
    await holdBooks(tx, ctx.organizationId, company.id)
    const books = await booksForUpdate(tx, ctx.organizationId, company.id)
    if (!books?.started_at) throw conflict('books_not_started', lockNotStartedMessage(company.name))
    const locked = books.locked_through
    const start = books.ledger_start_on
    if (!locked || input.from > locked || (start !== null && input.from <= start)) {
      throw conflict('not_locked', notLockedMessage(input.from))
    }
    if (locked !== input.seenLockedThrough) {
      throw conflict('lock_changed', lockChangedMessage(company.name))
    }
    // One reopen waits per company, for everyone: a sole owner's own would otherwise run at once
    // past someone else's, leaving theirs to linger (the engine only refuses a second *request*).
    const waiting = await pendingReopen(tx, ctx.organizationId, company.id)
    if (waiting) throw conflict('reopen_waiting', reopenWaitingMessage(waiting.from))
    const span = { from: input.from, through: locked }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.period.reopen_requested',
      actor: actorOf(ctx),
      target: { type: 'entity', id: company.id, label: company.name },
      metadata: {
        entityId: company.id,
        span: monthsText(span),
        from: input.from,
        lockedThrough: locked,
        reason: input.reason,
      },
    })
    const payload = {
      entityId: company.id,
      from: input.from,
      lockedThrough: locked,
      reason: input.reason,
    }
    // The approval's Why? is the note when given, else the reopen's own reason.
    return requestOrRun(tx, ctx, reopenPlugin, {
      payload,
      reason: input.note?.trim() || input.reason,
    })
  })
  const company = await companyInScopeForRead(ctx.db, ctx, input.entityId)
  return {
    company: await companyLockFor(ctx.db, ctx, company, today),
    notice: outcome.ran ? outcome.result.notice : outcome.notice,
    emails: outcome.ran ? outcome.result.emails : outcome.emails,
    afterCommit: outcome.ran ? outcome.result.afterCommit : null,
  }
}
