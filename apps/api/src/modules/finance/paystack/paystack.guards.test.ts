import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { cr, dr, refused as refusedLedger, writeEntry } from '@/modules/ledger/ledger.test-world'
import { manualWorld } from '@/modules/ledger/manual/manual.test-world'
import { keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  auditsOf,
  connected,
  connections,
  paystackWorld,
  prepareAs,
  testKey,
} from './paystack.test-world'
import { scrubProviderEvent } from './scrub'

// 0121's guards (Finance slice 11 plan §3, §9 "Guards"): a connection moves only along its flow,
// its sealed key changes only by rotation or the wipe, it is never deleted, events are kept as
// received, and 1180 Paystack clearing refuses direct lines. Each refusal runs in a savepoint so
// the test goes on.

const T = { timeout: 60_000 }

async function refused(tx: DbOrTx, statement: ReturnType<typeof sql>) {
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(statement)
    })
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string; detail?: string } }).cause
    return { constraint: cause?.constraint ?? null, detail: cause?.detail ?? null }
  }
  return null
}

describe('paystack_connections guards', T, () => {
  it('allow only pending → live | cancelled and live → replaced | disconnected', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const id = connectionId
      expect(
        await refused(tx, sql`update paystack_connections set status = 'pending' where id = ${id}`),
      ).toMatchObject({ constraint: 'paystack_connections_flow', detail: 'status' })
      expect(
        await refused(
          tx,
          sql`update paystack_connections set status = 'cancelled' where id = ${id}`,
        ),
      ).toMatchObject({ detail: 'status' })
      await tx.execute(
        sql`update paystack_connections set status = 'disconnected', ended_at = now() where id = ${id}`,
      )
      expect(
        await refused(tx, sql`update paystack_connections set status = 'live' where id = ${id}`),
      ).toMatchObject({ detail: 'status' })
    }))

  it('are born pending with a sealed key, and keep their company, mode, key and lineage', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { pendingId } = await prepareAs(w.ctx.aisha, w)
      expect(
        await refused(
          tx,
          sql`insert into paystack_connections (organization_id, entity_id,
          status, mode, secret_key_ciphertext, secret_key_key_id, secret_key_last4,
          secret_key_hash, settlement_account_id, account_ref, dva_status, buyers_expected,
          prepared_by_user_id)
          select organization_id, entity_id, 'live', mode, secret_key_ciphertext, secret_key_key_id,
            secret_key_last4, secret_key_hash, settlement_account_id, uuidv7(), dva_status, 0,
            prepared_by_user_id from paystack_connections where id = ${pendingId}`,
        ),
      ).toMatchObject({ constraint: 'paystack_connections_flow', detail: 'insert' })
      for (const change of [
        sql`entity_id = ${w.parkview.id}`,
        sql`mode = 'live'`,
        sql`secret_key_last4 = 'zzzz'`,
        sql`prepared_by_user_id = ${w.org.owner.id}`,
      ]) {
        expect(
          await refused(tx, sql`update paystack_connections set ${change} where id = ${pendingId}`),
        ).toMatchObject({ constraint: 'paystack_connections_flow' })
      }
    }))

  it('refuse another company’s lineage, so its webhook address never verifies this key', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      expect(
        await refused(
          tx,
          sql`insert into paystack_connections (organization_id, entity_id,
          mode, secret_key_ciphertext, secret_key_key_id, secret_key_last4, secret_key_hash,
          settlement_account_id, account_ref, dva_status, buyers_expected, prepared_by_user_id)
          select organization_id, ${w.parkview.id}, mode, secret_key_ciphertext,
            secret_key_key_id, secret_key_last4, 'x'::bytea, ${w.access}, account_ref,
            dva_status, 0, prepared_by_user_id from paystack_connections where id = ${connectionId}`,
        ),
      ).toMatchObject({ constraint: 'paystack_connections_flow', detail: 'insert' })
    }))

  it('change the sealed key only by rotation, never the ciphertext without its key id', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      expect(
        await refused(
          tx,
          sql`update paystack_connections
          set secret_key_ciphertext = '\\x00'::bytea where id = ${connectionId}`,
        ),
      ).toMatchObject({ detail: 'sealed_key' })
      expect(
        await refused(
          tx,
          sql`update paystack_connections
          set secret_key_hash = '\\x00'::bytea where id = ${connectionId}`,
        ),
      ).toMatchObject({ detail: 'sealed_key' })
      expect(
        await refused(
          tx,
          sql`update paystack_connections set secret_key_ciphertext = null,
          secret_key_key_id = null, secret_key_hash = null where id = ${connectionId}`,
        ),
      ).toMatchObject({ detail: 'sealed_key' })
    }))

  it('let rotation re-seal live, replaced and disconnected rows, and skip cancelled ones', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await connected(w)
      // Cancelled: an unsent key tested again; replaced: the first, once a rotated key is
      // approved; disconnected: Parkview's.
      await prepareAs(w.ctx.aisha, w, { key: testKey('Second') })
      await connected(w, { key: testKey('Rotated') })
      await connected(w, { key: testKey('Park'), entityId: w.parkview.id, account: w.access })
      await tx.execute(sql`update paystack_connections set status = 'disconnected', ended_at = now()
        where organization_id = ${w.org.id} and entity_id = ${w.parkview.id}`)
      const before = await connections(tx, w.org.id)
      const result = await rotateDataKey(tx, w.org.id, keyring())
      const after = await connections(tx, w.org.id)
      const sealed = before.filter((r) => r.secret_key_ciphertext !== null)
      expect(result?.integrationSecrets).toBe(sealed.length)
      expect(new Set(before.map((r) => r.status))).toEqual(
        new Set(['cancelled', 'replaced', 'live', 'disconnected']),
      )
      for (const [i, b] of before.entries()) {
        const a = after[i]
        if (b.secret_key_ciphertext === null) {
          expect(a?.secret_key_ciphertext).toBeNull()
          continue
        }
        expect(a?.secret_key_key_id).not.toBe(b.secret_key_key_id)
        expect(a?.secret_key_hash?.equals(b.secret_key_hash ?? Buffer.alloc(0))).toBe(false)
        expect(a?.version).toBe(b.version)
      }
    }))

  it('allow one live and one pending connection per company', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await connected(w)
      await prepareAs(w.ctx.aisha, w, { key: testKey('Next') })
      const copy = (status: string) => sql`insert into paystack_connections (organization_id,
          entity_id, mode, secret_key_ciphertext, secret_key_key_id, secret_key_last4,
          secret_key_hash, settlement_account_id, account_ref, dva_status, buyers_expected,
          prepared_by_user_id)
        select organization_id, entity_id, mode, secret_key_ciphertext, secret_key_key_id,
          secret_key_last4, '\\x01'::bytea, settlement_account_id, account_ref, dva_status, 0,
          prepared_by_user_id from paystack_connections
        where organization_id = ${w.org.id} and status = ${status}`
      const pending = await refused(tx, copy('pending'))
      expect(pending).not.toBeNull()
    }))

  it('are never deleted or truncated; events are kept as received', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      expect(
        await refused(tx, sql`delete from paystack_connections where id = ${connectionId}`),
      ).toMatchObject({ constraint: 'paystack_connections_flow', detail: 'delete' })
      await tx.execute(sql`insert into provider_events (organization_id, entity_id,
        connection_id, account_ref, provider, event, reference, mode, payload)
        values (${w.org.id}, ${w.victoria.id}, ${connectionId}, ${connectionId}, 'paystack',
          'charge.success', 'ref-1', 'test', '{"event":"charge.success"}'::jsonb)`)
      for (const change of [
        sql`payload = '{}'::jsonb`,
        sql`account_ref = ${w.org.id}`,
        sql`reference = 'ref-2'`,
        sql`received_at = now() - interval '1 day'`,
      ]) {
        expect(
          await refused(tx, sql`update provider_events set ${change} where reference = 'ref-1'`),
        ).toMatchObject({ constraint: 'provider_events_kept' })
      }
      // Slice 12's processing fields move (a final status says when: 0125).
      await tx.execute(
        sql`update provider_events set status = 'queued', attempts = 1, processed_at = now()
          where reference = 'ref-1'`,
      )
      expect(
        await refused(tx, sql`delete from provider_events where reference = 'ref-1'`),
      ).toMatchObject({ constraint: 'provider_events_kept' })
      const guarded = await truncateGuardedTables(tx)
      expect(guarded).toEqual(expect.arrayContaining(['paystack_connections', 'provider_events']))
    }))

  it('name the connection’s own lineage and mode on every event', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const insert = (accountRef: string, mode: string) => sql`insert into provider_events
        (organization_id, entity_id, connection_id, account_ref, provider, event, reference,
          mode, payload)
        values (${w.org.id}, ${w.victoria.id}, ${connectionId}, ${accountRef}, 'paystack',
          'charge.success', 'ref-x', ${mode}::paystack_mode, '{}'::jsonb)`
      expect(await refused(tx, insert(w.org.id, 'test'))).toMatchObject({
        constraint: 'provider_events_connection_fk',
      })
      expect(await refused(tx, insert(connectionId, 'live'))).toMatchObject({
        constraint: 'provider_events_connection_fk',
      })
    }))

  it('scrub a buyer’s personal fields from an event once, keeping the money, audited', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const payload = {
        event: 'charge.success',
        data: {
          reference: 'ref-s',
          amount: 2550000000,
          currency: 'NGN',
          paid_at: '2026-12-30T09:00:00.000Z',
          customer: {
            customer_code: 'CUS_1',
            first_name: 'Adaeze',
            last_name: 'Okonkwo',
            email: 'adaeze.okonkwo@example.com',
            phone: '+2348031234567',
          },
          authorization: {
            channel: 'dedicated_nuban',
            sender_name: 'ADAEZE OKONKWO',
            sender_bank_account_number: '0123456789',
            receiver_bank_account_number: '9930000737',
            narration: 'Unit A-02 from Adaeze',
          },
        },
      }
      const [stored] = (
        await tx.execute<{ id: string }>(sql`insert into provider_events (organization_id,
          entity_id, connection_id, account_ref, provider, event, reference, mode, payload)
          values (${w.org.id}, ${w.victoria.id}, ${connectionId}, ${connectionId}, 'paystack',
            'charge.success', 'ref-s', 'test', ${JSON.stringify(payload)}::jsonb) returning id`)
      ).rows
      if (!stored) throw new Error('no event')
      // Any other payload change is still refused, scrub flag or not.
      expect(
        await refused(
          tx,
          sql`update provider_events set payload = '{}'::jsonb,
          personal_data_scrubbed_at = now() where id = ${stored.id}`,
        ),
      ).toMatchObject({ constraint: 'provider_events_kept' })
      expect(await scrubProviderEvent(tx, w.org.id, stored.id, SYSTEM_ACTOR)).toBe(true)
      expect(await scrubProviderEvent(tx, w.org.id, stored.id, SYSTEM_ACTOR)).toBe(false)
      const [after] = (
        await tx.execute<{ payload: unknown; at: string | null }>(sql`select payload,
          personal_data_scrubbed_at::text as at from provider_events where id = ${stored.id}`)
      ).rows
      expect(after?.at).not.toBeNull()
      expect(after?.payload).toEqual({
        event: 'charge.success',
        data: {
          reference: 'ref-s',
          amount: 2550000000,
          currency: 'NGN',
          paid_at: '2026-12-30T09:00:00.000Z',
          customer: { customer_code: 'CUS_1' },
          authorization: {
            channel: 'dedicated_nuban',
            receiver_bank_account_number: '9930000737',
          },
        },
      })
      const audits = await auditsOf(tx, w.org.id, 'finance.paystack.event_scrubbed')
      expect(audits).toHaveLength(1)
      expect(JSON.stringify(audits)).not.toContain('Adaeze')
      // Once scrubbed, nothing moves it back.
      expect(
        await refused(
          tx,
          sql`update provider_events set personal_data_scrubbed_at = null
          where id = ${stored.id}`,
        ),
      ).toMatchObject({ constraint: 'provider_events_kept' })
    }))

  it('give a gateway account to one Paystack account only', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await connected(w)
      const [first] = await connections(tx, w.org.id)
      await tx.execute(sql`update paystack_connections set status = 'disconnected', ended_at = now()
        where organization_id = ${w.org.id} and status = 'live'`)
      // A different Paystack account (its own lineage) approved onto the first one's gateway.
      const { pendingId } = await prepareAs(w.ctx.aisha, w, {
        key: testKey('Other').replace('sk_test_', 'sk_live_'),
        deps: { liveKeys: true },
      })
      expect(
        await refused(
          tx,
          sql`update paystack_connections set status = 'live',
          gateway_account_id = ${first?.gateway_account_id ?? null}, approved_at = now()
          where id = ${pendingId}`,
        ),
      ).toMatchObject({ constraint: 'paystack_connections_gateway', detail: 'gateway_taken' })
    }))

  it('send a live connection only to its own company’s live naira bank account', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      expect(
        await refused(
          tx,
          sql`update paystack_connections set settlement_account_id = ${w.access}
          where id = ${connectionId}`,
        ),
      ).not.toBeNull()
      const [gw] = (await connections(tx, w.org.id)).map((r) => r.gateway_account_id)
      expect(
        await refused(
          tx,
          sql`update paystack_connections set settlement_account_id = ${gw}
          where id = ${connectionId}`,
        ),
      ).toMatchObject({ constraint: 'paystack_connections_gateway', detail: 'account_unavailable' })
    }))
})

describe('1180 Paystack clearing', T, () => {
  it('refuses direct lines before any gateway is under it (journal_lines_valid, 0121)', () =>
    withRollback(async (tx) => {
      const m = await manualWorld(tx)
      const clearing = await m.accountId('1180')
      const error = await refusedLedger(tx, (inner) =>
        writeEntry(inner, m.org, {
          entityId: m.victoria.id,
          sourceType: 'receipt',
          event: 'recorded',
          lines: [dr(clearing, '100.00'), cr(m.prepaid, '100.00')],
        }),
      )
      expect((error as { cause?: { constraint?: string; detail?: string } }).cause).toMatchObject({
        constraint: 'journal_lines_valid',
        detail: 'bank_parent',
      })
    }))
})
