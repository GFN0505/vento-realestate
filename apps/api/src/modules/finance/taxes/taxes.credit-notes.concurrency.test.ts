import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { memoryIo } from '@/platform/cli/io'
import { runCommand } from '@/platform/cli/run'
import { contextFor } from '@/test/factories'
import { settleCommittedFiles } from '../bills/bills.approve.test-world'
import { creditNotePdfLink } from './credit-note-delivery'
import { drainOrganization, emailCreditNotes } from './credit-note-send'
import { recordRemittance } from './remit'
import { REMIT_ON, remitIn, taxesWorld } from './taxes.test-world'

// Credit note delivery on real connections (Finance slice 10 PR 2). Each test commits its own
// organization and leaves nothing queued.

const T = { timeout: 120_000 }

async function committed() {
  const w = await db.transaction(async (tx) => {
    const world = await taxesWorld(tx)
    await settleCommittedFiles(tx, world.org.id)
    return world
  })
  const ctx = () => contextFor(db, w.tunde.user, w.org, w.storage)
  const out = await recordRemittance(await ctx(), remitIn(w), REMIT_ON)
  const bua = `bua-${w.org.id}@race.example`
  const roof = `roof-${w.org.id}@race.example`
  await db.execute(sql`update contacts set email = ${bua}
    where organization_id = ${w.org.id} and id = ${w.bua.id}`)
  await db.execute(sql`update contacts set email = ${roof}
    where organization_id = ${w.org.id} and id = ${w.roofing.id}`)
  const r = await db.execute<{ id: string }>(sql`select id from wht_credit_notes
    where organization_id = ${w.org.id} order by number`)
  return { w, ctx, bua, roof, ids: r.rows.map((x) => x.id), remittanceId: out.remittanceId }
}

async function counts(org: string) {
  const r = await db.execute<{ files: number; emailed: number }>(sql`select
    (select count(*)::int from files where organization_id = ${org}
      and purpose = 'wht_credit_note_pdf') as files,
    (select count(*)::int from audit_events where organization_id = ${org}
      and action = 'finance.wht_credit_note.emailed') as emailed`)
  return r.rows[0]
}

/** Waits until Email again's `for update of n` is blocked on a note's row. */
async function emailAgainWaiting() {
  for (let i = 0; i < 600; i++) {
    const r = await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'
        and query like '%wht_credit_notes n%for update of n%'`)
    if ((r.rows[0]?.n ?? 0) > 0) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('Email again never waited on the note')
}

/**
 * The drain's database, pausing its next transaction after the work and before the commit once
 * `arm` has run: with `arm` in the mailer, that is "note marked sent, not yet committed".
 */
function gatedDb() {
  let armed = false
  let reached = () => {}
  let release = () => {}
  const held = new Promise<void>((r) => {
    reached = r
  })
  const open = new Promise<void>((r) => {
    release = r
  })
  const gated: typeof db = Object.create(db)
  gated.transaction = (work) =>
    db.transaction(async (tx) => {
      const out = await work(tx)
      if (armed) {
        armed = false
        reached()
        await open
      }
      return out
    })
  const arm = () => {
    armed = true
  }
  return { db: gated, arm, held, release: () => release() }
}

describe('credit notes under load', () => {
  it(
    'two drains, the cron and three downloads at once: one email each, one PDF each',
    T,
    async () => {
      const { w, ctx, bua, roof, ids, remittanceId } = await committed()
      await emailCreditNotes(await ctx(), { remittanceId })
      const mailer = createMemoryTransport()
      const deps = { db, storage: w.storage, mailer }
      const id = ids[0] ?? ''
      await Promise.all([
        drainOrganization(deps, w.org.id),
        drainOrganization(deps, w.org.id, { remittanceId }),
        runCommand('finance', ['credit-notes-send'], {
          db,
          io: memoryIo([]),
          operator: 'cron@api-1',
          mailer,
          storage: w.storage,
          now: () => new Date(),
          scheduled: true,
        }),
        ...[1, 2, 3].map(async () => creditNotePdfLink(await ctx(), id)),
      ])
      expect(mailer.to(bua)).toHaveLength(1)
      expect(mailer.to(roof)).toHaveLength(1)
      expect(await counts(w.org.id)).toEqual({ files: 2, emailed: 2 })
    },
  )

  it('a fourth email asked while the third is being recorded is refused', T, async () => {
    const { w, ctx, bua, ids, remittanceId } = await committed()
    const mailer = createMemoryTransport()
    const deps = { db, storage: w.storage, mailer }
    const first = [ids[0] ?? '']
    for (let i = 0; i < 2; i++) {
      await emailCreditNotes(await ctx(), { remittanceId, ids: first })
      await drainOrganization(deps, w.org.id)
    }
    await emailCreditNotes(await ctx(), { remittanceId, ids: first })
    const gate = gatedDb()
    const sending = {
      ...mailer,
      send: (m: Parameters<typeof mailer.send>[0]) => {
        gate.arm()
        return mailer.send(m)
      },
    }
    const drain = drainOrganization({ ...deps, db: gate.db, mailer: sending }, w.org.id)
    await gate.held
    const fourth = emailCreditNotes(await ctx(), { remittanceId, ids: first }).then(
      (o) => `queued ${o.queued}`,
      (e: { data?: { reason?: string } }) => e.data?.reason ?? 'error',
    )
    await emailAgainWaiting()
    gate.release()
    await drain
    const answer = await fourth
    await drainOrganization(deps, w.org.id)
    expect(mailer.to(bua)).toHaveLength(3)
    expect(answer).toBe('too_many_emails')
  })
})
