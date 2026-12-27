import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { StaleError } from '@/approvals/errors'
import { approvalPlugins } from '@/approvals/registry'
import { loadRules } from '@/approvals/rules'
import { approvalRequests, auditEvents } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization } from '@/test/factories'
import { approve, postedEntry, sentJournal } from '../manual/manual.test-world'
import { reopenPlugin } from './approvals'
import {
  auditsOf,
  closeWorld,
  DEC,
  JAN,
  lockAs,
  lockEvents,
  lockedThrough,
  reopenAs,
} from './close.test-world'
import { REOPEN_ACTION } from './status'

// `finance.period.reopen` (Finance slice 6 plan §5 "Reopen request", "The plug-in", §9 "Reopen";
// decision 0075): Owner by default, refused with no rule, a sole owner confirms their own; one
// reopen waits per company; execute lands only on the lock that was asked about; the lock comes
// back to the month-end before, or clears when the first month is reopened.

const plugin = approvalPlugins()[REOPEN_ACTION]
const T = { timeout: 60_000 }

const requestOf = async (tx: Parameters<typeof lockedThrough>[0], id: string) =>
  (await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)))[0]

/** A world with December and January locked by Aisha, so reopening has something to undo. */
async function lockedWorld(tx: Parameters<typeof closeWorld>[0]) {
  const w = await closeWorld(tx)
  await lockAs(w.ctx.aisha, w, DEC)
  await lockAs(w.ctx.aisha, w, JAN, { seenLockedThrough: DEC })
  return w
}

async function asked(
  tx: Parameters<typeof closeWorld>[0],
  w: Awaited<ReturnType<typeof lockedWorld>>,
  from: string,
) {
  await reopenAs(w.ctx.aisha, w, from, JAN)
  const [row] = await tx
    .select({ id: approvalRequests.id })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, w.org.id),
        eq(approvalRequests.actionKey, REOPEN_ACTION),
        eq(approvalRequests.status, 'pending'),
      ),
    )
  if (!row) throw new Error('no reopen request')
  return row.id
}

