import { randomUUID } from 'node:crypto'
import { LEDGER_SOURCE_EVENTS } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { booksSettings, openingBalanceLines, openingBalances } from '@/db/schema'
import {
  guardDetail,
  isCheckViolation,
  isForeignKeyViolation,
  isGuardViolation,
  isUniqueViolation,
} from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { createMember, ledgerReady } from '@/test/factories'
import { rawEntry } from '../ledger.raw.test-world'
import { bankAccount, ledgerWorld, START } from '../ledger.test-world'

// 0093's guards, hunting past the happy refusals in books-start.guards.test.ts (Finance slice 3
// plan §3, §9 "Guards"): every status move, each frozen figure, each rule on a typed line, NaN
// and negative amounts, the catch-up's one-way progress, and the source-event pairs. All written
// raw, as a forgotten path would. Parkview Homes Ltd is set up and not started; Victoria Gardens
// Dev. Ltd started on 30 Nov 2026.

const FP = 'a'.repeat(64)

/**
 * What a write in a savepoint throws (undefined if it passes). No commit checks run: a planted
 * posted round's entry has no lines, and none of these guards is deferred.
 */
function refused(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx
    .transaction(async (inner) => void (await write(inner)))
    .then(
      () => undefined,
      (e: unknown) => e,
    )
}

async function world(tx: DbOrTx) {
  const w = await ledgerWorld(tx)
  return { ...w, tx }
}
type World = Awaited<ReturnType<typeof world>>

/** Runs `fn` with every trigger off (a planted row), then turns them back on. */
async function planted<T>(tx: DbOrTx, fn: () => Promise<T>): Promise<T> {
  await tx.execute(sql`set local session_replication_role = replica`)
  try {
    return await fn()
  } finally {
    await tx.execute(sql`set local session_replication_role = origin`)
  }
}

async function draft(w: World, entityId = w.parkview.id) {
  const [row] = await w.tx
    .insert(openingBalances)
    .values({ organizationId: w.org.id, entityId, round: 1, createdByUserId: w.org.owner.id })
    .returning()
  if (!row) throw new Error('no round')
  return row
}

const sentSet = (w: World) => ({
  status: 'sent' as const,
  sentAt: new Date('2026-12-10T10:00:00Z'),
  sentByUserId: w.org.owner.id,
  startOn: START,
  fingerprint: FP,
  totalDebits: '1000000.00',
})

/** A sent round 1 for Victoria (started, so only planted), and one posted entry for it. */
async function plantedRound(w: World, status: 'sent' | 'posted', round = 1) {
  const entry =
    status === 'posted'
      ? await rawEntry(w.tx, w.org, {
          entityId: w.victoria.id,
          entryDate: START,
          sourceType: 'opening_balance',
          event: 'posted',
        })
      : null
  return planted(w.tx, async () => {
    const [row] = await w.tx
      .insert(openingBalances)
      .values({
        organizationId: w.org.id,
        entityId: w.victoria.id,
        round,
        ...sentSet(w),
        ...(round > 1 && { fingerprint: null }),
        status,
        entryId: entry?.id ?? null,
        postedAt: entry ? new Date('2026-12-11T10:00:00Z') : null,
      })
      .returning()
    if (!row) throw new Error('no planted round')
    return { row, entryId: entry?.id ?? null }
  })
}

const flow = (e: unknown, detail: string) =>
  isGuardViolation(e, 'opening_balances_flow') && guardDetail(e).detail === detail

const lineGuard = (e: unknown, detail: string) =>
  isGuardViolation(e, 'opening_balance_lines_draft') && guardDetail(e).detail === detail

const line = (
  w: World,
  openingId: string,
  accountId: string,
  more: Record<string, unknown> = {},
) => ({
  organizationId: w.org.id,
  entityId: w.parkview.id,
  openingId,
  position: 1,
  accountId,
  debit: '1000000.00',
  credit: '0',
  currency: 'NGN',
  currencyAmount: '1000000.00',
  ...more,
})

