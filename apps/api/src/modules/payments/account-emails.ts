import {
  accountTail,
  maskedNumberChange,
  type ShownAccount,
  type ShownChange,
  shownChange,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { coversEntitySql } from '@/access/effective-limits'
import { requestUrl } from '@/approvals/emails'
import { webUrl } from '@/auth/hooks/deps'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { entities, members, roles, users } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { bankAccountShownEmail } from '@/email/templates/bank-account-shown'
import { formatDate, formatTime } from '@/lib/format'

// Owners hear when the bank details buyers are told to pay into change (three ways to get paid,
// B1): built inside the change's transaction, sent by the router after commit (a mail failure
// never undoes the change). Every active owner whose companies include the account's, the one
// who made the change too: a stolen session changing bank details is exactly what this catches.
// B7 (decision 0098): the change waits for the Owner, so the email says what's waiting (to the
// owners the approval email doesn't reach) and, once approved, what now shows (not to the asker,
// who has the decision's own email). Each owner hears once per stage.

export { type ShownAccount, type ShownChange, shownChange }

const MAX_OWNER_EMAILS = 50

/** Which moment the email describes. */
export type ShownStage =
  /** It took effect at once (the only owner, or before B7's rule existed). */
  | { kind: 'done' }
  /** Sent for approval; `skip` already got the approval email. */
  | { kind: 'waiting'; requestId: string; skip: ReadonlySet<string> }
  /** The Owner approved it; `skip` got the decision's email. */
  | { kind: 'approved'; approvedBy: readonly string[]; skip: ReadonlySet<string> }

const tail = (a: ShownAccount) => `${a.bankName} ${accountTail(a.accountNumber)}`

/** The lines of a change: each field buyers see, before → after (account numbers' last four). */
export function changeLines(before: ShownAccount, after: ShownAccount): string[] {
  const out: string[] = []
  if (before.bankName !== after.bankName) out.push(`Bank: ${before.bankName} → ${after.bankName}`)
  if (before.accountNumber !== after.accountNumber) {
    // Two numbers with the same last four say so, never "··6789 → ··6789" (security L2).
    const n = maskedNumberChange(before.accountNumber, after.accountNumber)
    out.push(`Account number: ${n.before} → ${n.after}`)
  }
  if (before.accountName !== after.accountName) {
    out.push(`Account name: ${before.accountName} → ${after.accountName}`)
  }
  if (before.currency !== after.currency)
    out.push(`Currency: ${before.currency} → ${after.currency}`)
  return out
}

async function ownerEmails(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<string[]> {
  const owners = await tx
    .select({ email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(
      roles,
      and(eq(roles.id, members.roleId), eq(roles.organizationId, members.organizationId)),
    )
    .where(
      and(
        eq(members.organizationId, organizationId),
        eq(members.status, 'active'),
        eq(roles.key, 'owner'),
        coversEntitySql(qualified(members.id), entityId),
      ),
    )
    .orderBy(users.email)
    .limit(MAX_OWNER_EMAILS)
  return owners.map((o) => o.email)
}

/**
 * "Buyers of Victoria Gardens Dev. Ltd see no bank account now" (security M2): the company's last
 * shown account in a currency came off letters (turned off or archived). Instant, so only told.
 */
export async function stoppedShowingEmails(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'organizationName' | 'user'>,
  at: { entityId: string; accountId: string },
  account: ShownAccount,
): Promise<EmailMessage[]> {
  const to = await ownerEmails(tx, ctx.organizationId, at.entityId)
  if (to.length === 0) return []
  const [company] = await tx
    .select({ name: entities.name })
    .from(entities)
    .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, at.entityId)))
  const now = new Date()
  const rendered = bankAccountShownEmail({
    byName: ctx.user.name,
    account: tail(account),
    companyName: company?.name ?? ctx.organizationName,
    organizationName: ctx.organizationName,
    verb: 'stopped',
    stage: 'done',
    approvedBy: [],
    lines: [],
    at: formatTime(now),
    on: formatDate(now),
    url: webUrl(`/finance/bank-accounts?account=${at.accountId}`),
  })
  return to.map((email) => ({ to: email, tag: 'finance_alert' as const, ...rendered }))
}

export async function bankAccountShownEmails(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'organizationName' | 'user'>,
  at: { entityId: string; accountId: string },
  before: ShownAccount | null,
  after: ShownAccount,
  stage: ShownStage = { kind: 'done' },
  /**
   * For a change shown again (`shown`, `restored`): the verb, and what buyers last saw, so the
   * email lists what moved since (security M1).
   */
  again?: { verb: 'shown' | 'restored'; lastShown: ShownAccount | null },
): Promise<EmailMessage[]> {
  const verb = again?.verb ?? shownChange(before, after)
  if (!verb) return []
  const skip = stage.kind === 'done' ? new Set<string>() : stage.skip
  const to = (await ownerEmails(tx, ctx.organizationId, at.entityId)).filter((e) => !skip.has(e))
  if (to.length === 0) return []
  const [company] = await tx
    .select({ name: entities.name })
    .from(entities)
    .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, at.entityId)))
  const now = new Date()
  const rendered = bankAccountShownEmail({
    byName: ctx.user.name,
    account: tail(after),
    companyName: company?.name ?? ctx.organizationName,
    organizationName: ctx.organizationName,
    verb,
    stage: stage.kind,
    approvedBy: stage.kind === 'approved' ? stage.approvedBy : [],
    lines:
      verb === 'changed' && before
        ? changeLines(before, after)
        : again?.lastShown
          ? changeLines(again.lastShown, after)
          : [],
    at: formatTime(now),
    on: formatDate(now),
    url:
      stage.kind === 'waiting'
        ? requestUrl(stage.requestId)
        : webUrl(`/finance/bank-accounts?account=${at.accountId}`),
  })
  return to.map((email) => ({ to: email, tag: 'finance_alert' as const, ...rendered }))
}
