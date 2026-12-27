import { addDays, Decimal, monthEndBefore } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { collectionAccounts, importJobs, receipts, subscriptions } from '@/db/schema'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import {
  dmy,
  type RegisterWorld,
  registerWorld,
  soldRow,
  stage,
  TODAY,
  tableCounts,
} from '@/modules/sales/register-import/register-import.test-world'
import { uniqueSuffix, withRollback } from '@/test/db'
import {
  contextFor,
  createApprovalRule,
  createArea,
  createBuyer,
  createEntity,
  createMember,
  createOrganization,
  createPlanTemplate,
  createProject,
  createUnitType,
  ledgerReady,
  startBooks,
} from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { clientAs } from '@/test/router-client'
import { ledgerOf, ledgerRowCount, monthEndOf, saleBalance } from './posting.test-world'

// Opening positions and register-import Undo, adversarially (Finance slice 2 plan §2, §9, §10;
// decisions 0057 and 0066, owner Q1): what refuses an Undo, what lets it through with every
// mirror balanced, the opening dated before the start once the openings are sent, a lock after
// the import, and real concurrent connections for a live receipt against an Undo.

const START = addDays(TODAY, -30)
/** The first month-end after the start: a lock must be strictly after it (0102). */
const LOCKED = monthEndOf(addDays(START, 1))
const started = (w: RegisterWorld, lockedThrough?: string) =>
  startBooks(w.tx, w.org, w.victoria.id, { startOn: START, lockedThrough })

/**
 * Victoria's books started the real way: the start a month-end before today, a ₦1,000 prepayment
 * typed, the difference on equity, sent by Aisha and approved by the owner.
 */
async function startThroughApproval(w: RegisterWorld) {
  const { getBooks, updateBooks } = await import('./books-settings')
  const { balanceWithEquity, getOpenings, setOpeningLine } = await import('./openings/draft')
  const { sendOpenings } = await import('./openings/send')
  const { decide } = await import('@/approvals/engine')
  const { approvalPlugins } = await import('@/approvals/registry')
  await ledgerReady(w.tx, w.org)
  await createApprovalRule(w.tx, w.org, {
    actionKey: 'finance.opening_balances.post',
    steps: [['owner']],
  })
  const owner = await contextFor(w.tx, w.org.owner, w.org)
  const aisha = await contextFor(w.tx, w.aisha.user, w.org)
  const startOn = monthEndBefore(TODAY)
  const books = await getBooks(owner, w.victoria.id)
  await updateBooks(owner, {
    entityId: w.victoria.id,
    version: books.version,
    ledgerStartOn: startOn,
  })
  const prepaid = (
    await w.tx.execute<{ id: string }>(sql`select id from ledger_accounts
      where organization_id = ${w.org.id} and code = '1240'`)
  ).rows[0]?.id
  let round = await getOpenings(aisha, w.victoria.id)
  round = await setOpeningLine(aisha, {
    entityId: w.victoria.id,
    version: round.version,
    line: { accountId: prepaid ?? '', side: 'debit', amount: '1000.00' },
  })
  round = await balanceWithEquity(aisha, { entityId: w.victoria.id, version: round.version })
  const sent = await sendOpenings(aisha, {
    entityId: w.victoria.id,
    version: round.version,
    note: 'From the old books',
  })
  const requestId = sent.round.sent?.requestId
  if (!requestId) throw new Error('expected a request')
  await decide(owner, { requestId, decision: 'approve' }, approvalPlugins())
  return { startOn }
}