describe('rounds: how they are born', () => {
  it('are born a draft whatever else the row says', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (const status of ['sent', 'posted'] as const) {
        const e = await refused(tx, (t) =>
          t.insert(openingBalances).values({
            organizationId: w.org.id,
            entityId: w.parkview.id,
            round: 1,
            ...sentSet(w),
            status,
          }),
        )
        expect(flow(e, 'born_draft'), status).toBe(true)
      }
    }))

  it('refuse round 0 and a negative round by the check', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (const round of [0, -1]) {
        const e = await refused(tx, (t) =>
          t
            .insert(openingBalances)
            .values({ organizationId: w.org.id, entityId: w.parkview.id, round }),
        )
        expect(isCheckViolation(e, 'opening_balances_round'), String(round)).toBe(true)
      }
    }))

  it('take an adjustment only once the books have started and the round before it posted', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const next = (round: number) =>
        refused(tx, (t) =>
          t.insert(openingBalances).values({
            organizationId: w.org.id,
            entityId: w.victoria.id,
            round,
          }),
        )
      // Started books, no round 1 on record at all.
      expect(flow(await next(2), 'round')).toBe(true)
      await plantedRound(w, 'posted')
      expect(await next(2)).toBeUndefined()
      // Round 2 is now on record (the savepoint released). Round 3 waits for round 2 to post, and a second open round 2 hits the unique index.
      expect(flow(await next(3), 'round')).toBe(true)
      expect(isUniqueViolation(await next(2))).toBe(true)
    }))

  it('refuse an adjustment while round 1 is only sent, or a Parkview adjustment before its books start', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await plantedRound(w, 'sent')
      const e = await refused(tx, (t) =>
        t.insert(openingBalances).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          round: 2,
        }),
      )
      expect(flow(e, 'round')).toBe(true)
      const unstarted = await refused(tx, (t) =>
        t.insert(openingBalances).values({
          organizationId: w.org.id,
          entityId: w.parkview.id,
          round: 2,
        }),
      )
      expect(flow(unstarted, 'round')).toBe(true)
    }))

  it('count another company’s posted round for nothing', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await plantedRound(w, 'posted')
      // Parkview is unstarted, so even with Victoria's round 1 posted, round 2 is refused.
      const e = await refused(tx, (t) =>
        t.insert(openingBalances).values({
          organizationId: w.org.id,
          entityId: w.parkview.id,
          round: 2,
        }),
      )
      expect(flow(e, 'round')).toBe(true)
    }))
})

