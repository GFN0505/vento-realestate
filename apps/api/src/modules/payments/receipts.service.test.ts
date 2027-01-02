import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, receiptAllocations, receipts, subscriptions, units } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createBuyer, createEntity, createKyc, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cashHold } from './aml-cash'
import { subscriptionMoney } from './money-read'
import { CONTRACT, DEPOSIT, receiptsWorld } from './receipts.test-world'

// Recording receipts through the real router (payments plan §10): allocation oldest due first,
// part deposit, overpayment as credit, activation in the same transaction, the AML hold at its
// boundaries, refusals, duplicates and isolation. Amounts are strings, compared exactly.

const code = (e: unknown) =>
  `${(e as { code?: string }).code}:${(e as { data?: { reason?: string } }).data?.reason ?? ''}`

async function moneyOf(w: Awaited<ReturnType<typeof receiptsWorld>>, subId: string) {
  const [s] = await w.tx.select().from(subscriptions).where(eq(subscriptions.id, subId))
  if (!s) throw new Error('no sub')
  return (await subscriptionMoney(w.tx, w.org.id, [s], TODAY)).get(subId)
}

describe('recording a receipt', () => {
  it('pays the deposit, activates the sale and sells the unit in the same transaction', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const { client, mailer } = w.client(w.tunde.user)
      const out = await client.finance.receipts.record(await w.input(sub, DEPOSIT))
      expect(out).toMatchObject({
        held: false,
        credit: '0.00',
        subscriptionStatus: 'active',
        emailed: 'sent',
      })
      expect(out.receipt).toMatchObject({
        number: 'RCT-0001',
        amount: DEPOSIT,
        amountNgn: DEPOSIT,
        status: 'recorded',
      })
      expect(out.receipt.appliedTo).toEqual([
        expect.objectContaining({ label: 'Deposit', amount: DEPOSIT, status: 'paid' }),
      ])
      expect(await w.status(sub)).toBe('active')
      const [u] = await tx
        .select({ status: units.status })
        .from(units)
        .where(eq(units.id, await w.unitId('A-02')))
      expect(u?.status).toBe('subscribed')
      expect(await moneyOf(w, sub)).toMatchObject({
        received: DEPOSIT,
        balance: '59500000.00',
        depositPaid: true,
        percentPaid: 30,
        credit: '0.00',
      })
      const [mail] = mailer.messages
      expect(mail?.to).toBe('adaeze.okonkwo@example.com')
      expect(mail?.text).toContain('We received ₦25,500,000.00')
      expect(mail?.text).toContain('Balance: ₦59,500,000.00')
      expect(`${mail?.html}${mail?.text}${mail?.subject}`).not.toContain('Vento Real Estate')
      expect(mail?.attachments?.[0]?.name).toBe('RCT-0001.pdf')
    }))

  it('keeps a part deposit offered with the deposit part paid', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const out = await w.record(w.tunde.user, sub, '10000000.00')
      expect(out.subscriptionStatus).toBe('offered')
      expect(out.receipt.appliedTo).toEqual([
        expect.objectContaining({
          label: 'Deposit',
          amount: '10000000.00',
          status: 'partially_paid',
        }),
      ])
      expect(await moneyOf(w, sub)).toMatchObject({
        received: '10000000.00',
        depositReceived: '10000000.00',
        depositPaid: false,
        balance: '75000000.00',
      })
    }))

  it('spreads one receipt over several rows, oldest due first, to the kobo', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const out = await w.record(w.tunde.user, sub, '30500000.00')
      expect(out.receipt.appliedTo.map((a) => [a.label, a.amount, a.status])).toEqual([
        ['Deposit', DEPOSIT, 'paid'],
        ['Instalment 1', '2479167.00', 'paid'],
        ['Instalment 2', '2479167.00', 'paid'],
        ['Instalment 3', '41666.00', 'partially_paid'],
      ])
      const [sum] = await tx
        .select({ s: sql<string>`sum(${receiptAllocations.amount})::text` })
        .from(receiptAllocations)
        .where(eq(receiptAllocations.receiptId, out.receipt.id))
      expect(sum?.s).toBe('30500000.00')
    }))

  it('keeps money beyond the contract total as credit and completes the sale', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const out = await w.record(w.tunde.user, sub, '85500000.00')
      expect(out).toMatchObject({ credit: '500000.00', subscriptionStatus: 'completed' })
      expect(await moneyOf(w, sub)).toMatchObject({
        contractTotal: CONTRACT,
        received: '85500000.00',
        balance: '0.00',
        credit: '500000.00',
        percentPaid: 100,
        fullyPaid: true,
        refund: null,
      })
    }))

  it('refuses a stale preview, and two receipts in turn each allocate what is left', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      // The preview put all of it on the deposit; after another ₦1m it would spill onto
      // instalment 1, so the sheet's allocation is stale. (Same rows and amounts would not be.)
      const stale = await w.input(sub, DEPOSIT)
      await w.record(w.tunde.user, sub, '1000000.00')
      await expect(
        w.client(w.tunde.user).client.finance.receipts.record(stale),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'allocation_changed' },
      })
      const second = await w.record(w.tunde.user, sub, '1000000.00', { reference: 'second' })
      expect(second.receipt.number).toBe('RCT-0002')
      expect((await moneyOf(w, sub))?.depositReceived).toBe('2000000.00')
    }))

  it('refuses the wrong date, method, currency and account', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const { client } = w.client(w.tunde.user)
      const tries = [
        await w.input(sub, '100.00', { receivedOn: addDays(TODAY, 1) }),
        await w.input(sub, '100.00', { receivedOn: addDays(TODAY, -400) }),
        await w.input(sub, '100.00', { method: 'card' }),
        await w.input(sub, '100.00', {
          currency: 'GBP',
          fx: { rate: '1960', source: 'cbn_official', date: TODAY },
        }),
        await w.input(sub, '100.00', { account: w.access }),
        await w.input(sub, '100.00', { account: w.vgGbp }),
      ]
      const results = []
      for (const t of tries) results.push(await client.finance.receipts.record(t).catch(code))
      expect(results).toEqual([
        'BAD_REQUEST:date_in_future',
        'BAD_REQUEST:date_before_subscription',
        'BAD_REQUEST:method_not_allowed',
        'CONFLICT:wrong_currency',
        'CONFLICT:account_not_company',
        'CONFLICT:account_not_company',
      ])
      expect(await tx.select().from(receipts).where(eq(receipts.organizationId, w.org.id))).toEqual(
        [],
      )
    }))

  it('refuses a lapsed subscription with the date and the next step', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const ready = await w.input(sub, '1000000.00')
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(subscriptions)
        .set({ status: 'lapsed', lapsedAt: new Date('2026-12-15T10:00:00Z') })
        .where(eq(subscriptions.id, sub))
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        w.client(w.tunde.user).client.finance.receipts.record(ready),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'subscription_closed' },
        message: expect.stringMatching(
          /lapsed on 15 Dec 2026\. Ask sales to start a new subscription/,
        ),
      })
    }))

  it('warns on the same reference and amount, and Record anyway is audited', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const first = await w.record(w.tunde.user, sub, '1000000.00', { reference: 'FT26346XY' })
      const again = w.record(w.tunde.user, sub, '1000000.00', { reference: 'ft 26346 xy' })
      await expect(again).rejects.toMatchObject({
        data: {
          reason: 'possible_duplicate_receipt',
          receipt: { id: first.receipt.id, number: 'RCT-0001' },
        },
      })
      const anyway = await w.record(w.tunde.user, sub, '1000000.00', {
        reference: 'ft 26346 xy',
        duplicateOf: first.receipt.id,
      })
      expect(anyway.receipt.duplicateOf).toEqual({ id: first.receipt.id, number: 'RCT-0001' })
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, anyway.receipt.id),
            eq(auditEvents.action, 'finance.receipt.duplicate_overridden'),
          ),
        )
      expect(events).toHaveLength(1)
    }))

  it('records a GBP receipt with its rate, source, date and naira equivalent', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const fx = { rate: '1960.25', source: 'bank' as const, date: TODAY }
      const out = await w.record(w.tunde.user, sub, '12600.00', {
        currency: 'GBP',
        fx,
        method: 'foreign_transfer',
        account: w.vgGbp,
      })
      expect(out.receipt).toMatchObject({
        amount: '12600.00',
        currency: 'GBP',
        amountNgn: '24699150.00',
        fx: { rate: '1960.250000', source: 'bank', date: TODAY },
      })
      const missing = w.record(w.tunde.user, sub, '1.00', { currency: 'GBP', account: w.vgGbp })
      await expect(missing).rejects.toMatchObject({ data: { reason: 'fx_needed' } })
    }))
})

