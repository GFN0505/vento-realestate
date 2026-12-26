import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ORPCError } from '@orpc/server'
import { journalControlLostMessage } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { cancelRequest, expireDue } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import {
  approvalRequests,
  auditEvents,
  journalDrafts,
  ledgerAccounts,
  memberEntityLimits,
  memberProjectLimits,
} from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createCustomRole,
  createMember,
  createOrganization,
  createProject,
  createUser,
  ledgerReady,
  setOverride,
  startBooks,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { bankAccount, cr, DAY, dr, refused, START, writeEntry } from '../ledger.test-world'
import { discardDraft, saveDraft } from './draft'
import {
  approve,
  draftInput,
  type ManualWorld,
  manualWorld,
  postedEntry,
  prepaidLines,
  reject,
  sendInput,
  sentJournal,
} from './manual.test-world'
import { getDraft } from './read'
import { sendDraft } from './send'

// The gaps against Finance slice 5 plan §9: every line refusal, what a saved change audits,
// numbering with no gaps, every way a request ends, each re-check at execute, who may approve,
// IDs borrowed from another organization, money edges and the database's own refusals.

type Line = Record<string, unknown>

const refusal = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (error) {
    if (error instanceof ORPCError) {
      const data = (error.data ?? {}) as { reason?: string; position?: number; field?: string }
      return {
        code: error.code,
        message: error.message,
        reason: data.reason,
        position: data.position,
        field: data.field,
      }
    }
    throw error
  }
  throw new Error('expected a refusal')
}

/** A two-line journal: `first` against a credit to Wema for the same amount. */
const against = (w: ManualWorld, first: Line, amount = '5000.00') => [
  { side: 'debit', amount, ...first },
  { accountId: w.wemaAccount, side: 'credit', amount },
]

const save = (w: ManualWorld, lines: Line[], more: Line = {}) =>
  saveDraft(w.ctx.aisha, draftInput(w, { lines, ...more }))

async function gbpAccount(tx: DbOrTx, w: ManualWorld) {
  const gbp = await bankAccount(tx, w.org, w.victoria.id, {
    currency: 'GBP',
    number: '0223456789',
  })
  await ledgerReady(tx, w.org)
  const [row] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.collectionAccountId, gbp))
  if (!row) throw new Error('no GBP ledger account')
  return row.id
}

const requestStatus = async (tx: DbOrTx, id: string) => {
  const [row] = await tx
    .select({ status: approvalRequests.status })
    .from(approvalRequests)
    .where(eq(approvalRequests.id, id))
  return row?.status
}

const archiveAccount = (tx: DbOrTx, w: ManualWorld, id: string) =>
  tx.execute(sql`update ledger_accounts set archived_at = now(),
    archived_by_user_id = ${w.org.owner.id} where id = ${id}`)

