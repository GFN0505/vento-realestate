import { type Currency, moneyText, subscriptionRef } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { type DownloadLink, signDownload } from '@/modules/files/files.records'
import { NOTICE_TARGET } from './receipt-notice'
import { noticeScopeSql } from './scope'

// `payments.transferProof` (plan §7, §4 "The file"): a 60-second download of the bank receipt a
// buyer attached, for Finance view in the notice's company (security review S-L5: the link is a
// bearer URL, so it lives a minute; B4's client must never log it). On `finance.payment_page`
// alone (decision 6 of 1 Jan): turning `finance.transfer_proof` off stops new uploads only, and
// files already held stay downloadable until their 90 days are up. Always a download, never shown inside
// the app (a stranger's file, not scanned yet), and every link is audited. A notice with no file,
// or whose file was deleted 90 days after it closed, is NOT_FOUND, as another company's is.

export const PROOF_LINK_SECONDS = 60

type Ctx = Pick<
  ServiceContext,
  'db' | 'organizationId' | 'member' | 'user' | 'storage' | 'organizationName'
>

export async function transferProof(ctx: Ctx, id: string): Promise<DownloadLink> {
  const scope = noticeScopeSql(ctx.member)
  if (scope === null) throw notFound()
  const r = await ctx.db.execute<{
    file_id: string
    entity_id: string
    subscription_id: string
    sale_no: number
    amount: string
    currency: Currency
  }>(sql`select u.file_id, u.entity_id, u.subscription_id, s.number as sale_no,
      u.amount::text as amount, u.currency
    from transfer_notices u
    join subscriptions s on s.organization_id = u.organization_id and s.id = u.subscription_id
    where u.organization_id = ${ctx.organizationId} and u.id = ${id} and u.file_id is not null
      ${scope}`)
  const n = r.rows[0]
  if (!n) throw notFound()
  const link = await signDownload(ctx, n.file_id, {
    purpose: 'transfer_proof',
    disposition: 'attachment',
    filename: `Bank receipt ${subscriptionRef(n.sale_no)}`,
    seconds: PROOF_LINK_SECONDS,
  })
  // After signing, so a link that was never issued isn't in the trail; the link itself never is.
  await recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'finance.transfer_notice.proof_downloaded',
    actor: actorOf(ctx),
    target: { type: NOTICE_TARGET, id, label: moneyText(n.amount, n.currency) },
    metadata: { entityId: n.entity_id, subscriptionId: n.subscription_id, fileId: n.file_id },
  })
  return link
}