describe('finance.period.reopen', T, () => {
  it('has a default rule at sign-up: Owner, all companies', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const rules = await loadRules(tx, org.id, REOPEN_ACTION)
      expect(rules.map((r) => [r.entities, r.steps.map((s) => s.map((x) => x.name))])).toEqual([
        ['all', [['Owner']]],
      ])
    }))

  it('0103 gives every organization the default rule once, audited', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const sql0103 = readFileSync(
        resolve(import.meta.dirname, '../../../../drizzle/0103_month_locking_guards.sql'),
        'utf8',
      )
      const statement = sql0103
        .split('--> statement-breakpoint')
        .find((s) => s.includes('WITH defaults'))
      if (!statement) throw new Error('no default-rule statement in 0103')
      await tx.execute(sql.raw(statement))
      await tx.execute(sql.raw(statement))
      const rules = await loadRules(tx, org.id, REOPEN_ACTION)
      expect(rules.map((r) => r.steps.map((s) => s.map((x) => x.name)))).toEqual([[['Owner']]])
      const events = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'approval_rule.created'),
          ),
        )
      expect(events.filter((e) => JSON.stringify(e.metadata).includes('0103'))).toHaveLength(1)
    }))

  it('refuses with no rule, and saves nothing', () =>
    withRollback(async (tx) => {
      const w = await lockedWorld(tx)
      await tx.execute(sql`delete from approval_rules
        where organization_id = ${w.org.id} and action_key = ${REOPEN_ACTION}`)
      await expect(reopenAs(w.ctx.aisha, w, '2027-01-01', JAN)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'no_rule' },
      })
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: JAN })
      expect(await lockEvents(tx, w)).toHaveLength(2)
    }))

  it('waits for the owner, shows what changes, and the approval moves the lock back', () =>
    withRollback(async (tx) => {
      const w = await lockedWorld(tx)
      const out = await reopenAs(w.ctx.aisha, w, '2027-01-01', JAN)
      expect(out.notice).toMatch(/approval/i)
      expect(out.company).toMatchObject({
        lockedThrough: JAN,
        reopenWaiting: { from: '2027-01-01', by: 'Aisha Bello' },
        canReopen: false,
      })
      const [request] = await tx
        .select()
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, w.org.id),
            eq(approvalRequests.actionKey, REOPEN_ACTION),
          ),
        )
      if (!request) throw new Error('no request')
      expect(request).toMatchObject({
        status: 'pending',
        subjectType: 'books',
        subjectId: w.victoria.id,
      })
      const described = await plugin.describe(
        tx,
        w.ctx.owner,
        reopenPlugin.payload.parse(request.payload),
      )
      expect(described.summary).toMatchObject({
        title: 'Reopen January 2027 · Victoria Gardens Dev. Ltd',
        recordLink: `/finance/accounting/month-locking?entity=${w.victoria.id}`,
        amount: null,
        actionLabel: 'Reopen from January 2027',
      })
      expect(described.summary.changes.map((c) => [c.field, c.before, c.after])).toEqual([
        ['Locked through', '31 Jan 2027', '31 Dec 2026'],
        ['Months reopened', null, 'January 2027'],
        ['January 2027', null, expect.stringMatching(/^Locked \d+ \w+ \d{4} by Aisha Bello$/)],
        ['Reason', null, 'Missed bank charges'],
      ])
      await expect(approve(w.ctx.aisha, request.id)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
        message:
          'This is your own request, so someone else approves it. You can cancel it while it waits.',
      })
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: JAN })
      await approve(w.ctx.owner, request.id)
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
      const [event] = await lockEvents(tx, w)
      expect(event).toMatchObject({
        kind: 'reopened',
        spanFrom: '2027-01-01',
        spanTo: JAN,
        previousThrough: JAN,
        through: DEC,
        reason: 'Missed bank charges',
        approvalRequestId: request.id,
        noApprover: false,
        byUserId: w.aisha.user.id,
      })
      const [audit] = await auditsOf(tx, w, 'finance.period.reopened')
      expect(audit).toMatchObject({
        before: { lockedThrough: JAN },
        after: { lockedThrough: DEC },
        metadata: { span: 'January 2027' },
      })
      expect(await auditsOf(tx, w, 'finance.period.reopen_requested')).toHaveLength(1)
    }))

  it('reopens from an earlier month, and from the first month the lock clears', () =>
    withRollback(async (tx) => {
      const w = await lockedWorld(tx)
      const id = await asked(tx, w, '2026-12-01')
      await approve(w.ctx.owner, id)
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: null })
      expect((await lockEvents(tx, w))[0]).toMatchObject({
        kind: 'reopened',
        spanFrom: '2026-12-01',
        spanTo: JAN,
        through: null,
      })
      // Locked again, then reopened from January only: back to December.
      await lockAs(w.ctx.aisha, w, JAN)
      const again = await asked(tx, w, '2027-01-01')
      await approve(w.ctx.owner, again)
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
    }))

  it('refuses a month that is not locked, not a month start, or a lock that moved', () =>
    withRollback(async (tx) => {
      const w = await lockedWorld(tx)
      await expect(reopenAs(w.ctx.aisha, w, '2027-02-01', JAN)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'not_locked' },
        message: "February 2027 isn't locked.",
      })
      await expect(reopenAs(w.ctx.aisha, w, '2026-11-01', JAN)).rejects.toMatchObject({
        data: { reason: 'not_locked' },
      })
      await expect(reopenAs(w.ctx.aisha, w, '2027-01-15', JAN)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'not_month_start' },
      })
      await expect(reopenAs(w.ctx.aisha, w, '2027-01-01', DEC)).rejects.toMatchObject({
        data: { reason: 'lock_changed' },
      })
      expect(
        await tx
          .select()
          .from(approvalRequests)
          .where(
            and(
              eq(approvalRequests.organizationId, w.org.id),
              eq(approvalRequests.actionKey, REOPEN_ACTION),
            ),
          ),
      ).toEqual([])
    }))

  it('lets one reopen wait per company', () =>
    withRollback(async (tx) => {
      const w = await lockedWorld(tx)
      await asked(tx, w, '2027-01-01')
      await expect(reopenAs(w.ctx.musa, w, '2026-12-01', JAN)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'reopen_waiting' },
        message:
          'Reopening January 2027 is waiting for approval. Cancel the request to lock instead.',
      })
    }))

  it('expires when the lock changed after it was asked, and nothing moves', () =>
    withRollback(async (tx) => {
      const w = await lockedWorld(tx)
      const id = await asked(tx, w, '2027-01-01')
      const request = await requestOf(tx, id)
      // The lock moved under it (as a test only can: a lock waits on the reopen in the service).
      const { reopenBooksForTest } = await import('@/test/lock-books')
      await reopenBooksForTest(tx, w.org, w.victoria.id, DEC)
      await expect(
        tx.transaction((t) =>
          reopenPlugin.execute(t, w.ctx.owner, reopenPlugin.payload.parse(request?.payload), {
            approvedBy: [],
            approvalRequestId: id,
            noApprover: false,
          }),
        ),
      ).rejects.toBeInstanceOf(StaleError)
      await approve(w.ctx.owner, id).catch(() => null)
      expect((await requestOf(tx, id))?.status).toBe('expired')
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
    }))

  it('a sole owner’s own reopen runs at once, marked as nobody else could approve', () =>
    withRollback(async (tx) => {
      const w = await lockedWorld(tx)
      const out = await reopenAs(w.ctx.owner, w, '2027-01-01', JAN)
      expect(out.notice).toBe('January 2027 reopened for Victoria Gardens Dev. Ltd')
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
      expect((await lockEvents(tx, w))[0]).toMatchObject({ kind: 'reopened', noApprover: true })
      const [audit] = await auditsOf(tx, w, 'finance.period.reopened')
      expect(audit?.metadata).toMatchObject({ noApprover: true })
    }))

  it('with a second owner, the first owner’s reopen waits for the other', () =>
    withRollback(async (tx) => {
      const w = await lockedWorld(tx)
      const second = await createMember(tx, w.org, { role: 'owner', name: 'Ngozi Eze' })
      const id = await (async () => {
        await reopenAs(w.ctx.owner, w, '2027-01-01', JAN)
        const [row] = await tx
          .select({ id: approvalRequests.id })
          .from(approvalRequests)
          .where(
            and(
              eq(approvalRequests.organizationId, w.org.id),
              eq(approvalRequests.actionKey, REOPEN_ACTION),
            ),
          )
        return row?.id ?? ''
      })()
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: JAN })
      // Not even a sole owner's way out: another owner exists, so the maker can't approve it.
      await expect(approve(w.ctx.owner, id)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
        message:
          'This is your own request, so someone else approves it. You can cancel it while it waits.',
      })
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: JAN })
      await approve(await contextFor(tx, second.user, w.org), id)
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
    }))

  it('a journal sent before the lock and approved after expires; after a reopen it posts', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await lockAs(w.ctx.aisha, w, DEC)
      await approve(w.ctx.musa, requestId).catch(() => null)
      expect((await requestOf(tx, requestId))?.status).toBe('expired')
      expect(await postedEntry(tx, w.org.id, draft.id)).toHaveLength(0)
      await reopenAs(w.ctx.owner, w, '2026-12-01', DEC)
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: null })
      const again = await sentJournal(w, { description: 'Prepaid site insurance, again' })
      await approve(w.ctx.musa, again.requestId)
      expect(await postedEntry(tx, w.org.id, again.draft.id)).toHaveLength(1)
    }))
})