describe('manual journals: line refusals at save', () => {
  it('refuses an archived account on its line', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await archiveAccount(tx, w, w.prepaid)
      await expect(refusal(save(w, prepaidLines(w)))).resolves.toMatchObject({
        position: 1,
        field: 'account',
      })
    }))

  it('refuses buyer money held even from someone with approve', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const held = await w.accountId('2200')
      await expect(
        refusal(save(w, against(w, { accountId: held }), { reason: 'Fixing a buyer' })),
      ).resolves.toMatchObject({ reason: 'account_dimension', position: 1, field: 'account' })
    }))

  it('refuses a project of another company', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const theirs = await createProject(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Phase 1',
      })
      await expect(
        refusal(save(w, against(w, { accountId: w.prepaid, projectId: theirs.id }))),
      ).resolves.toMatchObject({ reason: 'project_other_company', position: 1, field: 'project' })
    }))

  it('refuses the company itself as the other company', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const dueFrom = await w.accountId('1710')
      await expect(
        refusal(save(w, against(w, { accountId: dueFrom, counterpartyEntityId: w.victoria.id }))),
      ).resolves.toMatchObject({
        reason: 'counterparty_invalid',
        position: 1,
        field: 'counterparty',
      })
    }))

  it('asks for a rate on a foreign line', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const gbp = await gbpAccount(tx, w)
      const lines = [
        { accountId: w.prepaid, side: 'debit', amount: '100.00' },
        { accountId: gbp, side: 'credit', amount: '100.00' },
      ]
      await expect(refusal(save(w, lines))).resolves.toMatchObject({
        reason: 'fx_needed',
        position: 2,
        field: 'rate',
      })
    }))

  it('rounds half a kobo up and refuses a foreign amount worth less than half a kobo', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const gbp = await gbpAccount(tx, w)
      const lines = (rate: string) => [
        { accountId: w.prepaid, side: 'debit', amount: '0.01' },
        {
          accountId: gbp,
          side: 'credit',
          amount: '0.01',
          fx: { rate, source: 'cbn_official', date: DAY },
        },
      ]
      const draft = await save(w, lines('0.5'))
      expect(draft.lines[1]?.ngn).toBe('0.01')
      await expect(refusal(save(w, lines('0.000001')))).resolves.toMatchObject({
        reason: 'amount_zero',
        position: 2,
      })
    }))

  it('refuses a rate left later than a journal date moved earlier', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const gbp = await gbpAccount(tx, w)
      const fx = { rate: '2000', source: 'cbn_official', date: DAY }
      const lines = [
        { accountId: w.prepaid, side: 'debit', amount: '2000.00' },
        { accountId: gbp, side: 'credit', amount: '1.00', fx },
      ]
      const draft = await save(w, lines)
      await expect(
        refusal(save(w, lines, { id: draft.id, version: draft.version, entryOn: '2026-12-14' })),
      ).resolves.toMatchObject({ reason: 'fx_after_date', position: 2 })
    }))

  it('refuses totals too large to store in words, not with a database error', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const max = '999999999999.99'
      const lines = [
        { accountId: w.prepaid, side: 'debit', amount: max },
        { accountId: w.prepaid, side: 'debit', amount: max },
        { accountId: w.wemaAccount, side: 'credit', amount: max },
        { accountId: w.wemaAccount, side: 'credit', amount: max },
      ]
      await expect(save(w, lines)).rejects.toBeInstanceOf(ORPCError)
    }))

  it('refuses a foreign amount whose naira is too large to store, not with a database error', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const gbp = await gbpAccount(tx, w)
      const lines = [
        { accountId: w.prepaid, side: 'debit', amount: '1.00' },
        {
          accountId: gbp,
          side: 'credit',
          amount: '999999999999.00',
          fx: { rate: '2000', source: 'cbn_official', date: DAY },
        },
      ]
      await expect(save(w, lines)).rejects.toBeInstanceOf(ORPCError)
    }))
})

describe('manual journals: save and send', () => {
  it('replaces the lines on change and audits counts, totals and accounts before and after', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await save(w, prepaidLines(w))
      const changed = await save(w, prepaidLines(w, '900000.00'), {
        id: draft.id,
        version: draft.version,
      })
      expect(changed.version).toBe(draft.version + 1)
      expect(changed.lines.map((l) => l.ngn)).toEqual(['900000.00', '900000.00'])
      const [event] = await tx
        .select({ before: auditEvents.before, after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.journal.draft_saved'),
          ),
        )
      expect(event?.before).toMatchObject({ lineCount: 2, totalDebits: '1250000.00' })
      expect(event?.after).toMatchObject({
        lineCount: 2,
        totalDebits: '900000.00',
        accounts: ['1240', expect.stringMatching(/^1100-/)],
      })
      expect(JSON.stringify(event)).not.toContain('Site insurance')
    }))

  it('discards again without complaint and audits it once', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await save(w, prepaidLines(w))
      const input = { id: draft.id, version: draft.version }
      await discardDraft(w.ctx.aisha, input)
      await expect(discardDraft(w.ctx.aisha, input)).resolves.toMatchObject({
        status: 'discarded',
      })
      const events = await tx
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.journal.discarded'),
          ),
        )
      expect(events).toHaveLength(1)
    }))

  it('says by how much an unbalanced journal is out', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const [first, second] = prepaidLines(w)
      const lines = [first, { ...second, amount: '1200000.00' }]
      await expect(refusal(sendDraft(w.ctx.aisha, sendInput(w, { lines })))).resolves.toMatchObject(
        {
          reason: 'not_balanced',
          message: 'Debits and credits differ by ₦50,000.00.',
        },
      )
    }))

  it('leaves a saved draft at its version when there is no approval rule', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await save(w, prepaidLines(w))
      await tx.execute(sql`delete from approval_rules
        where organization_id = ${w.org.id} and action_key = 'finance.journal.post'`)
      const input = {
        ...sendInput(w, { lines: prepaidLines(w, '1.00') }),
        id: draft.id,
        version: draft.version,
      }
      await expect(refusal(sendDraft(w.ctx.aisha, input))).resolves.toMatchObject({
        reason: 'no_rule',
      })
      const after = await getDraft(w.ctx.aisha, draft.id)
      expect(after).toMatchObject({
        status: 'draft',
        version: draft.version,
        totals: { debits: '1250000.00' },
      })
    }))

  it('never sends lines other than the ones in the send when its client key already has a draft', () =>
    withRollback(async (tx) => {
      // The Save landed but its answer was lost: the sheet has no id, only its client key.
      const w = await manualWorld(tx)
      const clientKey = randomUUID()
      await save(w, prepaidLines(w), { clientKey })
      const typed = sendInput(w, { clientKey, lines: prepaidLines(w, '900000.00') })
      const outcome = await sendDraft(w.ctx.aisha, typed).then(
        (s) => s.draft.totals.debits,
        () => 'refused',
      )
      expect(['900000.00', 'refused']).toContain(outcome)
    }))
})

