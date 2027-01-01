import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { linkFactsBySales, payLinkOf } from '@/modules/finance/paystack/money/pay-links'
import { shownBankAccounts } from '@/modules/payments/payment-instructions'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { keepShownAccounts } from '@/modules/payments/shown-accounts'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { noticeOn, noticeState } from './notices.test-world'
import { tellTransferSent } from './tell'

// B3a gaps: every move 0138's trigger refuses, and identical or crowded presses racing on real
// commits.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

async function world(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  return { ...w, sale: await w.offer('A-02', w.adaeze.id) }
}

async function fails(tx: DbOrTx, q: SQL, constraint: string) {
  await tx.execute(sql`savepoint g`)
  await expect(tx.execute(q)).rejects.toMatchObject({ cause: { constraint } })
  await tx.execute(sql`rollback to savepoint g`)
}

const FLOW = 'transfer_notices_flow'

describe('0138 refuses every move that is not in the flow', T, () => {
  it('keeps every column of what the buyer said', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT, { reference: 'FT1' })
      for (const set of [
        sql`organization_id = uuidv7()`,
        sql`entity_id = uuidv7()`,
        sql`subscription_id = uuidv7()`,
        sql`link_id = uuidv7()`,
        sql`shown_accounts_id = uuidv7()`,
        sql`amount = amount + 0.01`,
        sql`currency = 'USD'`,
        sql`sent_on = sent_on - 1`,
        sql`bank_reference = null`,
        sql`created_at = created_at - interval '1 day'`,
      ]) {
        await fails(tx, sql`update transfer_notices set ${set} where id = ${id}`, FLOW)
      }
      await fails(tx, sql`delete from transfer_notices where id = ${id}`, FLOW)
      // A truncate would have to name paid_twice_checks (0139) too, whose own guard would answer.
      // Review R6 asked to drop its key in a savepoint; that DDL's locks deadlock parallel test
      // files (as files' guard test found), so the catalog shows this table's own guard instead.
      const guard = await tx.execute<{ fn: string }>(sql`select p.proname as fn from pg_trigger t
        join pg_proc p on p.oid = t.tgfoid
        where t.tgrelid = 'transfer_notices'::regclass and not t.tgisinternal
          and (t.tgtype & 32) <> 0 and (t.tgtype & 2) <> 0`)
      expect(guard.rows).toEqual([{ fn: FLOW }])
    }))

  it('never takes not seen or received back to waiting by hand, nor received to not seen', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const notSeen = await noticeOn(tx, w.org.id, w.sale, '100.00')
      await tx.execute(sql`update transfer_notices set status = 'not_seen', reason = 'not_in_account',
        closed_at = now(), closed_by_user_id = ${w.tunde.user.id} where id = ${notSeen}`)
      await fails(
        tx,
        sql`update transfer_notices set status = 'waiting', reason = null, closed_at = null,
          closed_by_user_id = null where id = ${notSeen}`,
        FLOW,
      )
      const received = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const first = await w.record(w.tunde.user, w.sale, AMOUNT)
      const second = await w.record(w.tunde.user, w.sale, '7000.00')
      expect((await noticeState(tx, received))?.receipt_id).toBe(first.receipt.id)
      await fails(
        tx,
        sql`update transfer_notices set status = 'waiting', receipt_id = null, closed_at = null,
          closed_by_user_id = null where id = ${received}`,
        FLOW,
      )
      await fails(
        tx,
        sql`update transfer_notices set status = 'not_seen', receipt_id = null, reason = 'not_in_account'
          where id = ${received}`,
        FLOW,
      )
      await fails(
        tx,
        sql`update transfer_notices set receipt_id = ${second.receipt.id} where id = ${received}`,
        FLOW,
      )
    }))

  it('holds one waiting notice per sale, amount and day even past the app’s lock', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      await fails(
        tx,
        sql`insert into transfer_notices (organization_id, entity_id, subscription_id, link_id,
            shown_accounts_id, amount, currency, sent_on)
          select organization_id, entity_id, subscription_id, link_id, shown_accounts_id, amount,
            currency, sent_on from transfer_notices where id = ${id}`,
        'transfer_notices_waiting_unique',
      )
    }))
})

/** A committed sale with its link and shown bank details, for presses on separate connections. */
async function committed() {
  return db.transaction(async (tx) => {
    const w = await world(tx)
    await payLinkOf(tx, w.org.id, w.sale)
    const [f] = await linkFactsBySales(tx, w.org.id, [w.sale])
    if (!f?.linkId) throw new Error('no link')
    const link = { ...f, linkId: f.linkId }
    const banks = await shownBankAccounts(tx, w.org.id, link)
    const shown = await keepShownAccounts(tx, link, link.currency, banks)
    if (!shown) throw new Error('no bank details')
    const seen = { shownAccountsId: shown.id, shownChanged: false, sentFrom: null }
    const press = (amount: string) =>
      tellTransferSent(db, link, seen, { amount, sentOn: TODAY, bankReference: null }, TODAY)
    const waiting = async () =>
      (
        await db.execute<{ n: number }>(sql`select count(*)::int as n from transfer_notices
          where organization_id = ${w.org.id} and status = 'waiting'`)
      ).rows[0]?.n
    return { press, waiting }
  })
}

describe('presses racing', T, () => {
  it('five identical presses make exactly one notice and one email', async () => {
    const w = await committed()
    const told = await Promise.all(Array.from({ length: 5 }, () => w.press(AMOUNT)))
    expect(told.filter((t) => t.kind === 'made')).toHaveLength(1)
    expect(told.filter((t) => t.kind === 'same')).toHaveLength(4)
    expect(new Set(told.map((t) => ('noticeId' in t ? t.noticeId : null))).size).toBe(1)
    expect(told.filter((t) => t.kind === 'made' && t.emailFinance)).toHaveLength(1)
    expect(await w.waiting()).toBe(1)
  })

  it('two different amounts at once make two notices and one email', async () => {
    const w = await committed()
    const told = await Promise.all([w.press('100.00'), w.press('200.00')])
    expect(told.map((t) => t.kind)).toEqual(['made', 'made'])
    expect(told.filter((t) => t.kind === 'made' && t.emailFinance)).toHaveLength(1)
    expect(await w.waiting()).toBe(2)
  })

  it('never goes past 5 waiting when presses crowd the last place', async () => {
    const w = await committed()
    for (const amount of ['1.00', '2.00', '3.00', '4.00']) await w.press(amount)
    const told = await Promise.all(['5.00', '6.00', '7.00'].map((a) => w.press(a)))
    expect(told.filter((t) => t.kind === 'made')).toHaveLength(1)
    expect(told.filter((t) => t.kind === 'too_many')).toHaveLength(2)
    expect(await w.waiting()).toBe(5)
  })
})
