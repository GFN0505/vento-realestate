import {
  hasPermission,
  STATEMENT_EMAILS_PER_DAY,
  STATEMENT_WORDS,
  type StatementSnapshot,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import { assertModulePermission } from '@/access/assert-permission'
import { actorOf, type ServiceContext } from '@/access/context'
import { auditEvents, contacts, subscriptions } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { renderPdf } from '@/documents/pdf/render'
import { StatementDocument } from '@/documents/pdf/statement'
import { type Mailer, withSafeHeaders } from '@/email/mailer'
import { statementEmail } from '@/email/templates/statement'
import { errorSummary } from '@/lib/error-summary'
import { conflict } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadStatement, type Statement } from './statement-snapshot'

// The statement of account (Sales slice 7 plan §5): drawn when asked, never stored (question 12),
// and every issue audited (`finance.statement.issued`, the subscription with the as-at day and
// how it went out; never the buyer's details). Sales view or Finance view may download it (spec:
// "Sales view and Finance view"); emailing the buyer needs Sales create or Finance edit, as
// emailing a letter does. The sale's company and project limits apply (NOT_FOUND).

export type StatementServiceCtx = Pick<
  ServiceContext,
  'db' | 'organizationId' | 'organizationName' | 'member' | 'user' | 'storage'
>

const PDF = 'application/pdf'

const pdfFailed = () => conflict('pdf_failed', "We couldn't make the statement. Try again.")

/** Sales view or Finance view: either reads a sale's money. FORBIDDEN otherwise (Finance's words). */
async function assertCanSee(ctx: StatementServiceCtx): Promise<void> {
  const p = ctx.member.permissions
  if (hasPermission(p, 'sales', 'view') || hasPermission(p, 'finance', 'view')) return
  await assertModulePermission(ctx, 'finance', 'view', 'see statements of account')
}

/** Sales create or Finance edit: who may write to a buyer (as Email letter). */
async function assertCanEmail(ctx: StatementServiceCtx): Promise<void> {
  const p = ctx.member.permissions
  if (hasPermission(p, 'sales', 'create') || hasPermission(p, 'finance', 'edit')) return
  await assertModulePermission(ctx, 'sales', 'create', 'email statements to buyers')
}

/** "SUB-0098 statement 2026-12-15.pdf". */
export const statementFileName = (s: StatementSnapshot) =>
  `${s.subscriptionNumber} statement ${s.asAt}.pdf`

/** The PDF bytes. Needs the organization and its storage (the logo) only, so the system can draw. */
export async function drawStatement(
  ctx: Pick<StatementServiceCtx, 'db' | 'organizationId' | 'storage'>,
  s: StatementSnapshot,
): Promise<Uint8Array> {
  try {
    const logo = await loadLogo(ctx.db, ctx.storage, ctx.organizationId, s.brand.logoFileId)
    return await renderPdf(
      createElement(StatementDocument, {
        snapshot: s,
        logo: logo
          ? {
              data: logo.bytes,
              format: logo.kind === 'png' ? 'png' : 'jpg',
              width: logo.width,
              height: logo.height,
            }
          : null,
      }),
    )
  } catch (error) {
    logger.error('Statement PDF render failed', {
      organizationId: ctx.organizationId,
      ...errorSummary(error),
    })
    throw pdfFailed()
  }
}

function audit(
  ctx: StatementServiceCtx,
  subscriptionId: string,
  st: Statement,
  delivery: 'download' | 'email',
) {
  return recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'finance.statement.issued',
    actor: actorOf(ctx),
    target: { type: 'subscription', id: subscriptionId, label: st.snapshot.subscriptionNumber },
    metadata: {
      asAt: st.snapshot.asAt,
      delivery,
      entityId: st.entityId,
      projectId: st.projectId,
    },
  })
}

/** The statement PDF, drawn now. CONFLICT `pdf_failed`. */
export async function statementPdf(
  ctx: StatementServiceCtx,
  subscriptionId: string,
  today: string,
): Promise<File> {
  await assertCanSee(ctx)
  const st = await loadStatement(ctx, subscriptionId, today)
  const bytes = await drawStatement(ctx, st.snapshot)
  await audit(ctx, subscriptionId, st, 'download')
  return new File([bytes], statementFileName(st.snapshot), { type: PDF })
}

/** The sale's buyer's email, or null: only this sale's buyer, never anyone else. */
export async function buyerEmail(
  ctx: Pick<StatementServiceCtx, 'db' | 'organizationId'>,
  subscriptionId: string,
) {
  const [row] = await ctx.db
    .select({ email: contacts.email })
    .from(subscriptions)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.id, subscriptionId),
        sql`${contacts.email} is not null`,
      ),
    )
  return row?.email ?? null
}

/**
 * Statements emailed for this sale on `today` (Lagos), from the audit trail: it survives a
 * restart, unlike the per-person rate limit. The system's new-schedule send after a reschedule
 * (actor System, reason `rescheduled`) never counts: the buyer can still be sent 3 that day (Sales slice 8).
 */
async function emailedToday(ctx: StatementServiceCtx, subscriptionId: string, today: string) {
  const [row] = await ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, ctx.organizationId),
        eq(auditEvents.targetType, 'subscription'),
        eq(auditEvents.targetId, subscriptionId),
        eq(auditEvents.action, 'finance.statement.issued'),
        sql`${auditEvents.metadata}->>'delivery' = 'email'`,
        // Only the system's own send is free (security L1): a member's event never is.
        sql`not (${auditEvents.actorUserId} is null and coalesce(${auditEvents.metadata}->>'reason', '') = 'rescheduled')`,
        sql`(${auditEvents.createdAt} at time zone 'Africa/Lagos')::date = ${today}::date`,
      ),
    )
  return row?.n ?? 0
}

/**
 * Emails the statement to the sale's buyer (the scope is checked before anything is read).
 * CONFLICT `no_email`, `recently_sent`, `pdf_failed`. A send that fails or is skipped is reported,
 * never thrown, and not audited (so it doesn't count towards the day's cap).
 */
export async function emailStatement(
  ctx: StatementServiceCtx,
  mailer: Mailer,
  subscriptionId: string,
  today: string,
): Promise<{ emailed: 'sent' | 'failed' | 'skipped' }> {
  await assertCanEmail(ctx)
  const st = await loadStatement(ctx, subscriptionId, today)
  const to = await buyerEmail(ctx, subscriptionId)
  if (!to) throw conflict('no_email', STATEMENT_WORDS.noEmail)
  if ((await emailedToday(ctx, subscriptionId, today)) >= STATEMENT_EMAILS_PER_DAY) {
    throw conflict('recently_sent', STATEMENT_WORDS.recentlySent)
  }
  const s = st.snapshot
  const bytes = await drawStatement(ctx, s)
  const replyTo = s.brand.contact?.email
  const result = await mailer.send(
    withSafeHeaders({
      to: to.toLowerCase(),
      ...statementEmail(s),
      tag: 'statement',
      fromName: s.company.name,
      // Decision 0045: replies reach the developer, never a Vento Real Estate box.
      ...(replyTo && { replyTo: { name: s.company.name, email: replyTo } }),
      attachments: [{ name: statementFileName(s), contentType: PDF, content: bytes }],
    }),
  )
  if (result.status !== 'sent') {
    logger.warn('Statement email not sent', {
      organizationId: ctx.organizationId,
      status: result.status,
      ...(result.status === 'failed' && { kind: result.kind }),
    })
    return { emailed: result.status === 'skipped' ? 'skipped' : 'failed' }
  }
  await audit(ctx, subscriptionId, st, 'email')
  return { emailed: 'sent' }
}
