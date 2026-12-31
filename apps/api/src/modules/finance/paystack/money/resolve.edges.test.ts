import { addDays, sumMoney } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { auditsOf } from '../paystack.test-world'
import { paidAtOn } from './money.test-world'
import { type ResolveWorld, resolveWorld } from './resolve.test-world'

// Gaps around resolving Unmatched money in (Finance slice 13 plan §2 rules 6–11, §6): who may,
// what a sale must be, money edges, date boundaries, maker-checker on the reversal, audit and
// personal data.

const T = { timeout: 120_000 }

/** All four procedures on an open naira row and an open foreign row, as `user`. */
function callsAs(
  w: ResolveWorld,
  user: Parameters<ResolveWorld['paystack']>[0],
  ids: {
    naira: string
    usd: string
  },
) {
  const p = w.paystack(user)
  return [
    () => p.matchPreview({ id: ids.naira, subscriptionId: w.adaezeSale }),
    () =>
      p.resolveUnmatched({
        id: ids.naira,
        subscriptionId: w.adaezeSale,
        expectedAllocation: 'x',
      }),
    () => p.leaveUnmatched({ id: ids.naira, note: 'Asked the bank' }),
    () => p.closeUnmatched({ id: ids.usd, note: 'Refunded in Paystack' }),
  ]
}

async function twoRows(w: ResolveWorld) {
  const naira = await w.queueUnknown('1000.00')
  const usd = await w.queueUnknown('50.00', { currency: 'USD' })
  return { naira: naira.id, usd: usd.id }
}

async function expectAll(calls: (() => Promise<unknown>)[], code: string) {
  for (const call of calls) await expect(call()).rejects.toMatchObject({ code })
}

const receiptCount = async (w: ResolveWorld, unmatchedId: string) =>
  (await w.tx.execute(sql`select 1 from receipts where unmatched_money_id = ${unmatchedId}`)).rows
    .length

const replica = async (w: ResolveWorld, statement: ReturnType<typeof sql>) => {
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx.execute(statement)
  await w.tx.execute(sql`set local session_replication_role = origin`)
}

const lastOf = async (w: ResolveWorld, key: string) =>
  (await ledgerOf(w.tx, w.org.id, w.victoria.id)).filter((e) => e.key === key).at(-1)

describe('who may resolve', T, () => {
  it.each(['viewer', 'sales'] as const)('denies a %s all four procedures', (role) =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const ids = await twoRows(w)
      const { user } = await createMember(tx, w.org, { role })
      await expectAll(callsAs(w, user, ids), 'FORBIDDEN')
      expect((await w.row(ids.naira)).status).toBe('open')
      expect((await w.row(ids.usd)).status).toBe('open')
    }),
  )

  it('lets an Admin and the Owner leave, match and close', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const ids = await twoRows(w)
      const { user: admin } = await createMember(tx, w.org, { role: 'admin' })
      await w.paystack(admin).leaveUnmatched({ id: ids.naira, note: 'Asked the bank' })
      await w.match(w.org.owner, ids.naira, w.adaezeSale)
      const closed = await w.paystack(admin).closeUnmatched({ id: ids.usd, note: 'Refunded' })
      expect(closed.status).toBe('dismissed')
    }))

  it('gives a Finance member limited to another company NOT_FOUND on all four', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const ids = await twoRows(w)
      const { user } = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      await expectAll(callsAs(w, user, ids), 'NOT_FOUND')
      expect((await w.row(ids.naira)).status).toBe('open')
    }))

  it('gives a project-limited member NOT_FOUND, even on the sale’s own project', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const ids = await twoRows(w)
      const found = await tx.execute<{ p: string }>(
        sql`select project_id as p from subscriptions where id = ${w.adaezeSale}`,
      )
      const { user } = await createMember(tx, w.org, {
        role: 'finance',
        projectIds: [found.rows[0]?.p ?? ''],
      })
      await expectAll(callsAs(w, user, ids), 'NOT_FOUND')
      expect((await w.row(ids.naira)).status).toBe('open')
    }))

  it('gives another organization NOT_FOUND on closing our foreign row', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const theirs = await resolveWorld(tx)
      const usd = await w.queueUnknown('50.00', { currency: 'USD' })
      await expect(
        theirs.paystack(theirs.tunde.user).closeUnmatched({ id: usd.id, note: 'Not ours' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await w.row(usd.id)).status).toBe('open')
    }))
})

