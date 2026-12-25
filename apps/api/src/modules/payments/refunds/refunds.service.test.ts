import { addDays, REFUND_STATUS_LABELS } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { StaleError } from '@/approvals/errors'
import { auditEvents, collectionAccounts, refundPayments, refunds } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization, setOverride } from '@/test/factories'
import { tippingOffIn } from '@/test/tipping-off'
import { subscriptionMoney } from '../money-read'
import { DEPOSIT } from '../receipts.test-world'
import { recordRefundDue } from './record-due'
import { type RefundsWorld, refundsWorld } from './refunds.test-world'

// Refunds (Sales slice 7 plan §8 *Refunds*): the quote per kind, a changed deduction, the refund
// due frozen as recorded, Record refund payment through the real router (over due, accounts,
// dates, FX, idempotency), the guards, the ledger seam, and who reaches a refund.

const ledger = vi.hoisted(() => ({ ledgerPost: vi.fn(async () => {}) }))
vi.mock('../ledger-seam', async (original) => ({
  ...(await original<typeof import('../ledger-seam')>()),
  ...ledger,
}))

const code = (e: unknown) =>
  `${(e as { code?: string }).code}:${(e as { data?: { reason?: string } }).data?.reason ?? ''}`

const refusal = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return { code: code(e), message: (e as Error).message }
  }
  throw new Error('expected a refusal')
}

const LEKKI_TERMS = [
  { percent: '10.00', clause: '9.1' },
  { percent: '15.00', clause: '9.2' },
] as const

async function money(w: RefundsWorld, id: string) {
  return (await subscriptionMoney(w.tx, w.org.id, [await w.saleOf(id)], TODAY)).get(id)
}

describe('the refund quote', () => {
  it('keeps the terms share of everything received, per kind, half up to the kobo', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      await w.setTerms(...LEKKI_TERMS)
      const sub = await w.paidSale('A-02')
      expect(await w.quote(sub, 'cancelled')).toMatchObject({
        received: DEPOSIT,
        receivedNgn: DEPOSIT,
        currency: 'NGN',
        termsPercent: '10.00',
        clause: '9.1',
        kept: '2550000.00',
        due: '22950000.00',
        changeReason: null,
      })
      expect(await w.quote(sub, 'defaulted')).toMatchObject({
        termsPercent: '15.00',
        clause: '9.2',
        kept: '3825000.00',
        due: '21675000.00',
      })
    }))

  it('refunds everything with no terms, and nothing when nothing was received', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      expect(await w.quote(sub, 'cancelled')).toMatchObject({
        termsPercent: '0.00',
        clause: null,
        kept: '0.00',
        due: DEPOSIT,
      })
      const offered = await w.offer('A-03', w.adaeze.id)
      expect(await w.quote(offered, 'cancelled')).toBeNull()
    }))

  it('takes a changed deduction from 0 to everything received, and refuses more', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      await w.setTerms(...LEKKI_TERMS)
      const sub = await w.paidSale('A-02')
      const reason = 'Agreed with the buyer'
      expect(await w.quote(sub, 'defaulted', { amount: '5000000.00', reason })).toMatchObject({
        kept: '5000000.00',
        due: '20500000.00',
        termsKept: '3825000.00',
        changeReason: reason,
      })
      expect(await w.quote(sub, 'defaulted', { amount: '0.00', reason })).toMatchObject({
        kept: '0.00',
        due: DEPOSIT,
      })
      expect(await w.quote(sub, 'defaulted', { amount: DEPOSIT, reason })).toMatchObject({
        due: '0.00',
      })
      const r = await refusal(w.quote(sub, 'defaulted', { amount: '25500000.01', reason }))
      expect(r).toEqual({
        code: 'BAD_REQUEST:kept_over_received',
        message: 'You can keep at most ₦25,500,000.00, everything received.',
      })
    }))
})

