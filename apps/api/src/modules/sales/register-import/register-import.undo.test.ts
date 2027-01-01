import { lagosTodayIso, subscriptionRef } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  approvalRequests,
  auditEvents,
  contacts,
  importJobs,
  paymentReminders,
  salesDocuments,
  scheduleReschedules,
  subscriptions,
  units,
} from '@/db/schema'
import { payLinkOf } from '@/modules/finance/paystack/seam'
import { keepShownAccounts } from '@/modules/payments/shown-accounts'
import { tellTransferSent } from '@/modules/payments/transfer-notices/tell'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createApprovalRule, createReadyFile } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import {
  type RegisterWorld,
  registerWorld,
  soldRow,
  stage,
  TODAY,
  tableCounts,
  unitStatuses,
  unsoldRow,
} from './register-import.test-world'
import { letterWords, undoRegisterImport } from './undo'

const DAY = 86_400_000

/** Two sales (one on the existing A-01, one to Chidi), a new buyer, an unsold unit; imported. */
async function imported(w: RegisterWorld) {
  const c = w.client()
  const jobId = await stage(c, w.vg.id, [
    soldRow(1),
    { ...soldRow(2, { phone: '+44 7911 123456' }), unitNumber: 'A-01', block: 'Block A' },
    unsoldRow(1),
  ])
  await c.sales.registerImport.check({ jobId })
  await c.sales.registerImport.commit({ jobId })
  const subs = await w.tx
    .select({
      id: subscriptions.id,
      number: subscriptions.number,
      contactId: subscriptions.contactId,
    })
    .from(subscriptions)
    .where(and(eq(subscriptions.organizationId, w.org.id), eq(subscriptions.importJobId, jobId)))
    .orderBy(asc(subscriptions.number))
  return { jobId, subs }
}

describe('undoing a sales register import', () => {
  it('removes exactly what it added and puts the matched unit back', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const before = await tableCounts(tx, w.org.id)
      const { jobId } = await imported(w)
      const out = await w.client().sales.registerImport.undo({ jobId })
      expect(out.job).toMatchObject({ status: 'undone', canUndo: false })
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
      expect(await unitStatuses(tx, w.vg.id)).toEqual({ 'A-01': 'available', 'A-02': 'available' })
      // Chidi stays, as he was before the import.
      const [chidi] = await tx
        .select({ roles: contacts.roles })
        .from(contacts)
        .where(eq(contacts.id, w.chidi.id))
      expect(chidi?.roles).toEqual(['buyer'])
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.import.undone'),
          ),
        )
      expect(event?.metadata).toMatchObject({ jobId, sales: 2, unitsRemoved: 2, unitsReleased: 1 })
      expect(JSON.stringify(event)).not.toMatch(/Register Buyer|Chidi|0805|\+44/)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'already_undone' },
      })
    }))

  it('undoes a sale its paid to date completed, with its opening', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const before = await tableCounts(tx, w.org.id)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1, { paidToDate: '85,000,000' })])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      const [sale] = await tx
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.importJobId, jobId))
      expect(sale?.status).toBe('completed')
      await c.sales.registerImport.undo({ jobId })
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
    }))

  it('removes the buyer role it added to a contact, keeping the contact', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const [lead] = await tx
        .insert(contacts)
        .values({
          organizationId: w.org.id,
          kind: 'individual',
          name: 'Kemi Ade',
          phone: '+2348055551001',
          country: 'NG',
          roles: ['vendor'],
          createdByUserId: w.olumide.user.id,
        })
        .returning({ id: contacts.id })
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1)])
      expect((await c.sales.registerImport.check({ jobId })).buyers).toEqual({ new: 0, matched: 1 })
      await c.sales.registerImport.commit({ jobId })
      await c.sales.registerImport.undo({ jobId })
      const [after] = await tx
        .select({ roles: contacts.roles })
        .from(contacts)
        .where(eq(contacts.id, lead?.id ?? ''))
      expect(after?.roles).toEqual(['vendor'])
    }))

  it('is refused once KYC was saved for a buyer it added, naming the sale', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const created = subs.find((s) => s.contactId !== w.chidi.id)
      await w.client().sales.kyc.save({
        contactId: created?.contactId ?? '',
        expectedVersion: 1,
        occupation: 'Banker',
      })
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
        message: expect.stringMatching(/^KYC was saved for the buyer on SUB-\d+/),
      })
    }))

  it('is refused while a request waits for approval on one of its sales', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const sub = subs[0]
      await tx.insert(approvalRequests).values({
        organizationId: w.org.id,
        actionKey: 'sales.subscription.cancel',
        module: 'sales',
        subjectType: 'subscription',
        subjectId: sub?.id ?? '',
        payload: {},
        summary: {},
        reason: 'Buyer withdrew',
        makerMemberId: w.org.ownerMemberId,
        makerUserId: w.olumide.user.id,
        makerName: 'Olumide',
        stepCount: 1,
        policy: 'test',
        expiresAt: new Date(Date.now() + DAY),
      })
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        data: { reason: 'import_used' },
        message: expect.stringContaining('has a request waiting for approval'),
      })
    }))

  it('is refused when a sale changed or a unit moved on since the import', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      await tx
        .update(subscriptions)
        .set({ version: sql`${subscriptions.version} + 1` })
        .where(eq(subscriptions.id, subs[0]?.id ?? ''))
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        data: { reason: 'import_used' },
        message: expect.stringMatching(/^SUB-\d+ has changed/),
      })
      const [still] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(units)
        .where(eq(units.importJobId, jobId))
      expect(still?.n).toBe(2)
    }))

  // Slice 8 (decision 0053): a reschedule keeps its rows at version 1 and bumps nothing Undo
  // compares, so the check is the reschedule record itself.
  it('is refused once a sale was rescheduled, with nothing else about it changed', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const [sale] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, subs[0]?.id ?? ''))
      if (!sale) throw new Error('no sale')
      const [request] = await tx
        .insert(approvalRequests)
        .values({
          organizationId: w.org.id,
          actionKey: 'sales.schedule.reschedule',
          module: 'sales',
          subjectType: 'subscription',
          subjectId: sale.id,
          payload: {},
          summary: {},
          reason: 'Buyer asked for more time',
          makerMemberId: w.org.ownerMemberId,
          makerUserId: w.olumide.user.id,
          makerName: 'Olumide',
          stepCount: 1,
          status: 'approved',
          decidedAt: new Date(),
          policy: 'test',
          expiresAt: new Date(Date.now() + DAY),
        })
        .returning({ id: approvalRequests.id })
      // Test-only: the record alone (0087's guards are covered by the reschedule tests).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.insert(scheduleReschedules).values({
        organizationId: w.org.id,
        entityId: sale.entityId,
        subscriptionId: sale.id,
        fromVersion: 1,
        toVersion: 2,
        months: 12,
        nextDueOn: TODAY,
        reason: 'more_time',
        note: 'Buyer asked for more time',
        currency: sale.currency,
        received: '0.00',
        balance: sale.contractPrice,
        amountNgn: sale.contractPrice,
        replacedMonths: 12,
        rowsBefore: [],
        rowsAfter: [],
        requestedByUserId: w.olumide.user.id,
        approvalRequestId: request?.id ?? '',
        approvedBy: [],
      })
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        data: { reason: 'import_used' },
        message: expect.stringMatching(new RegExp(`^${subscriptionRef(sale.number)} has changed`)),
      })
    }))

  it('is refused after 7 days, and to Sales; the project must be writable', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId } = await imported(w)
      const ctx = await w.ctxOf(w.olumide.user)
      await expect(
        undoRegisterImport(ctx, { jobId }, new Date(Date.now() + 8 * DAY)),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'undo_expired' } })
      await expect(
        w.client(w.grace.user).sales.registerImport.undo({ jobId }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'owner_or_admin_only' } })
      const [job] = await tx
        .select({ status: importJobs.status })
        .from(importJobs)
        .where(eq(importJobs.id, jobId))
      expect(job?.status).toBe('imported')
    }))
})

