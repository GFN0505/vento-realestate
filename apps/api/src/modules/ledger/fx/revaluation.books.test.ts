import {
  accountUnusableMessage,
  addDays,
  monthEndOf,
  monthStartOf,
  notReachedMessage,
  revaluationCatchingUpMessage,
  revaluationCatchUpStoppedMessage,
  revaluationLockedMessage,
  revaluationNotStartedMessage,
  revaluationTooLargeMessage,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, startBooks } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { why } from '../ledger.raw.test-world'
import { refused } from '../ledger.test-world'
import { START } from '../posting.test-world'
import { revaluationCompanyOf } from './company'
import { previewRevaluation } from './preview'
import { NEXT, ON, revaluationWorld } from './revaluation.test-world'
import { revaluationRunOf } from './runs-read'

// When a date can't be revalued (Finance slice 7 plan §2 rule 4, §9 "Locks and books"; decisions
// 0075 and 0078): a locked month (service and trigger), before the books, a month-end not yet
// reached, books not started, still catching up or stopped, an archived or switched-off account
// still holding money, and a figure too large to store. Each says why, the preview inside its
// answer and the post as a refusal, and nothing is written. Then who may see what.

const T = { timeout: 120_000 }

type Refusal = { reason: string; message: string; code: string }
const refusal = (p: Promise<unknown>): Promise<Refusal> =>
  p.then(
    () => ({ reason: 'ok', message: '', code: '' }),
    (e: { code?: string; message?: string; data?: { reason?: string } }) => ({
      reason: e.data?.reason ?? String(e),
      message: e.message ?? '',
      code: e.code ?? '',
    }),
  )

/** £12,600 received at ₦1,960 into Wema GBP, and the GBP rate at the month-end. */
async function received(tx: DbOrTx) {
  const w = await revaluationWorld(tx)
  const sale = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
  await w.record(w.tunde.user, sale, '12600.00', w.gbp('1960'))
  await w.rate('1975')
  return { w, sale }
}

const runs = async (tx: DbOrTx, organizationId: string) => {
  const { rows } = await tx.execute<{ n: number }>(sql`select count(*)::int as n
    from fx_revaluations where organization_id = ${organizationId}`)
  return rows[0]?.n ?? -1
}

describe('locks and books', T, () => {
  it('refuses a locked month in the lock’s words, and the raw insert too', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      await setLockForTest(tx, w.org, w.victoria.id, ON)
      const seen = await w.preview()
      const words = revaluationLockedMessage('Victoria Gardens Dev. Ltd', ON)
      expect(seen).toMatchObject({ blocked: 'locked', message: words })
      expect(await refusal(w.revalue())).toMatchObject({ reason: 'books_locked', message: words })
      const raw = await refused(tx, (t) =>
        t.execute(sql`insert into fx_revaluations (organization_id, entity_id, kind, revalued_on,
          posted_by_user_id) values (${w.org.id}, ${w.victoria.id}, 'month_end', ${ON},
          ${w.org.owner.id})`),
      )
      expect(isGuardViolation(raw, 'ledger_source_open'), why(raw)).toBe(true)
      expect(await runs(tx, w.org.id)).toBe(0)
    }))

  it('refuses a month-end on or before the books’ start', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const before = addDays(monthStartOf(START), -1)
      const seen = await w.preview({ on: before })
      expect(seen.blocked).toBe('before_books')
      expect(await refusal(w.revalue({ on: before }))).toMatchObject({ reason: 'before_books' })
    }))

  it('refuses a month-end that hasn’t come in Lagos, and allows it on the day', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const early = await w.preview({ today: addDays(ON, -1) })
      expect(early).toMatchObject({ blocked: 'not_reached', message: notReachedMessage(ON) })
      expect(await refusal(w.revalue({ today: addDays(ON, -1) }))).toMatchObject({
        reason: 'not_reached',
        message: notReachedMessage(ON),
      })
      expect((await w.revalue({ today: ON })).run.on).toBe(ON)
    }))

  it('refuses while the catch-up runs or has stopped, and books not started', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const first = addDays(START, 1)
      const company = 'Victoria Gardens Dev. Ltd'
      // Behind the books flow guard's back (test DB only): the states a real catch-up passes through.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update books_settings set catch_up_finished_at = null
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(await refusal(w.revalue())).toMatchObject({
        reason: 'catching_up',
        message: revaluationCatchingUpMessage(company, first),
      })
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update books_settings set catch_up_stopped_at = now(),
          catch_up_stop = '{"label": "RCT-0001", "message": "x"}'::jsonb
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect((await w.preview()).blocked).toBe('stopped')
      expect(await refusal(w.revalue())).toMatchObject({
        reason: 'catch_up_stopped',
        message: revaluationCatchUpStoppedMessage(company, first),
      })
      const parkview = await w.preview({ entityId: w.parkview.id })
      expect(parkview).toMatchObject({
        blocked: 'not_started',
        message: revaluationNotStartedMessage(w.parkview.name),
      })
      expect(await refusal(w.revalue({ entityId: w.parkview.id }))).toMatchObject({
        reason: 'books_not_started',
      })
    }))

  it('refuses an archived company in words', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      await tx.execute(sql`update entities set archived_at = now(), status = 'archived'
        where organization_id = ${w.org.id} and id = ${w.victoria.id}`)
      expect(await refusal(w.revalue())).toMatchObject({ reason: 'entity_archived' })
    }))
})

