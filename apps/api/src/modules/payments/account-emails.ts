import { accountTail } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { coversEntitySql } from '@/access/effective-limits'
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

const MAX_OWNER_EMAILS = 50

/** A bank account as buyers see it. */
export type ShownAccount = {
  bankName: string
  accountName: string
  accountNumber: string
  currency: string
  showOnLetters: boolean
  /** An archived account is on no document, whatever its fields say. */
  archived?: boolean
}

export type ShownChange = 'added' | 'changed' | 'shown'

/** What changed that buyers would see, or null (hidden before and after, or nothing they see). */
export function shownChange(before: ShownAccount | null, after: ShownAccount): ShownChange | null {
  // Edited while archived: buyers see nothing until it's restored, which emails then (review 7).
  if (!after.showOnLetters || after.archived) return null
  if (!before) return 'added'
  if (!before.showOnLetters) return 'shown'
  const moved =
    before.bankName !== after.bankName ||
    before.accountName !== after.accountName ||
    before.accountNumber !== after.accountNumber ||
    before.currency !== after.currency
  return moved ? 'changed' : null
}

const tail = (a: ShownAccount) => `${a.bankName} ${accountTail(a.accountNumber)}`

/** The lines of a change: each field buyers see, before → after (account numbers' last four). */
function changeLines(before: ShownAccount, after: ShownAccount): string[] {
  const out: string[] = []
  if (before.bankName !== after.bankName) out.push(`Bank: ${before.bankName} → ${after.bankName}`)
  if (before.accountNumber !== after.accountNumber) {
    out.push(
      `Account number: ${accountTail(before.accountNumber)} → ${accountTail(after.accountNumber)}`,
    )
  }
  if (before.accountName !== after.accountName) {
    out.push(`Account name: ${before.accountName} → ${after.accountName}`)
  }
  if (before.currency !== after.currency)
    out.push(`Currency: ${before.currency} → ${after.currency}`)
  return out
}

export async function bankAccountShownEmails(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'organizationName' | 'user'>,
  at: { entityId: string; accountId: string },
  before: ShownAccount | null,
  after: ShownAccount,
): Promise<EmailMessage[]> {
  const verb = shownChange(before, after)
  if (!verb) return []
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
        eq(members.organizationId, ctx.organizationId),
        eq(members.status, 'active'),
        eq(roles.key, 'owner'),
        coversEntitySql(qualified(members.id), at.entityId),
      ),
    )
    .orderBy(users.email)
    .limit(MAX_OWNER_EMAILS)
  if (owners.length === 0) return []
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
    lines: verb === 'changed' && before ? changeLines(before, after) : [],
    at: formatTime(now),
    on: formatDate(now),
    url: webUrl(`/finance/bank-accounts?account=${at.accountId}`),
  })
  return owners.map((o) => ({ to: o.email, tag: 'finance_alert' as const, ...rendered }))
}