describe('rounds: moves', () => {
  it('keep their company, organization and round for ever', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const where = sql`where id = ${round.id}`
      for (const set of [
        sql`round = 2`,
        sql`entity_id = ${w.victoria.id}`,
        sql`organization_id = ${randomUUID()}`,
      ]) {
        const e = await refused(tx, (t) =>
          t.execute(sql`update opening_balances set ${set} ${where}`),
        )
        expect(flow(e, 'identity'), String(set)).toBe(true)
      }
    }))

  it('move a sent round to posted only with what was sent, and a posted round never again', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { row } = await plantedRound(w, 'sent')
      const entry = await rawEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: START,
        sourceType: 'opening_balance',
        event: 'posted',
      })
      const post = { status: 'posted' as const, entryId: entry.id, postedAt: new Date() }
      const changed = await refused(tx, (t) =>
        t
          .update(openingBalances)
          .set({ ...post, totalDebits: '999.00' })
          .where(eq(openingBalances.id, row.id)),
      )
      expect(flow(changed, 'frozen')).toBe(true)
      await tx.update(openingBalances).set(post).where(eq(openingBalances.id, row.id))
      for (const status of ['draft', 'sent', 'posted'] as const) {
        const e = await refused(tx, (t) =>
          t.update(openingBalances).set({ status }).where(eq(openingBalances.id, row.id)),
        )
        expect(flow(e, 'posted'), status).toBe(true)
      }
    }))

  it('refuse a round posted without its entry or time, and a draft carrying sent fields', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { row } = await plantedRound(w, 'sent')
      const noEntry = await refused(tx, (t) =>
        t.update(openingBalances).set({ status: 'posted' }).where(eq(openingBalances.id, row.id)),
      )
      expect(isCheckViolation(noEntry, 'opening_balances_status')).toBe(true)
      // Back to draft but sent_at left behind.
      const leftover = await refused(tx, (t) =>
        t.update(openingBalances).set({ status: 'draft' }).where(eq(openingBalances.id, row.id)),
      )
      expect(isCheckViolation(leftover, 'opening_balances_status')).toBe(true)
    }))

  it('freeze each figure that was sent while it waits, but let the version and the last request move', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      await tx.update(openingBalances).set(sentSet(w)).where(eq(openingBalances.id, round.id))
      const other = await createMember(tx, w.org, { role: 'finance' })
      const changes: Record<string, ReturnType<typeof sql>> = {
        startOn: sql`start_on = '2026-10-31'`,
        fingerprint: sql`fingerprint = ${'b'.repeat(64)}`,
        countedGrnIds: sql`counted_grn_ids = array[${randomUUID()}]::uuid[]`,
        totalDebits: sql`total_debits = 1.00`,
        sentAt: sql`sent_at = now()`,
        sentBy: sql`sent_by_user_id = ${other.user.id}`,
      }
      for (const [name, set] of Object.entries(changes)) {
        const e = await refused(tx, (t) =>
          t.execute(sql`update opening_balances set ${set} where id = ${round.id}`),
        )
        expect(flow(e, 'frozen'), name).toBe(true)
      }
      await tx
        .update(openingBalances)
        .set({ version: 2, updatedAt: new Date() })
        .where(eq(openingBalances.id, round.id))
    }))

  it('let a sent round’s request be set once, then freeze it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      await tx.update(openingBalances).set(sentSet(w)).where(eq(openingBalances.id, round.id))
      const request = async (subject: string) => {
        const [r] = await tx
          .execute<{ id: string }>(sql`
          insert into approval_requests (organization_id, action_key, module, subject_type,
            subject_id, payload, summary, reason, maker_member_id, maker_user_id, maker_name,
            step_count, current_step, policy, expires_at)
          values (${w.org.id}, 'finance.opening_balances.post', 'accounting', 'opening_balance',
            ${subject}, '{}'::jsonb, '{}'::jsonb, 'Test', ${w.org.ownerMemberId},
            ${w.org.owner.id}, 'Owner', 1, 1, 'test', now() + interval '1 day')
          returning id`)
          .then((x) => x.rows)
        return r?.id ?? ''
      }
      const first = await request(round.id)
      await tx
        .update(openingBalances)
        .set({ approvalRequestId: first })
        .where(eq(openingBalances.id, round.id))
      const second = await request(randomUUID())
      const e = await refused(tx, (t) =>
        t
          .update(openingBalances)
          .set({ approvalRequestId: second })
          .where(eq(openingBalances.id, round.id)),
      )
      expect(flow(e, 'frozen')).toBe(true)
      const cleared = await refused(tx, (t) =>
        t
          .update(openingBalances)
          .set({ approvalRequestId: null })
          .where(eq(openingBalances.id, round.id)),
      )
      expect(flow(cleared, 'frozen')).toBe(true)
      // Sent back to draft (the request ended): everything clears together.
      await tx
        .update(openingBalances)
        .set({
          status: 'draft',
          sentAt: null,
          sentByUserId: null,
          startOn: null,
          fingerprint: null,
          totalDebits: null,
          approvalRequestId: null,
          lastApprovalRequestId: first,
        })
        .where(eq(openingBalances.id, round.id))
    }))

  it('refuse deleting a sent or posted round, and list both tables as truncate-guarded', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await plantedRound(w, 'sent')
      const e = await refused(tx, (t) =>
        t.delete(openingBalances).where(eq(openingBalances.id, sent.row.id)),
      )
      expect(flow(e, 'kept')).toBe(true)
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining(['opening_balances', 'opening_balance_lines']),
      )
    }))
})

