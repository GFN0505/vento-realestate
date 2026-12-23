import {
  addDays,
  DUE_WINDOW_DAYS,
  dueSoonOf,
  listOverdueInput,
  listOwedInput,
  MANUAL_DUE_WITHIN_DAYS,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { subscriptions } from '@/db/schema'
import { schedulesOf, subscriptionMoney } from '@/modules/payments/money-read'
import { reminderRows } from '@/modules/payments/reminders/reminder-facts'
import { inLagosAt } from '@/modules/payments/reminders/reminders.test-world'
import { listOverdue } from '@/modules/sales/overdue/overdue-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { type OwedScenario, owedScenario } from './owed.test-world'
import { listOwed } from './owed-read'

// Buyers who owe against everything else that reads the same money (Finance slice 1 §8, risks):
// its Overdue part is Sales' Overdue buyers and Home's Finance *Overdue* for the same scope and
// day; per sale, overdue is `subscriptionMoney`'s and due this week is `dueSoonOf(scheduleOf(…))`
// on every day around the window's edges; and every sale due this week with nothing overdue gets
// a reminder, never the skip "Nothing overdue or due in the next 7 days".

type Facts = { overdue: string | null; dueSoon: string | null; firstDueOn: string | null }

/** What the TS read model says each active sale owes on `day` (absent when nothing). */
async function tsOwed(tx: DbOrTx, w: OwedScenario, day: string): Promise<Map<string, Facts>> {
  const ids = Object.values(w.sales)
  const sales = await tx
    .select({
      id: subscriptions.id,
      currency: subscriptions.currency,
      status: subscriptions.status,
    })
    .from(subscriptions)
    .where(and(eq(subscriptions.organizationId, w.org.id), inArray(subscriptions.id, ids)))
  const money = await subscriptionMoney(tx, w.org.id, sales, day)
  const lines = await schedulesOf(tx, w.org.id, ids, day)
  const out = new Map<string, Facts>()
  for (const s of sales.filter((x) => x.status === 'active')) {
    const overdue = money.get(s.id)?.overdue?.amount ?? null
    const soon = dueSoonOf(lines.get(s.id) ?? [], day)
    if (overdue || soon) {
      out.set(s.id, {
        overdue,
        dueSoon: soon?.amount ?? null,
        firstDueOn: soon?.firstDueOn ?? null,
      })
    }
  }
  return out
}

async function sqlOwed(w: OwedScenario, day: string): Promise<Map<string, Facts>> {
  const ctx = await w.ctxOf(w.org.owner)
  const list = await listOwed(ctx, listOwedInput.parse({ pageSize: 100 }), day)
  return new Map(
    list.items.map((r) => [
      r.subscriptionId,
      {
        overdue: r.overdue?.amount ?? null,
        dueSoon: r.dueSoon?.amount ?? null,
        firstDueOn: r.dueSoon?.firstDueOn ?? null,
      },
    ]),
  )
}

describe('Buyers who owe: parity', { timeout: 60_000 }, () => {
  it('has the Overdue part of Sales’ Overdue buyers and Home’s Finance Overdue, in every scope', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      for (const [user, entityId] of [
        [w.org.owner, undefined],
        [w.org.owner, w.parkview.id],
        [w.aisha.user, w.victoria.id],
        [w.funmi.user, undefined],
      ] as const) {
        const { client } = w.client(user)
        const input = entityId ? { entityId } : {}
        const owed = await client.finance.owed.list(input)
        const overview = await client.finance.overview(input)
        const sales = await client.sales.overdue.list(input)
        const home = await client.finance.home(input)
        expect(owed.totals.overdue).toEqual(sales.totals)
        expect(overview.owed?.overdue).toEqual(sales.totals)
        expect(home.overdue).toEqual(sales.totals)
      }
      const ctx = await w.ctxOf(w.org.owner)
      const all = await listOverdue(ctx, listOverdueInput.parse({}), TODAY)
      expect(all.totals.sales).toBe(3)
    }))

  it('agrees per sale with subscriptionMoney and dueSoonOf on every day around the edges', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const days = [-11, -10, -4, -3, -1, 0, 1, 3, 4, 10, 11, 25, 40].map((d) => addDays(TODAY, d))
      for (const day of days) {
        const owed = await sqlOwed(w, day)
        expect({ day, owed }).toEqual({ day, owed: await tsOwed(tx, w, day) })
        // Every sale listed has something a reminder would say, by the reminder service's rule.
        const lines = await schedulesOf(tx, w.org.id, [...owed.keys()], day)
        for (const id of owed.keys()) {
          const rows = reminderRows(lines.get(id) ?? [], day, MANUAL_DUE_WITHIN_DAYS)
          expect({ day, id, remindable: rows !== null }).toEqual({ day, id, remindable: true })
        }
      }
      // Not a vacuous match: today four sales owe, two of them this week.
      const today = await sqlOwed(w, TODAY)
      expect(today.size).toBe(4)
      expect([...today.values()].filter((f) => f.dueSoon !== null)).toHaveLength(2)
    }))
})

describe('Buyers who owe: reminders', { timeout: 60_000 }, () => {
  // Send reminder's own clock: a Lagos morning.
  inLagosAt()

  it('uses the reminder service’s own window', () => {
    expect(DUE_WINDOW_DAYS).toBe(MANUAL_DUE_WITHIN_DAYS)
  })

  it('previews a reminder, never a skip, for every sale due this week with nothing overdue', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      const onlySoon = (await client.finance.owed.list({ show: 'due_soon' })).items
        .filter((r) => r.overdue === null)
        .map((r) => r.subscriptionId)
      expect(onlySoon).toEqual([w.sales.soon])
      const preview = await client.finance.reminders.preview({ subscriptionIds: onlySoon })
      expect(preview.items.map((i) => i.skip)).toEqual([null])
      // And on every day of the window, by the reminder service's own rule.
      for (const d of [0, 1, 2, 3]) {
        const day = addDays(TODAY, d)
        const lines = await schedulesOf(tx, w.org.id, [w.sales.soon], day)
        const soon = dueSoonOf(lines.get(w.sales.soon) ?? [], day)
        expect({ day, soon: soon !== null }).toEqual({ day, soon: true })
        expect(
          reminderRows(lines.get(w.sales.soon) ?? [], day, MANUAL_DUE_WITHIN_DAYS),
        ).not.toBeNull()
      }
    }))
})