describe('the sale a row is matched to', T, () => {
  it('refuses a sale cancelled between the preview and the submit, writing nothing', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const q = await w.queueUnknown('1000000.00')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      await replica(
        w,
        sql`update subscriptions set status = 'cancelled' where id = ${w.adaezeSale}`,
      )
      await expect(
        w.paystack(w.tunde.user).resolveUnmatched({
          id: q.id,
          subscriptionId: w.adaezeSale,
          expectedAllocation: p.digest,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'subscription_closed' } })
      expect(await receiptCount(w, q.id)).toBe(0)
      expect((await w.row(q.id)).status).toBe('open')
    }))

  it('keeps the whole payment as credit on a sale already paid in full', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      await w.receipted('90000000.00')
      const q = await w.queueUnknown('250000.00')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(p).toMatchObject({ lines: [], credit: '250000.00' })
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect((await w.row(q.id)).status).toBe('resolved')
      expect((await lastOf(w, 'receipt:recorded'))?.lines).toEqual([
        'Dr 2290 250000.00',
        'Cr 2200 250000.00',
      ])
      expect(await w.balance('2290')).toBe('0.00')
    }))

  it('carries kobo through the allocation, the receipt and both sides of the entry', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const q = await w.queueUnknown('2479167.37')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(sumMoney([...p.lines.map((l) => l.amount), p.credit])).toBe('2479167.37')
      const out = await w.match(w.tunde.user, q.id, w.adaezeSale)
      const r = await tx.execute<{ a: string; n: string; c: string }>(
        sql`select amount::text as a, amount_ngn::text as n, currency as c from receipts
          where id = ${out.receipt.id}`,
      )
      expect(r.rows[0]).toEqual({ a: '2479167.37', n: '2479167.37', c: 'NGN' })
      expect((await lastOf(w, 'receipt:recorded'))?.lines).toEqual([
        'Dr 2290 2479167.37',
        'Cr 2200 2479167.37',
      ])
      expect(await w.balance('2290')).toBe('0.00')
    }))

  it('matches for a buyer with no email, saying nobody was emailed', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000.00')
      await replica({ ...w, tx }, sql`update contacts set email = null where id = ${w.adaeze.id}`)
      const out = await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect(out.emailTo).toBeNull()
      expect(w.sent.filter((m) => m.tag === 'receipt')).toEqual([])
    }))
})

describe('dates', T, () => {
  it('treats money paid the day after the books start as suspense money', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const day = addDays(w.startOn, 1)
      const q = await w.queueUnknown('500000.00', { paidAt: paidAtOn(day) })
      await replica(
        w,
        sql`update subscriptions set subscribed_on = ${w.startOn} where id = ${w.adaezeSale}`,
      )
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(p).toMatchObject({ postsFrom: 'suspense', paidOn: day, receivedOn: day })
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect((await lastOf(w, 'receipt:recorded'))?.lines[0]).toBe('Dr 2290 500000.00')
    }))

  it('reads 23:30 UTC on the start day as the next Lagos day', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('500000.00', { paidAt: `${w.startOn}T23:30:00.000Z` })
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(p).toMatchObject({ postsFrom: 'suspense', paidOn: addDays(w.startOn, 1) })
    }))

  it('dates the receipt on the sale’s first day when it began after the payment', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const paidOn = addDays(TODAY, -10)
      const q = await w.queueUnknown('500000.00', { paidAt: paidAtOn(paidOn) })
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(p).toMatchObject({ paidOn, receivedOn: TODAY })
    }))

  // The re-match is never dated before the reversal that put the money back (it was approved
  // today), so suspense is never drawn before the reversal credits it; the PDF keeps the paid day.
  it('after a reversal, dates the re-match on the reversal day, not the paid day', () =>
    withRollback(async (tx) => {
      const thisMonth = `${TODAY.slice(0, 7)}-01`
      const lastMonthEnd = addDays(thisMonth, -1)
      const startOn = addDays(`${lastMonthEnd.slice(0, 7)}-01`, -1)
      const w = { ...(await resolveWorld(tx, { startOn })), tx }
      await replica(
        w,
        sql`update subscriptions set subscribed_on = ${startOn} where id = ${w.adaezeSale}`,
      )
      const paid = await w.receipted('750000.00', { paidAt: paidAtOn(lastMonthEnd) })
      await setLockForTest(tx, w.org, w.victoria.id, lastMonthEnd)
      await w.reverse(paid.receiptIds[0] ?? '')
      const open = await tx.execute<{ id: string }>(sql`select id from unmatched_money
        where organization_id = ${w.org.id} and status = 'open'`)
      const id = open.rows[0]?.id ?? ''
      const p = await w.preview(w.tunde.user, id, w.adaezeSale)
      expect(p).toMatchObject({ paidOn: lastMonthEnd, receivedOn: TODAY })
      await w.match(w.tunde.user, id, w.adaezeSale)
      expect(await lastOf(w, 'receipt:recorded')).toMatchObject({ entryDate: TODAY })
      expect(await w.balance('2290')).toBe('0.00')
    }))
})