describe('Undo and the sale’s payment link (B2)', () => {
  const linksOf = async (w: RegisterWorld, saleId: string) =>
    (
      await w.tx.execute<{ id: string; entity_id: string }>(sql`select id, entity_id
        from payment_links where organization_id = ${w.org.id} and subscription_id = ${saleId}`)
    ).rows

  it('removes a link nobody used, with the sale', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const sale = subs[0]?.id ?? ''
      expect(await payLinkOf(tx, w.org.id, sale)).toMatch(/\/pay\//)
      expect(await linksOf(w, sale)).toHaveLength(1)
      const out = await w.client().sales.registerImport.undo({ jobId })
      expect(out.job).toMatchObject({ status: 'undone' })
      expect(await linksOf(w, sale)).toHaveLength(0)
    }))

  it('is refused once the payment page was opened, naming the sale', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const sub = subs[0]
      await payLinkOf(tx, w.org.id, sub?.id ?? '')
      const [link] = await linksOf(w, sub?.id ?? '')
      if (!link) throw new Error('no link')
      // What the page keeps when it shows the bank details to someone.
      await keepShownAccounts(
        tx,
        { organizationId: w.org.id, entityId: link.entity_id, linkId: link.id },
        'NGN',
        [{ bankName: 'Wema Bank', accountName: 'Collections', accountNumber: '0123456789' }],
      )
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
        message: `${subscriptionRef(sub?.number ?? 0)}'s payment page was opened since the import, so this import can no longer be undone.`,
      })
      expect(await linksOf(w, sub?.id ?? '')).toHaveLength(1)
    }))

  it('is refused once the buyer said they sent money (B3a), naming the sale', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const sub = subs[0]
      await payLinkOf(tx, w.org.id, sub?.id ?? '')
      const [link] = await linksOf(w, sub?.id ?? '')
      if (!link) throw new Error('no link')
      const link4 = { organizationId: w.org.id, entityId: link.entity_id, linkId: link.id }
      const banks = [
        { bankName: 'Wema Bank', accountName: 'Collections', accountNumber: '0123456789' },
      ]
      const shown = await keepShownAccounts(tx, link4, 'NGN', banks)
      if (!shown) throw new Error('no shown set')
      await tellTransferSent(
        tx,
        { ...link4, subscriptionId: sub?.id ?? '', currency: 'NGN' },
        { shownAccountsId: shown.id, shownChanged: false, sentFrom: null },
        { amount: '1000.00', sentOn: lagosTodayIso(), bankReference: null },
        lagosTodayIso(),
      )
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
        message: `A buyer told ${subscriptionRef(sub?.number ?? 0)}'s company they sent money since the import, so this import can no longer be undone.`,
      })
    }))

  it('a link is still never deleted outside an Undo', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { subs } = await imported(w)
      const sale = subs[0]?.id ?? ''
      await payLinkOf(tx, w.org.id, sale)
      const refused = await tx
        .transaction((s) =>
          s.execute(sql`delete from payment_links where organization_id = ${w.org.id}
            and subscription_id = ${sale}`),
        )
        .then(
          () => null,
          (e: unknown) => (e as { cause?: { constraint?: string } }).cause?.constraint,
        )
      expect(refused).toBe('payment_links_kept')
      expect(await linksOf(w, sale)).toHaveLength(1)
    }))
})

