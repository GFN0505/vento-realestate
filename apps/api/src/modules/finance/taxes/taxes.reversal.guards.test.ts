import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { whtRemittanceItems, whtRemittanceReversals } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { post } from '@/modules/ledger/seam'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { reverseAs } from '../bills/bills-reversal.test-world'
import { REMITTED_ON, remittedWorld, reverseRemittanceAs, WHY } from './taxes.reversal.test-world'

// 0117 at the table (Finance slice 10 plan §3; decision 0086): what a forgotten path or a
// hand-typed write can't do with a remittance's reversal, and what a reversal frees.

const T = { timeout: 120_000 }

/** The write in a savepoint with the deferred checks run at once; the constraint that refused. */
async function refusedBy(tx: DbOrTx, write: (sp: DbOrTx) => Promise<unknown>) {
  let constraint: string | null = null
  await tx
    .transaction(async (sp) => {
      await write(sp)
      await sp.execute(sql`set constraints all immediate`)
      throw new Error('undo')
    })
    .catch((e: { cause?: { constraint?: string }; constraint?: string; message?: string }) => {
      if (e.message === 'undo') return
      constraint = e.cause?.constraint ?? e.constraint ?? e.message ?? 'error'
    })
  return constraint
}

/** An approval request standing in for the reversal's, so its key holds. */
async function standIn(tx: DbOrTx, w: Awaited<ReturnType<typeof remittedWorld>>) {
  const r = await tx.execute<{ id: string }>(sql`
    insert into approval_requests (organization_id, action_key, module, entity_id, subject_type,
      subject_id, payload, summary, reason, maker_member_id, maker_user_id, maker_name, status,
      step_count, policy, expires_at, decided_at)
    values (${w.org.id}, 'finance.wht_remittance.reverse', 'finance', ${w.victoria.id},
      'wht_remittance', ${w.remittanceId}, '{}'::jsonb, '{}'::jsonb, ${WHY}, ${w.tunde.member.id},
      ${w.tunde.user.id}, 'Tunde Bakare', 'approved', 1, 'test', now() + interval '1 day', now())
    returning id`)
  return r.rows[0]?.id ?? ''
}

const reversal = (
  sp: DbOrTx,
  w: Awaited<ReturnType<typeof remittedWorld>>,
  requestId: string,
  reversedOn = lagosTodayIso(),
) =>
  sp.insert(whtRemittanceReversals).values({
    organizationId: w.org.id,
    entityId: w.victoria.id,
    remittanceId: w.remittanceId,
    reason: WHY,
    reversedOn,
    approvalRequestId: requestId,
    askedByUserId: w.tunde.user.id,
    reversedByUserId: w.org.owner.id,
  })

describe('a remittance’s reversal at the table', () => {
  it('commits only with its mirror entry, dated its day', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const requestId = await standIn(tx, w)
      expect(await refusedBy(tx, (sp) => reversal(sp, w, requestId))).toBe(
        'wht_remittance_reversals_posted',
      )
      // With its mirror, it commits.
      expect(
        await refusedBy(tx, async (sp) => {
          await reversal(sp, w, requestId)
          await post(
            sp,
            { organizationId: w.org.id, userId: w.tunde.user.id, name: 'Tunde Bakare' },
            { source: 'wht_remittance', id: w.remittanceId, event: 'reversed' },
          )
        }),
      ).toBeNull()
    }),
  )

  it('is never dated before the remittance, nor in a locked month', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const requestId = await standIn(tx, w)
      expect(await refusedBy(tx, (sp) => reversal(sp, w, requestId, '2026-12-19'))).toBe(
        'wht_remittance_reversals_open',
      )
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      expect(await refusedBy(tx, (sp) => reversal(sp, w, requestId, REMITTED_ON))).toBe(
        'ledger_source_open',
      )
    }),
  )

  it('is append-only, and one per remittance', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await reverseRemittanceAs(tx, w)
      for (const write of [
        sql`update wht_remittance_reversals set reason = 'Changed' where organization_id = ${w.org.id}`,
        sql`delete from wht_remittance_reversals where organization_id = ${w.org.id}`,
      ]) {
        expect(await refusedBy(tx, (sp) => sp.execute(write))).toBe(
          'wht_remittance_reversals_append_only',
        )
      }
      expect(await refusedBy(tx, (sp) => sp.execute(sql`truncate wht_remittance_reversals`))).toBe(
        'wht_remittance_reversals_append_only',
      )
      const requestId = await standIn(tx, w)
      expect(await refusedBy(tx, (sp) => reversal(sp, w, requestId))).toBe(
        'wht_remittance_reversals_remittance_unique',
      )
    }),
  )

  it('lets nothing new onto a reversed remittance', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx, { ade: true })
      await reverseRemittanceAs(tx, w)
      expect(
        await refusedBy(tx, (sp) =>
          sp.insert(whtRemittanceItems).values({
            organizationId: w.org.id,
            entityId: w.victoria.id,
            remittanceId: w.remittanceId,
            paymentId: w.ade?.paymentId ?? '',
            vendorId: w.roofer.id,
            amount: '40000.00',
          }),
        ),
      ).toBe('wht_remittance_items_coverable')
    }),
  )

  it('frees its payments: remitted again, or reversed', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      // Live, a payment can't be reversed even by hand.
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`insert into bill_payment_reversals
            (organization_id, entity_id, payment_id, bill_id, reversed_on, reason,
              approval_request_id, asked_by_user_id, reversed_by_user_id)
            values (${w.org.id}, ${w.victoria.id}, ${w.buaPayment}, ${w.billId}, ${lagosTodayIso()},
              'By hand', uuidv7(), ${w.tunde.user.id}, ${w.org.owner.id})`),
        ),
      ).toBe('bill_payment_reversals_unremitted')
      await reverseRemittanceAs(tx, w)
      await reverseAs({ ...w, paymentId: w.buaPayment })
      const gone = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from bill_payment_reversals where organization_id = ${w.org.id}`)
      expect(gone.rows[0]?.n).toBe(1)
    }),
  )

  it('keeps a live remittance’s note uncancelled', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const note = await tx.execute<{ id: string }>(sql`select id from wht_credit_notes
        where organization_id = ${w.org.id} and number = 1`)
      await w.client().finance.taxes.creditNoteDownload({ id: note.rows[0]?.id ?? '' })
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`update wht_credit_notes set cancelled_pdf_file_id = pdf_file_id
            where organization_id = ${w.org.id} and number = 1`),
        ),
      ).toBe('wht_credit_notes_cancelled_pdf')
    }),
  )
})

describe('the default rule', () => {
  it('is Finance or Owner, any amount, all companies, for a new organization', T, () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const rules = await tx.execute<{ min: string | null; all: boolean; roles: string[] }>(sql`
        select r.min_amount::text as min, r.applies_to_all as all,
          array(select ro.key from approval_rule_steps s
            join approval_rule_step_roles sr on sr.step_id = s.id
            join roles ro on ro.id = sr.role_id
            where s.rule_id = r.id order by ro.key) as roles
        from approval_rules r
        where r.organization_id = ${org.id} and r.action_key = 'finance.wht_remittance.reverse'`)
      expect(rules.rows).toEqual([{ min: null, all: true, roles: ['finance', 'owner'] }])
    }),
  )
})
