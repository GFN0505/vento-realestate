import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, auditEvents } from '@/db/schema'
import { createApprovalRule, type TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { shownBankAccounts } from './payment-instructions'
import { receiptsWorld } from './receipts.test-world'

// B7's world: the receipts world (Tunde Ola in Finance, Olumide the owner, Wema ··6789 shown for
// Victoria Gardens) with the default rule *Change the bank details buyers see*: Owner, any amount.

export const ACTION = 'finance.bank_account.show'
export const WHY = 'Our new collections account at GTBank'

export const gtb = (entityId: string, o: { showOnLetters?: boolean; number?: string } = {}) => ({
  entityId,
  bankCode: '058',
  bankName: 'Guaranty Trust Bank',
  accountName: 'Victoria Gardens Dev. Ltd',
  accountNumber: o.number ?? '0234567891',
  currency: 'NGN' as const,
  showOnLetters: o.showOnLetters ?? true,
})

export async function showWorld(db: DbOrTx, o: { rule?: boolean } = {}) {
  const w = await receiptsWorld(db)
  if (o.rule !== false) {
    await createApprovalRule(db, w.org, { actionKey: ACTION, steps: [['owner']] })
  }
  const as = (user: TestUser) => clientAs(db, user)
  /** What new letters, statements, reminders and the payment page show for Victoria, in naira. */
  const buyersSee = async (entityId = w.victoria.id) =>
    (await shownBankAccounts(db, w.org.id, { entityId, currency: 'NGN' })).map(
      (a) => `${a.bankName} ${a.accountNumber}`,
    )
  const request = async (accountId: string) => {
    const [r] = await db
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.organizationId, w.org.id),
          eq(approvalRequests.actionKey, ACTION),
          eq(approvalRequests.subjectId, accountId),
        ),
      )
      .orderBy(approvalRequests.createdAt)
    if (!r) throw new Error('no request')
    return r
  }
  const approve = (user: TestUser, requestId: string) =>
    as(user).client.approvals.decide({ requestId, decision: 'approve' })
  const reject = (user: TestUser, requestId: string) =>
    as(user).client.approvals.decide({ requestId, decision: 'reject', comment: 'Not ours' })
  const audits = async (accountId: string) =>
    db
      .select({
        action: auditEvents.action,
        before: auditEvents.before,
        after: auditEvents.after,
        metadata: auditEvents.metadata,
      })
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, accountId)))
      .orderBy(auditEvents.createdAt, auditEvents.id)
  return { ...w, as, buyersSee, request, approve, reject, audits }
}
export type ShowWorld = Awaited<ReturnType<typeof showWorld>>
