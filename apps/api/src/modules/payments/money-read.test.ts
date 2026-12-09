import { addDays, instalmentStatus } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { instalmentStatusSql } from './money-read'

// The SQL status is the twin of the shared one (payments plan §4): same answer for every edge
// of paid, overdue, partly paid, due within 7 days and upcoming, around one Lagos today.

const TODAY = '2026-12-09'
const dues = [-30, -1, 0, 1, 6, 7, 8, 40].map((d) => addDays(TODAY, d))
const paids = ['0.00', '0.01', '499999.99', '500000.00', '500000.01']

describe('instalmentStatusSql', () => {
  it('matches instalmentStatus on every edge', async () => {
    const cases = dues.flatMap((dueOn) =>
      paids.flatMap((paid) => [false, true].map((voided) => ({ dueOn, paid, voided }))),
    )
    const values = sql.join(
      cases.map((c) => sql`(${c.dueOn}::date, ${c.paid}::numeric, ${c.voided}::boolean)`),
      sql`, `,
    )
    const { rows } = await db.execute<{ status: string }>(sql`
      select ${instalmentStatusSql(
        {
          dueOn: sql`t.due_on`,
          amount: sql`500000.00::numeric`,
          voided: sql`t.voided`,
          paid: sql`t.paid`,
        },
        TODAY,
      )} as status
      from (values ${values}) as t(due_on, paid, voided)`)
    expect(rows.map((r) => r.status)).toEqual(
      cases.map((c) =>
        instalmentStatus({ dueOn: c.dueOn, amount: '500000.00', voided: c.voided }, c.paid, TODAY),
      ),
    )
  })
})
