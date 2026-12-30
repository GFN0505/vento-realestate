import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { pgErrorCode } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { vaOf, vaWorld } from './virtual-accounts.test-world'

// 0122's checks and 0123's triggers (plan §3): the database refuses what the services never do.

/** The constraint and detail a statement is refused with, in a savepoint. */
async function refusal(tx: DbOrTx, statement: SQL) {
  try {
    await tx.transaction((s) => s.execute(statement))
    return null
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string; detail?: string } }).cause
    return { code: pgErrorCode(error), constraint: cause?.constraint, detail: cause?.detail }
  }
}

async function guarded(tx: DbOrTx) {
  const w = await vaWorld(tx)
  await w.sell('A-02', w.adaeze.id)
  const connectionId = await w.connect()
  await w.seed()
  const pending = await vaOf(tx, w.org.id, w.adaeze.id)
  return { w, connectionId, id: pending?.id ?? '' }
}

describe('virtual account guards', { timeout: 120_000 }, () => {
  it('starts a row pending, empty, under a live connection only', () =>
    withRollback(async (tx) => {
      const { w, connectionId } = await guarded(tx)
      const insert = (extra: SQL) => sql`insert into virtual_accounts (organization_id, entity_id,
        contact_id, connection_id, status, account_number)
        values (${w.org.id}, ${w.victoria.id}, ${w.chidi.id}, ${connectionId}, ${extra})`
      expect(await refusal(tx, insert(sql`'active', '9930000737'`))).toMatchObject({
        constraint: 'virtual_accounts_flow',
        detail: 'insert',
      })
      // Nor with a failure, Paystack's words or 429s already on it.
      for (const [column, value] of [
        ['failure', sql`'provider_refused'::virtual_account_failure`],
        ['provider_message', sql`'Invalid phone'`],
        ['throttles', sql`1`],
      ] as const) {
        expect(
          await refusal(
            tx,
            sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
              connection_id, ${sql.raw(column)})
              values (${w.org.id}, ${w.victoria.id}, ${w.chidi.id}, ${connectionId}, ${value})`,
          ),
          column,
        ).toMatchObject({ constraint: 'virtual_accounts_flow', detail: 'insert' })
      }
      await tx.execute(sql`update paystack_connections set status = 'disconnected',
        ended_at = now() where id = ${connectionId}`)
      expect(await refusal(tx, insert(sql`'pending', null`))).toMatchObject({
        constraint: 'virtual_accounts_connection_live',
      })
    }))

  it('allows only pending → active | failed, failed → pending and → retired', () =>
    withRollback(async (tx) => {
      const { w, id } = await guarded(tx)
      const where = sql`where organization_id = ${w.org.id} and id = ${id}`
      expect(
        await refusal(tx, sql`update virtual_accounts set status = 'pending' ${where}`),
      ).toBeNull()
      await tx.execute(sql`update virtual_accounts set status = 'failed',
        failure = 'missing_phone' ${where}`)
      expect(
        await refusal(
          tx,
          sql`update virtual_accounts set status = 'active',
          account_number = '9930000737', bank_name = 'Wema Bank', account_name = 'X',
          paystack_account_id = '1', assigned_at = now() ${where}`,
        ),
      ).toMatchObject({ constraint: 'virtual_accounts_flow', detail: 'status' })
      await tx.execute(sql`update virtual_accounts set status = 'retired', retired_at = now(),
        retired_reason = 'account_changed' ${where}`)
      expect(
        await refusal(tx, sql`update virtual_accounts set status = 'pending' ${where}`),
      ).toMatchObject({ constraint: 'virtual_accounts_flow' })
    }))

  it('keeps an active account as Paystack gave it, and its buyer and company', () =>
    withRollback(async (tx) => {
      const { w, id } = await guarded(tx)
      await w.run()
      const where = sql`where organization_id = ${w.org.id} and id = ${id}`
      for (const change of [
        sql`account_number = '9930000000'`,
        sql`bank_name = 'Another Bank'`,
        sql`paystack_account_id = '999'`,
      ]) {
        expect(
          await refusal(tx, sql`update virtual_accounts set ${change} ${where}`),
        ).toMatchObject({ constraint: 'virtual_accounts_flow', detail: 'active' })
      }
      expect(
        await refusal(tx, sql`update virtual_accounts set contact_id = ${w.chidi.id} ${where}`),
      ).toMatchObject({ detail: 'fixed' })
      expect(
        await refusal(
          tx,
          sql`update virtual_accounts set paystack_customer_code = 'CUS_x' ${where}`,
        ),
      ).toMatchObject({ detail: 'fixed' })
    }))

  it('refuses a delete and a truncate', () =>
    withRollback(async (tx) => {
      const { w, id } = await guarded(tx)
      expect(
        await refusal(
          tx,
          sql`delete from virtual_accounts where organization_id = ${w.org.id} and id = ${id}`,
        ),
      ).toMatchObject({ constraint: 'virtual_accounts_flow', detail: 'delete' })
      // Slice 12's paystack_transactions names its account, so Postgres refuses the truncate on
      // that foreign key (0A000) before paystack_no_truncate's trigger would; refused either way.
      expect(await refusal(tx, sql`truncate virtual_accounts`)).toMatchObject({ code: '0A000' })
    }))

  it('holds one current account per buyer per company, and checks an active one’s number', () =>
    withRollback(async (tx) => {
      const { w, connectionId, id } = await guarded(tx)
      expect(
        await refusal(
          tx,
          sql`insert into virtual_accounts (organization_id, entity_id, contact_id, connection_id)
            values (${w.org.id}, ${w.victoria.id}, ${w.adaeze.id}, ${connectionId})`,
        ),
      ).toMatchObject({ code: '23505' })
      expect(
        await refusal(
          tx,
          sql`update virtual_accounts set status = 'active', account_number = '12345',
            bank_name = 'Wema Bank', account_name = 'X', paystack_account_id = '1',
            assigned_at = now() where organization_id = ${w.org.id} and id = ${id}`,
        ),
      ).toMatchObject({ constraint: 'virtual_accounts_active_fields' })
    }))
})
