import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { buyerKyc, projectLetterTerms, projects, scheduleRows, subscriptions } from '@/db/schema'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { createEncumbrance, type TestUser } from '@/test/factories'

// The allocation tests' world (slice 6 plan §8): the receipts world (Victoria Gardens Phase 2,
// Adaeze NIN verified, Tunde Ola records receipts) with Adaeze's A-02 at ₦85,000,000 on 24
// months, its ₦25,500,000.00 deposit paid by transfer, so the sale is active at 30%. ₦17,000,000
// more takes it to exactly 50%, the default threshold. Shortcuts that no flow allows (an overdue
// row, an expired ID, an archived project) go through `replica`, test-only.

export const TO_FIFTY = '17000000.00'

export async function allocationWorld(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  const sub = await w.offer('A-02', w.adaeze.id)
  await w.record(w.tunde.user, sub, '25500000.00')
  // One client per person, so a test reads the mailer the procedure used.
  const clients = new Map<string, ReturnType<typeof w.client>>()
  const as = (user: TestUser) => {
    const c = clients.get(user.id) ?? w.client(user)
    clients.set(user.id, c)
    return c
  }
  const mailer = as(w.grace.user).mailer
  const pay = (amount: string, o: Parameters<typeof w.record>[3] = {}) =>
    w.record(w.tunde.user, sub, amount, o)
  const detail = (user: TestUser = w.grace.user, id = sub) =>
    as(user).client.sales.subscriptions.get({ id })
  const allocate = async (
    o: { user?: TestUser; emailLetter?: boolean; id?: string; version?: number } = {},
  ) => {
    const id = o.id ?? sub
    const version = o.version ?? (await detail(w.org.owner, id)).version
    return as(o.user ?? w.grace.user).client.sales.subscriptions.allocate({
      id,
      expectedVersion: version,
      emailLetter: o.emailLetter ?? true,
    })
  }
  /** Runs `fn` with the guard triggers off (test-only, as the holds tests back-date). */
  const bypass = async (fn: () => Promise<unknown>) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await fn()
    await tx.execute(sql`set local session_replication_role = origin`)
  }
  /** The last instalment (unpaid) fell due `days` ago. */
  const makeOverdue = (days = 1) =>
    bypass(() =>
      tx.execute(sql`update schedule_rows set due_on = ${addDays(TODAY, -days)}::date
        where id = (select r.id from schedule_rows r where r.subscription_id = ${sub}
          and r.kind = 'instalment' and r.voided_at is null order by r.position desc limit 1)`),
    )
  const setKyc = (values: Partial<typeof buyerKyc.$inferInsert>) =>
    bypass(() =>
      tx
        .update(buyerKyc)
        .set(values)
        .where(and(eq(buyerKyc.organizationId, w.org.id), eq(buyerKyc.contactId, w.adaeze.id))),
    )
  const dropTerms = () =>
    bypass(() => tx.delete(projectLetterTerms).where(eq(projectLetterTerms.projectId, w.vg.id)))
  const archiveProject = () =>
    bypass(() =>
      tx.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, w.vg.id)),
    )
  const caveat = () => createEncumbrance(tx, w.org, w.plot, { type: 'caveat', reference: null })
  const version = async (id = sub) =>
    (
      await tx
        .select({ v: subscriptions.version })
        .from(subscriptions)
        .where(eq(subscriptions.id, id))
    )[0]?.v ?? 0
  const rows = () => tx.select().from(scheduleRows).where(eq(scheduleRows.subscriptionId, sub))
  return {
    ...w,
    tx,
    sub,
    as,
    mailer,
    pay,
    detail,
    allocate,
    bypass,
    makeOverdue,
    setKyc,
    dropTerms,
    archiveProject,
    caveat,
    version,
    rows,
  }
}

export type AllocationWorld = Awaited<ReturnType<typeof allocationWorld>>
