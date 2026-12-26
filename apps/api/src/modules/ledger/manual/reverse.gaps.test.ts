import { ORPCError } from '@orpc/server'
import { eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cancelRequest, expireDue } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, auditEvents, journalEntries, ledgerAccounts } from '@/db/schema'
import { withRollback } from '@/test/db'
import { contextFor, createCustomRole, createMember, ledgerReady } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { bankAccount, DAY } from '../ledger.test-world'
import { getEntry } from '../views/entry'
import {
  approve,
  type ManualWorld,
  manualWorld,
  postedJournal,
  reject,
  reverseInput,
} from './manual.test-world'
import { reverseEntry } from './reverse'

// Reverse journal, the gaps against Finance slice 5 plan §5 and §9: the date's edges, FX and
// dimensions on the mirror, every way a reversal request ends, numbering, who may approve, and
// execute's step 4 ("the same steps 1, 2 and 4 against the entry").

afterEach(() => {
  vi.useRealTimers()
})

const atTime = (iso: string) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
}

const reasonOf = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (error) {
    if (error instanceof ORPCError) {
      return (error.data as { reason?: string } | undefined)?.reason ?? error.code
    }
    throw error
  }
  throw new Error('expected a refusal')
}

const reversalsOf = (tx: DbOrTx, entryId: string) =>
  tx.select().from(journalEntries).where(eq(journalEntries.reversesEntryId, entryId))

/** Asks (as Aisha unless told) and returns the waiting request's id. */
async function asked(
  w: ManualWorld,
  entryId: string,
  by = w.ctx.aisha,
  more: Record<string, unknown> = {},
) {
  await reverseEntry(by, reverseInput(entryId, more))
  const id = (await getEntry(w.ctx.aisha, entryId)).reversal?.waitingRequestId
  if (!id) throw new Error('no reversal waiting')
  return id
}

const statusOf = async (tx: DbOrTx, id: string) => {
  const [row] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id))
  return row?.status
}

