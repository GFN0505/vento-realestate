import {
  type CheckPaidTwiceInput,
  type Currency,
  moneyText,
  type PaidTwiceRow,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { noticeScopeSql } from '../transfer-notices/scope'
import { PAID_TWICE_TARGET } from './raise'
import { paidTwiceItem } from './read'

// `payments.checkPaidTwice` (plan §7): Finance says what happened, once. It moves no money: if
// one payment was recorded twice, the wrong receipt is reversed through the usual approval. The
// row is locked first, so two people checking at once get one answer and one `already_checked`.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

export async function checkPaidTwice(ctx: Ctx, input: CheckPaidTwiceInput): Promise<PaidTwiceRow> {
  const scope = noticeScopeSql(ctx.member)
  if (scope === null) throw notFound()
  return ctx.db.transaction(async (tx) => {
    const r = await tx.execute<{
      status: string
      entity_id: string
      subscription_id: string
      amount: string
      currency: Currency
    }>(sql`select u.status::text as status, u.entity_id, u.subscription_id,
        u.amount::text as amount, u.currency
      from paid_twice_checks u
      where u.organization_id = ${ctx.organizationId} and u.id = ${input.id} ${scope}
      for update`)
    const c = r.rows[0]
    if (!c) throw notFound()
    if (c.status !== 'open') {
      throw conflict(
        'already_checked',
        'Someone has already checked this. Refresh to see what they found.',
      )
    }
    const note = input.note ?? null
    await tx.execute(sql`update paid_twice_checks
      set status = 'checked', outcome = ${input.outcome}, note = ${note},
        checked_by_user_id = ${ctx.user.id}, checked_at = now(), updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${input.id}`)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.paid_twice.checked',
      actor: actorOf(ctx),
      target: {
        type: PAID_TWICE_TARGET,
        id: input.id,
        label: moneyText(c.amount, c.currency),
      },
      before: { status: 'open' },
      after: { status: 'checked', outcome: input.outcome },
      metadata: {
        entityId: c.entity_id,
        subscriptionId: c.subscription_id,
        withNote: note !== null,
      },
    })
    return paidTwiceItem(ctx, input.id, tx)
  })
}