describe('rounds: amounts and shape', () => {
  it('refuse NaN, negative and malformed figures by their checks', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const cases: [string, Partial<typeof openingBalances.$inferInsert>, string][] = [
        ['NaN total', { totalDebits: 'NaN' }, 'opening_balances_total'],
        ['negative total', { totalDebits: '-1.00' }, 'opening_balances_total'],
        ['version 0', { version: 0 }, 'opening_balances_version_positive'],
        ['upper-case fingerprint', { fingerprint: 'A'.repeat(64) }, 'opening_balances_fingerprint'],
        ['short fingerprint', { fingerprint: 'a'.repeat(63) }, 'opening_balances_fingerprint'],
      ]
      // Sent in one move (draft to sent is not frozen), so the status check passes first.
      for (const [name, more, constraint] of cases) {
        const e = await refused(tx, (t) =>
          t
            .update(openingBalances)
            .set({ ...sentSet(w), ...more })
            .where(eq(openingBalances.id, round.id)),
        )
        expect(isCheckViolation(e, constraint), name).toBe(true)
      }
    }))

  it('give an adjustment no fingerprint and no counted deliveries, and a draft nothing that was sent', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await plantedRound(w, 'posted')
      const [two] = await tx
        .insert(openingBalances)
        .values({ organizationId: w.org.id, entityId: w.victoria.id, round: 2 })
        .returning()
      const base = { ...sentSet(w), fingerprint: null }
      const withFp = await refused(tx, (t) =>
        t
          .update(openingBalances)
          .set({ ...base, fingerprint: FP })
          .where(eq(openingBalances.id, two?.id ?? '')),
      )
      const withGrns = await refused(tx, (t) =>
        t.execute(sql`update opening_balances set counted_grn_ids = array[${randomUUID()}]::uuid[]
          where id = ${two?.id}`),
      )
      const draftWithStart = await refused(tx, (t) =>
        t.execute(sql`update opening_balances set start_on = '2026-11-30' where id = ${two?.id}`),
      )
      expect(
        [withFp, withGrns, draftWithStart].map(
          (e) =>
            isCheckViolation(e, 'opening_balances_worked_out') ||
            isCheckViolation(e, 'opening_balances_status'),
        ),
      ).toEqual([true, true, true])
    }))
})

