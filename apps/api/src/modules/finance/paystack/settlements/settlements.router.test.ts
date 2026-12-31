import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { PAYSTACK_CLEARING_CHECK } from '@/modules/ledger/close/checklist/paystack'
import { CLOSE_CHECKS } from '@/modules/ledger/close/checklist/registry'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { auditsOf } from '../paystack.test-world'
import { ensurePullRow } from './pull'
import {
  lineOf,
  type SettlementsWorld,
  settlementOf,
  settlementsWorld,
} from './settlements.test-world'

// The settlements panel, Mark explained and Read settlements now through the router (Finance
// slice 13 plan §6, §9 "Isolation", "Access"), the card's settlements line, and Paystack clearing
// on the close checklist. Finance view reads; Finance create explains and asks; another
// organization's or an out-of-scope company's ids answer NOT_FOUND.

const T = { timeout: 120_000 }

/** One clean settlement and one ₦2,000 short, stored. */
async function twoSettled(w: SettlementsWorld) {
  const a = await w.paid('500000.00')
  const b = await w.paid('100000.00')
  const clean = settlementOf('499700.00')
  const short = settlementOf('97700.00')
  await w.pull({
    settlements: [[clean, short]],
    lines: { [clean.id]: [[lineOf(a)]], [short.id]: [[lineOf(b)]] },
  })
  const r = await w.tx.execute<{
    id: string
    check: string
  }>(sql`select id, "check"::text as "check"
    from paystack_settlements where organization_id = ${w.org.id} order by id`)
  const agrees = r.rows.find((x) => x.check === 'agrees')
  const differs = r.rows.find((x) => x.check === 'differs')
  if (!agrees || !differs) throw new Error('expected one of each')
  return { agrees: agrees.id, differs: differs.id }
}

describe('the settlements panel', T, () => {
  it('lists flagged ones by default, all on request, with the bank, entry and words', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const ids = await twoSettled(w)
      const c = w.client(w.tunde.user).client.paystack
      const flagged = await c.settlements({ entityId: w.victoria.id })
      expect(flagged).toMatchObject({ total: 1, page: 1 })
      expect(flagged.items[0]).toMatchObject({
        id: ids.differs,
        paid: '97700.00',
        expected: '99700.00',
        difference: '-2000.00',
        check: 'differs',
        bankAccount: { id: w.wema },
        entry: { number: expect.stringMatching(/^JE-\d{4}$/) },
        explained: null,
      })
      expect(flagged.items[0]?.checkWords).toContain('2,000')
      const all = await c.settlements({ entityId: w.victoria.id, flagged: false })
      expect(all.total).toBe(2)
    }))

  it('shows the card’s settlements line: the last one, and the newest flag not yet explained', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const ids = await twoSettled(w)
      const c = w.client(w.tunde.user).client.paystack
      const card = (await c.companies({ entityId: w.victoria.id })).items[0]
      expect(card?.connection?.payments.settlements).toMatchObject({
        lastSettledOn: TODAY,
        currency: 'NGN',
        flagged: 1,
        failing: false,
        flag: { id: ids.differs, check: 'differs', difference: '-2000.00', currency: 'NGN' },
      })
      expect(card?.connection?.payments.settlements.readAt).not.toBeNull()
    }))
})