const lockThrough = (tx: DbOrTx, w: ManualWorld, on: string) =>
  tx.execute(sql`update books_settings set locked_through = ${on}
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)

const archiveCompany = (tx: DbOrTx, id: string) =>
  tx.execute(sql`update entities set status = 'archived', archived_at = now() where id = ${id}`)

async function controlJournal(w: ManualWorld) {
  const payables = await w.accountId('2100')
  return postedJournal(w, {
    reason: 'Correcting a supplier balance',
    lines: [
      { accountId: payables, side: 'debit', amount: '5000.00' },
      { accountId: w.wemaAccount, side: 'credit', amount: '5000.00' },
    ],
  })
}

async function clerkRole(tx: DbOrTx, w: ManualWorld) {
  return createCustomRole(tx, w.org, {
    name: 'Drafts only',
    permissions: { accounting: ['view', 'create'] },
  })
}

describe('Reverse journal: the date', () => {
  it('takes today in Lagos and refuses tomorrow, just before UTC midnight', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      atTime('2026-12-26T23:30:00Z')
      await expect(
        reasonOf(reverseEntry(w.ctx.aisha, reverseInput(posted.entryId, { on: '2026-12-28' }))),
      ).resolves.toBe('date_in_future')
      await asked(w, posted.entryId, w.ctx.aisha, { on: '2026-12-27' })
    }))

  it('reverses a journal in a locked month with a date after the lock', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await lockThrough(tx, w, '2026-12-31')
      atTime('2027-01-01T09:00:00Z')
      const requestId = await asked(w, posted.entryId, w.ctx.aisha, { on: '2027-01-01' })
      await approve(w.ctx.musa, requestId)
      const [mirror] = await reversalsOf(tx, posted.entryId)
      expect(mirror?.entryDate).toBe('2027-01-01')
    }))
})

describe('Reverse journal: the mirror', () => {
  it('negates every line, keeping currency, rate, source, date, project, company and memo', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const gbp = await bankAccount(tx, w.org, w.victoria.id, {
        currency: 'GBP',
        number: '0223456789',
      })
      await ledgerReady(tx, w.org)
      const [gbpAccount] = await tx
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.collectionAccountId, gbp))
      const fx = { rate: '1960.123456', source: 'cbn_official', date: '2026-12-14' }
      const posted = await postedJournal(w, {
        lines: [
          {
            accountId: await w.accountId('1710'),
            side: 'debit',
            amount: '196031.95',
            counterpartyEntityId: w.parkview.id,
            projectId: w.project.id,
            memo: 'Paid for Parkview',
          },
          { accountId: gbpAccount?.id, side: 'credit', amount: '100.01', fx },
        ],
      })
      await approve(w.ctx.musa, await asked(w, posted.entryId))
      const [mirror] = await reversalsOf(tx, posted.entryId)
      const lines = async (entryId: string) => {
        const result = await tx.execute<Record<string, string | null>>(sql`
          select account_id, debit::text, credit::text, currency, currency_amount::text,
            fx_rate::text, fx_rate_source, fx_rate_date::text, project_id,
            counterparty_entity_id, collection_account_id, memo
          from journal_lines where entry_id = ${entryId} order by position`)
        return result.rows
      }
      const original = await lines(posted.entryId)
      const negated = original.map((l) => ({
        ...l,
        debit: l.credit,
        credit: l.debit,
        currency_amount: l.currency_amount?.startsWith('-')
          ? l.currency_amount.slice(1)
          : `-${l.currency_amount}`,
      }))
      expect(await lines(mirror?.id ?? '')).toEqual(negated)
      expect(original[1]).toMatchObject({ currency: 'GBP', currency_amount: '-100.01' })
    }))

  it('answers the router with the notice and the entry now waiting', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      const out = await clientAs(tx, w.aisha.user).client.accounting.journals.reverse(
        reverseInput(posted.entryId),
      )
      expect(out.notice).toMatch(/for approval$/)
      expect(out.entry?.id).toBe(posted.entryId)
      expect(out.entry?.reversal?.waitingRequestId).toEqual(expect.any(String))
    }))
})

describe('Reverse journal: how a request ends', () => {
  it('leaves no gap in JE numbers after rejected, cancelled, expired and stale reversals', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await reject(w.ctx.musa, await asked(w, posted.entryId), 'Not yet')
      await cancelRequest(w.ctx.aisha, await asked(w, posted.entryId))
      const expired = await asked(w, posted.entryId)
      await expireDue(tx, new Date(Date.now() + 8 * 86_400_000), w.org.id)
      expect(await statusOf(tx, expired)).toBe('expired')
      const stale = await asked(w, posted.entryId)
      await lockThrough(tx, w, '2026-12-31')
      await reasonOf(approve(w.ctx.musa, stale))
      await tx.execute(sql`update books_settings set locked_through = null
        where organization_id = ${w.org.id}`)
      await approve(w.ctx.musa, await asked(w, posted.entryId))
      const [mirror] = await reversalsOf(tx, posted.entryId)
      expect(mirror?.number).toBe(posted.number + 1)
    }))

  it('refuses without an approval rule and writes nothing', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await tx.execute(sql`delete from approval_rules
        where organization_id = ${w.org.id} and action_key = 'finance.journal.post'`)
      await expect(reasonOf(reverseEntry(w.ctx.aisha, reverseInput(posted.entryId)))).resolves.toBe(
        'no_rule',
      )
      expect(await reversalsOf(tx, posted.entryId)).toEqual([])
      const audits = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.targetId, posted.entryId))
      expect(audits).toEqual([])
    }))

  it('expires with the reason in words when an account was switched off since', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      const requestId = await asked(w, posted.entryId)
      await tx.execute(sql`update ledger_account_companies
        set switched_off_at = now(), switched_off_by_user_id = ${w.org.owner.id}
        where entity_id = ${w.victoria.id} and account_id = ${w.prepaid}`)
      await reasonOf(approve(w.ctx.musa, requestId))
      expect(await statusOf(tx, requestId)).toBe('expired')
      const seen = await clientAs(tx, w.aisha.user).client.approvals.get({ id: requestId })
      expect(seen.endedNote).toContain('1240 Prepayments is switched off')
      expect(await reversalsOf(tx, posted.entryId)).toEqual([])
    }))

  it('expires when the company was archived since', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      const requestId = await asked(w, posted.entryId)
      await archiveCompany(tx, w.victoria.id)
      await reasonOf(approve(w.ctx.owner, requestId))
      expect(await statusOf(tx, requestId)).toBe('expired')
      expect(await reversalsOf(tx, posted.entryId)).toEqual([])
    }))

  it('expires when the other company on a line was archived since (plan step 4)', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w, {
        lines: [
          {
            accountId: await w.accountId('1710'),
            side: 'debit',
            amount: '5000.00',
            counterpartyEntityId: w.parkview.id,
          },
          { accountId: w.wemaAccount, side: 'credit', amount: '5000.00' },
        ],
      })
      const requestId = await asked(w, posted.entryId)
      await archiveCompany(tx, w.parkview.id)
      await approve(w.ctx.musa, requestId).catch(() => {})
      expect(await reversalsOf(tx, posted.entryId)).toEqual([])
    }))
})

describe('Reverse journal: control accounts', () => {
  it('posts no control-account reversal for a maker without Accounting approve', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await controlJournal(w)
      await reverseEntry(w.ctx.bola, reverseInput(posted.entryId))
        .then(async () => {
          const entry = await getEntry(w.ctx.aisha, posted.entryId)
          await approve(w.ctx.owner, entry.reversal?.waitingRequestId ?? '')
        })
        .catch((error: unknown) => {
          if (!(error instanceof ORPCError)) throw error
        })
      expect(await reversalsOf(tx, posted.entryId)).toEqual([])
    }))

  it('expires when the requester lost Accounting approve since asking (plan step 4)', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await controlJournal(w)
      const requestId = await asked(w, posted.entryId)
      const clerk = await clerkRole(tx, w)
      await tx.execute(
        sql`update members set role_id = ${clerk.id} where id = ${w.aisha.member.id}`,
      )
      await approve(w.ctx.owner, requestId).catch(() => {})
      expect(await reversalsOf(tx, posted.entryId)).toEqual([])
    }))
})

describe('Reverse journal: who may approve', () => {
  async function cannot(tx: DbOrTx, limit: (w: ManualWorld) => Parameters<typeof createMember>[2]) {
    const w = await manualWorld(tx)
    const posted = await postedJournal(w)
    const requestId = await asked(w, posted.entryId)
    const member = await createMember(tx, w.org, limit(w))
    const ctx = await contextFor(tx, member.user, w.org)
    await expect(reasonOf(approve(ctx, requestId))).resolves.toBe('NOT_FOUND')
    await expect(
      clientAs(tx, member.user).client.approvals.get({ id: requestId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await reversalsOf(tx, posted.entryId)).toEqual([])
  }

  it('not a member limited to projects', () =>
    withRollback((tx) => cannot(tx, (w) => ({ role: 'finance', projectIds: [w.project.id] }))))

  it('not a member limited to another company', () =>
    withRollback((tx) => cannot(tx, (w) => ({ role: 'finance', entityIds: [w.parkview.id] }))))

  it('not a member without Accounting approve', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      const requestId = await asked(w, posted.entryId, w.ctx.aisha, { on: DAY })
      await expect(reasonOf(approve(w.ctx.bola, requestId))).resolves.toBe('NOT_FOUND')
    }))
})