describe('manual journals: numbering and how a request ends', () => {
  it('leaves no gap in JE numbers across a rejected, an expired and a stale request', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const one = await sentJournal(w)
      await approve(w.ctx.owner, one.requestId)

      const rejected = await sentJournal(w)
      await reject(w.ctx.owner, rejected.requestId, 'Wrong account')
      const expired = await sentJournal(w)
      await expireDue(tx, new Date(Date.now() + 8 * 86_400_000), w.org.id)
      expect(await requestStatus(tx, expired.requestId)).toBe('expired')
      const stale = await sentJournal(w)
      await tx.execute(sql`update books_settings set locked_through = '2026-12-31'
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await refusal(approve(w.ctx.owner, stale.requestId))
      await tx.execute(sql`update books_settings set locked_through = null
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)

      const two = await sentJournal(w)
      await approve(w.ctx.owner, two.requestId)
      const [first] = await postedEntry(tx, w.org.id, one.draft.id)
      const [second] = await postedEntry(tx, w.org.id, two.draft.id)
      expect(second?.number).toBe((first?.number ?? 0) + 1)
    }))

  it('numbers each company on its own', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      const access = await tx
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.collectionAccountId, w.access))
      const victoria = await sentJournal(w)
      await approve(w.ctx.owner, victoria.requestId)
      const lines = [
        { accountId: w.prepaid, side: 'debit', amount: '10.00' },
        { accountId: access[0]?.id, side: 'credit', amount: '10.00' },
      ]
      const parkview = await sentJournal(w, { entityId: w.parkview.id, lines })
      await approve(w.ctx.owner, parkview.requestId)
      const [a] = await postedEntry(tx, w.org.id, victoria.draft.id)
      const [b] = await postedEntry(tx, w.org.id, parkview.draft.id)
      expect(b?.number).toBe(a?.number)
    }))

  it('posts as the sender, with the bank named on the bank line', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await approve(w.ctx.owner, requestId)
      const rows = await tx.execute<{ by: string; bank: string | null }>(sql`
        select e.posted_by_user_id as by, l.collection_account_id as bank
        from journal_entries e join journal_lines l on l.entry_id = e.id
        where e.source_id = ${draft.id} order by l.position`)
      expect(rows.rows).toEqual([
        { by: w.aisha.user.id, bank: null },
        { by: w.aisha.user.id, bank: w.wema },
      ])
    }))

  it('comes back as a draft when its sender cancels it, and can be sent again', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await cancelRequest(w.ctx.aisha, requestId)
      const back = await getDraft(w.ctx.aisha, draft.id)
      expect(back).toMatchObject({
        status: 'draft',
        cameBack: { kind: 'cancelled', by: 'Aisha Bello' },
      })
      const again = await sendDraft(w.ctx.aisha, {
        ...sendInput(w),
        id: back.id,
        version: back.version,
      })
      expect(again.draft.status).toBe('sent')
    }))

  it('comes back as a draft when its request times out', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft } = await sentJournal(w)
      await expireDue(tx, new Date(Date.now() + 8 * 86_400_000), w.org.id)
      const back = await getDraft(w.ctx.aisha, draft.id)
      expect(back).toMatchObject({ status: 'draft', cameBack: { kind: 'expired' } })
    }))
})