describe('Mark explained', T, () => {
  it('notes a flagged settlement once, audited; the card’s flag clears, clearing stays open', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const ids = await twoSettled(w)
      const c = w.client(w.tunde.user).client.paystack
      const note = 'Paystack reversed a chargeback; see their email of 3 Dec.'
      const row = await c.explainSettlement({ id: ids.differs, note })
      expect(row.explained).toMatchObject({ note, by: 'Tunde Ola' })
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.settlement_explained')
      expect(audit?.metadata).toMatchObject({ settlementId: ids.differs, check: 'differs' })
      await expect(c.explainSettlement({ id: ids.differs, note })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'already_explained' },
      })
      await expect(c.explainSettlement({ id: ids.agrees, note })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'nothing_to_explain' },
      })
      const card = (await c.companies({ entityId: w.victoria.id })).items[0]
      expect(card?.connection?.payments.settlements).toMatchObject({ flagged: 0, flag: null })
      // *Flagged* agrees with the card; *All* still has it, explained.
      expect((await c.settlements({ entityId: w.victoria.id })).total).toBe(0)
      const all = await c.settlements({ entityId: w.victoria.id, flagged: false })
      expect(all.items.find((s) => s.id === ids.differs)?.explained).toMatchObject({ note })
      const scope = {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        span: { from: w.startOn, through: TODAY, label: 'December 2026' },
        startOn: w.startOn,
        viewer: w.ctx.tunde.member,
      }
      const check = await PAYSTACK_CLEARING_CHECK.run(tx, scope)
      expect(check).toMatchObject({ state: 'open', count: 1, amount: '2000.00' })
    }))

  it('is refused to Finance view, and to another organization (NOT_FOUND)', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const ids = await twoSettled(w)
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const v = w.client(viewer.user).client.paystack
      expect((await v.settlements({ entityId: w.victoria.id })).total).toBe(1)
      await expect(
        v.explainSettlement({ id: ids.differs, note: 'Looked at it' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(v.readSettlements({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      const other = await settlementsWorld(tx)
      const o = other.client(other.tunde.user).client.paystack
      await expect(
        o.explainSettlement({ id: ids.differs, note: 'Not mine' }),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(o.settlements({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(o.readSettlements({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('answers NOT_FOUND to a member limited to another company or to projects', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const ids = await twoSettled(w)
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const projectOnly = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      for (const m of [parkviewOnly, projectOnly]) {
        const c = w.client(m.user).client.paystack
        await expect(c.settlements({ entityId: w.victoria.id })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
        await expect(
          c.explainSettlement({ id: ids.differs, note: 'Not mine' }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))
})

describe('Read settlements now', T, () => {
  it('is asked once every 10 minutes per company, audited', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const c = w.client(w.tunde.user).client.paystack
      // The read itself runs after the response, outside this transaction; only the ask is here.
      await ensurePullRow(tx, w.lineage)
      await tx.execute(
        sql`update paystack_settlement_pulls set lease_until = now() + interval '1 hour'`,
      )
      expect(await c.readSettlements({ entityId: w.victoria.id })).toEqual({ status: 'asked' })
      await expect(c.readSettlements({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
      expect(await auditsOf(tx, w.org.id, 'finance.paystack.settlements_read')).toHaveLength(1)
    }))
})

describe('the matching procedures', T, () => {
  it('answer NOT_FOUND for a row that isn’t there, behind Finance create', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const c = w.client(w.tunde.user).client.paystack
      const id = '01940000-0000-7000-8000-000000000000'
      await expect(c.leaveUnmatched({ id, note: 'Asked the buyer' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      await expect(
        w.client(viewer.user).client.paystack.leaveUnmatched({ id, note: 'Asked the buyer' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))
})

describe('Paystack clearing on the close checklist', T, () => {
  it('sits after Unmatched money in for a company with a gateway, flag or not, and is done when it agrees', () =>
    withRollback(async (tx) => {
      const keys = CLOSE_CHECKS.map((c) => c.key)
      expect(keys.indexOf('unmatched_open')).toBe(keys.indexOf('suspense') + 1)
      expect(keys.indexOf('paystack_clearing')).toBe(keys.indexOf('unmatched_open') + 1)
      // Money Paystack moved is checked whatever finance.paystack says (0064).
      expect(PAYSTACK_CLEARING_CHECK.feature).toBeNull()
      const w = await settlementsWorld(tx)
      const a = await w.paid('500000.00')
      const scope = {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        span: { from: w.startOn, through: TODAY, label: 'December 2026' },
        startOn: w.startOn,
        viewer: w.ctx.tunde.member,
      }
      // Paid, not yet settled: what Paystack owes matches 1180.
      expect(await PAYSTACK_CLEARING_CHECK.run(tx, scope)).toMatchObject({ state: 'done' })
      const s = settlementOf('499700.00')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(a)]] } })
      const done = await PAYSTACK_CLEARING_CHECK.run(tx, scope)
      expect(done).toMatchObject({ state: 'done', count: 0, amount: '0.00' })
      expect(done.link).toEqual({ kind: 'paystack_settlements', entityId: w.victoria.id })
      expect(await PAYSTACK_CLEARING_CHECK.applies?.(tx, scope)).toBe(true)
      // A company with no Paystack gateway has no such item.
      expect(
        await PAYSTACK_CLEARING_CHECK.applies?.(tx, { ...scope, entityId: w.parkview.id }),
      ).toBe(false)
    }))
})
