import type { DbOrTx } from '@/db/client'
import { type EmailMessage, type Mailer, sendAll } from '@/email/mailer'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import type { AfterCommit } from './plugin'

/**
 * Emails and any other follow-up of an approval, after the transaction committed. Never throws:
 * a mail failure never undoes a decision (plan R7). Returns the notice the follow-up answered
 * (Sales slice 8: "New schedule approved · emailed to Tunde" only once the email went), or null
 * when it answered none or failed, so the decision's own notice stands.
 */
export async function runAfterCommit(
  context: { db: DbOrTx; mailer: Mailer; requestId?: string; paystack?: PaystackTransport },
  organizationId: string,
  result: { emails: readonly EmailMessage[]; afterCommit: AfterCommit | null },
): Promise<string | null> {
  await sendAll(context.mailer, result.emails)
  if (!result.afterCommit) return null
  try {
    const outcome = await result.afterCommit({
      db: context.db,
      mailer: context.mailer,
      organizationId,
      requestId: context.requestId,
      paystack: context.paystack,
    })
    return outcome?.notice ?? null
  } catch (error) {
    logger.error('Approval follow-up failed', {
      requestId: context.requestId,
      ...errorSummary(error),
    })
    return null
  }
}
