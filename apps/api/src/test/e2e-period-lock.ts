import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Db } from '@/db/client'

/*
 * The month locking e2e world (Finance slice 6 plan §9, J-FIN-08), on top of the `subscriptions`
 * fixture (the golden thread's companies, people and offered sales; no money yet). Fixed dates, so
 * October and November 2026 are ended and lockable whenever the suite runs after 1 Dec 2026.
 * Books start 30 Sep 2026 in three companies, catch-up finished:
 *  - Victoria Gardens Dev. Ltd: October has every item done. November has four open items:
 *    ₦14,000,000.00 cash from Adaeze held for AML review (16 Nov), ₦250,000.00 on suspense
 *    (10 Nov), a ₦120,000.00 manual line on 2200 for her sale (12 Nov) and ₦500,000.00 on
 *    opening balance equity (13 Nov); and a manual journal dated 20 Nov waiting for approval,
 *    "Clear part of suspense" (Dr suspense ₦75,000.00), so approving it changes an open item.
 *  - Parkview Residences SPV Ltd: nothing in the books (every item done in both months).
 *  - Lekki Pearl Estates Ltd: a delivery received 30 Oct that posted 1 Nov because October was
 *    locked then; October was reopened after (the history holds that lock and reopen).
 * Ikoyi Crest Ltd's books are not started.
 */

export const PERIOD_LOCK = {
  start: '2026-09-30',
  october: '2026-10-31',
  november: '2026-11-30',
  journal: 'Clear part of suspense',
} as const

export type Company = { id: string; name: string }

type Person = { id: string; name: string; email: string }

export async function periodLockExtras(
  db: Db,
  input: { organizationId: string; aisha: Person; owner: Person },
): Promise<Record<'victoria' | 'parkview' | 'lekki' | 'ikoyi', Company>> {
  const { organizationId } = input
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const { createStorage } = await import('@/storage')
  const { env } = await import('@/env')
  const { entities, ledgerAccounts, subscriptions, units } = await import('@/db/schema')
  const { and, eq } = await import('drizzle-orm')
  const f = await import('./factories')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const { bankAccount, writeEntry, dr, cr } = await import('@/modules/ledger/ledger.test-world')

  const storage = createStorage(env)
  const aisha = await seedContextOf(db, { organizationId, grace: input.aisha, storage })
  const org = {
    id: organizationId,
    name: 'Period lock',
    roleIds: await syncSystemRoles(db, organizationId),
    owner: input.owner as never,
    ownerMemberId: '',
  } as Parameters<typeof f.startBooks>[1]

  const rows = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(eq(entities.organizationId, organizationId))
  const company = (start: string): Company => {
    const found = rows.find((r) => r.name.startsWith(start))
    if (!found) throw new Error(`No company ${start}`)
    return found
  }
  const victoria = company('Victoria Gardens')
  const parkview = company('Parkview')
  const lekki = company('Lekki Pearl')
  const ikoyi = await f.createEntity(db, org, { name: 'Ikoyi Crest Ltd', type: 'spv' })

  // The bank account first, so the chart gives it its own ledger account.
  await bankAccount(db, org, victoria.id)
  for (const c of [victoria, parkview, lekki]) {
    await f.startBooks(db, org, c.id, { startOn: PERIOD_LOCK.start })
    await db.execute(sql`update books_settings set catch_up_started_at = now(), catch_up_total = 0,
      catch_up_finished_at = now()
      where organization_id = ${organizationId} and entity_id = ${c.id}`)
  }

  // Victoria's November: held cash, then three manual lines and a journal still waiting.
  const [sale] = await db
    .select({
      id: subscriptions.id,
      contactId: subscriptions.contactId,
      projectId: units.projectId,
    })
    .from(subscriptions)
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .where(and(eq(subscriptions.organizationId, organizationId), eq(units.number, 'A-14')))
  if (!sale) throw new Error('No sale on A-14')
  // A sale's date never changes (subscriptions_flow): moved here only so money can be dated in
  // November, with the triggers off for this one statement, as factories.ts does.
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`update subscriptions set subscribed_on = ${PERIOD_LOCK.start}
      where organization_id = ${organizationId} and id = ${sale.id}`)
  })
  const { record } = await import('@/db/seed-receipts')
  await record(aisha, {
    buyer: 'Adaeze Okonkwo',
    unit: 'A-14',
    amount: '14000000.00',
    currency: 'NGN',
    method: 'cash',
    account: '0123456789',
    reference: null as never,
    receivedOn: '2026-11-16',
  })

  const code = async (c: string) => {
    const [a] = await db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.organizationId, organizationId), eq(ledgerAccounts.code, c)))
    if (!a) throw new Error(`No account ${c}`)
    return a.id
  }
  const prepaid = await code('1240')
  const dims = {
    subscriptionId: sale.id,
    contactId: sale.contactId,
    projectId: sale.projectId,
  }
  const off = [
    ['2026-11-10', '2290', '250000.00', {}],
    ['2026-11-12', '2200', '120000.00', dims],
    ['2026-11-13', '3200', '500000.00', {}],
  ] as const
  for (const [entryDate, to, amount, more] of off) {
    const account = await code(to)
    await db.transaction((tx) =>
      writeEntry(tx, org, {
        entityId: victoria.id,
        entryDate,
        lines: [dr(prepaid, amount), cr(account, amount, more)],
      }),
    )
  }

  const { saveDraftInput, sendDraftInput } = await import('@vento/shared')
  const { sendDraft } = await import('@/modules/ledger/manual/send')
  const [bank] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.organizationId, organizationId),
        sql`${ledgerAccounts.collectionAccountId} is not null`,
      ),
    )
  if (!bank) throw new Error('No bank ledger account')
  const draft = saveDraftInput.parse({
    clientKey: randomUUID(),
    entityId: victoria.id,
    entryOn: '2026-11-20',
    description: PERIOD_LOCK.journal,
    lines: [
      { accountId: await code('2290'), side: 'debit', amount: '75000.00' },
      { accountId: bank.id, side: 'credit', amount: '75000.00' },
    ],
  })
  await sendDraft(aisha, sendDraftInput.parse({ ...draft, note: 'Traced to a bank charge' }))

  await lateDelivery(db, org, lekki, input.owner, storage)

  return { victoria, parkview, lekki, ikoyi: { id: ikoyi.id, name: ikoyi.name } }
}

