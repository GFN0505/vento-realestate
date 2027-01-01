import {
  type CloseTransferNoticeInput,
  MAX_NOT_SEEN_EMAILS_A_DAY,
  moneyText,
  type TransferNoticeItem,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { EmailMessage } from '@/email/mailer'
import { conflict } from '@/lib/errors'
import { requestScope } from '@/lib/request-scope'
import { recordAudit } from '@/modules/audit/audit.service'
import { notSeenEmails } from './emails'
import { transferNoticeItem } from './read'
import { NOTICE_TARGET } from './receipt-notice'

// "Not in the bank" (plan §4, §7; security review S1): Finance closes a waiting notice with one
// of a fixed list of reasons, whose fixed words are emailed to the buyer after commit; Finance's
// own note never leaves Vento Real Estate. At most 2 such emails to one sale's buyer a Lagos day,
// so a slip can't flood them. One conditional update: a receipt recording from the same notice
// locks it first (receipt-notice.ts), and of the two the later reads it already closed. The
// audit flags a close from the same network the buyer pressed from (masked, never the address).

export async function closeTransferNotice(
  ctx: ServiceContext,
  input: CloseTransferNoticeInput,
): Promise<{ item: TransferNoticeItem; emails: EmailMessage[] }> {
  const note = input.note ?? null
  const { item, email } = await ctx.db.transaction(async (tx) => {
    // Scope first: NOT_FOUND outside the member's companies or organization.
    const seen = await transferNoticeItem(ctx, input.id, tx)
    const closed = await tx.execute<{ sent_from: string | null; emailed_today: number }>(sql`
      update transfer_notices n
      set status = 'not_seen', reason = ${input.reason}, note = ${note},
        closed_by_user_id = ${ctx.user.id}, closed_at = now(), updated_at = now()
      where n.organization_id = ${ctx.organizationId} and n.id = ${input.id}
        and n.status = 'waiting'
      returning n.sent_from, (select count(*)::int from transfer_notices t
        where t.organization_id = n.organization_id and t.subscription_id = n.subscription_id
          and t.status = 'not_seen' and (t.closed_at at time zone 'Africa/Lagos')::date
            = (now() at time zone 'Africa/Lagos')::date) as emailed_today`)
    const row = closed.rows[0]
    if (!row) {
      throw conflict(
        'already_closed',
        `This transfer notice for ${seen.subscription.number} was already closed. Refresh to see what happened.`,
      )
    }
    // The count reads the table before this update: this close is the next one.
    const email = row.emailed_today < MAX_NOT_SEEN_EMAILS_A_DAY
    const network = requestScope().ipMasked
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.transfer_notice.not_seen',
      actor: actorOf(ctx),
      target: { type: NOTICE_TARGET, id: seen.id, label: moneyText(seen.amount, seen.currency) },
      before: { status: 'waiting' },
      after: { status: 'not_seen', reason: input.reason },
      metadata: {
        entityId: seen.company.id,
        subscriptionId: seen.subscription.id,
        amount: seen.amount,
        currency: seen.currency,
        sentOn: seen.sentOn,
        withNote: note !== null,
        buyerEmailed: email,
        ...(network !== null && row.sent_from === network && { sameNetworkAsBuyer: true }),
      },
    })
    return { item: await transferNoticeItem(ctx, input.id, tx), email }
  })
  return { item, emails: email ? await notSeenEmails(ctx.db, ctx.organizationId, input.id) : [] }
}
