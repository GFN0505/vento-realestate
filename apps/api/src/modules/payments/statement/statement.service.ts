import { hasPermission, STATEMENT_WORDS, type StatementSnapshot } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import { assertModulePermission } from '@/access/assert-permission'
import { actorOf, type ServiceContext } from '@/access/context'
import { contacts, subscriptions } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { renderPdf } from '@/documents/pdf/render'
import { StatementDocument } from '@/documents/pdf/statement'
import { type Mailer, withSafeHeaders } from '@/email/mailer'
import { statementEmail } from '@/email/templates/statement'
import { errorSummary } from '@/lib/error-summary'
import { conflict } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { statementSnapshot } from './statement-snapshot'

// The statement of account (Sales slice 7 plan §5): drawn when asked, never stored (question 12),
// and every issue audited (`finance.statement.issued`, the subscription with the as-at day and
// how it went out; never the buyer's details). Sales view or Finance view may draw it (spec:
// "Sales view and Finance view"); the sale's company and project limits apply (NOT_FOUND).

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

/** "SUB-0098 statement 2026-12-15.pdf". */
export const statementFileName = (s: StatementSnapshot) =>
  `${s.subscriptionNumber} statement ${s.asAt}.pdf`

async function draw(ctx: StatementServiceCtx, s: StatementSnapshot): Promise<Uint8Array> {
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

async function audit(
  ctx: StatementServiceCtx,
  subscriptionId: string,
  s: StatementSnapshot,
  delivery: 'download' | 'email',
) {
  const [sub] = await ctx.db
    .select({ entityId: subscriptions.entityId, projectId: subscriptions.projectId })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.id, subscriptionId),
      ),
    )
  await recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'finance.statement.issued',
    actor: actorOf(ctx),
    target: { type: 'subscription', id: subscriptionId, label: s.subscriptionNumber },
    metadata: {
      asAt: s.asAt,
      delivery,
      entityId: sub?.entityId ?? null,
      projectId: sub?.projectId ?? null,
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
  const s = await statementSnapshot(ctx, subscriptionId, today)
  const bytes = await draw(ctx, s)
  await audit(ctx, subscriptionId, s, 'download')
  return new File([bytes], statementFileName(s), { type: PDF })
}

/** The sale's buyer's email, or null: only this sale's buyer, never anyone else. */
async function buyerEmail(ctx: StatementServiceCtx, subscriptionId: string) {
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
 * Emails the statement to the sale's buyer (the scope is checked before anything is read).
 * CONFLICT `no_email`, `pdf_failed`. A send that fails is reported, never thrown, and not audited.
 */
export async function emailStatement(
  ctx: StatementServiceCtx,
  mailer: Mailer,
  subscriptionId: string,
  today: string,
): Promise<{ emailed: 'sent' | 'failed' }> {
  await assertCanSee(ctx)
  const s = await statementSnapshot(ctx, subscriptionId, today)
  const to = await buyerEmail(ctx, subscriptionId)
  if (!to) throw conflict('no_email', STATEMENT_WORDS.noEmail)
  const bytes = await draw(ctx, s)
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
    return { emailed: 'failed' }
  }
  await audit(ctx, subscriptionId, s, 'email')
  return { emailed: 'sent' }
}