describe('manual journals: execute re-checks what changed', () => {
  /** Sends, changes the world, approves: the request expires and the draft is back. */
  async function staleAfter(
    tx: DbOrTx,
    change: (w: ManualWorld) => Promise<unknown>,
    more: (w: ManualWorld) => Promise<Line> = async () => ({}),
  ) {
    const w = await manualWorld(tx)
    const { draft, requestId } = await sentJournal(w, await more(w))
    await change(w)
    await expect(refusal(approve(w.ctx.owner, requestId))).resolves.toMatchObject({
      code: 'CONFLICT',
    })
    expect(await requestStatus(tx, requestId)).toBe('expired')
    expect(await postedEntry(tx, w.org.id, draft.id)).toHaveLength(0)
    const [row] = await tx.select().from(journalDrafts).where(eq(journalDrafts.id, draft.id))
    expect(row?.status).toBe('draft')
    return (await getDraft(w.ctx.owner, draft.id)).cameBack
  }

  const onPayables = async (w: ManualWorld) => ({
    lines: against(w, { accountId: await w.accountId('2100') }),
    reason: 'Correcting a supplier balance',
  })

  it('month locked: says so in the lock words', () =>
    withRollback(async (tx) => {
      const back = await staleAfter(tx, (w) =>
        tx.execute(sql`update books_settings set locked_through = '2026-12-31'
          where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`),
      )
      expect(back?.note).toContain('locked through 31 Dec 2026')
    }))

  it('account archived', () =>
    withRollback(async (tx) => {
      const back = await staleAfter(tx, (w) => archiveAccount(tx, w, w.prepaid))
      expect(back?.note).toContain('1240 Prepayments')
    }))

  it('maker lost Accounting approve on a control journal', () =>
    withRollback(async (tx) => {
      const back = await staleAfter(
        tx,
        async (w) => {
          const clerk = await createCustomRole(tx, w.org, {
            name: 'Drafts only',
            permissions: { accounting: ['view', 'create'] },
          })
          await tx.execute(
            sql`update members set role_id = ${clerk.id} where id = ${w.aisha.member.id}`,
          )
        },
        onPayables,
      )
      expect(back?.note).toBe(journalControlLostMessage('Trade payables'))
    }))

  it('maker limited to another company', () =>
    withRollback(async (tx) => {
      await staleAfter(tx, (w) =>
        tx.insert(memberEntityLimits).values({
          organizationId: w.org.id,
          memberId: w.aisha.member.id,
          entityId: w.parkview.id,
        }),
      )
    }))

  it('maker limited to projects', () =>
    withRollback(async (tx) => {
      await staleAfter(tx, (w) =>
        tx.insert(memberProjectLimits).values({
          organizationId: w.org.id,
          memberId: w.aisha.member.id,
          projectId: w.project.id,
        }),
      )
    }))

  it('company archived', () =>
    withRollback(async (tx) => {
      await staleAfter(tx, (w) =>
        tx.execute(sql`update entities set status = 'archived', archived_at = now()
          where id = ${w.victoria.id}`),
      )
    }))

  it('other company on a line archived', () =>
    withRollback(async (tx) => {
      await staleAfter(
        tx,
        (w) =>
          tx.execute(sql`update entities set status = 'archived', archived_at = now()
            where id = ${w.parkview.id}`),
        async (w) => ({
          lines: against(w, {
            accountId: await w.accountId('1710'),
            counterpartyEntityId: w.parkview.id,
          }),
        }),
      )
    }))
})

