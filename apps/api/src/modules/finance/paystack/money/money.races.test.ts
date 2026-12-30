import { Decimal } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { deliverMissed } from './delivery-sweep'
import { deliverAll, processDueEvents, processEvent } from './events'
import { eventOf, moneyWorld, paystackReceipts, transactionsOf } from './money.test-world'
import { settleReference } from './settle'

// Races and idempotency on committed data (Finance slice 12 plan §9 "Races and idempotency"):
// parallel connections, as the webhook's follow-up, the sweep, the pay page's callback and
// Requery would meet in production. The reference's advisory lock and the unique key on
// paystack_transactions keep one payment one set of receipts.

const T = { timeout: 120_000 }

const committed = () => db.transaction((tx) => moneyWorld(tx))

describe('one reference, many callers at once', T, () => {
  it('gives one transaction, one set of receipts and one email', async () => {
    const w = await committed()
    const v = w.transfer('25500000.00')
    const eventId = await w.store(v, { on: db })
    const p = scriptedGateway({ verifyTransaction: Array.from({ length: 4 }, () => paystackOk(v)) })
    const deps = w.deps(p, { db })
    const callers = [
      processEvent(deps, w.org.id, eventId),
      settleReference(deps, { ...w.lineage, reference: v.reference }).then(async (s) => {
        if (s.kind === 'receipted' && s.fresh) await deliverAll(deps, w.org.id, s.receiptIds)
        return s.kind
      }),
      settleReference(deps, { ...w.lineage, reference: v.reference }).then((s) => s.kind),
      processDueEvents(deps, { scope: { organizationId: w.org.id } }).then(() => 'swept'),
    ]
    await Promise.all(callers)
    expect(await transactionsOf(db, w.org.id)).toHaveLength(1)
    expect(await paystackReceipts(db, w.org.id)).toHaveLength(1)
    expect(w.mailer.messages.filter((m) => m.tag === 'receipt')).toHaveLength(1)
    expect(await eventOf(db, eventId)).toMatchObject({ status: 'verified' })
  })
})

describe('two sweeps', T, () => {
  it('never claim one event (SKIP LOCKED)', async () => {
    const w = await committed()
    const ids: string[] = []
    const answers = []
    for (let i = 0; i < 6; i++) {
      const v = w.transfer('1000.00')
      answers.push(v)
      ids.push(await w.store(v, { on: db }))
    }
    // Due now, as if received a while ago.
    await db.execute(sql`update provider_events set next_attempt_at = now()
      where organization_id = ${w.org.id}`)
    const p = w.answerBy(...answers)
    const deps = w.deps(p, { db })
    const scope = { organizationId: w.org.id }
    const [a, b] = await Promise.all([
      processDueEvents(deps, { scope }),
      processDueEvents(deps, { scope }),
    ])
    expect((a?.verified ?? 0) + (b?.verified ?? 0)).toBe(6)
    expect(p.calls).toHaveLength(6)
    for (const id of ids) expect(await eventOf(db, id)).toMatchObject({ attempts: 1 })
    expect(await paystackReceipts(db, w.org.id)).toHaveLength(6)
  })

  it('leave an event claimed by a run that crashed due later, not now', async () => {
    const w = await committed()
    const v = w.transfer('1000.00')
    const id = await w.store(v, { on: db })
    // The claim's own statement, then nothing (the process died before Paystack answered).
    await db.execute(sql`update provider_events set attempts = attempts + 1,
      next_attempt_at = now() + interval '1 minute' where id = ${id}`)
    const p = scriptedGateway()
    const out = await processDueEvents(w.deps(p, { db }), { scope: { organizationId: w.org.id } })
    expect(out.verified + out.failed).toBe(0)
    expect(p.calls).toEqual([])
    await db.execute(sql`update provider_events set next_attempt_at = now() where id = ${id}`)
    p.push('verifyTransaction', paystackOk(v))
    expect(
      (await processDueEvents(w.deps(p, { db }), { scope: { organizationId: w.org.id } })).verified,
    ).toBe(1)
  })
})

describe('one buyer, two payments at once', T, () => {
  it('receipts both, the second allocating after the first', async () => {
    const w = await committed()
    const one = w.transfer('20000000.00')
    const two = w.transfer('20000000.00')
    const deps = w.deps(w.answerBy(one, two), { db })
    const both = await Promise.all([
      settleReference(deps, { ...w.lineage, reference: one.reference }),
      settleReference(deps, { ...w.lineage, reference: two.reference }),
    ])
    expect(both.map((x) => x.kind)).toEqual(['receipted', 'receipted'])
    expect(await transactionsOf(db, w.org.id)).toHaveLength(2)
    const rows = await db.execute<{ amount: string; paid: string }>(sql`
      select r.amount::text as amount, coalesce(sum(a.amount), 0)::text as paid
      from schedule_rows r
      left join receipt_allocations a on a.organization_id = r.organization_id
        and a.schedule_row_id = r.id
      where r.organization_id = ${w.org.id} and r.subscription_id = ${w.adaezeSale}
      group by r.id, r.amount`)
    for (const r of rows.rows) expect(new Decimal(r.paid).lte(r.amount)).toBe(true)
    const total = rows.rows.reduce((s, r) => s.plus(r.paid), new Decimal(0))
    const receipts = await paystackReceipts(db, w.org.id)
    expect(receipts.reduce((s, r) => s.plus(r.amount), new Decimal(0)).toFixed(2)).toBe(
      '40000000.00',
    )
    expect(total.toFixed(2)).toBe('40000000.00')
  })
})

describe('a crash after commit, before delivery', T, () => {
  it('is delivered by the sweep', async () => {
    const w = await committed()
    const v = w.transfer('1000.00')
    const s = await settleReference(w.deps(w.answer(v), { db }), {
      ...w.lineage,
      reference: v.reference,
    })
    expect(s).toMatchObject({ kind: 'receipted', fresh: true })
    const [before] = await paystackReceipts(db, w.org.id)
    expect(w.mailer.messages.filter((m) => m.tag === 'receipt')).toHaveLength(0)
    expect(
      await deliverMissed({ db, mailer: w.mailer, storage: w.storage }, { olderThanSeconds: 0 }),
    ).toBeGreaterThanOrEqual(1)
    // The sweep is across organizations: other tests' undelivered receipts go too, so this one
    // is checked by its own row.
    const done = await db.execute<{ pdf_file_id: string | null; emailed_at: string | null }>(
      sql`select pdf_file_id, emailed_at::text as emailed_at from receipts where id = ${before?.id}`,
    )
    expect(done.rows[0]?.pdf_file_id).not.toBeNull()
    expect(done.rows[0]?.emailed_at).not.toBeNull()
  })
})
