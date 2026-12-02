import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { MAX_APPROVER_EMAILS } from '@/approvals/eligibility'
import { webUrl } from '@/auth/hooks/deps'
import type { DbOrTx } from '@/db/client'
import type { EmailMessage } from '@/email/mailer'
import { budgetSupersededEmail } from '@/email/templates/budget-superseded'
import { formatDate, formatNaira, formatTime } from '@/lib/format'
import type { ProjectRecord } from './project-access'

/**
 * Every other active owner, whatever their company or project limits (as noApproverAlerts): an
 * owner superseding the original budget is one person's say-so (decision 0038, security L8).
 * Sent by the router after the transaction commits.
 */
export async function supersededAlerts(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'organizationName' | 'user'>,
  project: Pick<ProjectRecord, 'id' | 'name'>,
  change: { version: number; fromTotal: string; toTotal: string; reason: string },
): Promise<EmailMessage[]> {
  const owners = await db.execute<{ email: string }>(sql`
    select u.email from members m
    join roles ro on ro.organization_id = m.organization_id and ro.id = m.role_id
    join users u on u.id = m.user_id
    where m.organization_id = ${ctx.organizationId} and m.status = 'active'
      and ro.key = 'owner' and m.user_id <> ${ctx.user.id}::uuid
    order by u.email
    limit ${MAX_APPROVER_EMAILS}
  `)
  if (owners.rows.length === 0) return []
  const now = new Date()
  const rendered = budgetSupersededEmail({
    ownerName: ctx.user.name,
    organizationName: ctx.organizationName,
    projectName: project.name,
    fromTotal: formatNaira(change.fromTotal),
    toTotal: formatNaira(change.toTotal),
    version: change.version,
    reason: change.reason,
    at: formatTime(now),
    on: formatDate(now),
    url: webUrl(`/projects/${project.id}?tab=budget`),
  })
  return owners.rows.map((o) => ({ to: o.email, tag: 'projects_alert' as const, ...rendered }))
}