describe('manual journals: who may approve', () => {
  async function approverRefused(
    tx: DbOrTx,
    limit: (w: ManualWorld) => Parameters<typeof createMember>[2],
  ) {
    const w = await manualWorld(tx)
    const { draft, requestId } = await sentJournal(w)
    const member = await createMember(tx, w.org, limit(w))
    const ctx = await contextFor(tx, member.user, w.org)
    await expect(refusal(approve(ctx, requestId))).resolves.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      clientAs(tx, member.user).client.approvals.get({ id: requestId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await postedEntry(tx, w.org.id, draft.id)).toHaveLength(0)
  }

  it('not someone limited to another company', () =>
    withRollback(async (tx) => {
      await approverRefused(tx, (w) => ({ role: 'finance', entityIds: [w.parkview.id] }))
    }))

  /** Halima: Finance, limited to a Victoria Gardens project, so no Accounting at all (0060). */
  async function projectLimited(tx: DbOrTx) {
    const w = await manualWorld(tx)
    const sent = await sentJournal(w)
    const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
    return { w, ...sent, halima, ctx: await contextFor(tx, halima.user, w.org) }
  }

  it('not a member limited to projects, who has no Accounting (0060)', () =>
    withRollback(async (tx) => {
      const { w, draft, requestId, ctx } = await projectLimited(tx)
      await approve(ctx, requestId).catch(() => {})
      expect(await postedEntry(tx, w.org.id, draft.id)).toHaveLength(0)
    }))

  it("does not show a project-limited member the company journal's lines (0060)", () =>
    withRollback(async (tx) => {
      const { requestId, halima } = await projectLimited(tx)
      await expect(
        clientAs(tx, halima.user).client.approvals.get({ id: requestId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('not a member without Accounting approve', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { requestId } = await sentJournal(w)
      await expect(refusal(approve(w.ctx.bola, requestId))).resolves.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('manual journals: borrowed IDs and guarded procedures', () => {
  async function stranger(tx: DbOrTx) {
    const org = await createOrganization(tx, { name: 'Lekki Partners Ltd' })
    return { org, client: clientAs(tx, org.owner).client }
  }

  it("refuses another organization's account, project and company in my own journal", () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const mine = await manualWorld(tx)
      const borrowed = (first: Line) =>
        saveDraft(mine.ctx.aisha, draftInput(mine, { lines: against(mine, first) }))
      await expect(refusal(borrowed({ accountId: w.prepaid }))).resolves.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        refusal(borrowed({ accountId: mine.prepaid, projectId: w.project.id })),
      ).resolves.toMatchObject({ reason: 'project_other_company' })
      await expect(
        refusal(borrowed({ accountId: mine.prepaid, counterpartyEntityId: w.parkview.id })),
      ).resolves.toMatchObject({ reason: 'counterparty_invalid' })
      const made = await tx
        .select()
        .from(journalDrafts)
        .where(eq(journalDrafts.organizationId, mine.org.id))
      expect(made).toEqual([])
    }))

  it("hides another organization's waiting journal from the inbox procedures", () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      const { client } = await stranger(tx)
      await expect(client.approvals.get({ id: requestId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        client.approvals.preview({
          actionKey: 'finance.journal.post',
          subject: { type: 'journal_draft', id: draft.id },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it("answers not found to reverse and Between companies with another organization's IDs", () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await approve(w.ctx.owner, requestId)
      const [entry] = await postedEntry(tx, w.org.id, draft.id)
      const { client } = await stranger(tx)
      await expect(
        client.accounting.journals.reverse({
          entryId: entry?.id ?? '',
          on: DAY,
          reason: 'Posted twice',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        client.accounting.betweenCompanies.get({ asAt: DAY, entityId: w.victoria.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('hides Between companies before any permission when intercompany is off', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const get = () =>
        clientAs(tx, viewer.user).client.accounting.betweenCompanies.get({ asAt: DAY })
      await expect(get()).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await setOverride(tx, w.org, {
        kind: 'release',
        key: 'finance.intercompany',
        enabled: false,
      })
      await expect(get()).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('asks a finance member without two-step to set it up before drafting or reversing', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const user = await createUser(tx, {
        email: `no-two-step-${randomUUID()}@example.com`,
        twoFactorEnabled: false,
      })
      await createMember(tx, w.org, { role: 'finance', user })
      const journals = clientAs(tx, user).client.accounting.journals
      await expect(journals.drafts.save(draftInput(w))).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(
        journals.reverse({ entryId: randomUUID(), on: DAY, reason: 'Posted twice' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))
})

describe('manual journals: the database on its own', () => {
  const constraintOf = (error: unknown) =>
    (error as { cause?: { constraint?: string } } | undefined)?.cause?.constraint

  it.each(['manual_journal', 'opening_balance'] as const)(
    'refuses a due-from line with no other company from a %s entry',
    (sourceType) =>
      withRollback(async (tx) => {
        const w = await manualWorld(tx)
        const dueFrom = await w.accountId('1710')
        const error = await refused(tx, (inner) =>
          writeEntry(inner, w.org, {
            entityId: w.victoria.id,
            sourceType,
            entryDate: sourceType === 'opening_balance' ? START : DAY,
            lines: [
              dr(dueFrom, '100.00'),
              cr(w.wemaAccount, '100.00', { collectionAccountId: w.wema }),
            ],
          }),
        )
        expect(constraintOf(error)).toBe('journal_lines_valid')
      }),
  )

  it('refuses a manual line on buyer money held that names no sale', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const held = await w.accountId('2200')
      const error = await refused(tx, (inner) =>
        writeEntry(inner, w.org, {
          entityId: w.victoria.id,
          lines: [dr(held, '100.00'), cr(w.wemaAccount, '100.00', { collectionAccountId: w.wema })],
        }),
      )
      expect(constraintOf(error)).toBe('journal_lines_valid')
    }))

  it('refuses a draft inserted into a locked month', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await tx.execute(sql`update books_settings set locked_through = '2026-12-31'
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      const error = await refused(tx, (inner) =>
        inner.insert(journalDrafts).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          clientKey: randomUUID(),
          entryOn: DAY,
          description: 'Late',
          createdByUserId: w.aisha.user.id,
        }),
      )
      expect(constraintOf(error)).toBe('ledger_source_open')
    }))

  it("refuses a draft line naming another organization's company or account", () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const other = await manualWorld(tx)
      const draft = await save(w, prepaidLines(w))
      const insert = (more: ReturnType<typeof sql>, account: string) =>
        refused(tx, (inner) =>
          inner.execute(sql`insert into journal_draft_lines (organization_id, entity_id,
            draft_id, position, account_id, debit, credit, currency, currency_amount,
            counterparty_entity_id)
          values (${w.org.id}, ${w.victoria.id}, ${draft.id}, 3, ${account}, 1, 0, 'NGN', 1,
            ${more})`),
        )
      expect(await insert(sql`null`, w.prepaid)).toBeUndefined()
      await tx.execute(sql`delete from journal_draft_lines where draft_id = ${draft.id}
        and position = 3`)
      expect(await insert(sql`${other.parkview.id}`, w.prepaid)).toBeDefined()
      expect(await insert(sql`null`, other.prepaid)).toBeDefined()
    }))

  it('bumps the version of each account the 0100 backfill changes, once', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const file = resolve(
        import.meta.dirname,
        '../../../../drizzle/0100_manual_journals_guards.sql',
      )
      const backfill = readFileSync(file, 'utf8')
        .split('--> statement-breakpoint')
        .find((s) => s.includes('WITH changed'))
      if (!backfill) throw new Error('no backfill statement')
      const versions = async () => {
        const rows = await tx.execute<{ version: number }>(sql`select version
          from ledger_accounts where organization_id = ${w.org.id} and code in ('1710', '2510')
          order by code`)
        return rows.rows.map((r) => r.version)
      }
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_accounts set required_dimensions = '{}'
        where organization_id = ${w.org.id} and code in ('1710', '2510')`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const before = await versions()
      await tx.execute(sql.raw(backfill))
      await tx.execute(sql.raw(backfill))
      expect(await versions()).toEqual(before.map((v) => v + 1))
    }))
})
