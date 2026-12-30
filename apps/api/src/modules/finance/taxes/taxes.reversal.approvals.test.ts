import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { approveAs, noMail } from '../bills/bills.approve.test-world'
import { requestOf } from '../bills/bills-reversal.test-world'
import {
  askRemittanceReversal,
  pendingReversal,
  remittanceEntryOf,
  remittanceReversalRows,
  remittedWorld,
  reverseRemittanceAs,
  WHY,
} from './taxes.reversal.test-world'

// Reversing a WHT remittance is maker-checker (decision 0086, Finance slice 10 plan §5 "Reverse
// remittance"), through taxes.reverseRemittance and the approvals engine: no rule refuses; a rule
// waits and changes nothing; neither the asker nor whoever recorded the remittance approves; the
// last approval writes the reversal and posts the exact mirror on its Lagos day; rejections, a
// second ask, a locked month or an account switched off since; and nobody outside reaches it.

const T = { timeout: 120_000 }

/** The last day of the current Lagos month, so that today is locked. */
function monthEnd() {
  const [y, m] = lagosTodayIso().split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, m ?? 0, 0)).toISOString().slice(0, 10)
}

describe('finance.wht_remittance.reverse: asking', () => {
  it('refuses with no rule: nothing is saved and the remittance stays live', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.wht_remittance.reverse'`)
      await expect(
        w.client().finance.taxes.reverseRemittance({ remittanceId: w.remittanceId, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_rule' } })
      expect(await pendingReversal(tx, w.org.id, w.remittanceId)).toBeNull()
      expect(await remittanceReversalRows(tx, w.org.id, w.remittanceId)).toEqual([])
    }),
  )

  it('waits for approval and changes nothing in Taxes or the books', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { out, requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      expect(out.notice).toMatch(/^Sent to .+ for approval$/)
      expect(await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'reversed')).toEqual([])
      const month = await w
        .client()
        .finance.taxes.month({ entityId: w.victoria.id, month: '2026-12' })
      const nrs = month.companies[0]?.periods.find((p) => p.key.authority === 'nrs')
      expect(nrs).toMatchObject({ remitted: '892000.00', left: '0.00' })
      expect(nrs?.remittances[0]?.reversal).toEqual({
        state: 'waiting',
        reason: WHY,
        by: 'Tunde Bakare',
        on: null,
        entry: null,
        requestId,
      })
      // One waits: no second Reverse offered.
      expect(nrs?.can.reverse).toBe(false)
      const r = await tx.execute<{ title: string; amount: string; subject_type: string }>(sql`
        select summary->>'title' as title, amount::text, subject_type from approval_requests
        where id = ${requestId}`)
      expect(r.rows[0]).toEqual({
        title: 'Reverse December 2026 WHT to the NRS, paid 20 Dec 2026',
        amount: '892000.00',
        subject_type: 'wht_remittance',
      })
      const changes = await tx.execute<{ field: string; after: string }>(sql`
        select c->>'field' as field, c->>'after' as after
        from approval_requests, jsonb_array_elements(summary->'changes') c where id = ${requestId}`)
      expect(changes.rows).toEqual(
        expect.arrayContaining([
          { field: 'Period', after: 'December 2026 · NRS' },
          { field: 'Amount', after: '₦892,000.00 for 2 payments' },
          { field: 'Lagos Roofing Co.', after: '₦500,000.00' },
          { field: 'BUA Distributors Ltd', after: '₦392,000.00' },
          {
            field: 'Credit notes',
            after: 'WHT-CN-0001 to WHT-CN-0002 are cancelled; none was emailed',
          },
          { field: 'WHT payable: NRS', after: '₦892,000.00 goes back on' },
        ]),
      )
      const audit = await tx.execute<{ action: string; reason: string }>(sql`
        select action, metadata->>'reason' as reason from audit_events
        where organization_id = ${w.org.id} and target_id = ${w.remittanceId}
          and action = 'finance.wht_remittance.reversal_requested'`)
      expect(audit.rows).toEqual([
        { action: 'finance.wht_remittance.reversal_requested', reason: WHY },
      ])
    }),
  )

  it('refuses a second ask while one waits, and once reversed', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      const again = () =>
        w.client(w.org.owner).finance.taxes.reverseRemittance({
          remittanceId: w.remittanceId,
          reason: 'Typed twice.',
        })
      await expect(again()).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'reversal_pending', requestId },
      })
      await approveAs(await w.ctx(w.org.owner), requestId)
      await expect(again()).rejects.toMatchObject({
        data: { reason: 'remittance_reversed' },
        message: 'December 2026 WHT to the NRS, paid 20 Dec 2026 is already reversed.',
      })
    }),
  )

  it('refuses when today is in a locked month: the mirror would post today', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await lockBooksForTest(tx, w.org, w.victoria.id, monthEnd())
      await expect(
        w.client().finance.taxes.reverseRemittance({ remittanceId: w.remittanceId, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_locked' } })
      expect(await pendingReversal(tx, w.org.id, w.remittanceId)).toBeNull()
    }),
  )

  it('refuses when an account on its entry is switched off', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
          switched_off_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
          and account_id = (select id from ledger_accounts
            where organization_id = ${w.org.id} and code = '2310')`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        w.client().finance.taxes.reverseRemittance({ remittanceId: w.remittanceId, reason: WHY }),
      ).rejects.toMatchObject({
        data: { reason: 'account_off' },
        message: expect.stringMatching(/^2310 .+ so this remittance can’t be reversed/),
      })
    }),
  )

  it('refuses with nobody else to approve: the owner recorded it and Tunde asks', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx, { by: 'owner' })
      await expect(
        w.client().finance.taxes.reverseRemittance({ remittanceId: w.remittanceId, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
    }),
  )

  it('refuses a reason under 3 characters', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await expect(
        w.client().finance.taxes.reverseRemittance({ remittanceId: w.remittanceId, reason: ' x ' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }),
  )
})

describe('finance.wht_remittance.reverse: deciding', () => {
  it('keeps the asker and whoever recorded the remittance from approving it', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx, { by: 'owner' })
      const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId, aisha.user)
      await expect(approveAs(await w.ctx(aisha.user), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
      })
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect(await remittanceReversalRows(tx, w.org.id, w.remittanceId)).toEqual([])
      await approveAs(await w.ctx(w.tunde.user), requestId)
      expect(await remittanceReversalRows(tx, w.org.id, w.remittanceId)).toHaveLength(1)
    }),
  )

  it('the last approval reverses it: the exact mirror dated today in Lagos', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const out = await reverseRemittanceAs(tx, w)
      expect(await out.afterCommit?.({ db: tx, mailer: noMail, organizationId: w.org.id })).toEqual(
        {
          notice: expect.stringMatching(
            /^December WHT to the NRS reversed · JE-\d{4} reverses JE-\d{4} · 2 credit notes cancelled$/,
          ),
        },
      )
      const paid = await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'paid')
      const mirror = await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'reversed')
      expect(mirror.map((l) => [l.code, l.debit, l.credit, l.contact])).toEqual(
        paid.map((l) => [l.code, l.credit, l.debit, l.contact]),
      )
      expect(mirror[0]).toMatchObject({
        entry_date: lagosTodayIso(),
        reverses: paid[0]?.id,
        reason: WHY,
        description:
          'Reversal of WHT remittance · December 2026 · NRS · ref NRS-WHT-2027-01-0048817',
      })
      expect(await remittanceReversalRows(tx, w.org.id, w.remittanceId)).toEqual([
        {
          reversed_on: lagosTodayIso(),
          reason: WHY,
          asked_by: w.tunde.user.id,
          reversed_by: w.org.owner.id,
        },
      ])
      const audit = await tx.execute<{ action: string; actor_name: string; maker: string | null }>(
        sql`select action, actor_name, metadata->'maker'->>'name' as maker from audit_events
          where organization_id = ${w.org.id} and target_id = ${w.remittanceId}
            and action in ('finance.wht_remittance.reversed', 'finance.wht_credit_note.cancelled')
          order by action`,
      )
      expect(audit.rows).toEqual([
        { action: 'finance.wht_credit_note.cancelled', actor_name: w.org.owner.name, maker: null },
        {
          action: 'finance.wht_remittance.reversed',
          actor_name: w.org.owner.name,
          maker: 'Tunde Bakare',
        },
      ])
      expect((await requestOf(tx, out.requestId))?.status).toBe('approved')
      const month = await w
        .client()
        .finance.taxes.month({ entityId: w.victoria.id, month: '2026-12' })
      const nrs = month.companies[0]?.periods.find((p) => p.key.authority === 'nrs')
      expect(nrs?.remittances[0]?.reversal).toMatchObject({
        state: 'reversed',
        reason: WHY,
        by: w.org.owner.name,
        on: lagosTodayIso(),
        entry: { number: expect.stringMatching(/^JE-\d{4}$/) },
        requestId: out.requestId,
      })
      expect(nrs?.can).toMatchObject({ reverse: false, email: false, remit: true })
    }),
  )

  it('a rejection leaves the remittance live, with its history told', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await decide(
        await w.ctx(w.org.owner),
        { requestId, decision: 'reject', comment: 'The NRS receipt is right.' },
        approvalPlugins(),
      )
      expect(await remittanceReversalRows(tx, w.org.id, w.remittanceId)).toEqual([])
      const ended = await tx.execute<{ ended: string; comment: string; actor: string }>(sql`
        select metadata->>'ended' as ended, metadata->>'comment' as comment, actor_name as actor
        from audit_events where organization_id = ${w.org.id} and target_id = ${w.remittanceId}
          and action = 'finance.wht_remittance.reversal_ended'`)
      expect(ended.rows).toEqual([
        { ended: 'rejected', comment: 'The NRS receipt is right.', actor: w.org.owner.name },
      ])
      const month = await w
        .client()
        .finance.taxes.month({ entityId: w.victoria.id, month: '2026-12' })
      const nrs = month.companies[0]?.periods.find((p) => p.key.authority === 'nrs')
      expect(nrs?.remittances[0]?.reversal).toBeNull()
      // Taxes says who rejected it and why, as a bill payment's (slice 9).
      expect(nrs?.remittances[0]?.reversalEnded).toEqual({
        how: 'rejected',
        by: w.org.owner.name,
        comment: 'The NRS receipt is right.',
      })
      expect(nrs?.can.reverse).toBe(true)
    }),
  )

  it('a month locked since the ask expires the request with the lock words', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await lockBooksForTest(tx, w.org, w.victoria.id, monthEnd())
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      const month = await w
        .client()
        .finance.taxes.month({ entityId: w.victoria.id, month: '2026-12' })
      const nrs = month.companies[0]?.periods.find((p) => p.key.authority === 'nrs')
      expect(nrs?.remittances[0]?.reversalEnded?.how).toMatch(/^(expired|out_of_date)$/)
      expect((await requestOf(tx, requestId))?.note).toMatch(/lock/i)
      expect(await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'reversed')).toEqual([])
      expect(await remittanceReversalRows(tx, w.org.id, w.remittanceId)).toEqual([])
    }),
  )

  it('an account switched off since the ask expires the request', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
          switched_off_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
          and account_id = (select id from ledger_accounts
            where organization_id = ${w.org.id} and code = '2310')`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect((await requestOf(tx, requestId))?.note).toMatch(
        /^2310 .+ is archived or switched off for .+, so this remittance can’t be reversed/,
      )
    }),
  )

  it('the asker narrowed to another company since: stale in its own words', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await tx.execute(sql`insert into member_entity_limits (organization_id, member_id, entity_id)
        values (${w.org.id}, ${w.tunde.member.id}, ${w.parkview.id})`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect((await requestOf(tx, requestId))?.note).toBe(
        `You no longer have ${w.victoria.name}, so this reversal can’t run. Ask someone who does.`,
      )
      expect(await remittanceReversalRows(tx, w.org.id, w.remittanceId)).toEqual([])
    }),
  )
})

