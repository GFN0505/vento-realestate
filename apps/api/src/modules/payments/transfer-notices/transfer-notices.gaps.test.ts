import { lagosTodayIso } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { payLinksOf } from '@/modules/payments/reminders/reminder-facts'
import { withRollback } from '@/test/db'
import { createCustomRole, createMember, createOrganization, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { notSeenEmails, transferToCheckEmails } from './emails'
import { noticeOn, noticeState } from './notices.test-world'

// B3a gaps: which notice a receipt closes, who is emailed and what they read, Home's count and
// the list's shape.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

async function world(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  const sale = await w.offer('A-02', w.adaeze.id)
  const api = (user = w.tunde.user) =>
    clientAs(tx, user, { activeOrganizationId: w.org.id, storage: w.storage })
  return { ...w, sale, api }
}

async function replica(tx: DbOrTx, q: SQL) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

const age = (tx: DbOrTx, id: string, interval: string) =>
  replica(
    tx,
    sql`update transfer_notices set created_at = now() - ${interval}::interval where id = ${id}`,
  )

const status = async (tx: DbOrTx, id: string) => (await noticeState(tx, id))?.status

describe('which notice a receipt closes', T, () => {
  it('only its own sale’s: never the same buyer’s other sale or another organization’s', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await world(tx)
      const second = await w.offer('A-03', w.adaeze.id)
      const otherSale = await noticeOn(tx, w.org.id, second, AMOUNT)
      const foreign = await noticeOn(tx, other.org.id, other.sale, AMOUNT)
      await w.record(w.tunde.user, w.sale, AMOUNT)
      expect(await status(tx, otherSale)).toBe('waiting')
      expect(await status(tx, foreign)).toBe('waiting')
    }))

  it('refuses another sale’s or organization’s notice as not found, writing no receipt', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await world(tx)
      const second = await w.offer('A-03', w.chidi.id)
      const theirs = await noticeOn(tx, other.org.id, other.sale, AMOUNT)
      const sibling = await noticeOn(tx, w.org.id, second, AMOUNT)
      const input = await w.input(w.sale, AMOUNT)
      for (const transferNoticeId of [theirs, sibling]) {
        await tx.execute(sql`savepoint r`)
        await expect(
          w.api().client.finance.receipts.record({ ...input, transferNoticeId, seenInBank: true }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await tx.execute(sql`rollback to savepoint r`)
        expect(await status(tx, transferNoticeId)).toBe('waiting')
      }
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n from receipts
        where organization_id = ${w.org.id}`)
      expect(n.rows[0]?.n).toBe(0)
    }))

  it('leaves a notice marked not in the bank alone when the money is recorded elsewhere', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      await w.api().client.payments.closeTransferNotice({ id, reason: 'not_in_account' })
      await w.record(w.tunde.user, w.sale, AMOUNT)
      expect(await noticeState(tx, id)).toMatchObject({ status: 'not_seen', receipt_id: null })
    }))

  it('returns the first receipt when the sheet from a notice is sent twice', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const input = {
        ...(await w.input(w.sale, AMOUNT, { requestKey: '0b6f1c1e-1111-4222-8333-444455556666' })),
        transferNoticeId: id,
        seenInBank: true as const,
      }
      const first = await w.api().client.finance.receipts.record(input)
      const again = await w.api().client.finance.receipts.record(input)
      expect(again.receipt.id).toBe(first.receipt.id)
      expect((await noticeState(tx, id))?.receipt_id).toBe(first.receipt.id)
    }))
})

describe('who Finance’s email goes to', T, () => {
  it('leaves out other companies, project limits, other organizations and roles that only view', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await createOrganization(tx)
      const stranger = await createMember(tx, other, { role: 'finance' })
      const project = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      const parkview = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const victoria = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.victoria.id],
      })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const gone = await createMember(tx, w.org, { role: 'finance' })
      await tx.execute(
        sql`update members set status = 'removed', removed_at = now() where id = ${gone.member.id}`,
      )
      const custom = await createCustomRole(tx, w.org, {
        name: 'Finance reader',
        permissions: { finance: ['view'] },
      })
      const roleId = custom.id
      const reader = await createMember(tx, w.org, { role: 'viewer', roleId })
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const to = (await transferToCheckEmails(tx, w.org.id, id)).map((m) => m.to)
      expect(to).toContain(victoria.user.email)
      for (const who of [stranger, project, parkview, viewer, gone, reader]) {
        expect(to).not.toContain(who.user.email)
      }
      expect(new Set(to).size).toBe(to.length)
      expect(await transferToCheckEmails(tx, other.id, id)).toEqual([])
    }))

  it('counts "once a sale a day" by the Lagos day, across midnight', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const first = await noticeOn(tx, w.org.id, w.sale, '100.00')
      const { tellTransferSent } = await import('./tell')
      const row = await tx.execute<{ entity_id: string; link_id: string; shown: string }>(
        sql`select entity_id, link_id, shown_accounts_id as shown from transfer_notices
          where id = ${first}`,
      )
      const r = row.rows[0]
      if (!r) throw new Error('no notice')
      const press = (amount: string) =>
        tellTransferSent(
          tx,
          {
            organizationId: w.org.id,
            entityId: r.entity_id,
            subscriptionId: w.sale,
            linkId: r.link_id,
            currency: 'NGN',
          },
          { shownAccountsId: r.shown, shownChanged: false, sentFrom: null },
          { amount, sentOn: lagosTodayIso(), bankReference: null },
          '2027-03-15',
        )
      const madeAt = (id: string, at: string) =>
        replica(tx, sql`update transfer_notices set created_at = ${at} where id = ${id}`)
      // 23:59 Lagos on the 14th: yesterday, so today's first press emails.
      await madeAt(first, '2027-03-14T22:59:00Z')
      const next = await press('200.00')
      expect(next).toMatchObject({ kind: 'made', emailFinance: true })
      if (next.kind !== 'made') throw new Error('made')
      // 00:00 Lagos on the 15th (still the 14th in UTC): today, so no second email.
      await madeAt(next.noticeId, '2027-03-14T23:00:00Z')
      expect(await press('300.00')).toMatchObject({ kind: 'made', emailFinance: false })
    }))
})

describe('the "not in the bank" email', T, () => {
  it('goes to this buyer only and names no other buyer, unit or bank reference', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const chidi = await w.offer('A-03', w.chidi.id)
      await noticeOn(tx, w.org.id, chidi, '999.00', { reference: 'CHIDIREF' })
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT, { reference: 'ADAREF' })
      const c = w.api()
      await c.client.payments.closeTransferNotice({
        id,
        reason: 'not_in_account',
        note: 'Check <b>your</b> bank',
      })
      expect(c.mailer.messages).toHaveLength(1)
      const [mail] = c.mailer.messages
      const all = `${mail?.subject} ${mail?.text} ${mail?.html}`
      for (const hidden of ['Chidi', 'A-03', '999.00', 'CHIDIREF', 'ADAREF', 'Tunde']) {
        expect(all).not.toContain(hidden)
      }
      expect(mail?.html).not.toContain('<b>your</b>')
      // Finance's note never reaches the buyer: only the reason's fixed words.
      expect(all).not.toContain('Check')
      expect(mail?.text).toContain("The money isn't in our account yet.")
      expect(mail?.to).toBe(w.adaeze.email)
    }))

  it('still closes the notice when the buyer has no email', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      await replica(tx, sql`update contacts set email = null where id = ${w.adaeze.id}`)
      const c = w.api()
      await c.client.payments.closeTransferNotice({ id, reason: 'not_in_account' })
      expect(c.mailer.messages).toEqual([])
      expect(await notSeenEmails(tx, w.org.id, id)).toEqual([])
      expect(await status(tx, id)).toBe('not_seen')
    }))

  // Security review S1: the reason is a fixed list; Finance's note is theirs and is checked.
  it.each([
    ['a reason not on the list', { reason: 'Check your bank' }],
    ['a note of two characters', { note: 'no' }],
    ['a note of 301 characters', { note: 'x'.repeat(301) }],
    ['a blank note', { note: '     ' }],
    ['a note with a hidden tab', { note: 'not\there' }],
    ['a note with a link', { note: 'see www.example.com' }],
    ['a note with an email address', { note: 'ask ada@example.com' }],
    ['a note with an account number', { note: 'from 0123 4567 89' }],
  ])('refuses %s', (_, bad) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const input = { id, reason: 'not_in_account', ...bad } as Parameters<
        ReturnType<typeof w.api>['client']['payments']['closeTransferNotice']
      >[0]
      await expect(w.api().client.payments.closeTransferNotice(input)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      expect(await status(tx, id)).toBe('waiting')
    }),
  )

  it('never writes the buyer’s bank reference to the audit trail', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await noticeOn(tx, w.org.id, w.sale, AMOUNT, { reference: 'SECRETREF42' })
      const r = await tx.execute<{ row: string }>(sql`select row_to_json(a)::text as row
        from audit_events a where a.organization_id = ${w.org.id}
          and a.action = 'finance.transfer_notice.sent'`)
      expect(r.rows).toHaveLength(1)
      expect(r.rows[0]?.row).not.toContain('SECRETREF42')
    }))
})

describe('reminders', T, () => {
  it('say "already sent it" only while a notice waits and the payment page is on', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await w.offer('A-03', w.chidi.id)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const sent = async () => [
        ...(await payLinksOf(tx, w.org.id, [{ id: w.sale }, { id: other }])).sent,
      ]
      expect(await sent()).toEqual([w.sale])
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.payment_page', enabled: false })
      expect(await sent()).toEqual([])
      await tx.execute(sql`delete from organization_overrides
        where organization_id = ${w.org.id} and key = 'finance.payment_page'`)
      await w.api().client.payments.closeTransferNotice({ id, reason: 'not_in_account' })
      expect(await sent()).toEqual([])
    }))
})

describe('Home’s transfers to check', T, () => {
  it('turns stale only past 3 days, whatever today is', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const young = await noticeOn(tx, w.org.id, w.sale, '100.00')
      const old = await noticeOn(tx, w.org.id, w.sale, '200.00')
      await age(tx, young, '2 days 23 hours 59 minutes')
      await age(tx, old, '3 days 1 minute')
      const home = await w.api().client.finance.home({})
      expect(home.transfersToCheck).toEqual({ count: 2, stale: 1, full: 0 })
    }))

  it('counts only this organization and the chosen company, and is absent when none wait', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await world(tx)
      await noticeOn(tx, other.org.id, other.sale, AMOUNT)
      const home = async (input: Record<string, string> = {}) =>
        (await w.api().client.finance.home(input)).transfersToCheck
      expect(await home()).toBeUndefined()
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      expect(await home({ entityId: w.victoria.id })).toEqual({ count: 1, stale: 0, full: 0 })
      expect(await home({ entityId: w.parkview.id })).toBeUndefined()
      expect(await home({ projectId: w.vg.id })).toBeUndefined()
      await w.api().client.payments.closeTransferNotice({ id, reason: 'not_in_account' })
      expect(await home()).toBeUndefined()
    }))
})

describe('the list', T, () => {
  it('pages in the shared shape and filters by sale and status, newest closed first', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const second = await w.offer('A-03', w.chidi.id)
      const ids: string[] = []
      for (const [sale, amount] of [
        [w.sale, '100.00'],
        [w.sale, '200.00'],
        [second, '300.00'],
      ] as const) {
        ids.push(await noticeOn(tx, w.org.id, sale, amount))
      }
      const list = w.api().client.payments.transferNotices
      expect(await list({ page: 2, pageSize: 2 })).toMatchObject({
        page: 2,
        pageSize: 2,
        total: 3,
        items: [{ id: ids[2] }],
      })
      expect(await list({ page: 9, pageSize: 2 })).toMatchObject({ items: [], total: 3 })
      expect((await list({ subscriptionId: second })).items.map((i) => i.id)).toEqual([ids[2]])
      for (const [i, id] of [ids[1], ids[0]].entries()) {
        if (!id) throw new Error('id')
        await replica(
          tx,
          sql`update transfer_notices set status = 'not_seen', reason = 'not_in_account',
            closed_by_user_id = ${w.tunde.user.id},
            closed_at = now() - make_interval(hours => ${2 - i}) where id = ${id}`,
        )
      }
      expect((await list({ status: 'not_seen' })).items.map((i) => i.id)).toEqual([ids[0], ids[1]])
    }))
})