describe('the refund due', () => {
  it('is recorded frozen from the quote, audited with ids, posted, and read on the money', () =>
    withRollback(async (tx) => {
      ledger.ledgerPost.mockClear()
      const w = await refundsWorld(tx)
      await w.setTerms(...LEKKI_TERMS)
      const sub = await w.paidSale('A-02')
      const { refundId, endingId } = await w.endWithRefund(sub, 'defaulted')
      expect(await w.refundRow(refundId)).toMatchObject({
        subscriptionId: sub,
        entityId: w.victoria.id,
        currency: 'NGN',
        received: DEPOSIT,
        receivedNgn: DEPOSIT,
        termsPercent: '15.00',
        termsClause: '9.2',
        kept: '3825000.00',
        due: '21675000.00',
        fxRate: null,
        keptNgn: '3825000.00',
        dueNgn: '21675000.00',
        changeReason: null,
        endingId,
      })
      expect(ledger.ledgerPost).toHaveBeenCalledWith(expect.anything(), {
        source: 'refund_due',
        id: refundId,
        organizationId: w.org.id,
        actor: { userId: w.grace.user.id, name: 'Grace Umeh' },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.refund.due_recorded'),
          ),
        )
      expect(event?.metadata).toMatchObject({ refundId, subscriptionId: sub, due: '21675000.00' })
      expect(JSON.stringify(event)).not.toContain('Adaeze')
      expect(await money(w, sub)).toMatchObject({
        received: DEPOSIT,
        credit: '0.00',
        refund: {
          due: '21675000.00',
          kept: '3825000.00',
          refunded: '0.00',
          outstanding: '21675000.00',
        },
      })
    }))

  it('stores a changed deduction with its reason', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      await w.setTerms(...LEKKI_TERMS)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled', {
        amount: '1000000.00',
        reason: 'Goodwill',
      })
      expect(await w.refundRow(refundId)).toMatchObject({
        termsPercent: '10.00',
        kept: '1000000.00',
        due: '24500000.00',
        changeReason: 'Goodwill',
      })
    }))

  it('a foreign refund keeps naira at the sale’s fixed rate; received in naira at each receipt’s', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      await w.setTerms(...LEKKI_TERMS)
      const sub = await w.paidSale('A-02', { fx: '2100' })
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      expect(await w.refundRow(refundId)).toMatchObject({
        currency: 'GBP',
        received: '10000.00',
        receivedNgn: '21000000.00',
        kept: '1000.00',
        due: '9000.00',
        fxRate: '2100.000000',
        keptNgn: '2100000.00',
        dueNgn: '18900000.00',
      })
    }))

  it('is refused (stale) unless the sale has ended, or when money moved since the quote', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await w.quote(sub, 'cancelled')
      if (!q) throw new Error('no quote')
      const s = await w.saleOf(sub)
      // Before the sale ends there is no ending yet: any id, the guard refuses first.
      let endingId = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'
      const due = () =>
        tx.transaction(async (inner) =>
          recordRefundDue(inner, w.seam, { ...s, number: 'SUB-0001' }, q, {
            id: endingId,
            endedOn: TODAY,
            inApproval: true,
          }),
        )
      await expect(due()).rejects.toBeInstanceOf(StaleError)
      await w.record(w.tunde.user, sub, '1000000.00', { reference: 'LATE-1' })
      endingId = await w.end(sub, 'cancelled')
      await expect(due()).rejects.toThrow('A payment landed after this was asked. Ask again.')
    }))

  it('is frozen: never changed or deleted (refunds_flow)', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const attempt = (q: ReturnType<typeof sql>) => tx.transaction((inner) => inner.execute(q))
      for (const q of [
        sql`update refunds set kept = 1, due = received - 1, change_reason = 'later' where id = ${refundId}`,
        sql`update refunds set ending_id = uuidv7() where id = ${refundId}`,
        sql`delete from refunds where id = ${refundId}`,
      ]) {
        const e = await attempt(q).catch((err) => err)
        expect(isGuardViolation(e, 'refunds_flow')).toBe(true)
      }
      await tx.execute(sql`update refunds set updated_at = now() where id = ${refundId}`)
    }))
})

