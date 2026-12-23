import type { DbOrTx } from '@/db/client'
import { type Mailer, withSafeHeaders } from '@/email/mailer'
import { type NewScheduleTotals, newScheduleEmail } from '@/email/templates/new-schedule'
import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import { type AuditActor, recordAudit } from '@/modules/audit/audit.service'
import type { Storage } from '@/storage'
import { buyerEmail, drawStatement, statementFileName } from './statement.service'
import { loadStatementForSystem } from './statement-snapshot'

// The statement emailed by the system once a reschedule is approved (Sales slice 8 plan §5, spec
// *Buyer notice*): after the approving transaction commits, to the sale's buyer only, as the
// new-schedule email with the statement as at today attached, on the plan's company letterhead
// (decision 0045). No caller and no permission: the sale's id comes from the approved reschedule,
// never from input. Audited as a statement issue with reason `rescheduled`, which the buyer's
// 3-a-day limit skips. It never throws: a failure is reported so the approver's toast and the
// maker's email can say so, and the schedule stands either way.

export type SystemSendDeps = {
  db: DbOrTx
  mailer: Mailer
  storage: Storage
  org: { id: string; name: string }
  /** The approval request that ran the reschedule, for the audit event and the logs. */
  approvalRequestId: string
  /** The HTTP request that decided it, when known (the logger's `requestId`). */
  requestId?: string
}

export type SystemSendSale = {
  subscriptionId: string
  /** The approved reschedule's figures, for the email's first lines. */
  totals: NewScheduleTotals
  callName: string
}

export type SystemSendOutcome = 'sent' | 'failed' | 'no_email'

const SYSTEM: AuditActor = { userId: null, name: 'System' }
const PDF = 'application/pdf'

type Statement = Awaited<ReturnType<typeof loadStatementForSystem>>

/** What happened, and the statement once the sale was read (its company and project). */
type Sent = { outcome: SystemSendOutcome; st: Statement | null }

async function send(deps: SystemSendDeps, sale: SystemSendSale, today: string, got: Sent) {
  // The sale first, in this organization only: another organization's id is NOT_FOUND (failed),
  // never "no email".
  got.st = await loadStatementForSystem(deps.db, deps.org, sale.subscriptionId, today)
  const st = got.st
  const to = await buyerEmail({ db: deps.db, organizationId: deps.org.id }, sale.subscriptionId)
  if (!to) {
    got.outcome = 'no_email'
    return
  }
  const s = st.snapshot
  const bytes = await drawStatement(
    { db: deps.db, organizationId: deps.org.id, storage: deps.storage },
    s,
  )
  const replyTo = s.brand.contact?.email
  const result = await deps.mailer.send(
    withSafeHeaders({
      to: to.toLowerCase(),
      ...newScheduleEmail({ statement: s, totals: sale.totals, callName: sale.callName }),
      tag: 'reschedule',
      fromName: s.company.name,
      // Decision 0045: replies reach the developer, never a Vento Real Estate box.
      ...(replyTo && { replyTo: { name: s.company.name, email: replyTo } }),
      attachments: [{ name: statementFileName(s), contentType: PDF, content: bytes }],
    }),
  )
  if (result.status !== 'sent') {
    // `skipped` (the staging allow-list) didn't reach the buyer either: say so, as a failure.
    logger.warn('New schedule email not sent', {
      organizationId: deps.org.id,
      status: result.status,
      ...(result.status === 'failed' && { kind: result.kind }),
    })
    return
  }
  got.outcome = 'sent'
}

/**
 * Every outcome is audited as System, so the trail answers "was the buyer told?" (security L3):
 * `finance.statement.issued` when it went; `finance.statement.not_issued` with its `outcome`
 * otherwise, an action of its own so it never counts towards the 3 a day nor reads as issued.
 */
function auditOutcome(deps: SystemSendDeps, sale: SystemSendSale, st: Statement, sent: Sent) {
  const s = st.snapshot
  const metadata = {
    asAt: s.asAt,
    reason: 'rescheduled',
    approvalRequestId: deps.approvalRequestId,
    entityId: st.entityId,
    projectId: st.projectId,
  }
  return recordAudit(deps.db, {
    organizationId: deps.org.id,
    actor: SYSTEM,
    target: { type: 'subscription', id: sale.subscriptionId, label: s.subscriptionNumber },
    ...(sent.outcome === 'sent'
      ? { action: 'finance.statement.issued', metadata: { ...metadata, delivery: 'email' } }
      : {
          action: 'finance.statement.not_issued',
          metadata: { ...metadata, outcome: sent.outcome },
        }),
  })
}

const logged = (deps: SystemSendDeps, message: string, error: unknown) =>
  logger.error(message, {
    organizationId: deps.org.id,
    approvalRequestId: deps.approvalRequestId,
    ...(deps.requestId && { requestId: deps.requestId }),
    ...errorSummary(error),
  })

/** Emails the new schedule to the buyer. Never throws: 'sent', 'failed' or 'no_email'. */
export async function emailStatementAsSystem(
  deps: SystemSendDeps,
  sale: SystemSendSale,
  today: string,
): Promise<SystemSendOutcome> {
  const got: Sent = { outcome: 'failed', st: null }
  try {
    await send(deps, sale, today, got)
  } catch (error) {
    // A mailer that throws, a PDF that won't draw, a read that fails: the schedule stands.
    got.outcome = 'failed'
    logged(deps, 'New schedule email failed', error)
  }
  // Only a sale this organization read is audited: an id it couldn't read (another
  // organization's, or a failed read) has no company to file it under, and is logged above.
  if (got.st) {
    // An audit write that fails is logged, never reported as a failed send.
    await auditOutcome(deps, sale, got.st, got).catch((error: unknown) =>
      logged(deps, 'New schedule email audit failed', error),
    )
  }
  return got.outcome
}
