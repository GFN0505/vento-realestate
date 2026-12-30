import { PAYSTACK_NO_PAYMENT_TO_RETRY_MESSAGE, type retryEventsInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { paystackCompany } from '../connections'

// **Try again** on the Paystack card's payments line (Finance slice 12 plan §2 rule 11, §6;
// Finance create): the company's events Vento gave up on after 8 tries go back to due now with
// their tries reset (still `failed`, as 0125's provider_events_flow allows only from failed). The
// router starts them in this process after commit; the sweep carries on otherwise. Audited with
// the count, never a payload. A company out of scope is NOT_FOUND; none given up is CONFLICT.

export async function retryEvents(
  ctx: ServiceContext,
  input: z.output<typeof retryEventsInput>,
): Promise<{ queued: number; entityId: string }> {
  return ctx.db.transaction(async (tx) => {
    const company = await paystackCompany(tx, ctx, input.entityId, { write: true })
    const done = await tx.execute(sql`update provider_events
      set attempts = 0, next_attempt_at = now(), error = null, updated_at = now()
      where organization_id = ${ctx.organizationId} and entity_id = ${company.id}
        and status = 'failed' and next_attempt_at is null`)
    const queued = done.rowCount ?? 0
    if (queued === 0) throw conflict('nothing_to_retry', PAYSTACK_NO_PAYMENT_TO_RETRY_MESSAGE)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.paystack.events_retried',
      actor: actorOf(ctx),
      target: { type: 'entity', id: company.id, label: company.name },
      metadata: { entityId: company.id, queued },
    })
    return { queued, entityId: company.id }
  })
}
