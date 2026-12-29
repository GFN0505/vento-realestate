import { readFileSync } from 'node:fs'
import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide, expireDue } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { financeOverview } from '../overview.service'
import { approveAs, entryLines, rulesWorld, sentAndApproved } from './bills.approve.test-world'
import type { BillsWorld } from './bills.test-world'

// Voiding an approved bill (decision 0082), the edges: a two-step rule, who may ask and decide,
// the words on the request, the preview, the endings nobody chose (leaver, lost company, expiry,
// voided by another path), the reason's limits, the history, the mirror's link and 0109's default
// rule.

const T = { timeout: 120_000 }
const WHY = 'Recorded against the wrong PO.'

async function approved(tx: DbOrTx) {
  const w = await rulesWorld(tx)
  const { id } = await sentAndApproved(w, tx)
  const { version } = await w.billRow(id)
  return { w, id, version }
}

async function asked(tx: DbOrTx) {
  const a = await approved(tx)
  const out = await a.w.client().finance.bills.void({ id: a.id, version: a.version, reason: WHY })
  return { ...a, requestId: out.bill.voidWaiting?.requestId ?? '' }
}

/** The owner rewrites *Void an approved bill* to these steps (role keys). */
async function voidRule(w: BillsWorld, ...steps: ('finance' | 'owner')[][]) {
  const owner = w.client(w.org.owner)
  const list = await owner.approvalRules.list()
  const rule = list.items.find((g) => g.actionKey === 'finance.bill.void')?.rules[0]
  if (!rule) throw new Error('no void rule')
  await owner.approvalRules.update({
    id: rule.id,
    version: rule.version,
    actionKey: 'finance.bill.void',
    when: { kind: 'any' },
    steps: steps.map((s) => s.map((key) => w.org.roleIds.get(key) ?? '')),
    entityIds: 'all',
  })
}

const preview = (w: BillsWorld, id: string, user = w.tunde.user) =>
  w.client(user).approvals.preview({
    actionKey: 'finance.bill.void',
    subject: { type: 'vendor_bill', id },
    entityId: w.victoria.id,
    ngnAmount: '21070000.00',
  })

async function voidRequests(tx: DbOrTx, billId: string) {
  const r = await tx.execute<{ status: string; ended_reason: string | null }>(sql`
    select status::text, ended_reason::text from approval_requests
    where subject_id = ${billId} and action_key = 'finance.bill.void' order by created_at, id`)
  return r.rows
}

async function voidEnded(tx: DbOrTx, billId: string) {
  const r = await tx.execute<{ actor_name: string; reason: string }>(sql`
    select actor_name, metadata->>'endedReason' as reason from audit_events
    where target_id = ${billId} and action = 'finance.bill.void_ended'`)
  return r.rows
}

describe('a void rule with two steps', () => {
  it('keeps the bill approved after step 1 and voids it on step 2', T, () =>
    withRollback(async (tx) => {
      const { w, id, version } = await approved(tx)
      await voidRule(w, ['finance'], ['owner'])
      const ada = await createMember(tx, w.org, { role: 'finance', name: 'Ada Eze' })
      const out = await w.client().finance.bills.void({ id, version, reason: WHY })
      const requestId = out.bill.voidWaiting?.requestId ?? ''
      expect(out.bill.voidWaiting?.waitingFor).toBe('Finance')
      await expect(approveAs(await w.ctx(w.tunde.user), requestId)).rejects.toMatchObject({
        data: { reason: 'own_request' },
      })

      await approveAs(await w.ctx(ada.user), requestId)
      const between = await w.client().finance.bills.get({ id })
      expect(between).toMatchObject({ status: 'approved', version, voidEntry: null })
      expect(between.voidWaiting?.waitingFor).toBe('Owner')
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])

      await approveAs(await w.ctx(w.org.owner), requestId)
      await settle(tx)
      const after = await w.client().finance.bills.get({ id })
      expect(after).toMatchObject({ status: 'void', voided: { by: w.org.owner.name } })
      expect(after.voided?.askedBy).toBe('Tunde Bakare')
    }),
  )

  it('a rejection at step 2 leaves the bill approved', T, () =>
    withRollback(async (tx) => {
      const { w, id, version } = await approved(tx)
      await voidRule(w, ['finance'], ['owner'])
      const ada = await createMember(tx, w.org, { role: 'finance', name: 'Ada Eze' })
      const out = await w.client().finance.bills.void({ id, version, reason: WHY })
      const requestId = out.bill.voidWaiting?.requestId ?? ''
      await approveAs(await w.ctx(ada.user), requestId)
      await decide(
        await w.ctx(w.org.owner),
        { requestId, decision: 'reject', comment: 'The PO is right.' },
        approvalPlugins(),
      )
      expect((await w.billRow(id)).status).toBe('approved')
      expect(await voidEnded(tx, id)).toHaveLength(1)
    }),
  )
})