describe('reversal: maker-checker and repeats', T, () => {
  it('does not let an Owner who matched the money approve its reversal', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000000.00')
      const out = await w.match(w.org.owner, q.id, w.adaezeSale)
      const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: out.receipt.id,
        reason: 'wrong_subscription',
        note: 'Paid for the wrong buyer',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await expect(
        w.client(w.org.owner).client.approvals.decide({
          requestId: asked.requestId,
          decision: 'approve',
        }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|NOT_FOUND|CONFLICT/) })
      expect((await w.row(q.id)).status).toBe('resolved')
    }))

  it('refuses reversing the same receipt twice, so the money is queued once', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const paid = await w.receipted('2000000.00')
      const id = paid.receiptIds[0] ?? ''
      await w.reverse(id)
      await expect(w.reverse(id)).rejects.toMatchObject({ code: expect.any(String) })
      const rows = await tx.execute(sql`select 1 from unmatched_money
        where organization_id = ${w.org.id}`)
      expect(rows.rows).toHaveLength(1)
      expect(await w.balance('2290')).toBe('-2000000.00')
    }))

  it('a replayed Paystack payment after a reversal makes no second receipt or row', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const t = w.transfer('2000000.00')
      const first = await w.settle(t)
      if (first.kind !== 'receipted') throw new Error('expected receipted')
      await w.reverse(first.receiptIds[0] ?? '')
      const again = await w.settle(t)
      expect(again).toMatchObject({ kind: 'receipted', fresh: false })
      const n = await tx.execute<{ r: number; u: number }>(sql`select
        (select count(*)::int from receipts where organization_id = ${w.org.id}) as r,
        (select count(*)::int from unmatched_money where organization_id = ${w.org.id}) as u`)
      expect(n.rows[0]).toEqual({ r: 1, u: 1 })
    }))
})

describe('audit and personal data', T, () => {
  afterEach(() => vi.restoreAllMocks())

  it('writes the queued-back and closed audit rows without the payer or narration', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const paid = await w.receipted('2000000.00', { narration: 'PRIVATE-NARRATION' })
      await w.reverse(paid.receiptIds[0] ?? '')
      const usd = await w.queueUnknown('50.00', { currency: 'USD' })
      await w.paystack(w.tunde.user).closeUnmatched({ id: usd.id, note: 'Refunded on Monday' })
      const queued = (await auditsOf(tx, w.org.id, 'finance.unmatched.queued')).filter((a) =>
        JSON.stringify(a).includes('receipt_reversed'),
      )
      expect(queued).toHaveLength(1)
      expect(queued[0]).toMatchObject({ actorUserId: w.tunde.user.id })
      expect(JSON.stringify(queued)).not.toMatch(/ADAEZE|PRIVATE-NARRATION/)
      const [closed] = await auditsOf(tx, w.org.id, 'finance.unmatched.dismissed')
      expect(closed).toMatchObject({ actorUserId: w.tunde.user.id })
      expect(JSON.stringify(closed)).toContain('Refunded on Monday')
      expect(JSON.stringify(closed)).not.toContain('ADAEZE')
    }))

  it('never writes a note to the application log, saved or refused', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000.00')
      const usd = await w.queueUnknown('50.00', { currency: 'USD' })
      const logged: string[] = []
      for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, m).mockImplementation((...a) => void logged.push(JSON.stringify(a)))
      }
      for (const stream of [process.stdout, process.stderr]) {
        vi.spyOn(stream, 'write').mockImplementation((s) => {
          logged.push(String(s))
          return true
        })
      }
      const p = w.paystack(w.tunde.user)
      const note = 'SECRETNOTE call 08030000000'
      await p.leaveUnmatched({ id: q.id, note })
      await p.closeUnmatched({ id: usd.id, note })
      await expect(p.closeUnmatched({ id: q.id, note })).rejects.toBeDefined()
      await expect(p.leaveUnmatched({ id: usd.id, note })).rejects.toBeDefined()
      expect(logged.join('\n')).not.toContain('SECRETNOTE')
    }))

  it('lets the NDPA scrub clear a matched row’s payer, keeping the match', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000.00')
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      await tx.execute(sql`update unmatched_money set payer = null, narration = null,
        personal_data_scrubbed_at = now() where id = ${q.id}`)
      const r = await tx.execute<{ s: string; payer: string | null }>(
        sql`select status::text as s, payer from unmatched_money where id = ${q.id}`,
      )
      expect(r.rows[0]).toEqual({ s: 'resolved', payer: null })
    }))

  it('refuses a blank note, and a note of three emoji, as bad input', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000.00')
      const p = w.paystack(w.tunde.user)
      await expect(p.leaveUnmatched({ id: q.id, note: '        ' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      // Three characters to the database's length check, six UTF-16 units in JavaScript.
      await expect(p.leaveUnmatched({ id: q.id, note: '😀😀😀' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
    }))
})
