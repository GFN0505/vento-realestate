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

async function send(
  deps: SystemSendDeps,
  sale: SystemSendSale,
  today: string,
): Promise<SystemSendOutcome> {
  // The sale first, in this organization only: another organization's id is NOT_FOUND (failed),
  // never "no email".
  const st = await loadStatementForSystem(deps.db, deps.org, sale.subscriptionId, today)
  const to = await buyerEmail({ db: deps.db, organizationId: deps.org.id }, sale.subscriptionId)
  if (!to) return 'no_email'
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
    return 'failed'
  }
  // The buyer has it now: a failed audit write is logged, never reported as a failed send.
  await auditSend(deps, sale, st).catch((error: unknown) => {
    logger.error('New schedule email audit failed', {
      organizationId: deps.org.id,
      approvalRequestId: deps.approvalRequestId,
      ...(deps.requestId && { requestId: deps.requestId }),
      ...errorSummary(error),
    })
  })
  return 'sent'
}

function auditSend(
  deps: SystemSendDeps,
  sale: SystemSendSale,
  st: Awaited<ReturnType<typeof loadStatementForSystem>>,
) {
  const s = st.snapshot
  return recordAudit(deps.db, {
    organizationId: deps.org.id,
    action: 'finance.statement.issued',
    actor: SYSTEM,
    target: { type: 'subscription', id: sale.subscriptionId, label: s.subscriptionNumber },
    metadata: {
      asAt: s.asAt,
      delivery: 'email',
      reason: 'rescheduled',
      approvalRequestId: deps.approvalRequestId,
      entityId: st.entityId,
      projectId: st.projectId,
    },
  })
}

/** Emails the new schedule to the buyer. Never throws: 'sent', 'failed' or 'no_email'. */
export async function emailStatementAsSystem(
  deps: SystemSendDeps,
  sale: SystemSendSale,
  today: string,
): Promise<SystemSendOutcome> {
  try {
    return await send(deps, sale, today)
  } catch (error) {
    // A mailer that throws, a PDF that won't draw, a read that fails: the schedule stands.
    logger.error('New schedule email failed', {
      organizationId: deps.org.id,
      approvalRequestId: deps.approvalRequestId,
      ...(deps.requestId && { requestId: deps.requestId }),
      ...errorSummary(error),
    })
    return 'failed'
  }
}