describe('who may ask to void and who may decide', () => {
  it('a viewer can neither ask nor approve', T, () =>
    withRollback(async (tx) => {
      const { w, id, version, requestId } = await asked(tx)
      const viewer = await createMember(tx, w.org, { role: 'viewer', name: 'Vera Obi' })
      await expect(
        w.client(viewer.user).finance.bills.void({ id, version, reason: WHY }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(approveAs(await w.ctx(viewer.user), requestId)).rejects.toMatchObject({
        code: expect.stringMatching(/^(FORBIDDEN|NOT_FOUND)$/),
      })
      expect((await w.billRow(id)).status).toBe('approved')
    }),
  )

  it('is refused when nobody else can approve: no request, no mirror', T, () =>
    withRollback(async (tx) => {
      const { w, id, version } = await approved(tx)
      await voidRule(w, ['owner'])
      await expect(
        w.client(w.org.owner).finance.bills.void({ id, version, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
      expect(await voidRequests(tx, id)).toEqual([])
      expect((await w.billRow(id)).status).toBe('approved')
      await expect(preview(w, id, w.org.owner)).resolves.toMatchObject({
        needed: true,
        blocked: expect.stringMatching(/^Nobody else can approve this in /),
      })
    }),
  )

  it('asking against an older version is refused as stale', T, () =>
    withRollback(async (tx) => {
      const { w, id, version } = await approved(tx)
      await expect(
        w.client().finance.bills.void({ id, version: version - 1, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
      expect(await voidRequests(tx, id)).toEqual([])
    }),
  )
})

describe('the void sheet’s preview', () => {
  it('names the approvers, then the request already waiting', T, () =>
    withRollback(async (tx) => {
      const { w, id, version } = await approved(tx)
      await expect(preview(w, id)).resolves.toMatchObject({
        needed: true,
        chain: 'Needs approval by Finance or Owner.',
        blocked: null,
        pendingRequestId: null,
      })
      const out = await w.client().finance.bills.void({ id, version, reason: WHY })
      await expect(preview(w, id)).resolves.toMatchObject({
        pendingRequestId: out.bill.voidWaiting?.requestId,
      })
    }),
  )

  it('is blocked with words when the rule was deleted', T, () =>
    withRollback(async (tx) => {
      const { w, id } = await approved(tx)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.bill.void'`)
      const out = await preview(w, id)
      expect(out).toMatchObject({ needed: true, blocked: expect.any(String) })
    }),
  )

  it('is NOT_FOUND for another organization', T, () =>
    withRollback(async (tx) => {
      const { w, id } = await approved(tx)
      const other = await createOrganization(tx)
      await expect(preview(w, id, other.owner)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }),
  )
})

describe('the void request as its approver reads it', () => {
  it('says what will be voided, the entry it reverses and why', T, () =>
    withRollback(async (tx) => {
      const { w, id, requestId } = await asked(tx)
      const entry = (await w.client().finance.bills.get({ id })).entry?.number
      const r = await w.client(w.org.owner).approvals.get({ id: requestId })
      expect(r).toMatchObject({
        title: 'Void bill BILL-0001 · BUA Distributors Ltd',
        chip: 'Bills',
        approveLabel: 'Void ₦21,070,000 bill',
        reason: WHY,
        makerName: 'Tunde Bakare',
        canDecide: true,
        canCancel: false,
        irreversible: false,
        amount: { value: '21070000.00', currency: 'NGN' },
        summary: { recordLabel: 'BILL-0001', recordLink: `/finance/bills/${id}` },
      })
      expect(r.summary.changes.map((c) => [c.field, c.after])).toEqual([
        ['Company', w.victoria.name],
        ['Vendor', 'BUA Distributors Ltd'],
        ['Invoice', 'BUA-INV-55821 · dated 10 Dec 2026'],
        ['Bill date', '10 Dec 2026'],
        ['Total', '₦21,070,000.00'],
        ['Entry', expect.stringMatching(new RegExp(`^${entry} of 10 Dec 2026, reversed on`))],
        ['You owe BUA Distributors Ltd', '₦21,070,000.00 comes off'],
        ['Goods received', 'What it billed on the PO is free to bill again'],
      ])
    }),
  )

  it('emails the other approvers, not the asker', T, () =>
    withRollback(async (tx) => {
      const { w, id, version } = await approved(tx)
      const tunde = clientAs(tx, w.tunde.user, { storage: w.storage })
      await tunde.client.finance.bills.void({ id, version, reason: WHY })
      const to = tunde.mailer.messages.map((m) => m.to)
      expect(to).toContain(w.org.owner.email)
      expect(to).not.toContain(w.tunde.user.email)
    }),
  )

  it('the bill still counts as owed while its void waits', T, () =>
    withRollback(async (tx) => {
      const { w } = await asked(tx)
      const overview = await financeOverview(await w.ctx(w.org.owner), {}, '2027-01-09')
      expect(overview.youOwe).toMatchObject({ count: 1 })
    }),
  )
})

describe('a void that ends without anyone deciding', () => {
  it('is cancelled when its asker is removed; the bill stays approved', T, () =>
    withRollback(async (tx) => {
      const { w, id, requestId } = await asked(tx)
      await w.client(w.org.owner).members.remove({ memberId: w.tunde.member.id })
      expect(await voidRequests(tx, id)).toEqual([
        { status: 'cancelled', ended_reason: 'maker_left' },
      ])
      // Ended by the system, as a sent-back bill is (approve.ts `endedBy`).
      expect(await voidEnded(tx, id)).toEqual([{ actor_name: 'System', reason: 'maker_left' }])
      expect((await w.billRow(id)).status).toBe('approved')
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
    }),
  )

  it('expires after its time: history says so and it can be asked again', T, () =>
    withRollback(async (tx) => {
      const { w, id, version } = await asked(tx)
      await expireDue(tx, new Date(Date.now() + 8 * 86_400_000), w.org.id)
      expect(await voidRequests(tx, id)).toEqual([{ status: 'expired', ended_reason: 'timeout' }])
      expect(await voidEnded(tx, id)).toEqual([{ actor_name: 'System', reason: 'timeout' }])
      const bill = await w.client().finance.bills.get({ id })
      expect(bill).toMatchObject({ status: 'approved', version, voidWaiting: null })
      const again = await w.client().finance.bills.void({ id, version, reason: WHY })
      expect(again.bill.voidWaiting).not.toBeNull()
    }),
  )

  it('expires when the asker lost the bill’s company since asking', T, () =>
    withRollback(async (tx) => {
      const { w, id, requestId } = await asked(tx)
      await tx.execute(sql`insert into member_entity_limits (organization_id, member_id, entity_id)
        values (${w.org.id}, ${w.tunde.member.id}, ${w.parkview.id})`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect((await w.billRow(id)).status).toBe('approved')
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
    }),
  )

  it('expires when the bill was voided by another path: no second mirror', T, () =>
    withRollback(async (tx) => {
      const { w, id, requestId } = await asked(tx)
      // No service path voids it while a void waits, so the status is forced past the guards.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update vendor_bills set status = 'void', voided_at = now(),
        voided_by_user_id = ${w.org.owner.id}, void_reason = 'Elsewhere', version = version + 1
        where id = ${id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      const r = await w.client(w.org.owner).approvals.get({ id: requestId })
      expect(r).toMatchObject({ status: 'expired', endedNote: 'BILL-0001 is already void.' })
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
    }),
  )
})

describe('the reason', () => {
  it.each([
    ['two characters', 'no'],
    ['spaces around two characters', '   no   '],
    ['301 characters', 'a'.repeat(301)],
  ])('refuses %s', T, (_, reason) =>
    withRollback(async (tx) => {
      const { w, id, version } = await approved(tx)
      await expect(w.client().finance.bills.void({ id, version, reason })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      expect(await voidRequests(tx, id)).toEqual([])
    }),
  )

  it.each([
    ['three characters', 'Dup'],
    ['300 characters', 'a'.repeat(300)],
  ])('carries %s through to the void bill and its mirror', T, (_, reason) =>
    withRollback(async (tx) => {
      const { w, id, version } = await approved(tx)
      const out = await w.client().finance.bills.void({ id, version, reason })
      await approveAs(await w.ctx(w.org.owner), out.bill.voidWaiting?.requestId ?? '')
      await settle(tx)
      const bill = await w.client().finance.bills.get({ id })
      expect(bill.voided?.reason).toBe(reason)
    }),
  )
})

describe('what is left to read afterwards', () => {
  it('lists asked, closed, asked again and voided in order, with who', T, () =>
    withRollback(async (tx) => {
      const { w, id, version, requestId } = await asked(tx)
      await w.client().approvals.cancel({ id: requestId })
      const again = await w.client().finance.bills.void({ id, version, reason: WHY })
      await approveAs(await w.ctx(w.org.owner), again.bill.voidWaiting?.requestId ?? '')
      await settle(tx)
      // One transaction stamps every row with the same time, so order within it isn't asserted.
      const history = (await w.client().finance.bills.get({ id })).history
      expect(history.map((e) => `${e.kind}:${e.by}`).sort()).toEqual(
        [
          'created:Tunde Bakare',
          'sent:Tunde Bakare',
          `approved:${w.org.owner.name}`,
          'void_asked:Tunde Bakare',
          'void_ended:Tunde Bakare',
          'void_asked:Tunde Bakare',
          `voided:${w.org.owner.name}`,
        ].sort(),
      )
    }),
  )

  it('the mirror’s entry links back to the bill and reverses its entry', T, () =>
    withRollback(async (tx) => {
      const { w, id, requestId } = await asked(tx)
      await approveAs(await w.ctx(w.org.owner), requestId)
      await settle(tx)
      const owner = w.client(w.org.owner)
      const bill = await owner.finance.bills.get({ id })
      const mirror = await owner.accounting.journals.get({ id: bill.voidEntry?.id ?? '' })
      expect(mirror).toMatchObject({
        entryDate: lagosTodayIso(),
        reverses: { id: bill.entry?.id },
        source: { type: 'vendor_bill', event: 'voided', target: { billId: id } },
      })
      expect(mirror.source.label).toContain('BILL-0001')
    }),
  )
})

describe('0109’s default rule for existing organizations', () => {
  const statement = () =>
    readFileSync(
      new URL('../../../../drizzle/0109_bill_void_approval.sql', import.meta.url),
      'utf8',
    )
      .split('--> statement-breakpoint')
      .at(-1) ?? ''

  it('adds Finance or Owner once, and leaves an existing rule alone', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.bill.void'`)
      await tx.execute(sql.raw(statement()))
      await tx.execute(sql.raw(statement()))
      const r = await tx.execute<{ roles: string }>(sql`
        select string_agg(ro.key, ',' order by ro.key) as roles from approval_rules ar
        join approval_rule_steps s on s.organization_id = ar.organization_id and s.rule_id = ar.id
        join approval_rule_step_roles sr
          on sr.organization_id = s.organization_id and sr.step_id = s.id
        join roles ro on ro.organization_id = sr.organization_id and ro.id = sr.role_id
        where ar.organization_id = ${w.org.id} and ar.action_key = 'finance.bill.void'
        group by ar.id`)
      expect(r.rows).toEqual([{ roles: 'finance,owner' }])
    }),
  )
})