/** The company's net (debit positive) on an account, in naira. */
async function companyBalance(w: RegisterWorld, code: string): Promise<string> {
  const result = await w.tx.execute<{ net: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::numeric(14,2)::text as net from journal_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${w.org.id} and l.entity_id = ${w.victoria.id} and a.code = ${code}`)
  return result.rows[0]?.net ?? '0.00'
}

async function imported(w: RegisterWorld, rows = [soldRow(1), soldRow(2)]) {
  const c = w.client()
  const jobId = await stage(c, w.vg.id, rows)
  await c.sales.registerImport.check({ jobId })
  await c.sales.registerImport.commit({ jobId })
  const subs = await w.tx
    .select({ id: subscriptions.id, contactId: subscriptions.contactId })
    .from(subscriptions)
    .where(and(eq(subscriptions.organizationId, w.org.id), eq(subscriptions.importJobId, jobId)))
    .orderBy(asc(subscriptions.number))
  return { jobId, subs }
}

/** A copy of an entry and its lines under a new source id: another source naming the same sale. */
async function copyEntry(w: RegisterWorld, entryId: string) {
  const id = (await w.tx.execute<{ id: string }>(sql`select uuidv7()::text as id`)).rows[0]?.id
  await w.tx.execute(sql`
    insert into journal_entries
    select (jsonb_populate_record(null::journal_entries, to_jsonb(e)
      || jsonb_build_object('id', ${id}::text, 'number', 99, 'source_id', gen_random_uuid()::text,
        'event', 'imported'))).*
    from journal_entries e where e.id = ${entryId}`)
  await w.tx.execute(sql`
    insert into journal_lines
    select (jsonb_populate_record(null::journal_lines, to_jsonb(l)
      || jsonb_build_object('id', uuidv7()::text, 'entry_id', ${id}::text))).*
    from journal_lines l where l.entry_id = ${entryId}`)
}

const netOf = (rows: { debit: string; credit: string }[]) =>
  rows.reduce((t, r) => t.plus(r.debit).minus(r.credit), new Decimal(0)).toFixed(2)

describe('Undo of a register import with openings posted', () => {
  it('is refused when another entry names one of its sales, and nothing changes', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { jobId } = await imported(w)
      const [first] = await ledgerOf(tx, w.org.id, w.victoria.id)
      await copyEntry(w, first?.id ?? '')
      const before = await tableCounts(tx, w.org.id)
      const entries = await ledgerRowCount(tx, w.org.id)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
      })
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
      expect(await ledgerRowCount(tx, w.org.id)).toBe(entries)
    }))

  it('is refused when another entry names only a buyer the import created', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { jobId } = await imported(w, [soldRow(1)])
      const [first] = await ledgerOf(tx, w.org.id, w.victoria.id)
      await copyEntry(w, first?.id ?? '')
      // The copy names the sale too; take the sale off it so only the buyer remains.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update journal_lines set subscription_id = null
        where organization_id = ${w.org.id} and entry_id <> ${first?.id ?? ''}
          and subscription_id is not null`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_used' },
      })
    }))

  it('goes ahead when only its own openings name it: every mirror balances and 2200 is zero', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { jobId, subs } = await imported(w, [soldRow(1), soldRow(2), soldRow(3)])
      await w.client().sales.registerImport.undo({ jobId })
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries).toHaveLength(6)
      for (const e of entries) expect(netOf(e.rows)).toBe('0.00')
      const undone = entries.filter((e) => e.key === 'opening_position:undone')
      expect(undone.map((e) => e.reverses)).toEqual(
        entries.filter((e) => e.key === 'opening_position:imported').map((e) => e.id),
      )
      for (const s of subs) {
        expect(await saleBalance(tx, w.org.id, s.id, '2200')).toEqual({
          ngn: '0.00',
          amount: '0.00',
        })
        expect(await saleBalance(tx, w.org.id, s.id, '3200')).toEqual({
          ngn: '0.00',
          amount: '0.00',
        })
      }
    }))

  it('a foreign-currency opening is mirrored at its own rate: currency and naira both net to zero', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const gbp = soldRow(1, {
        contractPrice: '£250k',
        paidToDate: '£100,000',
        fxRate: '1960',
        fxRateSource: 'CBN',
      })
      const { jobId, subs } = await imported(w, [gbp])
      const [opening] = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(opening?.lines).toEqual([
        'Dr 3200 196000000.00',
        'Cr 2200 196000000.00 GBP 100000.00 @1960.000000',
      ])
      await w.client().sales.registerImport.undo({ jobId })
      expect(await saleBalance(tx, w.org.id, subs[0]?.id ?? '', '2200')).toEqual({
        ngn: '0.00',
        amount: '0.00',
      })
    }))

  it('undoes an import counted in approved opening balances to nothing on the sale, NGN and GBP', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const gbp = soldRow(2, {
        unitNumber: 'B-02',
        contractPrice: '£250k',
        paidToDate: '£100,000',
        fxRate: '1960',
        fxRateSource: 'CBN',
      })
      const early = await imported(w, [soldRow(1), gbp])
      const opening = await startThroughApproval(w)
      const equityBefore = await companyBalance(w, '3200')
      await w.client().sales.registerImport.undo({ jobId: early.jobId })
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      const undone = entries.filter((e) => e.key === 'opening_position:undone_covered')
      expect(undone).toHaveLength(2)
      for (const e of undone) {
        expect(e).toMatchObject({ entryDate: opening.startOn, reverses: null })
      }
      expect(undone.map((e) => e.lines)).toEqual(
        expect.arrayContaining([
          ['Dr 2200 40000000.00', 'Cr 3200 40000000.00'],
          ['Dr 2200 196000000.00 GBP 100000.00 @1960.000000', 'Cr 3200 196000000.00'],
        ]),
      )
      for (const s of early.subs) {
        for (const code of ['2200', '2210']) {
          expect(await saleBalance(tx, w.org.id, s.id, code), code).toEqual({
            ngn: '0.00',
            amount: '0.00',
          })
        }
      }
      // 3200 takes back what the opening balances credited it with: ₦40,000,000 + ₦196,000,000.
      const equityAfter = await companyBalance(w, '3200')
      expect(new Decimal(equityAfter).minus(equityBefore).toFixed(2)).toBe('-236000000.00')
      const [description] = (
        await tx.execute<{ description: string }>(sql`select description from journal_entries
          where organization_id = ${w.org.id} and event = 'undone_covered' limit 1`)
      ).rows
      expect(description?.description).toMatch(/was in JE-0001, the opening balances\)$/)
    }))

  it('shows the undone sale’s offset in the worked-out detail, netting to nothing', () =>
    withRollback(async (tx) => {
      const { workedOutDetail } = await import('./openings/draft')
      const w = await registerWorld(tx)
      const early = await imported(w, [soldRow(1)])
      await startThroughApproval(w)
      await w.client().sales.registerImport.undo({ jobId: early.jobId })
      const detail = await workedOutDetail(await contextFor(tx, w.aisha.user, w.org), {
        entityId: w.victoria.id,
        kind: 'buyer_money_held',
        page: 1,
        pageSize: 25,
      })
      expect(detail.items.map((i) => [i.side, i.ngn])).toEqual([
        ['credit', '40000000.00'],
        ['debit', '40000000.00'],
      ])
    }))

  it('a month locked over the start after the import: Undo is refused in the books’ words, whole', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { jobId } = await imported(w, [soldRow(1)])
      await setLockForTest(tx, w.org, w.victoria.id, LOCKED)
      const before = await tableCounts(tx, w.org.id)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
      })
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
    }))
})