describe('accounts and figures that can’t post', T, () => {
  it('refuses an archived GBP account that still holds money, naming it', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_accounts set archived_at = now(),
          archived_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and id = ${w.gbpAccount}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const { rows } = await tx.execute<{ name: string }>(sql`select name from ledger_accounts
        where id = ${w.gbpAccount}`)
      const words = accountUnusableMessage(rows[0]?.name ?? '', '12600.00', 'GBP', 'archived')
      expect(await w.preview()).toMatchObject({ blocked: 'account_unusable', message: words })
      expect(await refusal(w.revalue())).toMatchObject({
        reason: 'account_unusable',
        message: words,
      })
    }))

  it('refuses a rate that makes a balance too large to store in words, never a server error', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const huge = await w.rate('99999999999', { source: 'manual' })
      const picks = [{ currency: 'GBP' as const, rateId: huge }]
      const seen = await w.preview({ rates: picks })
      const { rows } = await tx.execute<{ code: string; name: string }>(sql`
        select code, name from ledger_accounts where id = ${w.gbpAccount}`)
      const words = revaluationTooLargeMessage(rows[0]?.name ?? '', 'GBP')
      expect(seen).toMatchObject({ blocked: 'too_large', message: words })
      expect(seen.units[0]).toMatchObject({ newNgn: null, difference: null })
      expect(await refusal(w.revalue({ rates: picks }))).toEqual({
        reason: 'amount_too_large',
        message: words,
        code: 'BAD_REQUEST',
      })
      expect(await runs(tx, w.org.id)).toBe(0)
    }))
})

describe('who sees what', T, () => {
  it('answers NOT_FOUND for another organization’s company and run', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const posted = await w.revalue()
      const other = await createOrganization(tx)
      const outsider = await createMember(tx, other, { role: 'finance' })
      const ctx = await contextFor(tx, outsider.user, other)
      const input = { entityId: w.victoria.id, on: ON, rates: [] }
      expect((await refusal(previewRevaluation(ctx, input, ON))).code).toBe('NOT_FOUND')
      expect((await refusal(w.revalue({ as: ctx }))).code).toBe('NOT_FOUND')
      expect((await refusal(revaluationCompanyOf(ctx, { entityId: w.victoria.id }, ON))).code).toBe(
        'NOT_FOUND',
      )
      expect((await refusal(revaluationRunOf(ctx, { id: posted.run.id }))).code).toBe('NOT_FOUND')
    }))

  it('keeps a member limited to Parkview out of Victoria Gardens’ runs', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const posted = await w.revalue()
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      const limited = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const ctx = await contextFor(tx, limited.user, w.org)
      expect((await refusal(w.revalue({ as: ctx }))).code).toBe('NOT_FOUND')
      expect((await refusal(revaluationRunOf(ctx, { id: posted.run.id }))).code).toBe('NOT_FOUND')
      expect((await w.preview({ as: ctx, entityId: w.parkview.id })).entityId).toBe(w.parkview.id)
    }))

  it('refuses a member limited to projects as company-level', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      const ctx = await contextFor(tx, site.user, w.org)
      expect(await refusal(w.preview({ as: ctx }))).toMatchObject({
        code: 'FORBIDDEN',
        reason: 'company_level_required',
      })
    }))
})

describe('the company page', T, () => {
  it('lists the month-ends from the start to today, latest first, each with its last run', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const posted = await w.revalue()
      const page = await revaluationCompanyOf(w.ctx, { entityId: w.victoria.id }, NEXT)
      expect(page.dates.map((d) => d.on).slice(0, 2)).toEqual([NEXT, ON])
      expect(page.dates.every((d) => d.kind === 'month_end')).toBe(true)
      expect((page.dates[0]?.on ?? '') > START).toBe(true)
      expect(page.dates.find((d) => d.on === ON)?.lastRun?.id).toBe(posted.run.id)
      expect(page.history.map((r) => r.id)).toEqual([posted.run.id])
      expect(page.canRun).toBe(true)
      const locked = monthEndOf(addDays(START, 1))
      await setLockForTest(tx, w.org, w.victoria.id, locked)
      const after = await revaluationCompanyOf(w.ctx, { entityId: w.victoria.id }, NEXT)
      expect(after.dates.every((d) => d.on > locked)).toBe(true)
    }))
})
