import { Decimal, toMoneyString } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { scheduleOf } from '@/modules/payments/money-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { owedScenario, PART_PAID } from './owed.test-world'

// Buyers who owe (Finance slice 1 §8): active sales with something overdue or due in 7 days, the
// chips and their counts, a part-paid row by its remainder, both parts on one sale, the next due
// date beyond the window, search, both sorts, pages and the company column, all within the
// member's companies and projects and this organization.

const ids = (items: readonly { subscriptionId: string }[]) => items.map((i) => i.subscriptionId)
const sorted = (list: readonly string[]) => [...list].sort()

describe('finance.owed.list', { timeout: 60_000 }, () => {
  it('lists every active sale owing now or within 7 days, with chips counted without the chip', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { late, both, soon, pvLate } = w.sales
      const { client } = w.client(w.aisha.user)
      const all = await client.finance.owed.list({})
      expect(sorted(ids(all.items))).toEqual(sorted([late, both, soon, pvLate]))
      expect(all.counts).toEqual({ all: 4, overdue: 3, dueSoon: 2 })
      expect(all).toMatchObject({ total: 4, page: 1, pageSize: 25 })
      const overdue = await client.finance.owed.list({ show: 'overdue' })
      expect(sorted(ids(overdue.items))).toEqual(sorted([late, both, pvLate]))
      expect(overdue).toMatchObject({ total: 3, counts: all.counts })
      const dueSoon = await client.finance.owed.list({ show: 'due_soon' })
      expect(sorted(ids(dueSoon.items))).toEqual(sorted([both, soon]))
      expect(dueSoon.totals.overdue.sales).toBe(1)
      expect(all.totals.overdue).toMatchObject({ sales: 3, buyers: 2, approximate: true })
      expect(all.totals.dueSoon).toMatchObject({ sales: 2, buyers: 2, approximate: true })
    }))

  it('counts a part-paid row due in 3 days by its remainder and shows both parts of a sale', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { both, soon } = w.sales
      const list = await w.client(w.aisha.user).client.finance.owed.list({})
      const lines = await scheduleOf(tx, w.org.id, soon, TODAY)
      const first = lines.find((l) => l.kind === 'instalment')
      const remainder = toMoneyString(new Decimal(first?.amount ?? 0).minus(PART_PAID))
      expect(list.items.find((r) => r.subscriptionId === soon)).toMatchObject({
        currency: 'NGN',
        owed: remainder,
        owedNgnApprox: remainder,
        overdue: null,
        dueSoon: { amount: remainder, rows: 1, firstDueOn: w.day(3) },
        nextDueOn: w.day(3),
      })
      const row = list.items.find((r) => r.subscriptionId === both)
      expect(row).toMatchObject({
        currency: 'GBP',
        overdue: { rows: 1, bucket: '1-30' },
        dueSoon: { rows: 1, firstDueOn: w.day(3) },
        nextDueOn: w.day(3),
      })
      const od = row?.overdue
      const ds = row?.dueSoon
      expect(row?.owed).toBe(toMoneyString(new Decimal(od?.amount ?? 0).plus(ds?.amount ?? 0)))
      expect(row?.owedNgnApprox).toBe(
        toMoneyString(new Decimal(od?.amountNgnApprox ?? 0).plus(ds?.amountNgnApprox ?? 0)),
      )
      expect(row?.owedNgnApprox).not.toBe(row?.owed)
    }))

  it('shows when the next instalment falls for a buyer only overdue, however far off', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const list = await w.client(w.aisha.user).client.finance.owed.list({})
      const lines = await scheduleOf(tx, w.org.id, w.sales.late, TODAY)
      const second = lines.filter((l) => l.kind === 'instalment')[1]
      const row = list.items.find((r) => r.subscriptionId === w.sales.late)
      expect(row).toMatchObject({ dueSoon: null, overdue: { days: 10, bucket: '1-30' } })
      expect(row?.nextDueOn).toBe(second?.dueOn)
      expect(row?.nextDueOn && row.nextDueOn > w.day(7)).toBe(true)
    }))

  it('finds a buyer by name, unit number or SUB number', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      const all = await client.finance.owed.list({})
      const soonNumber = all.items.find((r) => r.subscriptionId === w.sales.soon)?.number ?? ''
      expect(ids((await client.finance.owed.list({ q: 'chidi' })).items)).toEqual([w.sales.both])
      expect(ids((await client.finance.owed.list({ q: 'B-01' })).items)).toEqual([w.sales.pvLate])
      expect(ids((await client.finance.owed.list({ q: soonNumber })).items)).toEqual([w.sales.soon])
      const none = await client.finance.owed.list({ q: 'Nobody%' })
      expect(none).toMatchObject({ items: [], total: 0, counts: { all: 0 } })
    }))

  it('sorts oldest first or largest first, stably, and pages', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { late, both, soon, pvLate } = w.sales
      const { client } = w.client(w.aisha.user)
      const oldest = await client.finance.owed.list({ sort: 'oldest' })
      expect(ids(oldest.items)).toEqual([pvLate, both, late, soon])
      const largest = await client.finance.owed.list({ sort: 'amount' })
      const byNaira = [...largest.items].sort((a, b) =>
        new Decimal(b.owedNgnApprox).comparedTo(a.owedNgnApprox),
      )
      expect(ids(largest.items)).toEqual(ids(byNaira))
      expect(ids((await client.finance.owed.list({ sort: 'amount' })).items)).toEqual(
        ids(largest.items),
      )
      const one = await client.finance.owed.list({ pageSize: 3 })
      const two = await client.finance.owed.list({ pageSize: 3, page: 2 })
      expect([...ids(one.items), ...ids(two.items)]).toEqual(ids(oldest.items))
      expect(two).toMatchObject({ page: 2, pageSize: 3, total: 4 })
    }))

  it('names each sale’s company, unit and project', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const list = await w.client(w.aisha.user).client.finance.owed.list({})
      expect(list.items.find((r) => r.subscriptionId === w.sales.pvLate)).toMatchObject({
        entity: { id: w.parkview.id, name: 'Parkview Residences SPV Ltd' },
        unit: { number: 'B-01' },
        project: { id: w.pv.id, name: 'Parkview Residences' },
        buyer: { name: 'Adaeze Okonkwo', hasEmail: true },
        overdue: { bucket: '61-90', days: 70 },
      })
      expect(list.items.find((r) => r.subscriptionId === w.sales.late)?.entity.name).toBe(
        'Victoria Gardens Dev. Ltd',
      )
    }))

  it('keeps to the member’s companies and projects, and to this organization', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { late, both, soon, pvLate } = w.sales
      const funmi = w.client(w.funmi.user).client
      expect(ids((await funmi.finance.owed.list({})).items)).toEqual([pvLate])
      const outside = await funmi.finance.owed.list({ entityId: w.victoria.id })
      expect(outside).toMatchObject({ items: [], total: 0, counts: { all: 0 } })
      const vgOnly = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      const limited = await w.client(vgOnly.user).client.finance.owed.list({})
      expect(sorted(ids(limited.items))).toEqual(sorted([late, both, soon]))
      const pvProject = await w.client(vgOnly.user).client.finance.owed.list({ projectId: w.pv.id })
      expect(pvProject.total).toBe(0)
      const aisha = w.client(w.aisha.user).client
      expect(ids((await aisha.finance.owed.list({ entityId: w.parkview.id })).items)).toEqual([
        pvLate,
      ])
      const other = await createOrganization(tx)
      const theirs = clientAs(tx, other.owner).client
      expect((await theirs.finance.owed.list({})).total).toBe(0)
      const reached = await theirs.finance.owed.list({
        entityId: w.victoria.id,
        projectId: w.vg.id,
      })
      expect(reached).toMatchObject({ items: [], total: 0, counts: { all: 0, overdue: 0 } })
    }))
})