describe('lines: which accounts take a typed line', () => {
  it('refuse an account under a control account, and moving a draft line onto one', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const child = await w.accountId('6200')
      const parent = await w.accountId('2200')
      const plain = await w.accountId('1240')
      await planted(tx, () =>
        tx.execute(sql`update ledger_accounts set parent_id = ${parent} where id = ${child}`),
      )
      const under = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, round.id, child)),
      )
      expect(lineGuard(under, 'control_account')).toBe(true)
      const [made] = await tx
        .insert(openingBalanceLines)
        .values(line(w, round.id, plain))
        .returning()
      const moved = await refused(tx, (t) =>
        t
          .update(openingBalanceLines)
          .set({ accountId: child })
          .where(eq(openingBalanceLines.id, made?.id ?? '')),
      )
      expect(lineGuard(moved, 'control_account')).toBe(true)
    }))

  it('refuse an archived account, and take it again once it is back', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const prepaid = await w.accountId('1240')
      await planted(tx, () =>
        tx.execute(
          sql`update ledger_accounts set archived_at = now(), archived_by_user_id = ${w.org.owner.id} where id = ${prepaid}`,
        ),
      )
      const e = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, round.id, prepaid)),
      )
      expect(lineGuard(e, 'account_off')).toBe(true)
      await planted(tx, () =>
        tx.execute(
          sql`update ledger_accounts set archived_at = null, archived_by_user_id = null where id = ${prepaid}`,
        ),
      )
      await tx.insert(openingBalanceLines).values(line(w, round.id, prepaid))
    }))

  it('refuse another company’s bank account, and a naira line on a pound account', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const [wemaChild] = await tx
        .execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and collection_account_id = ${w.wema}`)
        .then((r) => r.rows)
      const theirs = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, round.id, wemaChild?.id ?? '')),
      )
      expect(lineGuard(theirs, 'account_off')).toBe(true)
      await bankAccount(tx, w.org, w.parkview.id, {
        bankName: 'Access GBP',
        number: 'GB29NWBK60161331926819',
        currency: 'GBP',
      })
      await ledgerReady(tx, w.org)
      const [gbp] = await tx
        .execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and currency = 'GBP' and entity_id = ${w.parkview.id}`)
        .then((r) => r.rows)
      const naira = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, round.id, gbp?.id ?? '')),
      )
      expect(lineGuard(naira, 'currency')).toBe(true)
    }))

  it('take an own-company naira bank account, with nothing else required of it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const [child] = await tx
        .execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and collection_account_id = ${w.access}`)
        .then((r) => r.rows)
      await tx.insert(openingBalanceLines).values(line(w, round.id, child?.id ?? ''))
    }))
})

describe('lines: dimensions', () => {
  async function require(w: World, code: string, dims: string[]) {
    const id = await w.accountId(code)
    const list = sql.join(
      dims.map((d) => sql`${d}::ledger_dimension`),
      sql`, `,
    )
    await planted(w.tx, () =>
      w.tx.execute(sql`update ledger_accounts set required_dimensions = array[${list}]
        where id = ${id}`),
    )
    return id
  }

  it('want the other company when the account requires one, and take it when given', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const id = await require(w, '1710', ['counterparty_entity'])
      const bare = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, round.id, id)),
      )
      expect(lineGuard(bare, 'dimension')).toBe(true)
      await tx
        .insert(openingBalanceLines)
        .values(line(w, round.id, id, { counterpartyEntityId: w.victoria.id }))
    }))

  it('refuse a typed line that names itself as the other company', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const id = await require(w, '1710', ['counterparty_entity'])
      const e = await refused(tx, (t) =>
        t
          .insert(openingBalanceLines)
          .values(line(w, round.id, id, { counterpartyEntityId: w.parkview.id })),
      )
      expect(isCheckViolation(e, 'opening_balance_lines_counterparty_other')).toBe(true)
    }))

  it('refuse an account that needs a sale, buyer, phase or bank account a typed line cannot carry', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      for (const dim of ['subscription', 'contact', 'phase', 'bank_account']) {
        const id = await require(w, '6300', [dim])
        const e = await refused(tx, (t) =>
          t.insert(openingBalanceLines).values(line(w, round.id, id, { memo: dim })),
        )
        expect(lineGuard(e, 'dimension'), dim).toBe(true)
      }
    }))

  it('keep a project from another company out by the composite key', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const id = await require(w, '1420', ['project'])
      // w.project belongs to Victoria; the round is Parkview's.
      const e = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, round.id, id, { projectId: w.project.id })),
      )
      expect(isForeignKeyViolation(e, 'opening_balance_lines_project_fk')).toBe(true)
    }))
})

describe('lines: where they sit', () => {
  it('stay in their round, company and organization', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const [made] = await tx
        .insert(openingBalanceLines)
        .values(line(w, round.id, await w.accountId('1240')))
        .returning()
      for (const set of [
        sql`opening_id = ${randomUUID()}`,
        sql`entity_id = ${w.victoria.id}`,
        sql`organization_id = ${randomUUID()}`,
      ]) {
        const e = await refused(tx, (t) =>
          t.execute(sql`update opening_balance_lines set ${set} where id = ${made?.id}`),
        )
        expect(lineGuard(e, 'identity'), String(set)).toBe(true)
      }
    }))

  it('are refused under a round that does not exist, or one that is another organization’s', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const prepaid = await w.accountId('1240')
      const missing = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, randomUUID(), prepaid)),
      )
      expect(lineGuard(missing, 'not_draft')).toBe(true)
      const other = await world(tx)
      const theirs = await draft(other)
      const crossed = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, theirs.id, prepaid)),
      )
      expect(lineGuard(crossed, 'not_draft')).toBe(true)
    }))

  it('are refused on an account from another organization by the composite key', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await world(tx)
      const round = await draft(w)
      const theirs = await other.accountId('1240')
      const e = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, round.id, theirs)),
      )
      expect(isForeignKeyViolation(e, 'opening_balance_lines_account_fk')).toBe(true)
    }))

  it('cannot be touched on a posted round: update and delete are refused', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { row } = await plantedRound(w, 'posted')
      const prepaid = await w.accountId('1240')
      const id = randomUUID()
      await planted(tx, () =>
        tx.execute(sql`insert into opening_balance_lines (id, organization_id, entity_id,
          opening_id, position, account_id, debit, credit, currency, currency_amount)
          values (${id}, ${w.org.id}, ${w.victoria.id}, ${row.id}, 1, ${prepaid}, 5, 0, 'NGN', 5)`),
      )
      const update = await refused(tx, (t) =>
        t.update(openingBalanceLines).set({ memo: 'x' }).where(eq(openingBalanceLines.id, id)),
      )
      const remove = await refused(tx, (t) =>
        t.delete(openingBalanceLines).where(eq(openingBalanceLines.id, id)),
      )
      expect([update, remove].map((e) => lineGuard(e, 'not_draft'))).toEqual([true, true])
    }))
})

describe('lines: amounts', () => {
  const SIDES = ['opening_balance_lines_one_side', 'opening_balance_lines_amounts']
  type Case = [string, Record<string, unknown>, string[]]

  /** Postgres names the first failing check alphabetically, so several rules can claim a case. */
  async function expectRefused(w: World, roundId: string, accountId: string, cases: Case[]) {
    for (const [name, more, names] of cases) {
      const e = await refused(w.tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, roundId, accountId, more)),
      )
      expect(
        names.some((n) => isCheckViolation(e, n)),
        name,
      ).toBe(true)
    }
  }

  it('refuse NaN, negative, two-sided, empty and malformed naira amounts by their checks', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const prepaid = await w.accountId('1240')
      await expectRefused(w, round.id, prepaid, [
        ['NaN debit', { debit: 'NaN' }, SIDES],
        ['NaN credit', { debit: '0', credit: 'NaN', currencyAmount: '0' }, SIDES],
        ['NaN currency amount', { currencyAmount: 'NaN' }, SIDES],
        ['negative debit', { debit: '-5.00', currencyAmount: '-5.00' }, SIDES],
        ['negative credit', { debit: '0', credit: '-5.00', currencyAmount: '5.00' }, SIDES],
        ['both sides', { credit: '5.00' }, SIDES],
        ['neither side', { debit: '0', credit: '0', currencyAmount: '0' }, SIDES],
        ['currency amount off the sides', { currencyAmount: '999.00' }, SIDES],
        [
          'naira with a rate',
          { fxRate: '1.000000', fxRateSource: 'bank', fxRateDate: START },
          SIDES,
        ],
        ['position 0', { position: 0 }, ['opening_balance_lines_position']],
        ['empty memo', { memo: '' }, ['opening_balance_lines_memo']],
        ['201-character memo', { memo: 'm'.repeat(201) }, ['opening_balance_lines_memo']],
        ['file row 0', { fileRow: 0 }, ['opening_balance_lines_file_row']],
      ])
    }))

  it('refuse a foreign line with a missing, zero or NaN rate, or a total off its rate', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      await bankAccount(tx, w.org, w.parkview.id, {
        bankName: 'Access GBP',
        number: 'GB29NWBK60161331926819',
        currency: 'GBP',
      })
      await ledgerReady(tx, w.org)
      const [gbp] = await tx
        .execute<{ id: string }>(sql`select id from ledger_accounts
          where organization_id = ${w.org.id} and currency = 'GBP' and entity_id = ${w.parkview.id}`)
        .then((r) => r.rows)
      const fx = { fxRateSource: 'bank', fxRateDate: START }
      const base = { currency: 'GBP', currencyAmount: '1000.00', debit: '1960000.00' }
      const FX = ['opening_balance_lines_fx_together', 'opening_balance_lines_amounts']
      await expectRefused(w, round.id, gbp?.id ?? '', [
        ['no rate at all', { ...base }, ['opening_balance_lines_amounts']],
        ['rate without its source', { ...base, fxRate: '1960.000000' }, FX],
        ['rate of zero', { ...base, ...fx, fxRate: '0' }, FX],
        ['NaN rate', { ...base, ...fx, fxRate: 'NaN' }, FX],
        ['negative rate', { ...base, ...fx, fxRate: '-1960.000000' }, FX],
        ['a kobo off its rate', { ...base, ...fx, fxRate: '1960.000000', debit: '1960000.01' }, FX],
        [
          'sign against the side',
          { ...base, ...fx, fxRate: '1960.000000', currencyAmount: '-1000.00' },
          FX,
        ],
      ])
      await tx
        .insert(openingBalanceLines)
        .values(line(w, round.id, gbp?.id ?? '', { ...base, ...fx, fxRate: '1960.000000' }))
    }))

  it('take a credit as a negative currency amount, in naira and in pounds', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const prepaid = await w.accountId('1240')
      await tx
        .insert(openingBalanceLines)
        .values(
          line(w, round.id, prepaid, { debit: '0', credit: '250.00', currencyAmount: '-250.00' }),
        )
      // A credit written as a positive currency amount is the wrong sign.
      const wrong = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(
          line(w, round.id, prepaid, {
            position: 2,
            debit: '0',
            credit: '250.00',
            currencyAmount: '250.00',
          }),
        ),
      )
      expect(isCheckViolation(wrong, 'opening_balance_lines_amounts')).toBe(true)
    }))

  it('take a 200-character memo and the largest amount numeric(14,2) holds, and refuse one position twice', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const round = await draft(w)
      const prepaid = await w.accountId('1240')
      const max = '999999999999.99'
      await tx
        .insert(openingBalanceLines)
        .values(
          line(w, round.id, prepaid, { debit: max, currencyAmount: max, memo: 'm'.repeat(200) }),
        )
      const again = await refused(tx, (t) =>
        t.insert(openingBalanceLines).values(line(w, round.id, prepaid)),
      )
      expect(isUniqueViolation(again, 'opening_balance_lines_position_unique')).toBe(true)
    }))
})

describe('books settings: the catch-up only moves forward (0093)', () => {
  const victoria = (w: World) => eq(booksSettings.entityId, w.victoria.id)
  const NOW = new Date('2026-12-20T09:00:00Z')

  async function started(w: World) {
    await w.tx
      .update(booksSettings)
      .set({ catchUpStartedAt: NOW, catchUpTotal: 10, catchUpDone: 4, catchUpFinishedAt: null })
      .where(victoria(w))
  }
  const set = (w: World, values: Partial<typeof booksSettings.$inferInsert>) =>
    refused(w.tx, (t) => t.update(booksSettings).set(values).where(victoria(w)))

  it('refuses a total that drops or clears, and a start that changes or clears', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await started(w)
      const cases = [
        ['total drops', { catchUpTotal: 9 }],
        ['total clears', { catchUpTotal: null }],
        ['done drops', { catchUpDone: 3 }],
        ['start moves', { catchUpStartedAt: new Date('2026-12-21T09:00:00Z') }],
        ['start clears', { catchUpStartedAt: null }],
      ] as const
      for (const [name, values] of cases) {
        const e = await set(w, values)
        expect(guardDetail(e).detail, name).toBe('catch_up')
      }
    }))

  it('lets done and total grow, finish once, and never change or clear the finish', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await started(w)
      await tx
        .update(booksSettings)
        .set({ catchUpDone: 10, catchUpTotal: 12, catchUpThrough: '2026-12-15' })
        .where(victoria(w))
      await tx.update(booksSettings).set({ catchUpFinishedAt: NOW }).where(victoria(w))
      // The same value again is not a change.
      await tx.update(booksSettings).set({ catchUpFinishedAt: NOW }).where(victoria(w))
      for (const values of [{ catchUpFinishedAt: null }, { catchUpFinishedAt: new Date() }]) {
        expect(guardDetail(await set(w, values)).detail).toBe('catch_up')
      }
    }))

  it('refuses a stop without its reason and a reason without its stop, and a catch-up before the books start', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const stop = await set(w, { catchUpStoppedAt: new Date() })
      expect(isCheckViolation(stop, 'books_settings_catch_up_stop')).toBe(true)
      const before = await refused(tx, (t) =>
        t
          .update(booksSettings)
          .set({ catchUpStartedAt: NOW })
          .where(eq(booksSettings.entityId, w.parkview.id)),
      )
      expect(isCheckViolation(before, 'books_settings_catch_up')).toBe(true)
    }))

  it('refuses a negative total, a negative count and a finish with no start', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (const values of [{ catchUpTotal: -1 }, { catchUpFinishedAt: NOW }]) {
        const e = await set(w, values)
        expect(isCheckViolation(e, 'books_settings_catch_up'), JSON.stringify(values)).toBe(true)
      }
      // A count below the 0 it starts at is a drop, so the trigger names it first.
      expect(guardDetail(await set(w, { catchUpDone: -1 })).detail).toBe('catch_up')
    }))

  it('lets the start date change again once the opening balances are no longer sent', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const park = eq(booksSettings.entityId, w.parkview.id)
      await tx
        .update(booksSettings)
        .set({ ledgerStartOn: '2026-10-31', openingSentAt: new Date() })
        .where(park)
      await tx.update(booksSettings).set({ openingSentAt: null }).where(park)
      await tx.update(booksSettings).set({ ledgerStartOn: '2026-09-30' }).where(park)
      const [row] = await tx.select().from(booksSettings).where(park)
      expect(row?.ledgerStartOn).toBe('2026-09-30')
    }))

  it('changes the start and the sent time in one update only from unsent', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const park = eq(booksSettings.entityId, w.parkview.id)
      await tx
        .update(booksSettings)
        .set({ ledgerStartOn: '2026-10-31', openingSentAt: new Date() })
        .where(park)
      const e = await refused(tx, (t) =>
        t
          .update(booksSettings)
          .set({ ledgerStartOn: '2026-09-30', openingSentAt: new Date() })
          .where(park),
      )
      expect(guardDetail(e).detail).toBe('start_frozen')
    }))
})

describe('journal source and event pairs (0093)', () => {
  it('match the shared map exactly, in the database', () =>
    withRollback(async (tx) => {
      const result = await tx.execute<{ def: string }>(sql`
        select pg_get_constraintdef(oid) as def from pg_constraint
        where conname = 'journal_entries_source_event'`)
      const def = result.rows[0]?.def ?? ''
      const inDb = [
        ...def.matchAll(
          /\(source_type\)::text = '(\w+)'::text\) AND \(\(event\)::text = '(\w+)'::text/g,
        ),
      ].map((m) => `${m[1]}:${m[2]}`)
      const shared = Object.entries(LEDGER_SOURCE_EVENTS).flatMap(([s, events]) =>
        events.map((e) => `${s}:${e}`),
      )
      expect(inDb.sort()).toEqual(shared.sort())
      expect(inDb).toContain('opening_position:undone_covered')
      expect(def).not.toContain('NOT VALID')
    }))

  it('refuse an undone_covered, reversed or imported event under a source that cannot have it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const pairs = [
        ['receipt', 'undone_covered'],
        ['grn', 'undone_covered'],
        ['manual_journal', 'undone_covered'],
        ['opening_balance', 'imported'],
        ['opening_balance', 'undone_covered'],
      ] as const
      for (const [sourceType, event] of pairs) {
        const e = await refused(tx, (t) =>
          rawEntry(t, w.org, {
            entityId: w.victoria.id,
            // Opening entries are dated the start, or the open guard answers first.
            entryDate: sourceType === 'opening_balance' ? START : undefined,
            sourceType,
            event,
          }),
        )
        expect(isCheckViolation(e, 'journal_entries_source_event'), `${sourceType}:${event}`).toBe(
          true,
        )
      }
    }))
})
