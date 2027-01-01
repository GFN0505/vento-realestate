import { addDays, NOT_SEEN_REASON_WORDS, TRANSFER_NOTICE_WORDS as T } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { payLinksOf } from '@/modules/payments/reminders/reminder-facts'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { transferToCheckEmails } from './emails'
import { noticeOn, noticeState } from './notices.test-world'

// Three ways to get paid B3a (plan §3 rules 5–7, §7; decision 0097): the notices' procedures
// through every middleware, a receipt from a notice, any receipt closing a waiting notice for
// its amount, Finance's home item and email, and the database's own guards.

const T30 = { timeout: 120_000 }
const AMOUNT = '2479167.00'

async function world(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  const sale = await w.offer('A-02', w.adaeze.id)
  const api = (user = w.tunde.user) =>
    clientAs(tx, user, { activeOrganizationId: w.org.id, storage: w.storage })
  return { ...w, sale, api }
}

const replica = async (tx: DbOrTx, q: ReturnType<typeof sql>) => {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('transfer notices for Finance', T30, () => {
  it('lists waiting notices oldest first with the bank details the buyer saw', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const first = await noticeOn(tx, w.org.id, w.sale, AMOUNT, { sentOn: addDays(TODAY, -1) })
      const second = await noticeOn(tx, w.org.id, w.sale, '500000.00', { reference: 'FT123' })
      const list = await w.api().client.payments.transferNotices({})
      expect(list).toMatchObject({ total: 2, page: 1 })
      expect(list.items.map((i) => i.id)).toEqual([first, second])
      expect(list.items[1]).toMatchObject({
        amount: '500000.00',
        currency: 'NGN',
        sentOn: TODAY,
        bankReference: 'FT123',
        status: 'waiting',
        stale: false,
        receipt: null,
        company: { id: w.victoria.id, name: 'Victoria Gardens Dev. Ltd' },
      })
      const item = await w.api().client.payments.transferNotice({ id: first })
      expect(item.shown.accounts).toEqual([
        { bankName: 'Wema Bank', accountName: 'Collections', accountNumber: '0123456789' },
      ])
      // Over 3 days waiting is flagged.
      await replica(
        tx,
        sql`update transfer_notices set created_at = now() - interval '4 days'
        where id = ${first}`,
      )
      const aged = await w.api().client.payments.transferNotice({ id: first })
      expect(aged.stale).toBe(true)
      const home = await w.api().client.finance.home({})
      expect(home.transfersToCheck).toEqual({ count: 2, stale: 1, full: 0 })
    }))

  it('marks a notice not in the bank, emails the buyer the reason, and refuses a second close', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const c = w.api()
      const out = await c.client.payments.closeTransferNotice({ id, reason: 'not_in_account' })
      expect(out).toMatchObject({ status: 'not_seen', reason: 'not_in_account', note: null })
      expect(out.closedBy).toBe('Tunde Ola')
      const [mail, ...more] = c.mailer.messages
      expect(more).toEqual([])
      expect(mail?.tag).toBe('transfer_notice')
      expect(mail?.subject).toContain("Victoria Gardens Dev. Ltd hasn't seen your transfer yet")
      expect(mail?.text).toContain('₦2,479,167.00')
      expect(mail?.text).toContain(T.notSeenReason('not_in_account'))
      await expect(
        c.client.payments.closeTransferNotice({ id, reason: 'not_in_account' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'already_closed' } })
      expect((await c.client.payments.transferNotices({})).total).toBe(0)
      expect((await c.client.payments.transferNotices({ status: 'not_seen' })).total).toBe(1)
    }))

  it('lets a viewer see notices but not close one; Sales without Finance sees nothing', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const viewer = await createMember(tx, w.org, { role: 'viewer', name: 'Tobi Viewer' })
      expect((await w.api(viewer.user).client.payments.transferNotices({})).total).toBe(1)
      await expect(
        w.api(viewer.user).client.payments.closeTransferNotice({ id, reason: 'not_in_account' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(w.api(w.grace.user).client.payments.transferNotices({})).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }))

  it('keeps other organizations, other companies and project-limited members out', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const other = await createOrganization(tx)
      const stranger = await createMember(tx, other, { role: 'finance', name: 'Other Finance' })
      const theirs = clientAs(tx, stranger.user, { activeOrganizationId: other.id }).client
      await expect(theirs.payments.transferNotice({ id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        theirs.payments.closeTransferNotice({ id, reason: 'not_in_account' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await theirs.payments.transferNotices({})).total).toBe(0)
      // Funmi is limited to Parkview; a Finance member limited to a project sees no company money.
      const park = w.api(w.funmi.user).client.payments
      await expect(park.transferNotice({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await park.transferNotices({})).total).toBe(0)
      const onSite = await createMember(tx, w.org, {
        role: 'finance',
        name: 'Site Finance',
        projectIds: [w.vg.id],
      })
      const site = w.api(onSite.user).client.payments
      expect((await site.transferNotices({})).total).toBe(0)
      await expect(site.transferNotice({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await w.api(onSite.user).client.finance.home({})).transfersToCheck).toBeUndefined()
      // The location filter: another company of the organization.
      expect(
        (await w.api().client.payments.transferNotices({ entityId: w.parkview.id })).total,
      ).toBe(0)
    }))

  it('is unavailable without the payment page', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { setOverride } = await import('@/test/factories')
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.payment_page', enabled: false })
      await expect(w.api().client.payments.transferNotices({})).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('receipts and notices', T30, () => {
  it('records the receipt from a notice in one step, and only with the seen-in-bank tick', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const input = await w.input(w.sale, AMOUNT)
      await expect(
        w.api().client.finance.receipts.record({ ...input, transferNoticeId: id }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      const out = await w
        .api()
        .client.finance.receipts.record({ ...input, transferNoticeId: id, seenInBank: true })
      expect(await noticeState(tx, id)).toMatchObject({
        status: 'received',
        receipt_id: out.receipt.id,
        closed_by_user_id: w.tunde.user.id,
      })
      const listed = await w.api().client.payments.transferNotices({ status: 'received' })
      expect(listed.items[0]?.receipt).toEqual({ id: out.receipt.id, number: out.receipt.number })
    }))

  it('refuses a notice another receipt answered, or with the payment page off; writes no receipt', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const answered = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      await w.record(w.tunde.user, w.sale, AMOUNT)
      expect((await noticeState(tx, answered))?.status).toBe('received')
      const input = await w.input(w.sale, '100000.00')
      const record = w.api().client.finance.receipts.record
      await expect(
        record({ ...input, transferNoticeId: answered, seenInBank: true }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'notice_closed' } })
      const waiting = await noticeOn(tx, w.org.id, w.sale, '100000.00')
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.payment_page', enabled: false })
      await expect(
        w.api().client.finance.receipts.record({
          ...input,
          transferNoticeId: waiting,
          seenInBank: true,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n from receipts
        where organization_id = ${w.org.id} and subscription_id = ${w.sale}`)
      expect(n.rows[0]?.n).toBe(1)
    }))

  it('closes no notice from cash, POS or a cheque of the same amount', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, '100000.00')
      await w
        .api()
        .client.finance.receipts.record(await w.input(w.sale, '100000.00', { method: 'pos' }))
      expect((await noticeState(tx, id))?.status).toBe('waiting')
    }))

  it('any receipt for the amount closes the oldest waiting notice; other amounts keep waiting', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const older = await noticeOn(tx, w.org.id, w.sale, AMOUNT, { sentOn: addDays(TODAY, -3) })
      const newer = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const other = await noticeOn(tx, w.org.id, w.sale, '100000.00')
      const out = await w.record(w.tunde.user, w.sale, AMOUNT)
      expect(await noticeState(tx, older)).toMatchObject({
        status: 'received',
        receipt_id: out.receipt.id,
      })
      expect((await noticeState(tx, newer))?.status).toBe('waiting')
      expect((await noticeState(tx, other))?.status).toBe('waiting')
      // A receipt for an amount no notice names touches none.
      await w.record(w.tunde.user, w.sale, '7000.00')
      expect((await noticeState(tx, other))?.status).toBe('waiting')
    }))
})

describe('telling Finance and the buyer', T30, () => {
  it("emails the company's receipt recorders only, and reminders say it was sent", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const mails = await transferToCheckEmails(tx, w.org.id, id)
      const to = mails.map((m) => m.to)
      expect(to).toContain(w.tunde.user.email)
      expect(to).toContain(w.aisha.user.email)
      expect(to).not.toContain(w.grace.user.email)
      expect(to).not.toContain(w.funmi.user.email)
      expect(mails[0]?.subject).toContain('a transfer to check for SUB-')
      expect(mails[0]?.text).toContain('says they sent ₦2,479,167.00 to Victoria Gardens Dev. Ltd')
      expect(mails[0]?.text).not.toContain('Adaeze')
      const links = await payLinksOf(tx, w.org.id, [{ id: w.sale }])
      expect(links.sent.has(w.sale)).toBe(true)
    }))

  it('says thank you without "paid" anywhere in its words', () => {
    // Each function with words it takes: a company, a currency or a reason.
    const call = (f: (...a: string[]) => string) => {
      for (const first of ['NGN', 'not_in_account']) {
        try {
          return f(first, 'B', 'C', 'D', 'E')
        } catch {}
      }
      return ''
    }
    const words = [
      ...Object.values(T).map((v) => (typeof v === 'function' ? call(v as never) : v)),
      ...Object.values(NOT_SEEN_REASON_WORDS).flatMap((r) => [r.label, r.buyer]),
    ].join(' ')
    expect(words.toLowerCase()).not.toMatch(/\bpaid\b/)
    expect(T.thanks('Victoria Gardens Dev. Ltd')).toBe(
      "Thank you. We've told Victoria Gardens Dev. Ltd. They'll check their bank account and email your receipt.",
    )
  })
})

describe('the database keeps notices honest', T30, () => {
  it('keeps what the buyer said, never removes a notice, and pins the receipt to the sale', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const fails = async (q: ReturnType<typeof sql>, constraint: string) => {
        await tx.execute(sql`savepoint g`)
        await expect(tx.execute(q)).rejects.toMatchObject({ cause: { constraint } })
        await tx.execute(sql`rollback to savepoint g`)
      }
      await fails(
        sql`update transfer_notices set amount = 1 where id = ${id}`,
        'transfer_notices_flow',
      )
      await fails(sql`delete from transfer_notices where id = ${id}`, 'transfer_notices_flow')
      await fails(
        sql`update transfer_notices set status = 'received', closed_at = now(),
          closed_by_user_id = ${w.tunde.user.id} where id = ${id}`,
        'transfer_notices_received_has_receipt',
      )
      await fails(
        sql`update transfer_notices set status = 'not_seen', closed_at = now(),
          closed_by_user_id = ${w.tunde.user.id} where id = ${id}`,
        'transfer_notices_not_seen_has_reason',
      )
      // Another sale's receipt can't close this notice.
      const chidiSale = await w.offer('A-03', w.chidi.id)
      const theirs = await w.record(w.tunde.user, chidiSale, '7000.00')
      await fails(
        sql`update transfer_notices set status = 'received', receipt_id = ${theirs.receipt.id},
          closed_at = now(), closed_by_user_id = ${w.tunde.user.id} where id = ${id}`,
        'transfer_notices_receipt_fk',
      )
    }))
})
