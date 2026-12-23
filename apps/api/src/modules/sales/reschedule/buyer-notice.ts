import { greetingName, RESCHEDULE_WORDS, subscriptionRef } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { AfterCommit } from '@/approvals/plugin'
import { webUrl } from '@/auth/hooks/deps'
import type { DbOrTx } from '@/db/client'
import { contacts } from '@/db/schema'
import { sendAll } from '@/email/mailer'
import type { NewScheduleTotals } from '@/email/templates/new-schedule'
import {
  type NotEmailedReason,
  rescheduleNotEmailedEmail,
} from '@/email/templates/reschedule-not-emailed'
import { emailStatementAsSystem } from '@/modules/payments/seam'
import type { SubscriptionRecord } from '../subscription-access'

// What happens after an approved reschedule commits (Sales slice 8 plan §5, spec *Buyer notice*):
// the buyer is emailed the new schedule with their statement (a system send), and the approver's
// toast says what actually happened. When it didn't go (the send failed, or the buyer has no
// email), whoever asked is emailed what to do next. The schedule stands either way.

const T = RESCHEDULE_WORDS.toasts

/**
 * "Tunde" for a person; a company buyer by its full name (as reminders greet them). Never throws:
 * it runs inside the approving transaction, and a greeting must never undo an approval. Without a
 * buyer row (the composite foreign key makes that impossible) it falls back to the sale's ref.
 */
async function callNameOf(tx: DbOrTx, organizationId: string, contactId: string, ref: string) {
  const [c] = await tx
    .select({ name: contacts.name, kind: contacts.kind })
    .from(contacts)
    .where(and(eq(contacts.organizationId, organizationId), eq(contacts.id, contactId)))
  return c ? greetingName(c.name, c.kind) : ref
}

/**
 * The after-commit step, built inside the approving transaction as the maker (`ctx`), so the
 * organization, its storage and the maker's address are captured before commit.
 */
export async function buyerNotice(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'organizationName' | 'storage' | 'user'>,
  sub: Pick<SubscriptionRecord, 'id' | 'number' | 'contactId'>,
  totals: NewScheduleTotals,
  approvalRequestId: string,
  today: string,
): Promise<AfterCommit> {
  const ref = subscriptionRef(sub.number)
  const callName = await callNameOf(tx, ctx.organizationId, sub.contactId, ref)
  const tellMaker = (reason: NotEmailedReason) => ({
    to: ctx.user.email,
    tag: 'sales_alert' as const,
    ...rescheduleNotEmailedEmail({
      reason,
      callName,
      subscriptionRef: ref,
      url: webUrl(`/sales/subscriptions/${sub.id}`),
    }),
  })
  return async (deps) => {
    const outcome = await emailStatementAsSystem(
      {
        db: deps.db,
        mailer: deps.mailer,
        storage: ctx.storage,
        org: { id: ctx.organizationId, name: ctx.organizationName },
        approvalRequestId,
        ...(deps.requestId && { requestId: deps.requestId }),
      },
      { subscriptionId: sub.id, totals, callName },
      today,
    )
    if (outcome === 'sent') return { notice: T.emailed(callName) }
    await sendAll(deps.mailer, [tellMaker(outcome)])
    return { notice: outcome === 'failed' ? T.notEmailed(callName) : T.noEmail(callName) }
  }
}
