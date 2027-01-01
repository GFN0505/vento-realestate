import { subscriptionRef } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { subscriptions } from '@/db/schema'
import { resolveWorld } from '@/modules/finance/paystack/money/resolve.test-world'
import { statementsWorld } from '@/modules/finance/statements/statements.test-world'
import { DEPOSIT, receiptsWorld } from '@/modules/payments/receipts.test-world'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { noticeOn, noticeState } from './notices.test-world'

// Three ways to get paid B3a (reconciled 1 Jan 2027; decision 0097): a receipt by transfer closes
// a waiting "I've sent it" for the same amount in the same transaction, so Finance never records
// that money twice: a statement line's Confirm, and Record receipt (transfer-notices.test.ts).
// Paystack's money (the queue's Match) closes none. The races run on real commits, step by step
// where the order matters (the lock-order tests' way: a holder takes a lock, the other side is
// seen waiting on it, or not, in pg_stat_activity).

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

describe('which receipts close the notice', T, () => {
  it("a statement line's Confirm closes the waiting notice for its amount", () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const [s] = await tx
        .select({ number: subscriptions.number })
        .from(subscriptions)
        .where(eq(subscriptions.id, w.sale))
      await w.record(w.tunde.user, w.sale, DEPOSIT)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const statement = await w.importLines(
        [{ narration: `TRF ADAEZE ${subscriptionRef(s?.number ?? 0)} INST 1`, credit: AMOUNT }],
        { closing: '0.00' },
      )
      const line = await w.only(statement)
      expect(line.proposal).toBe('exact')
      const out = await w.confirm(statement, [line.id])
      const made = out.done[0]?.receipt
      if (!made) throw new Error('a receipt')
      expect(await noticeState(tx, id)).toMatchObject({ status: 'received', receipt_id: made.id })
    }))

  it('the queue’s Match and issue receipt leaves it waiting: that money came through Paystack', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const id = await noticeOn(tx, w.org.id, w.adaezeSale, AMOUNT)
      const q = await w.queueUnknown(AMOUNT)
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect(await noticeState(tx, id)).toMatchObject({ status: 'waiting', receipt_id: null })
    }))

  it('a member limited to the project closes it with their receipt, though they see no notices', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sale = await w.offer('A-02', w.adaeze.id)
      const id = await noticeOn(tx, w.org.id, sale, AMOUNT)
      const limited = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      const out = await w.record(limited.user, sale, AMOUNT)
      expect(await noticeState(tx, id)).toMatchObject({
        status: 'received',
        receipt_id: out.receipt.id,
      })
    }))
})

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

async function committed() {
  const w = await db.transaction(async (tx) => {
    const r = await receiptsWorld(tx)
    const sale = await r.offer('A-02', r.adaeze.id)
    return { ...r, sale, id: await noticeOn(tx, r.org.id, sale, AMOUNT) }
  })
  // The sheet's input, its preview taken before the race.
  const input = {
    subscriptionId: w.sale,
    amount: AMOUNT,
    currency: 'NGN' as const,
    receivedOn: TODAY,
    method: 'bank_transfer' as const,
    collectionAccountId: w.wema,
    bankReference: null,
    note: null,
    fx: null,
    expectedAllocation: await expectedAllocation(db, w.org.id, w.sale, AMOUNT, TODAY),
    duplicateOf: null,
    emailReceipt: false,
  }
  const as = (user = w.tunde.user) =>
    clientAs(db, user, { activeOrganizationId: w.org.id, storage: w.storage }).client
  const receipts = async () =>
    (
      await db.execute<{ n: number }>(sql`select count(*)::int as n from receipts
        where organization_id = ${w.org.id} and subscription_id = ${w.sale}`)
    ).rows[0]?.n
  return { ...w, input, as, receipts }
}

/** Is some backend waiting on a lock `holderPid` holds? */
async function blockedBy(holderPid: number): Promise<boolean> {
  const { rows } = await db.execute<{ waiting: boolean }>(sql`
    select exists (select 1 from pg_stat_activity
      where wait_event_type = 'Lock' and ${holderPid}::int = any(pg_blocking_pids(pid))) as waiting`)
  return rows[0]?.waiting ?? false
}

/** A transaction on its own connection holding the notice FOR UPDATE until released. */
function holdNotice(organizationId: string, id: string) {
  let release = () => {}
  const released = new Promise<void>((r) => {
    release = r
  })
  let locked = (_pid: number) => {}
  const holding = new Promise<number>((r) => {
    locked = r
  })
  const done = db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
    await tx.execute(sql`select 1 from transfer_notices
      where organization_id = ${organizationId} and id = ${id} for update`)
    locked(rows[0]?.pid ?? 0)
    await released
  })
  return { done, holding, release }
}

describe('a receipt from the notice racing "Not in the bank"', T, () => {
  it('the receipt always stands; the close is refused or overtaken, whichever commits first', async () => {
    const w = await committed()
    const [receipt, close] = await Promise.allSettled([
      w.as().finance.receipts.record({ ...w.input, transferNoticeId: w.id, seenInBank: true }),
      w.as(w.aisha.user).payments.closeTransferNotice({ id: w.id, reason: 'not_in_account' }),
    ])
    expect(outcome(receipt)).toBe('ok')
    // Close first: not seen, then the receipt finds the money (decision 4). Receipt first: the
    // close reads it already closed.
    expect(['ok', 'CONFLICT:already_closed']).toContain(outcome(close))
    if (receipt.status !== 'fulfilled') throw new Error('receipt')
    expect(await noticeState(db, w.id)).toMatchObject({
      status: 'received',
      receipt_id: receipt.value.receipt.id,
    })
    expect(await w.receipts()).toBe(1)
  })

  it('"Not in the bank" first, then the receipt from the notice: received, with one receipt', async () => {
    const w = await committed()
    await w.as(w.aisha.user).payments.closeTransferNotice({ id: w.id, reason: 'not_in_account' })
    const out = await w
      .as()
      .finance.receipts.record({ ...w.input, transferNoticeId: w.id, seenInBank: true })
    expect(await noticeState(db, w.id)).toMatchObject({
      status: 'received',
      receipt_id: out.receipt.id,
    })
    expect(await w.receipts()).toBe(1)
  })

  it('the receipt from the notice waits on a notice held, then stands', async () => {
    const w = await committed()
    const h = holdNotice(w.org.id, w.id)
    const pid = await h.holding
    const recording = w
      .as()
      .finance.receipts.record({ ...w.input, transferNoticeId: w.id, seenInBank: true })
    for (let i = 0; i < 500 && !(await blockedBy(pid)); i++) {
      await new Promise((r) => setTimeout(r, 20))
    }
    expect(await blockedBy(pid)).toBe(true)
    h.release()
    const results = await Promise.allSettled([h.done, recording])
    expect(results.map(outcome)).toEqual(['ok', 'ok'])
    expect((await noticeState(db, w.id))?.status).toBe('received')
  })

  it('any other receipt skips a notice someone holds, never waiting on it', async () => {
    const w = await committed()
    const h = holdNotice(w.org.id, w.id)
    await h.holding
    // Record receipt without the notice, for the same amount: done while the notice is held.
    const out = await w.as().finance.receipts.record(w.input)
    expect(out.receipt.id).toBeTruthy()
    h.release()
    await h.done
    expect(await noticeState(db, w.id)).toMatchObject({ status: 'waiting', receipt_id: null })
  })
})