describe('large cash held for AML review', () => {
  it('records cash a kobo under the individual limit and holds it at the limit', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const under = await w.record(w.tunde.user, sub, '4999999.99', { method: 'cash' })
      expect(under).toMatchObject({ held: false, emailed: 'sent' })
      const { client, mailer } = w.client(w.tunde.user)
      const at = await client.finance.receipts.record(
        await w.input(sub, '5000000.00', { method: 'cash' }),
      )
      expect(at).toMatchObject({ held: true, emailed: 'skipped' })
      expect(at.receipt.status).toBe('held')
      expect(mailer.messages).toEqual([])
      // Held cash counts on the balance at once.
      expect((await moneyOf(w, sub))?.received).toBe('9999999.99')
      await expect(client.finance.receipts.pdfLink({ id: at.receipt.id })).rejects.toMatchObject({
        data: { reason: 'receipt_held' },
      })
    }))

  it('uses the company limit for a company buyer', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const ebube = await createBuyer(tx, w.org, {
        name: 'Ebube Holdings Ltd',
        kind: 'company',
        email: 'a@example.com',
      })
      await createKyc(tx, w.org, ebube, { savedBy: w.grace.user, status: 'verified' })
      const sub = await w.offer('A-02', ebube.id)
      expect((await w.record(w.tunde.user, sub, '9999999.99', { method: 'cash' })).held).toBe(false)
      expect((await w.record(w.tunde.user, sub, '10000000.00', { method: 'cash' })).held).toBe(true)
      expect(
        (await w.record(w.tunde.user, sub, '20000000.00', { method: 'bank_transfer' })).held,
      ).toBe(false)
    }))

  it('holds every cash receipt on a day no rule covers', () =>
    withRollback(async (tx) => {
      const facts = {
        organizationId: '00000000-0000-7000-8000-000000000000',
        contactId: '00000000-0000-7000-8000-000000000001',
        payer: 'individual' as const,
        fx: null,
      }
      expect(
        await cashHold(tx, { ...facts, method: 'cash', amount: '1.00', receivedOn: '2020-01-01' }),
      ).toEqual({ held: true, rule: null, reason: 'cash_limit' })
      const pos = await cashHold(tx, {
        ...facts,
        method: 'pos',
        amount: '99000000.00',
        receivedOn: TODAY,
      })
      expect(pos.held).toBe(false)
    }))

  it('lets Compliance clear it (not the recorder) and then sends the receipt', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const held = await w.record(w.tunde.user, sub, '6000000.00', { method: 'cash' })
      const own = w
        .client(w.tunde.user)
        .client.finance.heldCash.clear({ id: held.receipt.id, note: 'Checked' })
      await expect(own).rejects.toMatchObject({ code: 'FORBIDDEN' })
      const agent = w
        .client(w.grace.user)
        .client.finance.heldCash.clear({ id: held.receipt.id, note: 'Checked' })
      await expect(agent).rejects.toMatchObject({ data: { reason: 'clearer_is_agent' } })
      const { client, mailer } = w.client(w.ngozi.user)
      expect((await client.finance.heldCash.list({})).items.map((i) => i.number)).toEqual([
        'RCT-0001',
      ])
      const out = await client.finance.heldCash.clear({
        id: held.receipt.id,
        note: 'Teller slip seen',
      })
      expect(out).toMatchObject({ noOtherClearer: false, emailed: 'sent' })
      expect(mailer.messages).toHaveLength(1)
      await expect(
        client.finance.heldCash.clear({ id: held.receipt.id, note: 'Again' }),
      ).rejects.toMatchObject({ data: { reason: 'not_held' } })
      const [r] = await tx.select().from(receipts).where(eq(receipts.id, held.receipt.id))
      expect(r).toMatchObject({
        status: 'recorded',
        clearNote: 'Teller slip seen',
        noOtherClearer: false,
      })
    }))

  it('lets the recorder clear when nobody else could, marked as such', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const held = await w.record(w.org.owner, sub, '6000000.00', { method: 'cash' })
      // Everyone else leaves, so no one but the recorder holds Compliance edit.
      await tx.execute(sql`update members set status = 'removed', removed_at = now()
        where organization_id = ${w.org.id} and user_id <> ${w.org.owner.id}`)
      const out = await w
        .client(w.org.owner)
        .client.finance.heldCash.clear({ id: held.receipt.id, note: 'Only me' })
      expect(out.noOtherClearer).toBe(true)
    }))
})

