import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  JOURNAL_DRAFTER_EXCLUDED,
  JOURNAL_EDITOR_EXCLUDED,
  JOURNAL_SENDER_EXCLUDED,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { StaleError } from '@/approvals/errors'
import { approvalPlugins } from '@/approvals/registry'
import { loadRules } from '@/approvals/rules'
import { approvalRequests, auditEvents, journalDrafts, ledgerAccounts } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, ledgerReady } from '@/test/factories'
import { JOURNAL_ACTION } from './approvals'
import { saveDraft } from './draft'
import { approve, draftInput, manualWorld, sentJournal } from './manual.test-world'
import { sendDraft } from './send'

// `finance.journal.post` (Finance slice 5 plan §5 "The plug-in", §6, §9; decision 0074): its
// default rule (Finance or Owner, any amount) at sign-up and from 0100's backfill, what approvers
// see, the drafter and the sender kept out, and execute refusing a draft that moved on. The real
// path end to end is manual.test.ts.

const plugin = approvalPlugins()[JOURNAL_ACTION]

describe('finance.journal.post', () => {
  it('has a default rule at sign-up: any amount, Finance or Owner, all companies', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const rules = await loadRules(tx, org.id, JOURNAL_ACTION)
      expect(
        rules.map((r) => [
          r.minAmount,
          r.entities,
          r.steps.map((s) => s.map((x) => x.name).sort()),
        ]),
      ).toEqual([[null, 'all', [['Finance', 'Owner']]]])
    }))

  it('shows approvers the company, date, description, each line and the reason', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft } = await sentJournal(w)
      const described = await plugin.describe(tx, w.ctx.owner, {
        kind: 'post',
        draftId: draft.id,
        version: draft.version,
      })
      expect(described.entityId).toBe(w.victoria.id)
      expect(described.summary).toMatchObject({
        title: expect.stringContaining('Prepaid site insurance'),
        recordLabel: w.victoria.name,
        recordLink: `/finance/accounting/journals?entity=${w.victoria.id}&journal=${draft.id}`,
        amount: { value: '1250000.00', currency: 'NGN', ngnValue: '1250000.00' },
      })
      expect(described.summary.changes.map((c) => [c.field, c.after])).toEqual([
        ['Company', w.victoria.name],
        ['Date', '15 Dec 2026'],
        ['Description', 'Prepaid site insurance'],
        ['Dr 1240 Prepayments', '₦1,250,000.00 · Site insurance'],
        [expect.stringMatching(/^Cr 1100-\d+ /), '₦1,250,000.00'],
        ['Balanced', 'Yes'],
      ])
    }))

  it('keeps out whoever drafted it and whoever sent it', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await saveDraft(w.ctx.aisha, draftInput(w))
      const sent = await sendDraft(w.ctx.musa, {
        ...draftInput(w),
        id: draft.id,
        version: draft.version,
        note: 'Paid in advance',
      })
      const payload = { kind: 'post' as const, draftId: draft.id, version: sent.draft.version }
      expect(await plugin.excluded?.(tx, w.ctx.owner, payload)).toEqual([
        { userId: w.aisha.user.id, reason: JOURNAL_DRAFTER_EXCLUDED },
        { userId: w.musa.user.id, reason: JOURNAL_SENDER_EXCLUDED },
      ])
    }))

  it('keeps out anyone who saved the draft on the way, not only its drafter and sender', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await saveDraft(w.ctx.aisha, draftInput(w))
      // Musa changes it, then Aisha sends it: Musa neither drafted nor sent it, but wrote it.
      const changed = await saveDraft(w.ctx.musa, {
        ...draftInput(w),
        id: draft.id,
        version: draft.version,
      })
      const sent = await sendDraft(w.ctx.aisha, {
        ...draftInput(w),
        id: draft.id,
        version: changed.version,
        note: 'Paid in advance',
      })
      const requestId = sent.draft.waiting?.requestId ?? ''
      const [request] = await tx
        .select({ exclusions: approvalRequests.exclusions })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
      expect(request?.exclusions).toEqual([
        { userId: w.aisha.user.id, reason: JOURNAL_DRAFTER_EXCLUDED },
        { userId: w.musa.user.id, reason: JOURNAL_EDITOR_EXCLUDED },
      ])
      await expect(approve(w.ctx.musa, requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'not_eligible' },
      })
    }))

  it('finds no draft outside the approver’s companies or organization', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft } = await sentJournal(w)
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const scoped = await contextFor(tx, parkviewOnly.user, w.org)
      const payload = { kind: 'post' as const, draftId: draft.id, version: draft.version }
      await expect(plugin.describe(tx, scoped, payload)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const other = await createOrganization(tx)
      const stranger = await contextFor(tx, other.owner, other)
      await expect(
        plugin.appliesTo(tx, stranger, { type: 'journal_draft', id: draft.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses to execute at an old version or when the lines no longer add up, leaving it sent', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft } = await sentJournal(w)
      await expect(
        plugin.execute(
          tx,
          w.ctx.aisha,
          { kind: 'post', draftId: draft.id, version: draft.version - 1 },
          {} as never,
        ),
      ).rejects.toBeInstanceOf(StaleError)
      // Planted past the sent-draft guard, as a forgotten path might leave it.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update journal_draft_lines set debit = debit + 0.01,
        currency_amount = currency_amount + 0.01
        where draft_id = ${draft.id} and debit > 0`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        plugin.execute(
          tx,
          w.ctx.aisha,
          { kind: 'post', draftId: draft.id, version: draft.version },
          {} as never,
        ),
      ).rejects.toBeInstanceOf(StaleError)
      const [after] = await tx.select().from(journalDrafts).where(eq(journalDrafts.id, draft.id))
      expect(after?.status).toBe('sent')
    }))
})

// 0100's two backfills, run on an organization from before slice 5.
const file = resolve(import.meta.dirname, '../../../../drizzle/0100_manual_journals_guards.sql')
const statements = readFileSync(file, 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
const ruleBackfill = statements.find((s) => s.includes('WITH defaults'))
const dimensionBackfill = statements.find((s) => s.includes('WITH changed'))

describe('finance.journal.post backfill (0100)', () => {
  it('writes one Finance or Owner rule with its audit, and skips an organization that has one', () =>
    withRollback(async (tx) => {
      if (!ruleBackfill) throw new Error('no backfill statement')
      const before = await createOrganization(tx)
      const seeded = await createOrganization(tx)
      await seedDefaultRules(tx, seeded.id, seeded.ownerMemberId)
      await tx.execute(sql.raw(ruleBackfill))
      await tx.execute(sql.raw(ruleBackfill))
      const rules = await loadRules(tx, before.id, JOURNAL_ACTION)
      expect(rules.map((r) => r.steps.map((s) => s.map((x) => x.name).sort()))).toEqual([
        [['Finance', 'Owner']],
      ])
      expect(await loadRules(tx, seeded.id, JOURNAL_ACTION)).toHaveLength(1)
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
            actionKey: JOURNAL_ACTION,
            version: 1,
            migration: '0100_manual_journals_guards',
          },
        },
      ])
    }))

  it('makes intercompany accounts need the other company, audited once, by System', () =>
    withRollback(async (tx) => {
      if (!dimensionBackfill) throw new Error('no backfill statement')
      const org = await createOrganization(tx)
      await ledgerReady(tx, org)
      // A chart from template v1: the intercompany accounts without the requirement.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_accounts set required_dimensions = '{}'
        where organization_id = ${org.id} and code in ('1710', '2510')`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await tx.execute(sql.raw(dimensionBackfill))
      await tx.execute(sql.raw(dimensionBackfill))
      const accounts = await tx
        .select({ code: ledgerAccounts.code, required: ledgerAccounts.requiredDimensions })
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.organizationId, org.id),
            sql`${ledgerAccounts.code} in ('1710', '2510')`,
          ),
        )
        .orderBy(ledgerAccounts.code)
      expect(accounts).toEqual([
        { code: '1710', required: ['counterparty_entity'] },
        { code: '2510', required: ['counterparty_entity'] },
      ])
      const audits = await tx
        .select({
          actor: auditEvents.actorName,
          label: auditEvents.targetLabel,
          before: auditEvents.before,
          after: auditEvents.after,
        })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'finance.account.dimension_required'),
          ),
        )
        .orderBy(auditEvents.targetLabel)
      expect(audits).toHaveLength(2)
      expect(audits[0]).toMatchObject({
        actor: 'System',
        label: expect.stringMatching(/^1710 /),
        before: { requiredDimensions: [] },
        after: { requiredDimensions: ['counterparty_entity'] },
      })
    }))
})