describe('an opening paid before the start, imported once the openings are sent', () => {
  it('is not refused by the receipt guard and posts dated the start', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { subs } = await imported(w, [soldRow(1, { paidAsAt: dmy(addDays(START, -10)) })])
      const [opening] = await tx
        .select({ on: receipts.receivedOn })
        .from(receipts)
        .where(eq(receipts.subscriptionId, subs[0]?.id ?? ''))
      expect(opening?.on).toBe(addDays(START, -10))
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.map((e) => [e.entryDate, e.key])).toEqual([
        [START, 'opening_position:imported'],
      ])
    }))
})

describe('isolation', () => {
  it('another organization’s Undo of this job is NOT_FOUND and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { jobId } = await imported(w, [soldRow(1)])
      const stranger = await createOrganization(tx)
      const c = clientAs(tx, stranger.owner).client
      await expect(c.sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual([
        'opening_position:imported',
      ])
    }))

  it('an import into Victoria Gardens writes nothing in Parkview’s ledger', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      await imported(w, [soldRow(1)])
      expect(await ledgerOf(tx, w.org.id, w.parkview.id)).toEqual([])
      expect(await ledgerOf(tx, w.org.id, w.victoria.id)).toHaveLength(1)
    }))
})

// Real commits on separate pool connections.
describe('a live receipt against an Undo', { timeout: 120_000 }, () => {
  async function freshWorld(booksStarted = true) {
    const org = await createOrganization(db, {
      name: `Race opening ${uniqueSuffix()}`.slice(0, 80),
    })
    const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
    const project = await createProject(db, org, {
      entityId: entity.id,
      name: 'Victoria Gardens Phase 2',
      status: 'in_construction',
    })
    await createArea(db, org, project, 'Block B')
    await createUnitType(db, org, project, { name: '3-bed terrace' })
    await createPlanTemplate(db, org, {
      name: '24 months',
      depositMinPercent: '30.00',
      maxMonths: 24,
    })
    await createBuyer(db, org, { name: 'Chidi Eze', phone: '+447911123456' })
    const finance = await createMember(db, org, { role: 'finance', name: 'Tunde Ola' })
    const [account] = await db
      .insert(collectionAccounts)
      .values({
        organizationId: org.id,
        entityId: entity.id,
        bankCode: '035',
        bankName: 'Wema Bank',
        accountName: 'Collections',
        accountNumber: '0123456789',
        currency: 'NGN',
        createdByUserId: org.owner.id,
      })
      .returning({ id: collectionAccounts.id })
    if (booksStarted) await startBooks(db, org, entity.id, { startOn: START })
    const client = (user = org.owner) => clientAs(db, user, { activeOrganizationId: org.id }).client
    return { org, project, entity, finance, accountId: account?.id ?? '', client }
  }

  const outcome = (r: PromiseSettledResult<unknown>) =>
    r.status === 'fulfilled'
      ? 'ok'
      : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

  it.each([true, false])(
    'ends one way, Undo first or the receipt first, never a deadlock (books started: %s)',
    async (booksStarted) => {
      for (let i = 0; i < 3; i++) {
        const w = await freshWorld(booksStarted)
        const jobId = await stage(w.client(), w.project.id, [soldRow(1)], {
          sha: String(i).repeat(64),
        })
        await w.client().sales.registerImport.check({ jobId })
        await w.client().sales.registerImport.commit({ jobId })
        const [sale] = await db
          .select({ id: subscriptions.id })
          .from(subscriptions)
          .where(
            and(eq(subscriptions.organizationId, w.org.id), eq(subscriptions.importJobId, jobId)),
          )
        const subscriptionId = sale?.id ?? ''
        const amount = '1000000.00'
        const [undone, paid] = await Promise.allSettled([
          w.client().sales.registerImport.undo({ jobId }),
          w.client(w.finance.user).finance.receipts.record({
            subscriptionId,
            amount,
            currency: 'NGN',
            receivedOn: TODAY,
            method: 'bank_transfer',
            collectionAccountId: w.accountId,
            bankReference: `R-${i}`,
            note: null,
            fx: null,
            expectedAllocation: await expectedAllocation(
              db,
              w.org.id,
              subscriptionId,
              amount,
              TODAY,
            ),
            duplicateOf: null,
            emailReceipt: false,
            requestKey: null,
          }),
        ])
        const pair = [outcome(undone), outcome(paid)]
        expect([
          ['ok', 'NOT_FOUND:'],
          ['CONFLICT:import_used', 'ok'],
        ]).toContainEqual(pair)
        // Undo's own opening entries and their mirrors keep naming the removed sale (0066); no
        // other line (the receipt's) may.
        const orphans = await db.execute<{ n: number }>(sql`
        select count(*)::int as n from journal_lines l
        join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
        where l.organization_id = ${w.org.id} and l.subscription_id is not null
          and e.source_type <> 'opening_position'
          and not exists (select 1 from subscriptions s
            where s.organization_id = l.organization_id and s.id = l.subscription_id)`)
        expect(orphans.rows[0]?.n).toBe(0)
        for (const e of await ledgerOf(db, w.org.id)) expect(netOf(e.rows)).toBe('0.00')
      }
    },
  )
})