describe('receipts are kept and scoped', () => {
  it('never edits or deletes a receipt or its allocations', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const out = await w.record(w.tunde.user, sub, '1000000.00')
      const attempt = async (fn: () => Promise<unknown>) => {
        await tx.execute(sql`savepoint g`)
        try {
          await fn()
          return 'ok'
        } catch (e) {
          await tx.execute(sql`rollback to savepoint g`)
          for (const g of [
            'receipts_flow',
            'payments_history_kept',
            'payments_append_only',
          ] as const) {
            if (isGuardViolation(e, g)) return g
          }
          throw e
        }
      }
      expect(
        await attempt(() =>
          tx.update(receipts).set({ amount: '2.00' }).where(eq(receipts.id, out.receipt.id)),
        ),
      ).toBe('receipts_flow')
      expect(await attempt(() => tx.delete(receipts).where(eq(receipts.id, out.receipt.id)))).toBe(
        'payments_history_kept',
      )
      expect(
        await attempt(() =>
          tx
            .update(receiptAllocations)
            .set({ amount: '1.00' })
            .where(eq(receiptAllocations.receiptId, out.receipt.id)),
        ),
      ).toBe('payments_append_only')
      expect(
        await attempt(() =>
          tx.update(receipts).set({ status: 'held' }).where(eq(receipts.id, out.receipt.id)),
        ),
      ).toBe('receipts_flow')
    }))

  it('answers not found for another organization’s receipt, subscription and account', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const out = await w.record(w.tunde.user, sub, '1000000.00')
      const other = await createOrganization(tx)
      const otherEntity = await createEntity(tx, other, { name: 'Other Co' })
      const c = w.client(w.tunde.user).client
      const theirs = clientAs(tx, other.owner, { activeOrganizationId: other.id }).client
      for (const call of [
        () => theirs.finance.receipts.get({ id: out.receipt.id }),
        () => theirs.finance.receipts.pdfLink({ id: out.receipt.id }),
        () => theirs.finance.receipts.email({ id: out.receipt.id }),
        () =>
          theirs.finance.receipts.reverse({
            id: out.receipt.id,
            reason: 'other',
            note: 'Not ours at all',
          }),
        () => theirs.finance.receipts.draft({ subscriptionId: sub }),
        () => theirs.finance.heldCash.get({ id: out.receipt.id }),
        () => theirs.finance.heldCash.clear({ id: out.receipt.id, note: 'Not ours at all' }),
        () => theirs.sales.subscriptions.receipts({ subscriptionId: sub }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await theirs.finance.receipts.list({})).items).toEqual([])
      // Another organization's account on our own subscription is NOT_FOUND, and nothing is written.
      const foreign = await theirs.finance.collectionAccounts.create({
        entityId: otherEntity.id,
        bankCode: '035',
        bankName: 'Wema Bank',
        accountName: 'Theirs',
        accountNumber: '1111111111',
        currency: 'NGN',
        showOnLetters: false,
      })
      await expect(
        c.finance.receipts.record(await w.input(sub, '5.00', { account: foreign.id })),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('limits a Parkview-only admin to Parkview receipts', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const out = await w.record(w.tunde.user, sub, '1000000.00')
      const funmi = w.client(w.funmi.user).client
      await expect(funmi.finance.receipts.get({ id: out.receipt.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect((await funmi.finance.receipts.list({})).total).toBe(0)
    }))

  it('lets Sales see a subscription’s receipts but not the Receipts list', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const out = await w.record(w.tunde.user, sub, '1000000.00')
      const grace = w.client(w.grace.user).client
      expect((await grace.sales.subscriptions.receipts({ subscriptionId: sub })).items).toEqual([
        expect.objectContaining({ number: 'RCT-0001', amount: '1000000.00', status: 'recorded' }),
      ])
      const link = await grace.sales.subscriptions.receiptLink({
        subscriptionId: sub,
        receiptId: out.receipt.id,
      })
      expect(link.fileName).toBe('RCT-0001.pdf')
      await expect(grace.finance.receipts.list({})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(grace.finance.receipts.record(await w.input(sub, '1.00'))).rejects.toMatchObject(
        { code: 'FORBIDDEN' },
      )
    }))
})
