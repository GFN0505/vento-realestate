import { addDays, Decimal } from '@vento/shared'
import { eq, type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvalDecisions, approvalRequests, receipts, refunds, subscriptions } from '@/db/schema'
import { type GuardName, isForeignKeyViolation, isGuardViolation } from '@/lib/errors'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { TODAY } from '../sales.test-world'
import { type EndingWorld, endingWorld } from './ending.test-world'

// 0084 and 0085's guards (Sales slice 7 plan §3, PR 4's security review): each refuses with its
// name, inside a savepoint so the test's transaction carries on. The at-commit checks are made
// immediate for the savepoint, so they run without committing.

const T = { timeout: 30_000 }

/** The Postgres error code under Drizzle's wrapper. */
const findCode = (e: unknown): string | undefined =>
  (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code

async function refused(tx: DbOrTx, name: GuardName, q: SQL, immediate = false) {
  const e = await tx
    .transaction(async (sp) => {
      if (immediate) await sp.execute(sql`set constraints subscriptions_ended_has_ending immediate`)
      await sp.execute(q)
    })
    .catch((err: unknown) => err)
  await tx.execute(sql`set constraints subscriptions_ended_has_ending deferred`)
  expect(isGuardViolation(e, name), `${name}: ${String(e)}`).toBe(true)
}

describe('subscription_endings_flow', T, () => {
  it('keeps an ending as recorded: never changed or deleted', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      await w.end(w.grace.user, sub, 'cancelled')
      const ending = await w.endingRow(sub)
      for (const q of [
        sql`update subscription_endings set note = 'Changed later' where id = ${ending?.id}`,
        sql`delete from subscription_endings where id = ${ending?.id}`,
      ]) {
        await refused(tx, 'subscription_endings_flow', q)
      }
    }))

  it('refuses an ending for a status the sale is not in, or for less than it received', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      const [s] = await tx.select().from(subscriptions).where(eq(subscriptions.id, sub))
      if (!s) throw new Error('no sale')
      const insert = (statusBefore: string, received: string) => sql`
        insert into subscription_endings (organization_id, entity_id, project_id, unit_id,
          subscription_id, kind, reason, note, ended_on, status_before, requested_by_user_id,
          received, currency)
        values (${w.org.id}, ${s.entityId}, ${s.projectId}, ${s.unitId}, ${sub}, 'cancelled',
          'buyer_asked', 'Test', ${TODAY}, ${statusBefore}, ${w.grace.user.id}, ${received}, 'NGN')`
      // Offered while the sale is active; and nothing received (at once) while it took money.
      await refused(tx, 'subscription_endings_flow', insert('offered', '0.00'))
      await refused(tx, 'subscription_endings_flow', insert('active', '0.00'))
    }))
})

describe('subscriptions_ended_has_ending (at commit)', T, () => {
  it('refuses a sale moved to defaulted without its ending', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.overdueSale('A-02')
      await refused(
        tx,
        'subscriptions_ended_has_ending',
        sql`update subscriptions set status = 'defaulted', version = version + 1 where id = ${sub}`,
        true,
      )
    }))

  it('refuses an ending with money received but no refund', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      const e = await tx
        .transaction(async (sp) => {
          await sp.execute(sql`set constraints subscriptions_ended_has_ending immediate`)
          // The world's direct ending: the row and the status, without payments' refund.
          await w.endDirect(sub, 'cancelled')
        })
        .catch((err: unknown) => err)
      await tx.execute(sql`set constraints subscriptions_ended_has_ending deferred`)
      expect(isGuardViolation(e, 'subscriptions_ended_has_ending')).toBe(true)
    }))
})

describe('refunds tied to their ending (0084)', T, () => {
  it('a refund names an ending, of its own sale', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const one = await w.paidSale('A-02')
      const other = await w.paidSale('A-03')
      const endingId = await w.endDirect(one, 'cancelled')
      await w.endDirect(other, 'cancelled')
      // `other` reads cancelled, the amounts are its own and the deduction is `one`'s approved
      // quote, so only the ending is wrong: the composite key refuses it.
      const insert = (ending: SQL) => sql`insert into refunds (organization_id, entity_id,
          subscription_id, ending_id, currency, received, received_ngn, terms_percent,
          terms_clause, kept, due, kept_ngn, due_ngn)
        select s.organization_id, s.entity_id, s.id, ${ending}, s.currency, ${DEPOSIT},
          ${DEPOSIT}, 10, '9.1', 2550000, 22950000, 2550000, 22950000
        from subscriptions s where s.id = ${other}`
      const wrong = await tx
        .transaction((sp) => sp.execute(insert(sql`${endingId}::uuid`)))
        .catch((err: unknown) => err)
      expect(isForeignKeyViolation(wrong, 'refunds_ending_fk')).toBe(true)
      const none = await tx
        .transaction((sp) => sp.execute(insert(sql`null`)))
        .catch((err: unknown) => err)
      // Refused either way: NOT NULL, or refunds_flow first (no approved quote to match).
      expect(findCode(none) === '23502' || isGuardViolation(none, 'refunds_flow')).toBe(true)
    }))
})