describe('a register Undo against the opening balances’ approval', { timeout: 120_000 }, () => {
  it('ends one way, never a deadlock: refused while waiting, or undone against the posted openings', async () => {
    const { getBooks, updateBooks } = await import('./books-settings')
    const { balanceWithEquity, getOpenings, setOpeningLine } = await import('./openings/draft')
    const { sendOpenings } = await import('./openings/send')
    const { decide } = await import('@/approvals/engine')
    const { approvalPlugins } = await import('@/approvals/registry')
    for (let i = 0; i < 3; i++) {
      const org = await createOrganization(db, { name: `Race undo ${uniqueSuffix()}`.slice(0, 80) })
      const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
      const project = await createProject(db, org, {
        entityId: entity.id,
        name: 'Victoria Gardens Phase 2',
        status: 'in_construction',
      })
      await createArea(db, org, project, 'Block B')
      await createUnitType(db, org, project, { name: '3-bed terrace' })
      await createPlanTemplate(db, org, {
        name: '24 months',
        depositMinPercent: '30.00',
        maxMonths: 24,
      })
      const finance = await createMember(db, org, { role: 'finance', name: 'Tunde Ola' })
      const client = clientAs(db, org.owner, { activeOrganizationId: org.id }).client
      const jobId = await stage(client, project.id, [soldRow(1)], { sha: `e${i}`.repeat(32) })
      await client.sales.registerImport.check({ jobId })
      await client.sales.registerImport.commit({ jobId })
      await ledgerReady(db, org)
      await createApprovalRule(db, org, {
        actionKey: 'finance.opening_balances.post',
        steps: [['owner']],
      })
      const owner = await contextFor(db, org.owner, org)
      const tunde = await contextFor(db, finance.user, org)
      const books = await getBooks(owner, entity.id)
      await updateBooks(owner, {
        entityId: entity.id,
        version: books.version,
        ledgerStartOn: monthEndBefore(TODAY),
      })
      const prepaid = (
        await db.execute<{ id: string }>(sql`select id from ledger_accounts
          where organization_id = ${org.id} and code = '1240'`)
      ).rows[0]?.id
      let round = await getOpenings(tunde, entity.id)
      round = await setOpeningLine(tunde, {
        entityId: entity.id,
        version: round.version,
        line: { accountId: prepaid ?? '', side: 'debit', amount: '1000.00' },
      })
      round = await balanceWithEquity(tunde, { entityId: entity.id, version: round.version })
      const sent = await sendOpenings(tunde, {
        entityId: entity.id,
        version: round.version,
        note: 'Old books',
      })
      const [undone, approved] = await Promise.allSettled([
        client.sales.registerImport.undo({ jobId }),
        decide(
          owner,
          { requestId: sent.round.sent?.requestId ?? '', decision: 'approve' },
          approvalPlugins(),
        ),
      ])
      for (const r of [undone, approved]) {
        if (r.status === 'rejected')
          expect(String(r.reason), `run ${i}`).not.toMatch(/deadlock|40P01/i)
      }
      expect(approved.status, `run ${i}`).toBe('fulfilled')
      const keys = (await ledgerOf(db, org.id, entity.id)).map((e) => e.key)
      const [job] = await db
        .select({ status: importJobs.status })
        .from(importJobs)
        .where(eq(importJobs.id, jobId))
      if (undone.status === 'fulfilled') {
        expect(keys, `run ${i}`).toEqual([
          'opening_balance:posted',
          'opening_position:undone_covered',
        ])
        expect(job?.status).toBe('undone')
      } else {
        expect((undone.reason as { data?: { reason?: string } }).data?.reason).toBe(
          'openings_waiting',
        )
        expect(keys, `run ${i}`).toEqual(['opening_balance:posted'])
        expect(job?.status).toBe('imported')
      }
    }
  })
})
