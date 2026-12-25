import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { StaleError } from '@/approvals/errors'
import { approvalPlugins } from '@/approvals/registry'
import { loadRules } from '@/approvals/rules'
import type { DbOrTx } from '@/db/client'
import { auditEvents, openingBalanceLines, openingBalances } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createMember,
  createOrganization,
  ledgerReady,
  type TestOrg,
} from '@/test/factories'
import { type PostingWorld, postingWorld } from '../posting.test-world'
import { OPENINGS_ACTION, SENDER_EXCLUDED } from './approvals'
import { backdate } from './openings.test-world'

// `finance.opening_balances.post` (Finance slice 3 plan §5, §7, §9 "Approval"): its default
// rule (Owner, any amount) at sign-up and from 0093's backfill, what approvers see on a sent
// round, the sender kept out, and execute refusing a round whose figures no longer match what was
// sent (the real path end to end is books-start.test.ts).

const plugin = approvalPlugins()[OPENINGS_ACTION]
const START = addDays(TODAY, -20)

/** Victoria's round 1 as Tunde sends it: one typed line, worked out on one ₦10,000,000 sale. */
async function sentRound(w: PostingWorld) {
  const a = await w.offer('A-02', w.adaeze.id)
  const r = await w.record(w.tunde.user, a, '10000000.00')
  await backdate(w.tx, 'receipts', { column: 'id', id: r.receipt.id }, addDays(TODAY, -30))
  const [round] = await w.tx
    .insert(openingBalances)
    .values({
      organizationId: w.org.id,
      entityId: w.victoria.id,
      round: 1,
      createdByUserId: w.tunde.user.id,
    })
    .returning()
  if (!round) throw new Error('no round')
  await ledgerReady(w.tx, w.org)
  const [prepaid] = await w.tx
    .execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${w.org.id} and code = '1240'`)
    .then((r) => r.rows)
  await w.tx.insert(openingBalanceLines).values({
    organizationId: w.org.id,
    entityId: w.victoria.id,
    openingId: round.id,
    position: 1,
    accountId: prepaid?.id ?? '',
    debit: '10000000.00',
    credit: '0',
    currency: 'NGN',
    currencyAmount: '10000000.00',
  })
  await w.tx
    .update(openingBalances)
    .set({
      status: 'sent',
      sentAt: new Date(),
      sentByUserId: w.tunde.user.id,
      startOn: START,
      fingerprint: 'f'.repeat(64),
      totalDebits: '10000000.00',
    })
    .where(eq(openingBalances.id, round.id))
  return round
}

describe('finance.opening_balances.post', () => {
  it('has a default rule at sign-up: any amount, Owner, all companies', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const rules = await loadRules(tx, org.id, OPENINGS_ACTION)
      expect(
        rules.map((r) => [r.minAmount, r.entities, r.steps.map((s) => s.map((x) => x.name))]),
      ).toEqual([[null, 'all', [['Owner']]]])
    }))

  it('shows approvers the company, the start, the typed lines and each worked-out line', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const round = await sentRound(w)
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const described = await plugin.describe(tx, ctx, { openingId: round.id, version: 1 })
      expect(described.entityId).toBe(w.victoria.id)
      expect(described.summary.title).toBe(`Post opening balances for ${w.victoria.name}`)
      expect(described.summary.amount).toEqual({
        value: '10000000.00',
        currency: 'NGN',
        ngnValue: '10000000.00',
      })
      expect(described.summary.changes.map((c) => [c.field, c.after])).toEqual([
        ['Company', w.victoria.name],
        ['Start', expect.stringMatching(/^after \d{1,2} \w{3} \d{4}$/)],
        ['Typed lines', '1'],
        ['Buyer money held', '₦10,000,000.00 · worked out from 1 sale'],
        ['Balanced', 'Yes'],
      ])
      expect(described.summary.confirm).toEqual({
        title: `Start ${w.victoria.name}'s books?`,
        body: expect.stringMatching(
          /^Posts ₦10,000,000\.00 of opening balances dated \d{1,2} \w{3} \d{4}\. Everything after is posted automatically\. Adjust later with another approval\.$/,
        ),
        label: 'Approve ₦10,000,000.00',
      })
    }))

  it('says how far off a round is when its figures no longer balance', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const round = await sentRound(w)
      const [line] = await tx
        .select()
        .from(openingBalanceLines)
        .where(eq(openingBalanceLines.openingId, round.id))
      if (!line) throw new Error('no line')
      // Planted past the sent-round guard, as a forgotten path might leave it.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(openingBalanceLines)
        .set({ debit: '10000000.01', currencyAmount: '10000000.01' })
        .where(eq(openingBalanceLines.id, line.id))
      await tx.execute(sql`set local session_replication_role = origin`)
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const described = await plugin.describe(tx, ctx, { openingId: round.id, version: 1 })
      expect(described.summary.changes.at(-1)).toEqual({
        field: 'Balanced',
        before: null,
        after: 'No · ₦0.01 more in debits',
      })
    }))

  it('keeps the sender out, and a round outside the approver’s companies is not found', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const round = await sentRound(w)
      const owner = await contextFor(tx, w.org.owner, w.org)
      expect(await plugin.excluded?.(tx, owner, { openingId: round.id, version: 1 })).toEqual([
        { userId: w.tunde.user.id, reason: SENDER_EXCLUDED },
      ])
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const scoped = await contextFor(tx, parkviewOnly.user, w.org)
      await expect(
        plugin.describe(tx, scoped, { openingId: round.id, version: 1 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const other = await createOrganization(tx)
      const stranger = await contextFor(tx, other.owner, other)
      await expect(
        plugin.appliesTo(tx, stranger, { type: 'opening_balance', id: round.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses to execute a round whose figures no longer match what was sent, leaving it sent', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const round = await sentRound(w)
      const ctx = await contextFor(tx, w.org.owner, w.org)
      await expect(
        plugin.execute(tx, ctx, { openingId: round.id, version: 1 }, {} as never),
      ).rejects.toBeInstanceOf(StaleError)
      const [after] = await tx
        .select()
        .from(openingBalances)
        .where(eq(openingBalances.id, round.id))
      expect(after?.status).toBe('sent')
    }))
})

// 0093's last statement, the backfill, run on an organization from before slice 3.
const file = resolve(import.meta.dirname, '../../../../drizzle/0093_books_start_guards.sql')
const backfill = readFileSync(file, 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .find((s) => s.includes('WITH defaults'))

async function rulesOf(tx: DbOrTx, org: TestOrg) {
  return loadRules(tx, org.id, OPENINGS_ACTION)
}

describe('finance.opening_balances.post backfill (0093)', () => {
  it('writes one Owner rule with its audit, and skips an organization that has one', () =>
    withRollback(async (tx) => {
      if (!backfill) throw new Error('no backfill statement')
      const before = await createOrganization(tx)
      const seeded = await createOrganization(tx)
      await seedDefaultRules(tx, seeded.id, seeded.ownerMemberId)
      await tx.execute(sql.raw(backfill))
      await tx.execute(sql.raw(backfill))
      const rules = await rulesOf(tx, before)
      expect(rules).toHaveLength(1)
      expect(
        rules.map((r) => [r.minAmount, r.entities, r.steps.map((s) => s.map((x) => x.name))]),
      ).toEqual([[null, 'all', [['Owner']]]])
      expect(await rulesOf(tx, seeded)).toHaveLength(1)
      const audits = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, before.id),
            eq(auditEvents.action, 'approval_rule.created'),
          ),
        )
      expect(audits).toEqual([
        {
          metadata: {
            actionKey: OPENINGS_ACTION,
            version: 1,
            migration: '0093_books_start_guards',
          },
        },
      ])
    }))
})