describe('receipts_sale_not_ended (question 3)', T, () => {
  it('refuses reversing any receipt of an ended sale, in the database too', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      await w.endWithRefund(sub, 'cancelled')
      const [r] = await tx.select().from(receipts).where(eq(receipts.subscriptionId, sub))
      await refused(
        tx,
        'receipts_sale_not_ended',
        sql`update receipts set status = 'reversed', reversed_at = now() where id = ${r?.id}`,
      )
      await refused(
        tx,
        'receipts_sale_not_ended',
        sql`insert into receipt_reversals (organization_id, receipt_id, reason, note,
          requested_by_user_id, approval_request_id, approved_by)
          select organization_id, ${r?.id}, 'wrong_amount', 'Test', ${w.tunde.user.id},
            uuidv7(), '[]'::jsonb from receipts where id = ${r?.id}`,
      )
    }))
})

describe('refund_payments_fit (tightened by 0085)', T, () => {
  it('refuses a refund payment dated before the ending took effect', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      // Test-only: the sale was made 10 days ago, so a day between it and the ending exists.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(subscriptions)
        .set({ subscribedOn: addDays(TODAY, -10) })
        .where(eq(subscriptions.id, sub))
      await tx.execute(sql`set local session_replication_role = origin`)
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const e = await tx
        .transaction((sp) =>
          sp.execute(sql`insert into refund_payments (organization_id, entity_id, refund_id,
            subscription_id, paid_on, amount, currency, amount_ngn, collection_account_id,
            recorded_by_user_id)
            select organization_id, entity_id, id, subscription_id, ${addDays(TODAY, -5)}::date,
              1000, currency, 1000, ${w.wema}, ${w.tunde.user.id} from refunds where id = ${refundId}`),
        )
        .catch((err: unknown) => err)
      expect(isGuardViolation(e, 'refund_payments_fit')).toBe(true)
      await expect(
        w.pay(w.tunde.user, refundId, '1000.00', { paidOn: addDays(TODAY, -5) }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('refund_payments_fit: from the day the ending was recorded', T, () => {
  it('refuses a payment between a back-dated ending and the day it was recorded', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.paidSale('A-02')
      // Test-only: the sale was made 10 days ago, so the ending can take effect 5 days ago.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(subscriptions)
        .set({ subscribedOn: addDays(TODAY, -10) })
        .where(eq(subscriptions.id, sub))
      await tx.execute(sql`set local session_replication_role = origin`)
      await w.endApproved(sub, 'cancelled', { effectiveOn: addDays(TODAY, -5) })
      const refund = await w.refundOf(sub)
      await expect(
        w.pay(w.tunde.user, refund?.id ?? '', '1000.00', { paidOn: addDays(TODAY, -3) }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'paid_on' } })
      const e = await tx
        .transaction((sp) =>
          sp.execute(sql`insert into refund_payments (organization_id, entity_id, refund_id,
            subscription_id, paid_on, amount, currency, amount_ngn, collection_account_id,
            recorded_by_user_id)
            select organization_id, entity_id, id, subscription_id, ${addDays(TODAY, -3)}::date,
              1000, currency, 1000, ${w.wema}, ${w.tunde.user.id} from refunds where id = ${refund?.id}`),
        )
        .catch((err: unknown) => err)
      expect(isGuardViolation(e, 'refund_payments_fit')).toBe(true)
      await expect(w.pay(w.tunde.user, refund?.id ?? '', '1000.00')).resolves.toBeDefined()
    }))
})

describe('subscription_endings_flow: only its request’s last approval writes an ending', T, () => {
  type Ask = {
    decisions: ('approve' | 'reject')[]
    status?: 'pending' | 'rejected'
    maker?: 'grace' | 'kunle'
  }
  /** A request to cancel `sub`, as the engine would hold it, then an ending naming it. */
  async function endingFor(w: EndingWorld, sub: string, a: Ask): Promise<SQL> {
    const s = await w.saleOf(sub)
    const q = await w.quote(sub, 'cancelled')
    const maker = a.maker === 'kunle' ? w.kunle : w.grace
    const [r] = await w.tx
      .insert(approvalRequests)
      .values({
        organizationId: w.org.id,
        actionKey: 'sales.subscription.end',
        module: 'sales',
        subjectType: 'subscription',
        subjectId: sub,
        payload: { kind: 'cancelled', effectiveOn: TODAY, quote: q },
        summary: {},
        reason: 'Test ending',
        makerMemberId: maker.member.id,
        makerUserId: maker.user.id,
        makerName: 'Test',
        stepCount: 2,
        currentStep: a.decisions.length === 0 ? 1 : 2,
        status: a.status ?? 'pending',
        decidedAt: a.status === 'rejected' ? new Date() : null,
        policy: 'test',
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .returning({ id: approvalRequests.id })
    const deciders = [w.aisha, { member: { id: w.org.ownerMemberId }, user: w.org.owner }]
    for (const [i, decision] of a.decisions.entries()) {
      await w.tx.insert(approvalDecisions).values({
        organizationId: w.org.id,
        requestId: r?.id ?? '',
        position: i + 1,
        memberId: deciders[i]?.member.id ?? '',
        userId: deciders[i]?.user.id ?? '',
        memberName: 'Test',
        decision,
        comment: decision === 'reject' ? 'Not agreed' : null,
      })
    }
    return sql`insert into subscription_endings (organization_id, entity_id, project_id, unit_id,
        subscription_id, kind, reason, note, ended_on, status_before, requested_by_user_id,
        approval_request_id, approved_by, received, currency)
      values (${w.org.id}, ${s.entityId}, ${s.projectId}, ${s.unitId}, ${sub}, 'cancelled',
        'buyer_asked', 'Test', ${TODAY}, 'active', ${w.grace.user.id}, ${r?.id},
        '[]'::jsonb, ${q?.received}, ${s.currency})`
  }

  it('refuses a request still waiting for its last step', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      await refused(tx, 'subscription_endings_flow', await endingFor(w, sub, { decisions: [] }))
      const w2 = await endingWorld(tx)
      const sub2 = await w2.paidSale('A-02')
      // On its last step, but nobody decided it yet.
      const halfway = await endingFor(w2, sub2, { decisions: ['approve'] })
      await refused(tx, 'subscription_endings_flow', halfway)
    }))

  it('refuses a rejected request', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await endingFor(w, sub, { decisions: ['approve', 'reject'], status: 'rejected' })
      await refused(tx, 'subscription_endings_flow', q)
    }))

  it('refuses a request someone else asked for', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await endingFor(w, sub, { decisions: ['approve', 'approve'], maker: 'kunle' })
      await refused(tx, 'subscription_endings_flow', q)
    }))

  it('accepts the request on its last step with its approval (the control)', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await endingFor(w, sub, { decisions: ['approve', 'approve'] })
      await expect(tx.transaction((sp) => sp.execute(q))).resolves.toBeDefined()
    }))

  it('refuses an ending while cash on the sale is held', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '6000000.00', { method: 'cash', reference: null })
      expect(r.held).toBe(true)
      const s = await w.saleOf(sub)
      await refused(
        tx,
        'subscription_endings_flow',
        sql`insert into subscription_endings (organization_id, entity_id, project_id, unit_id,
            subscription_id, kind, reason, note, ended_on, status_before, requested_by_user_id,
            received, currency)
          values (${w.org.id}, ${s.entityId}, ${s.projectId}, ${s.unitId}, ${sub}, 'cancelled',
            'buyer_asked', 'Test', ${TODAY}, 'offered', ${w.grace.user.id}, '6000000.00', 'NGN')`,
      )
    }))
})

describe('refunds_flow: a refund is the quote its ending was approved with', T, () => {
  it('refuses a refund that keeps other than the approved quote', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await w.quote(sub, 'cancelled')
      if (!q) throw new Error('no quote')
      const endingId = await w.endDirect(sub, 'cancelled')
      const s = await w.saleOf(sub)
      const changed = {
        ...q,
        kept: '1000.00',
        due: new Decimal(q.received).minus('1000.00').toFixed(2),
        changeReason: 'Changed after approval',
      }
      // Straight to the table: recordRefundDue would turn the refusal into a StaleError.
      const e = await tx
        .transaction((sp) =>
          sp.insert(refunds).values({
            organizationId: w.org.id,
            entityId: s.entityId,
            subscriptionId: sub,
            endingId,
            currency: s.currency,
            received: changed.received,
            receivedNgn: changed.receivedNgn,
            termsPercent: changed.termsPercent,
            termsClause: changed.clause,
            kept: changed.kept,
            due: changed.due,
            fxRate: null,
            keptNgn: changed.kept,
            dueNgn: changed.due,
            changeReason: changed.changeReason,
          }),
        )
        .catch((err: unknown) => err)
      expect(isGuardViolation(e, 'refunds_flow'), String(e)).toBe(true)
    }))
})