/**
 * A delivery received 30 Oct 2026 while October was locked: it posts on 1 Nov. October is then
 * reopened, so its checklist is the one that shows the late delivery.
 */
async function lateDelivery(
  db: Db,
  org: Parameters<typeof import('./factories').startBooks>[1],
  lekki: Company,
  owner: Person,
  storage: import('@/storage').Storage,
) {
  const f = await import('./factories')
  const { lockBooksForTest, reopenBooksForTest } = await import('./lock-books')
  const { receive } = await import('@/modules/projects/procurement.test-world')
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const project = await f.createProject(db, org, {
    entityId: lekki.id,
    name: `Lekki Pearl Site ${Date.now().toString(36)}`,
    status: 'in_construction',
    managerMemberId: null,
  })
  const vendor = await f.createVendor(db, org, { name: 'Dangote Depot Ltd' })
  // One transaction: the lines and the subtotal are checked together at commit.
  const po = await db.transaction((tx) =>
    f.createPurchaseOrder(tx, org, project, vendor, {
      status: 'approved',
      poDate: '2026-10-01',
      deliverBy: '2026-10-30',
      lines: [{ phase: 'substructure', quantity: '100', rate: '9800' }],
    }),
  )
  // A delivery can't be received before its PO's approval, and an issued PO never changes:
  // the approval is backdated with the triggers off for this one statement.
  const approvedAt = new Date('2026-10-02T09:00:00Z')
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`update purchase_orders set approved_at = ${approvedAt.toISOString()}
      where organization_id = ${org.id} and id = ${po.id}`)
  })

  await db.transaction((tx) => lockBooksForTest(tx, org, lekki.id, PERIOD_LOCK.october))
  const world = {
    tx: db,
    org,
    storage,
    kunle: { user: org.owner },
    ctxOf: () => seedContextOf(db, { organizationId: org.id, grace: owner, storage }),
  }
  await receive(world as never, { ...po, approvedAt }, { now: new Date('2026-10-30T10:00:00Z') })
  await db.transaction((tx) => reopenBooksForTest(tx, org, lekki.id, null))
}