describe('recording a refund payment', () => {
  it('pays it back in parts: part paid, then paid; the money read follows', () =>
    withRollback(async (tx) => {
      ledger.ledgerPost.mockClear()
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const first = await w.pay(w.tunde.user, refundId, '10000000.00')
      expect(first.payment).toMatchObject({
        amount: '10000000.00',
        amountNgn: '10000000.00',
        currency: 'NGN',
        fx: null,
        fxRateOff: false,
        account: { id: w.wema, bankName: 'Wema Bank', accountTail: '··6789' },
        bankReference: 'TRF-REFUND-1',
        recordedByName: 'Tunde Ola',
      })
      expect(first.refund).toMatchObject({
        due: DEPOSIT,
        refunded: '10000000.00',
        outstanding: '15500000.00',
        status: 'part_paid',
        can: { recordPayment: true },
      })
      expect(ledger.ledgerPost).toHaveBeenCalledWith(expect.anything(), {
        source: 'refund_payment',
        id: first.payment.id,
        organizationId: w.org.id,
        actor: { userId: w.tunde.user.id, name: w.tunde.user.name },
      })
      const r = await refusal(w.pay(w.tunde.user, refundId, '15500000.01'))
      expect(r).toEqual({
        code: 'CONFLICT:over_due',
        message: 'Only ₦15,500,000.00 is still due.',
      })
      const last = await w.pay(w.tunde.user, refundId, '15500000.00')
      expect(last.refund).toMatchObject({ outstanding: '0.00', status: 'paid' })
      expect(last.refund.payments.map((p) => p.amount)).toEqual(['10000000.00', '15500000.00'])
      expect((await money(w, sub))?.refund).toEqual({
        due: DEPOSIT,
        kept: '0.00',
        refunded: DEPOSIT,
        outstanding: '0.00',
      })
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.refund.payment_recorded'),
          ),
        )
      expect(events).toHaveLength(2)
      expect(events[0]?.metadata).toMatchObject({
        refundId,
        collectionAccountId: w.wema,
        currency: 'NGN',
      })
      // A phone number, not any 0803: a UUID v7 can hold 0803 between its dashes.
      expect(JSON.stringify(events)).not.toMatch(/Adaeze|adaeze|0803[\s\d]{7}/)
    }))

  it('refuses another company’s, another organization’s, a foreign or an archived account', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const other = await createOrganization(tx)
      const otherCompany = await createEntity(tx, other, { name: 'Elsewhere Ltd' })
      const [elsewhere] = await tx
        .insert(collectionAccounts)
        .values({
          organizationId: other.id,
          entityId: otherCompany.id,
          bankCode: '035',
          bankName: 'Wema Bank',
          accountName: 'Collections',
          accountNumber: '1111111111',
          currency: 'NGN',
          createdByUserId: other.owner.id,
        })
        .returning({ id: collectionAccounts.id })
      await tx
        .update(collectionAccounts)
        .set({ archivedAt: new Date(), archivedByUserId: w.org.owner.id })
        .where(eq(collectionAccounts.id, w.vgUsd))
      for (const account of [w.access, elsewhere?.id ?? '', w.vgGbp, w.vgUsd]) {
        const r = await refusal(w.pay(w.tunde.user, refundId, '1000.00', { account }))
        expect(r.code).toBe('CONFLICT:account_unavailable')
      }
      expect(
        (await refusal(w.pay(w.tunde.user, refundId, '1000.00', { account: w.access }))).message,
      ).toBe("Pick one of Victoria Gardens Dev. Ltd's NGN accounts.")
    }))

  it('refuses a day after today or before the sale, and FX on a naira refund', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      for (const paidOn of [addDays(TODAY, 1), addDays(TODAY, -1)]) {
        expect((await refusal(w.pay(w.tunde.user, refundId, '1000.00', { paidOn }))).code).toBe(
          'BAD_REQUEST:paid_on',
        )
      }
      const fx = { rate: '2000', source: 'cbn_official' as const, date: TODAY }
      expect((await refusal(w.pay(w.tunde.user, refundId, '1000.00', { fx }))).code).toBe(
        'BAD_REQUEST:fx_needed',
      )
    }))

  it('a foreign payment stores its own rate, source, date and naira, flagged when far from the sale’s', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02', { fx: '2100' })
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      expect(
        (await refusal(w.pay(w.tunde.user, refundId, '100.00', { account: w.vgGbp }))).code,
      ).toBe('BAD_REQUEST:fx_needed')
      const near = await w.pay(w.tunde.user, refundId, '4000.00', {
        account: w.vgGbp,
        fx: { rate: '2090', source: 'bank', date: TODAY },
      })
      expect(near.payment).toMatchObject({
        currency: 'GBP',
        amountNgn: '8360000.00',
        fx: { rate: '2090.000000', source: 'bank', date: TODAY },
        fxRateOff: false,
      })
      const far = await w.pay(w.tunde.user, refundId, '5000.00', {
        account: w.vgGbp,
        fx: { rate: '1800', source: 'manual', date: TODAY },
      })
      expect(far.payment).toMatchObject({ amountNgn: '9000000.00', fxRateOff: true })
      // No refund terms: everything received is due, so 1,000.00 is left.
      expect(far.refund).toMatchObject({ outstanding: '1000.00', status: 'part_paid' })
    }))

  it('is idempotent on the sheet’s key; the key never passes off other money', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const requestKey = crypto.randomUUID()
      const a = await w.pay(w.tunde.user, refundId, '1000.00', { requestKey })
      const b = await w.pay(w.tunde.user, refundId, '1000.00', { requestKey })
      expect(b.payment.id).toBe(a.payment.id)
      const rows = await tx
        .select()
        .from(refundPayments)
        .where(eq(refundPayments.refundId, refundId))
      expect(rows).toHaveLength(1)
      expect((await refusal(w.pay(w.tunde.user, refundId, '2000.00', { requestKey }))).code).toBe(
        'CONFLICT:request_key_reused',
      )
    }))

  it('the guard refuses what the service would: over due, a changed or deleted payment', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const { payment } = await w.pay(w.tunde.user, refundId, '1000.00')
      const insert = (amount: string, paidOn = TODAY) =>
        tx.transaction((inner) =>
          inner.insert(refundPayments).values({
            organizationId: w.org.id,
            entityId: w.victoria.id,
            refundId,
            subscriptionId: sub,
            paidOn,
            amount,
            currency: 'NGN',
            amountNgn: amount,
            collectionAccountId: w.wema,
            recordedByUserId: w.tunde.user.id,
          }),
        )
      for (const attempt of [
        () => insert('25499000.01'),
        () => insert('1.00', addDays(TODAY, 1)),
        () => insert('1.00', addDays(TODAY, -1)),
        () =>
          tx.transaction((inner) =>
            inner.execute(sql`update refund_payments set note = 'x' where id = ${payment.id}`),
          ),
        () =>
          tx.transaction((inner) =>
            inner.execute(sql`delete from refund_payments where id = ${payment.id}`),
          ),
      ]) {
        const e = await attempt().catch((err) => err)
        expect(isGuardViolation(e, 'refund_payments_fit')).toBe(true)
      }
      await insert('25499000.00')
    }))
})

