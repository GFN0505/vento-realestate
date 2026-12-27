import { monthEndBefore } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, setOverride } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { clientAs } from '@/test/router-client'
import { sourceClosedError } from '../books'
import { approve } from '../manual/manual.test-world'
import { closeWorld, DEC, lockAs, lockedThrough, reopenAs } from './close.test-world'
import { REOPEN_ACTION } from './status'

// Who reaches month locking and who decides a reopen (Finance slice 6 plan §6, §9), beyond the
// isolation and permissions walks: the refusal's words, two-step, the approver's scope, and the
// lock's refusals staying on when the feature is off.

const T = { timeout: 60_000 }

async function waiting(tx: DbOrTx) {
  const w = await closeWorld(tx)
  await lockAs(w.ctx.aisha, w, DEC)
  await reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)
  const { rows } = await tx.execute<{ id: string }>(sql`select id from approval_requests
    where organization_id = ${w.org.id} and action_key = ${REOPEN_ACTION}`)
  const id = rows[0]?.id
  if (!id) throw new Error('no reopen request')
  return { w, id }
}

const lockInputFor = (entityId: string) => ({
  entityId,
  through: monthEndBefore(TODAY),
  seenLockedThrough: null,
  seenOpen: 0,
})

describe('month locking over the router', T, () => {
  it('names who has Accounting when someone without it tries to lock', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const sales = await createMember(tx, w.org, { role: 'sales' })
      const close = clientAs(tx, sales.user).client.accounting.close
      await expect(close.lock(lockInputFor(w.victoria.id))).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringMatching(/^Only owners, admins and finance staff can lock months\./),
      })
    }))

  it('needs two-step to lock or ask to reopen', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await tx.execute(
        sql`update users set two_factor_enabled = false where id = ${w.musa.user.id}`,
      )
      const musa = { ...w.musa.user, twoFactorEnabled: false }
      const close = clientAs(tx, musa).client.accounting.close
      for (const call of [
        () => close.lock(lockInputFor(w.victoria.id)),
        () =>
          close.reopen({
            entityId: w.victoria.id,
            from: '2026-12-01',
            seenLockedThrough: DEC,
            reason: 'Missed bank charges',
          }),
      ]) {
        await expect(call()).rejects.toMatchObject({
          code: 'FORBIDDEN',
          data: { reason: 'two_step_setup_required' },
        })
      }
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: null })
    }))

  it('still refuses a record in a locked month with month locking switched off', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await setLockForTest(tx, w.org, w.victoria.id, DEC)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.close', enabled: false })
      const error = await tx
        .transaction((t) =>
          t.execute(
            sql`select ledger_source_open(${w.org.id}, ${w.victoria.id}, ${DEC}::date, 'x')`,
          ),
        )
        .then(
          () => null,
          (e: unknown) => e,
        )
      expect(sourceClosedError(error)).toMatchObject({ data: { reason: 'books_locked' } })
    }))
})

describe('who can decide a reopen', T, () => {
  it('not another organization’s owner', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      const other = await createOrganization(tx)
      await expect(approve(await contextFor(tx, other.owner, other), id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
    }))

  it('not an owner who doesn’t cover the company', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      const ngozi = await createMember(tx, w.org, { role: 'owner', entityIds: [w.parkview.id] })
      await expect(approve(await contextFor(tx, ngozi.user, w.org), id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
    }))

  it('not Finance, even with Accounting approve: the rule names Owner', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      await expect(approve(w.ctx.musa, id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
    }))

  it('is in the owner’s inbox, and never a project-limited member’s', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      const halima = await createMember(tx, w.org, { role: 'owner', projectIds: [w.project.id] })
      const inbox = async (user: typeof w.org.owner) =>
        (await clientAs(tx, user).client.approvals.list({ tab: 'waiting' })).items.map((i) => i.id)
      expect(await inbox(w.org.owner)).toContain(id)
      expect(await inbox(halima.user)).not.toContain(id)
    }))
})
