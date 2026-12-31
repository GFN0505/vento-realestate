import {
  notConnectedMessage,
  type readSettlementsInput,
  SETTLEMENT_READ_EVERY_MINUTES,
  settlementsTooSoonMessage,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { conflict, tooManyRequests } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { paystackCompany } from '../connections'
import type { Lineage } from '../money/lineage'
import { ensurePullRow } from './pull'

// **Read settlements now** (Finance slice 13 plan §4; Finance create): the company's live Paystack
// account is read again now, once every 10 minutes per company. One conditional update on the
// pull row's `last_tried_at` is the lock (as Requery's `requeried_at`), it clears any backoff, and
// the ask is audited; the router starts the read after the response (`setImmediate`), so Paystack
// is never called while the person waits. Too soon is TOO_MANY_REQUESTS with when to try again.

/** "06:02" in Lagos. */
export const lagosTime = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d)

export async function askForSettlements(
  ctx: ServiceContext,
  input: z.output<typeof readSettlementsInput>,
  o: { liveKeys: boolean },
): Promise<Lineage> {
  return ctx.db.transaction(async (tx) => {
    const company = await paystackCompany(tx, ctx, input.entityId, { write: true })
    const live = await tx.execute<{ account_ref: string; mode: 'test' | 'live' }>(sql`
      select account_ref, mode::text as mode from paystack_connections
      where organization_id = ${ctx.organizationId} and entity_id = ${company.id}
        and status = 'live' and gateway_account_id is not null
        -- A test-mode connection is never read where live keys are on (slice 12 rule 4).
        and (mode = 'live' or not ${o.liveKeys})
      limit 1`)
    const c = live.rows[0]
    if (!c) throw conflict('not_connected', notConnectedMessage(company.name))
    const lineage: Lineage = {
      organizationId: ctx.organizationId,
      entityId: company.id,
      accountRef: c.account_ref,
      mode: c.mode,
    }
    await ensurePullRow(tx, lineage)
    const asked = await tx.execute(sql`update paystack_settlement_pulls
      set last_tried_at = now(), next_at = null, updated_at = now()
      where organization_id = ${ctx.organizationId} and entity_id = ${company.id}
        and account_ref = ${c.account_ref} and mode = ${c.mode}
        and (last_tried_at is null
          or last_tried_at <= now() - make_interval(mins => ${SETTLEMENT_READ_EVERY_MINUTES}))`)
    if ((asked.rowCount ?? 0) === 0) {
      const last = await tx.execute<{ at: Date | string; seconds: number }>(sql`
        select last_tried_at as at, greatest(1, ceil(extract(epoch from (last_tried_at
          + make_interval(mins => ${SETTLEMENT_READ_EVERY_MINUTES}) - now()))))::int as seconds
        from paystack_settlement_pulls
        where organization_id = ${ctx.organizationId} and entity_id = ${company.id}
          and account_ref = ${c.account_ref} and mode = ${c.mode}`)
      const at = new Date(last.rows[0]?.at ?? Date.now())
      const retry = new Date(at.getTime() + SETTLEMENT_READ_EVERY_MINUTES * 60_000)
      throw tooManyRequests(
        settlementsTooSoonMessage(lagosTime(at), lagosTime(retry)),
        last.rows[0]?.seconds ?? 60,
      )
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.paystack.settlements_read',
      actor: actorOf(ctx),
      target: { type: 'entity', id: company.id, label: company.name },
      metadata: { entityId: company.id, accountRef: c.account_ref, mode: c.mode },
    })
    return lineage
  })
}