describe('the Refund due chip on Subscriptions', () => {
  it('lists ended sales with refund still to pay, in scope; a paid refund leaves it', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const part = await w.paidSale('A-02')
      const paid = await w.paidSale('A-03')
      // A live sale with nothing owed back stays off the chip.
      await w.paidSale('A-01')
      const a = await w.endWithRefund(part, 'cancelled')
      const b = await w.endWithRefund(paid, 'cancelled')
      await w.pay(w.tunde.user, a.refundId, '1000000.00')
      await w.pay(w.tunde.user, b.refundId, DEPOSIT)
      const list = (user: typeof w.grace.user) =>
        w
          .client(user)
          .client.sales.subscriptions.list({ chip: 'refund_due', page: 1, pageSize: 50 })
      const seen = await list(w.grace.user)
      expect(seen.items.map((r) => r.id)).toEqual([part])
      expect(seen.total).toBe(1)
      // Grace has no Finance view: no count. Tunde (Finance) gets it on any chip's answer.
      expect(seen.refundDue).toBeNull()
      const all = await w
        .client(w.tunde.user)
        .client.sales.subscriptions.list({ page: 1, pageSize: 50 })
      expect(all.refundDue).toBe(1)
      // Funmi works on Parkview only: Victoria Gardens' refund isn't hers to see.
      expect((await list(w.funmi.user)).total).toBe(0)
    }))

  it('lists nothing when the organization doesn’t have Finance, whatever is asked', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      await w.endWithRefund(sub, 'cancelled')
      await setOverride(tx, w.org, { kind: 'release', key: 'finance', enabled: false })
      const seen = await w
        .client(w.grace.user)
        .client.sales.subscriptions.list({ chip: 'refund_due', page: 1, pageSize: 50 })
      expect(seen.total).toBe(0)
      expect(seen.items).toEqual([])
      expect(seen.refundDue).toBeNull()
    }))
})

