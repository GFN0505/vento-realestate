import { applicationRef, MAX_REFUSED_SUBMITS } from '@vento/shared'
import { and, eq, lt, sql } from 'drizzle-orm'
import { coversEntitySql } from '@/access/effective-limits'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import { webUrl } from '@/auth/hooks/deps'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { members, organizations, roles, salesApplications, users } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { applicationLinkLockedEmail } from '@/email/templates/application-link-locked'
import { formatDate } from '@/lib/format'
import { recordAudit } from '@/modules/audit/audit.service'
import { applicationMetadata, applicationTarget } from './application-access'
import type { LinkRow } from './public-model'

// Refused submits (spec "Abuse protection", plan §4 `refusals.ts`): each submit the form refuses
// (a field or a file it can't accept) adds one to the link's count, in its own small transaction,
// so nothing the person typed is stored. The 10th locks the link (withdrawn, `locked`, nobody's
// name on it) and its sender is emailed after the commit. Honeypot hits and rate-limited or
// too-big requests never reach this: they aren't someone trying to fill the form in.

export type Refusal = {
  /** The link is locked now (this refusal was the 10th): answer as a used link. */
  locked: boolean
  emails: EmailMessage[]
}

type Link = Pick<
  LinkRow,
  'id' | 'organizationId' | 'number' | 'projectId' | 'entityId' | 'projectName'
>

/** Counts one refused submit and locks the link on the 10th. */
export async function countRefusal(db: DbOrTx, link: Link): Promise<Refusal> {
  return db.transaction(async (tx) => {
    const where = and(
      eq(salesApplications.organizationId, link.organizationId),
      eq(salesApplications.id, link.id),
      eq(salesApplications.status, 'sent'),
    )
    const [counted] = await tx
      .update(salesApplications)
      .set({ refusedSubmits: sql`${salesApplications.refusedSubmits} + 1`, updatedAt: sql`now()` })
      .where(and(where, lt(salesApplications.refusedSubmits, MAX_REFUSED_SUBMITS)))
      .returning({
        refused: salesApplications.refusedSubmits,
        sentByUserId: salesApplications.sentByUserId,
        sentAt: salesApplications.createdAt,
      })
    // Used, withdrawn or locked a moment ago: nothing to count.
    if (!counted) return { locked: false, emails: [] }
    if (counted.refused < MAX_REFUSED_SUBMITS) return { locked: false, emails: [] }
    await tx
      .update(salesApplications)
      .set({
        status: 'withdrawn',
        withdrawnAt: sql`now()`,
        withdrawnReason: 'locked',
        version: sql`${salesApplications.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(where)
    // System locked it (plan §6); a public request, so no applicant IP or device in the trail.
    await recordAudit(tx, {
      organizationId: link.organizationId,
      action: 'sales.application.link_locked',
      actor: SYSTEM_ACTOR,
      target: applicationTarget(link, link.projectName),
      metadata: { ...applicationMetadata(link), refusedSubmits: counted.refused },
      withoutClient: true,
    })
    return { locked: true, emails: await lockedEmail(tx, link, counted) }
  })
}

const MAX_OWNER_EMAILS = 10

/**
 * Who hears that a link locked: its sender while they're still an active member; otherwise the
 * organization's active owners who cover the link's company (someone must, or nobody would know).
 */
async function recipients(
  tx: DbOrTx,
  link: Link,
  senderId: string,
): Promise<{ people: { email: string; name: string }[]; toOwner: boolean }> {
  const person = { email: users.email, name: users.name }
  const [sender] = await tx
    .select(person)
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, link.organizationId),
        eq(members.userId, senderId),
        eq(members.status, 'active'),
      ),
    )
  if (sender) return { people: [sender], toOwner: false }
  const owners = await tx
    .select(person)
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(
      roles,
      and(eq(roles.id, members.roleId), eq(roles.organizationId, members.organizationId)),
    )
    .where(
      and(
        eq(members.organizationId, link.organizationId),
        eq(members.status, 'active'),
        eq(roles.key, 'owner'),
        coversEntitySql(qualified(members.id), link.entityId),
      ),
    )
    .orderBy(users.email)
    .limit(MAX_OWNER_EMAILS)
  return { people: owners, toOwner: true }
}

async function lockedEmail(
  tx: DbOrTx,
  link: Link,
  sent: { sentByUserId: string; sentAt: Date },
): Promise<EmailMessage[]> {
  const [org] = await tx
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, link.organizationId))
  if (!org) return []
  const { people, toOwner } = await recipients(tx, link, sent.sentByUserId)
  return people.map((p) => ({
    to: p.email,
    tag: 'sales_alert' as const,
    ...applicationLinkLockedEmail({
      recipientName: p.name,
      toOwner,
      organizationName: org.name,
      reference: applicationRef(link.number),
      projectName: link.projectName,
      sentOn: formatDate(sent.sentAt),
      url: webUrl(`/sales/applications/${link.id}`),
    }),
  }))
}
