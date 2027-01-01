import { MAX_NOT_SEEN_EMAILS_A_DAY } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { runWithRequestScope } from '@/lib/request-scope'
import { linkFactsBySales, payLinkOf } from '@/modules/finance/paystack/money/pay-links'
import { shownBankAccounts } from '@/modules/payments/payment-instructions'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { clientAs } from '@/test/router-client'
import { noticeOn, noticeState } from './notices.test-world'
import { seenSet } from './seen'
import { tellTransferSent } from './tell'

// The fix pass's limits and guards (B3a reviews): the caps count fresh notices and hold in the
// database (S2, S3), "Not in the bank" emails at most 2 a day and flags a close from the buyer's
// network (S1), the notice names the set the form drew (S4), how a notice was closed never
// changes (R-M1), and one redaction is allowed for a retention job (S6).

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

async function replica(tx: DbOrTx, q: SQL) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

async function world(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  const sale = await w.offer('A-02', w.adaeze.id)
  const api = (user = w.tunde.user) =>
    clientAs(tx, user, { activeOrganizationId: w.org.id, storage: w.storage })
  const link = async () => {
    await payLinkOf(tx, w.org.id, sale)
    const [f] = await linkFactsBySales(tx, w.org.id, [sale])
    if (!f?.linkId) throw new Error('no link')
    return { ...f, linkId: f.linkId }
  }
  const press = async (amount: string) => {
    const l = await link()
    const banks = await shownBankAccounts(tx, w.org.id, l)
    const seen = await seenSet(tx, l, '', l.currency, banks)
    if (!seen) throw new Error('no set')
    return tellTransferSent(
      tx,
      l,
      { ...seen, sentFrom: null },
      { amount, sentOn: TODAY, bankReference: null },
      TODAY,
    )
  }
  return { ...w, sale, api, link, press }
}

const fails = async (tx: DbOrTx, q: SQL) => {
  await tx.execute(sql`savepoint g`)
  await expect(tx.execute(q)).rejects.toMatchObject({
    cause: { constraint: 'transfer_notices_flow' },
  })
  await tx.execute(sql`rollback to savepoint g`)
}

describe('the caps', T, () => {
  it('count only notices from the last 3 days, and 20 waiting in all', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (let i = 1; i <= 5; i++) await noticeOn(tx, w.org.id, w.sale, `${i}.00`)
      expect(await w.press('6.00')).toEqual({ kind: 'too_many' })
      expect((await w.api().client.finance.home({})).transfersToCheck?.full).toBe(1)
      // Finance hasn't checked them in 3 days: the buyer may tell us about another.
      await replica(
        tx,
        sql`update transfer_notices set created_at = now() - interval '4 days'
        where organization_id = ${w.org.id}`,
      )
      expect((await w.press('6.00')).kind).toBe('made')
      expect((await w.api().client.finance.home({})).transfersToCheck?.full).toBe(0)
      for (let i = 7; i <= 20; i++) {
        await replica(
          tx,
          sql`update transfer_notices set created_at = now() - interval '4 days'
          where organization_id = ${w.org.id}`,
        )
        expect((await w.press(`${i}.00`)).kind).toBe('made')
      }
      await replica(
        tx,
        sql`update transfer_notices set created_at = now() - interval '4 days'
        where organization_id = ${w.org.id}`,
      )
      expect(await w.press('21.00')).toEqual({ kind: 'too_many' })
    }))

  it('hold 10 notices an hour per link in the database, whatever the page’s limiter says', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (let round = 0; round < 2; round++) {
        const ids: string[] = []
        for (let i = 1; i <= 5; i++)
          ids.push(await noticeOn(tx, w.org.id, w.sale, `${round}${i}.00`))
        for (const id of ids) {
          await w.api().client.payments.closeTransferNotice({ id, reason: 'not_in_account' })
        }
      }
      expect(await w.press('99.00')).toEqual({ kind: 'too_often' })
    }))
})

describe('"Not in the bank"', T, () => {
  it(`emails the buyer at most ${MAX_NOT_SEEN_EMAILS_A_DAY} times a day for one sale`, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent: number[] = []
      for (const amount of ['1.00', '2.00', '3.00']) {
        const id = await noticeOn(tx, w.org.id, w.sale, amount)
        const c = w.api()
        await c.client.payments.closeTransferNotice({ id, reason: 'send_proof' })
        sent.push(c.mailer.messages.length)
        expect((await noticeState(tx, id))?.status).toBe('not_seen')
      }
      expect(sent).toEqual([1, 1, 0])
    }))

  it('flags a close from the network the buyer pressed from, and keeps the note off the email', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      await replica(tx, sql`update transfer_notices set sent_from = '102.89.34.x' where id = ${id}`)
      const scope = {
        requestId: 't',
        ip: '102.89.34.7',
        ipMasked: '102.89.34.x',
        userAgent: null,
        userAgentSummary: null,
        auth: {},
      }
      const c = w.api()
      const out = await runWithRequestScope(scope, () =>
        c.client.payments.closeTransferNotice({ id, reason: 'not_in_account', note: 'Wema twice' }),
      )
      expect(out).toMatchObject({ reason: 'not_in_account', note: 'Wema twice' })
      expect(JSON.stringify(c.mailer.messages)).not.toContain('Wema twice')
      const r = await tx.execute<{ metadata: Record<string, unknown> }>(sql`select metadata
        from audit_events where organization_id = ${w.org.id}
          and action = 'finance.transfer_notice.not_seen'`)
      expect(r.rows[0]?.metadata).toMatchObject({ sameNetworkAsBuyer: true, withNote: true })
    }))
})

describe('the bank details the buyer saw', T, () => {
  it('takes the form’s set only when it is this link’s, and says when the page’s changed', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const l = await w.link()
      const banks = await shownBankAccounts(tx, w.org.id, l)
      const first = await seenSet(tx, l, '', l.currency, banks)
      expect(first?.shownChanged).toBe(false)
      const changed = banks.map((b) => ({ ...b, accountNumber: '5550001112' }))
      // A set id from nowhere (or another link) is ignored: the link's newest set stands.
      const stranger = await seenSet(
        tx,
        l,
        '01936f1e-8b2a-7c3d-9e4f-000000000001',
        l.currency,
        changed,
      )
      expect(stranger).toEqual({ shownAccountsId: first?.shownAccountsId, shownChanged: true })
      const typed = await seenSet(tx, l, first?.shownAccountsId ?? '', l.currency, banks)
      expect(typed).toEqual({ shownAccountsId: first?.shownAccountsId, shownChanged: false })
    }))
})

describe('0138 after the fix pass', T, () => {
  it('never rewrites how a notice was closed, and allows one redaction of a closed notice', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT, { reference: 'FT1' })
      await w
        .api()
        .client.payments.closeTransferNotice({ id, reason: 'not_in_account', note: 'Seen none' })
      for (const set of [
        sql`reason = 'send_proof'`,
        sql`note = 'Changed'`,
        sql`closed_at = now() - interval '1 day'`,
        sql`closed_by_user_id = ${w.aisha.user.id}`,
        sql`bank_reference = null`,
      ]) {
        await fails(tx, sql`update transfer_notices set ${set} where id = ${id}`)
      }
      await tx.execute(sql`update transfer_notices set bank_reference = null, note = null,
        sent_from = null where id = ${id}`)
      expect(await noticeState(tx, id)).toMatchObject({ status: 'not_seen' })
    }))
})
