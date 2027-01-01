import {
  type Currency,
  greetingName,
  moneyText,
  type NotSeenReason,
  subscriptionRef,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { coversEntitySql, isProjectLimitedSql } from '@/access/effective-limits'
import { webUrl } from '@/auth/hooks/deps'
import type { DbOrTx } from '@/db/client'
import type { EmailMessage } from '@/email/mailer'
import { transferNotSeenEmail, transferToCheckEmail } from '@/email/templates/transfer-notice'
import { type BrandCache, reminderBrand } from '@/modules/payments/reminders/deliver'

// The emails a transfer notice sends (plan §4). Built after the notice's change commits and sent
// by the caller (`sendAll`), so a mail failure never undoes it. To Finance: every active member
// whose role records receipts (finance.create) for the notice's company, and not limited to
// projects (they see no notices); at most 50.

const MAX_FINANCE_EMAILS = 50

type Facts = {
  organization_name: string
  entity_id: string
  company_name: string
  subscription_id: string
  sale_no: number
  unit_number: string
  project_name: string
  amount: string
  currency: Currency
  sent_on: string
  reason: NotSeenReason | null
  buyer_name: string
  buyer_kind: string
  buyer_email: string | null
}

async function factsOf(db: DbOrTx, organizationId: string, noticeId: string) {
  const r = await db.execute<Facts>(sql`
    select o.name as organization_name, n.entity_id, e.name as company_name, n.subscription_id,
      s.number as sale_no, u.number as unit_number, p.name as project_name,
      n.amount::text as amount, n.currency, n.sent_on::text as sent_on, n.reason,
      c.name as buyer_name, c.kind::text as buyer_kind, c.email as buyer_email
    from transfer_notices n
    join organizations o on o.id = n.organization_id
    join entities e on e.organization_id = n.organization_id and e.id = n.entity_id
    join subscriptions s on s.organization_id = n.organization_id and s.id = n.subscription_id
    join units u on u.organization_id = s.organization_id and u.id = s.unit_id
    join projects p on p.organization_id = s.organization_id and p.id = s.project_id
    join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
    where n.organization_id = ${organizationId} and n.id = ${noticeId}`)
  return r.rows[0] ?? null
}

/** "A transfer to check for SUB-0142", to the company's receipt recorders. */
export async function transferToCheckEmails(
  db: DbOrTx,
  organizationId: string,
  noticeId: string,
): Promise<EmailMessage[]> {
  const f = await factsOf(db, organizationId, noticeId)
  if (!f) return []
  const people = await db.execute<{ email: string }>(sql`
    select distinct u.email from members m
    join users u on u.id = m.user_id
    join role_permissions rp on rp.organization_id = m.organization_id and rp.role_id = m.role_id
      and rp.module = 'finance' and rp.action = 'create'
    where m.organization_id = ${organizationId} and m.status = 'active'
      and ${coversEntitySql(sql`m.id`, f.entity_id)}
      and not ${isProjectLimitedSql(sql`m.id`)}
    order by u.email limit ${MAX_FINANCE_EMAILS}`)
  if (people.rows.length === 0) return []
  const rendered = transferToCheckEmail({
    organizationName: f.organization_name,
    companyName: f.company_name,
    sale: subscriptionRef(f.sale_no),
    unit: `Unit ${f.unit_number}, ${f.project_name}`,
    amount: moneyText(f.amount, f.currency),
    sentOn: f.sent_on,
    url: webUrl(`/finance/transfers-to-check?entity=${f.entity_id}&item=${noticeId}`),
  })
  return people.rows.map((p) => ({ to: p.email, tag: 'finance_alert' as const, ...rendered }))
}

/** "{company} hasn't seen your transfer of ₦… yet" and the reason's fixed words, to the buyer only. */
export async function notSeenEmails(
  db: DbOrTx,
  organizationId: string,
  noticeId: string,
): Promise<EmailMessage[]> {
  const f = await factsOf(db, organizationId, noticeId)
  if (!f?.buyer_email || !f.reason) return []
  const cache: BrandCache = new Map()
  const brand = await reminderBrand(db, { organizationId, entityId: f.entity_id }, cache)
  const rendered = transferNotSeenEmail({
    organizationName: f.organization_name,
    companyName: f.company_name,
    first: greetingName(f.buyer_name, f.buyer_kind === 'company' ? 'company' : 'individual'),
    amount: moneyText(f.amount, f.currency),
    sentOn: f.sent_on,
    reason: f.reason,
    brand,
  })
  return [{ to: f.buyer_email, tag: 'transfer_notice', ...rendered }]
}
