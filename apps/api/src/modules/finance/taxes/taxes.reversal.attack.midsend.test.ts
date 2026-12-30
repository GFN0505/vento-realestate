import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import type { EmailMessage, Mailer } from '@/email/mailer'
import { createMemoryTransport } from '@/email/transports/memory'
import { lockOrganization } from '@/modules/organization/organization.service'
import { withRollback } from '@/test/db'
import { contextFor, createMember } from '@/test/factories'
import { approveAs, settleCommittedFiles } from '../bills/bills.approve.test-world'
import { drainOrganization, emailCreditNotes } from './credit-note-send'
import {
  askRemittanceReversal,
  type RemittedWorld,
  remittedWorld,
} from './taxes.reversal.test-world'

// Attack tests, decision 0086: "vendors never emailed get no cancellation", when the reversal
// lands around a send.

const T = { timeout: 120_000 }
const CANCELLED = 'wht_credit_note_cancelled'

const giveEmails = async (w: RemittedWorld, on: Pick<typeof db, 'execute'>) => {
  await on.execute(sql`update contacts set email = 'bua@vendor.example' where id = ${w.bua.id}`)
  await on.execute(sql`update contacts set email = 'roofing@vendor.example'
    where id = ${w.roofing.id}`)
}

/** A promise and the function that settles it. */
function latch() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('a reversal landing while notes are being sent', () => {
  it('tells no vendor whose claimed note was never sent', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await giveEmails(w, tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await emailCreditNotes(await w.ctx(), { remittanceId: w.remittanceId })
      const memory = createMemoryTransport()
      let told: EmailMessage[] = []
      // The reversal is approved while the drain is sending the first vendor's email.
      const mailer = {
        send: async (m: EmailMessage) => {
          if (memory.messages.length === 0) {
            const out = await approveAs(await w.ctx(w.org.owner), requestId)
            told = out.emails.filter((e) => e.tag === CANCELLED)
          }
          return memory.send(m)
        },
      } as Mailer

      await drainOrganization({ db: tx, storage: w.storage, mailer }, w.org.id)

      expect(memory.messages).toHaveLength(1)
      // Only the vendor who got (or was getting) a note hears it is cancelled.
      expect(told.map((e) => e.to)).toEqual(memory.messages.map((m) => m.to))
      // The note went after the reversal: its mark is refused, but the trail shows it was sent.
      const events = await tx.execute<{ m: Record<string, unknown> }>(sql`
        select metadata as m from audit_events where organization_id = ${w.org.id}
          and action = 'finance.wht_credit_note.emailed'`)
      expect(events.rows.map((e) => e.m.afterReversal)).toEqual([true])
    }),
  )

  it('tells nobody about a note queued while the approval waited for its lock', T, async () => {
    const { w, requestId } = await db.transaction(async (tx) => {
      const w = await remittedWorld(tx)
      await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
      await giveEmails(w, tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await settleCommittedFiles(tx, w.org.id)
      return { w, requestId }
    })
    const ctx = (user: typeof w.org.owner) => contextFor(db, user, w.org, w.storage)
    const gate = latch()
    const held = latch()
    const blocker = db.transaction(async (tx) => {
      await lockOrganization(tx, w.org.id)
      held.resolve()
      await gate.promise
    })
    await held.promise
    const approval = ctx(w.org.owner).then((c) => approveAs(c, requestId))
    await expect
      .poll(
        async () =>
          (
            await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`)
          ).rows[0]?.n,
        { timeout: 20_000 },
      )
      .toBeGreaterThan(0)
    // Queued, never claimed or sent: nothing drains it before the reversal commits.
    await emailCreditNotes(await ctx(w.tunde.user), { remittanceId: w.remittanceId })
    gate.resolve()
    await blocker
    const out = await approval

    expect(out.emails.filter((e) => e.tag === CANCELLED).map((e) => e.to)).toEqual([])
  })
})

describe('a send recorded while the approval waits on its note', () => {
  it('tells the vendor whose mark committed while the approval waited', T, async () => {
    const { w, requestId } = await db.transaction(async (tx) => {
      const w = await remittedWorld(tx)
      await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
      await giveEmails(w, tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await settleCommittedFiles(tx, w.org.id)
      return { w, requestId }
    })
    const ctx = (user: typeof w.org.owner) => contextFor(db, user, w.org, w.storage)
    await emailCreditNotes(await ctx(w.tunde.user), { remittanceId: w.remittanceId })
    const memory = createMemoryTransport()
    const gate = latch()
    const holding = latch()
    let hold = false
    // The first email's mark (its update and `emailed` event) is held open until released.
    const mailer = {
      send: async (m: EmailMessage) => {
        if (memory.messages.length === 0) hold = true
        return memory.send(m)
      },
    } as Mailer
    const holdOpen = <R>(fn: (tx: typeof db) => Promise<R>) =>
      db.transaction(async (tx) => {
        const out = await fn(tx as unknown as typeof db)
        if (hold) {
          hold = false
          holding.resolve()
          await gate.promise
        }
        return out
      })
    // The drain's database, but its transactions can be held open.
    const held = new Proxy(db, {
      get: (target, key, receiver) =>
        key === 'transaction' ? holdOpen : Reflect.get(target, key, receiver),
    })
    const drain = drainOrganization({ db: held, storage: w.storage, mailer }, w.org.id)
    await holding.promise
    const approval = ctx(w.org.owner).then((c) => approveAs(c, requestId))
    await expect
      .poll(
        async () =>
          (
            await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`)
          ).rows[0]?.n,
        { timeout: 20_000 },
      )
      .toBeGreaterThan(0)
    gate.resolve()
    await drain
    const out = await approval

    const sent = memory.messages.map((m) => m.to).sort()
    const told = out.emails
      .filter((e) => e.tag === CANCELLED)
      .map((e) => e.to)
      .sort()
    expect(sent.length).toBeGreaterThan(0)
    // Every vendor who got a note hears it is cancelled; nobody else does.
    expect(told).toEqual(sent)
    const events = await db.execute<{ n: number }>(sql`select count(*)::int as n
      from audit_events where organization_id = ${w.org.id}
        and action = 'finance.wht_credit_note.emailed'`)
    expect(events.rows[0]?.n).toBe(memory.messages.length)
  })
})