describe("Undo's refusals for slice 6", () => {
  it('is refused once a signed contract was uploaded to one of its sales, removed or not', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const storage = createMemoryStorage()
      const { jobId, subs } = await imported(w)
      const sub = subs[0]
      const file = await createReadyFile(tx, w.org, {
        uploadedBy: w.olumide.user,
        storage,
        purpose: 'sales_contract',
      })
      const c = clientAs(tx, w.olumide.user, { storage }).client
      const v = await c.sales.contracts.add({ subscriptionId: sub?.id ?? '', fileId: file.id })
      await c.sales.contracts.remove({ id: v.id, reason: 'Wrong buyer' })
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
        message: `${subscriptionRef(sub?.number ?? 0)} has a signed contract since the import, so this import can no longer be undone.`,
      })
    }))

  it('is refused once a call was logged on one of its sales (calls are kept for good)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const sub = subs[0]
      await w.client().sales.calls.log({ subscriptionId: sub?.id ?? '', outcome: 'no_answer' })
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
        message: `${subscriptionRef(sub?.number ?? 0)} has a call logged since the import, so this import can no longer be undone.`,
      })
    }))

  it('is refused once one of its sales was cancelled through approval, naming it', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const sub = subs[0]
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.subscription.end',
        steps: [['finance'], ['owner']],
      })
      const grace = w.client(w.grace.user)
      const q = await grace.sales.subscriptions.endQuote({
        subscriptionId: sub?.id ?? '',
        kind: 'cancelled',
      })
      const asked = await grace.sales.subscriptions.end({
        subscriptionId: sub?.id ?? '',
        expectedVersion: q.version,
        kind: 'cancelled',
        reason: 'buyer_asked',
        note: 'The buyer asked to cancel',
        effectiveOn: TODAY,
        expectedReceived: q.received,
      })
      for (const user of [w.aisha.user, w.olumide.user]) {
        await w
          .client(user)
          .approvals.decide({ requestId: asked.requestId ?? '', decision: 'approve' })
      }
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
        message: `${subscriptionRef(sub?.number ?? 0)} was cancelled since the import, so this import can no longer be undone.`,
      })
    }))

  it('is refused once a reminder went to one of its buyers (reminders are kept for good)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      const sub = subs[0]
      const [s] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, sub?.id ?? ''))
      if (!s) throw new Error('no sale')
      await tx.insert(paymentReminders).values({
        organizationId: w.org.id,
        entityId: s.entityId,
        subscriptionId: s.id,
        contactId: s.contactId,
        kind: 'manual',
        sentOn: TODAY,
        sentByUserId: w.olumide.user.id,
        facts: {} as never,
      })
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
        message: `${subscriptionRef(sub?.number ?? 0)} has a reminder sent since the import, so this import can no longer be undone.`,
      })
    }))

  it('is refused once an allocation letter was issued, naming it', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, subs } = await imported(w)
      // A shortcut past the letter guards: allocating an imported sale needs KYC and terms.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.insert(salesDocuments).values({
        organizationId: w.org.id,
        subscriptionId: subs[0]?.id ?? '',
        kind: 'allocation_letter',
        number: 31,
        version: 1,
        snapshot: {},
        issuedByUserId: w.olumide.user.id,
      })
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        data: { reason: 'import_used' },
        message: expect.stringMatching(/^SUB-\d+ has allocation letter AL-0031 since the import/),
      })
    }))
})

describe("Undo's refusal names the letter by kind (slice 6)", () => {
  it('says "letter of offer LO-0031" or "allocation letter AL-0031"', () => {
    expect(letterWords({ kind: 'letter_of_offer', number: 31 })).toBe('letter of offer LO-0031')
    expect(letterWords({ kind: 'allocation_letter', number: 31 })).toBe('allocation letter AL-0031')
  })
})
