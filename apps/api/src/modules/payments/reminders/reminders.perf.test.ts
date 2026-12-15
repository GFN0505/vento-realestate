import { lagosTodayIso } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { paymentSettings } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { logger } from '@/lib/logger'
import {
  registerWorld,
  soldRow,
  stage,
} from '@/modules/sales/register-import/register-import.test-world'
import { uniqueSuffix } from '@/test/db'
import { activeOverdueFactsSql } from '../ageing'
import { at } from './reminders.test-world'
import { type OrganizationRun, runReminders } from './run'

// The reminder run at scale (Sales slice 7 plan §8 Performance): 2,000 active sales, 300 of them
// with a stage due today (7 days overdue), the rest with nothing due for 10 days. One run sends
// the 300 in under 30 s, and a second run the same day finds nothing to send.

const SALES = 2_000
const DUE = 300
const BUDGET_MS = 30_000

// Heavy (2,000 sales committed through the register import), so it runs alone on demand:
// `PERF=1 pnpm --filter @vento/api exec vitest run reminders.perf`.
describe.skipIf(process.env.PERF !== '1')('the reminder run at 2,000 active sales', () => {
  it('sends 300 due stages in under 30 s, once', { timeout: 600_000 }, async () => {
    const w = await registerWorld(db)
    const c = w.client()
    // Committed and shared with other test files: unique addresses, this organization only, and
    // the switch turned off however it ends.
    const tag = uniqueSuffix()
    const rows = Array.from({ length: SALES }, (_, i) =>
      soldRow(i + 1, {
        email: `register.buyer.${i + 1}.${tag}@example.com`,
        ...(i < DUE && { paidToDate: '₦30,000,000' }),
      }),
    )
    const jobId = await stage(c, w.vg.id, rows)
    await c.sales.registerImport.check({ jobId })
    await c.sales.registerImport.commit({ jobId })
    const today = lagosTodayIso()
    // Test-only date moves (replica role: the row guards stay off): the overdue sales' oldest
    // overdue row 7 days back (their after_7 stage), everyone else's next row 10 days ahead.
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`with od as (
          select s.id, f.oldest_due_on from subscriptions s
            cross join lateral ${activeOverdueFactsSql(sql`s`, today)} as f
          where s.organization_id = ${w.org.id})
        update schedule_rows r set due_on = r.due_on + (${today}::date - 7 - od.oldest_due_on)
        from od where r.subscription_id = od.id`)
      await tx.execute(sql`with up as (
          select s.id, (select min(r.due_on) from schedule_rows r
            where r.subscription_id = s.id and r.voided_at is null
              and r.due_on >= ${today}::date) as next_due
          from subscriptions s
          where s.organization_id = ${w.org.id} and s.status = 'active'
            and not exists (select 1 from schedule_rows o where o.subscription_id = s.id
              and o.due_on = ${today}::date - 7))
        update schedule_rows r set due_on = r.due_on + (${today}::date + 10 - up.next_due)
        from up where r.subscription_id = up.id and up.next_due is not null`)
      await tx.execute(sql`insert into payment_settings (organization_id, reminders_on,
          reminders_changed_by_user_id, reminders_changed_at)
        values (${w.org.id}, true, ${w.grace.user.id}, now())`)
    })
    await db.execute(sql`analyze`)

    const mailer = createMemoryTransport()
    const scope = { organizationId: w.org.id }
    let ms = 0
    let mine: OrganizationRun | undefined
    let second: OrganizationRun | undefined
    try {
      const started = performance.now()
      const run = await runReminders(db, mailer, () => at(today), scope)
      ms = performance.now() - started
      if (run.status !== 'done') throw new Error('quiet hours')
      mine = run.organizations[0]
      const again = await runReminders(db, mailer, () => at(today), scope)
      second = again.status === 'done' ? again.organizations[0] : undefined
    } finally {
      await db
        .update(paymentSettings)
        .set({ remindersOn: false })
        .where(eq(paymentSettings.organizationId, w.org.id))
    }
    logger.info('reminder run perf (2,000 active sales, 300 due)', { ms: Math.round(ms) })
    if (process.env.PERF_OUT) {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(`${process.env.PERF_OUT}.reminders.json`, JSON.stringify({ ms, mine }))
    }
    expect(mine?.sent).toBe(DUE)
    expect(mailer.messages.filter((m) => m.to.endsWith(`.${tag}@example.com`))).toHaveLength(DUE)
    expect(second?.sent).toBe(0)
    expect(ms).toBeLessThan(BUDGET_MS)
  })
})