describe('who reaches a refund', () => {
  it('Sales view and Finance view read it; Finance create records; outside scope is NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const get = (user: typeof w.grace.user) =>
        w.client(user).client.finance.refunds.get({ subscriptionId: sub })
      expect(await get(w.grace.user)).toMatchObject({
        id: refundId,
        status: 'due',
        can: { recordPayment: false },
      })
      expect(await get(w.viewer.user)).toMatchObject({ id: refundId })
      expect((await refusal(w.pay(w.grace.user, refundId, '1.00'))).code).toBe(
        'FORBIDDEN:permission',
      )
      // Limited by company (Funmi: Parkview only) and by project.
      expect((await refusal(get(w.funmi.user))).code).toBe('NOT_FOUND:')
      expect((await refusal(w.pay(w.funmi.user, refundId, '1.00'))).code).toBe('NOT_FOUND:')
      const pvFinance = await createMember(tx, w.org, {
        role: 'finance',
        name: 'Bola Park',
        projectIds: [w.pv.id],
      })
      expect((await refusal(get(pvFinance.user))).code).toBe('NOT_FOUND:')
      expect((await refusal(w.pay(pvFinance.user, refundId, '1.00'))).code).toBe('NOT_FOUND:')
      const vgFinance = await createMember(tx, w.org, {
        role: 'finance',
        name: 'Ada Vee',
        projectIds: [w.vg.id],
      })
      expect((await w.pay(vgFinance.user, refundId, '1.00')).refund.refunded).toBe('1.00')
      // Another organization's member.
      const other = await createOrganization(tx)
      const stranger = await createMember(tx, other, { role: 'finance', name: 'Out Sider' })
      const outside = w.client(stranger.user).client
      expect((await refusal(outside.finance.refunds.get({ subscriptionId: sub }))).code).toMatch(
        /NOT_FOUND|FORBIDDEN|UNAUTHORIZED/,
      )
      // A sale without a refund reads null.
      const live = await w.paidSale('A-03')
      expect(
        await w.client(w.tunde.user).client.finance.refunds.get({ subscriptionId: live }),
      ).toBeNull()
      const [row] = await tx.select().from(refunds).where(eq(refunds.id, refundId))
      expect(row).toBeDefined()
    }))

  it('nothing a refund shows uses AML words', () => {
    for (const words of Object.values(REFUND_STATUS_LABELS)) expect(tippingOffIn(words)).toEqual([])
    expect(tippingOffIn('Only ₦15,500,000.00 is still due.')).toEqual([])
  })
})