describe('finance.wht_remittance.reverse: who may ask', () => {
  it(
    'a viewer and sales are refused; another organization, company or project limit get NOT_FOUND',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await remittedWorld(tx)
        const ask = (user: Parameters<typeof w.client>[0]) =>
          w
            .client(user)
            .finance.taxes.reverseRemittance({ remittanceId: w.remittanceId, reason: WHY })
        const viewer = await createMember(tx, w.org, { role: 'viewer' })
        const sales = await createMember(tx, w.org, { role: 'sales' })
        for (const m of [viewer, sales]) {
          await expect(ask(m.user)).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
        const other = await createOrganization(tx)
        const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
        const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
        for (const user of [other.owner, kemi.user, site.user]) {
          await expect(ask(user)).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
        // Asked after a reversal waits: still NOT_FOUND, never `reversal_pending` with its id.
        await askRemittanceReversal(tx, w, w.remittanceId)
        for (const user of [other.owner, kemi.user, site.user]) {
          await expect(ask(user)).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
        const requestId = (await pendingReversal(tx, w.org.id, w.remittanceId)) ?? ''
        await expect(approveAs(await w.ctx(kemi.user), requestId)).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
        await expect(
          approveAs(await contextFor(tx, other.owner, other), requestId),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        expect(await remittanceReversalRows(tx, w.org.id, w.remittanceId)).toEqual([])
      }),
  )
})
