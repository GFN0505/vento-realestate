import { preparePaystackInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { paystackFailure, paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createGatewayAccount } from '@/test/factories'
import {
  acceptingGateway,
  auditsOf,
  connected,
  connections,
  depsOf,
  KEY,
  paystackWorld,
  prepareAs,
  TEST_BANK,
  testKey,
} from './paystack.test-world'
import { overDvaLimit, preparePaystack } from './prepare'
import { sameAccountOf } from './same-account'

// **Test connection** (Finance slice 11 plan §2 rule 3, §9 "Prepare"; decision 0087): nothing is
// stored until Paystack accepts the key; then the key is sealed onto a pending row with what the
// test found, and only its mode and last 4 are ever shown or audited.

const T = { timeout: 60_000 }

describe('preparing a Paystack connection', T, () => {
  it('seals an accepted key onto a pending row, with the test’s findings and mode', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const gateway = acceptingGateway()
      const out = await prepareAs(w.ctx.aisha, w, { transport: gateway })
      expect(out).toMatchObject({
        mode: 'test',
        keyLast4: 'a91c',
        dva: { status: 'available', bankName: 'Test Bank', message: null },
        sameAccount: null,
        buyersExpected: 0,
        overLimit: false,
      })
      const [row] = await connections(tx, w.org.id)
      expect(row).toMatchObject({
        id: out.pendingId,
        status: 'pending',
        account_ref: out.pendingId,
        dva_bank_slug: 'test-bank',
        settlement_account_id: w.wema,
      })
      expect(row?.secret_key_ciphertext?.includes(Buffer.from(KEY))).toBe(false)
      expect(gateway.calls.map((c) => c.method).sort()).toEqual(['checkKey', 'providers'])
      expect(gateway.left()).toEqual({})
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.tested')
      expect(audit?.metadata).toMatchObject({ mode: 'test', keyLast4: 'a91c' })
      expect(JSON.stringify(audit)).not.toContain(KEY)
    }))

  it('refuses a malformed key and a live key where live keys are off, calling nobody', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const gateway = scriptedGateway()
      const bad = { entityId: w.victoria.id, secretKey: 'sk_test_x', settlementAccountId: w.wema }
      await expect(preparePaystack(w.ctx.aisha, bad, depsOf(gateway))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'key_format' },
      })
      await expect(
        prepareAs(w.ctx.aisha, w, { key: KEY.replace('sk_test_', 'sk_live_'), transport: gateway }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'live_keys_off' } })
      expect(gateway.calls).toEqual([])
      expect(await connections(tx, w.org.id)).toEqual([])
    }))

  it('takes a live key where live keys are on', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const gateway = scriptedGateway({
        checkKey: [paystackOk({ currencies: ['NGN'] })],
        providers: [paystackOk([{ slug: 'wema-bank', bankName: 'Wema Bank', bankId: '20' }])],
      })
      const out = await prepareAs(w.ctx.aisha, w, {
        key: KEY.replace('sk_test_', 'sk_live_'),
        transport: gateway,
        deps: { liveKeys: true },
      })
      expect(out).toMatchObject({ mode: 'live', dva: { bankName: 'Wema Bank' } })
      expect((await connections(tx, w.org.id))[0]?.dva_bank_slug).toBe('wema-bank')
    }))

  it('stores nothing when Paystack refuses the key, or doesn’t answer', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const refused = scriptedGateway({
        checkKey: [paystackFailure('rejected', 401, 'Invalid key')],
        providers: [paystackFailure('rejected', 401, 'Invalid key')],
      })
      await expect(prepareAs(w.ctx.aisha, w, { transport: refused })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'key_rejected' },
      })
      const down = scriptedGateway({
        checkKey: [paystackFailure('unavailable', 0, 'timeout')],
        providers: [paystackOk([TEST_BANK])],
      })
      await expect(prepareAs(w.ctx.aisha, w, { transport: down })).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        data: { reason: 'provider_unavailable' },
      })
      const slowProviders = scriptedGateway({
        checkKey: [paystackOk({ currencies: ['NGN'] })],
        providers: [paystackFailure('unavailable', 503, 'Down')],
      })
      await expect(prepareAs(w.ctx.aisha, w, { transport: slowProviders })).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
      })
      expect(await connections(tx, w.org.id)).toEqual([])
      expect(await auditsOf(tx, w.org.id, 'finance.paystack.tested')).toEqual([])
    }))

  it('stores virtual accounts as unavailable, with Paystack’s words, when it offers none', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const gateway = scriptedGateway({
        checkKey: [paystackOk({ currencies: ['NGN'] })],
        providers: [paystackFailure('refused', 400, 'Dedicated NUBAN not available')],
      })
      const out = await prepareAs(w.ctx.aisha, w, { transport: gateway })
      expect(out.dva).toEqual({
        status: 'unavailable',
        bankName: null,
        message: 'Dedicated NUBAN not available',
      })
      expect((await connections(tx, w.org.id))[0]).toMatchObject({
        dva_status: 'unavailable',
        dva_bank_slug: null,
      })
    }))

  it('counts the buyers with open naira sales once each, leaving foreign-currency sales out', () =>
    withRollback(async (tx) => {
      const r = await receiptsWorld(tx)
      await r.offer('A-02', r.adaeze.id)
      await r.offer('A-03', r.adaeze.id)
      await r.offer('C-01', r.chidi.id, {
        listPrice: '98000000.00',
        fx: { rate: '1550.00', currency: 'USD' },
      })
      const ctx = await contextFor(tx, r.tunde.user, r.org)
      const input = preparePaystackInput.parse({
        entityId: r.victoria.id,
        secretKey: KEY,
        settlementAccountId: r.wema,
      })
      const out = await preparePaystack(ctx, input, depsOf(acceptingGateway()))
      expect(out).toMatchObject({ buyersExpected: 1, overLimit: false })
    }))

  it('flags more buyers than Paystack’s documented 1,000 a business', () => {
    expect(overDvaLimit(1000)).toBe(false)
    expect(overDvaLimit(1001)).toBe(true)
  })

  it('counts a first connection as such, and a later key in the same mode as the same account', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const first = await connected(w)
      const out = await prepareAs(w.ctx.aisha, w, { key: testKey('Rotated') })
      expect(out.sameAccount).toBe(true)
      const rows = await connections(tx, w.org.id)
      expect(rows.find((r) => r.id === out.pendingId)?.account_ref).toBe(first.connectionId)
    }))

  it('counts a key in the other mode as a different Paystack account, with its own lineage', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await connected(w)
      const gateway = acceptingGateway()
      const out = await prepareAs(w.ctx.aisha, w, {
        key: testKey('Live').replace('sk_test_', 'sk_live_'),
        transport: gateway,
        deps: { liveKeys: true },
      })
      expect(out.sameAccount).toBe(false)
      const row = (await connections(tx, w.org.id)).find((r) => r.id === out.pendingId)
      expect(row?.account_ref).toBe(out.pendingId)
      expect(gateway.calls.map((c) => c.method)).not.toContain('fetchCustomer')
    }))

  it('refuses a key already pending or live for another company, naming it', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await prepareAs(w.ctx.aisha, w)
      const gateway = scriptedGateway()
      await expect(
        prepareAs(w.ctx.aisha, w, {
          entityId: w.parkview.id,
          account: w.access,
          transport: gateway,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'key_in_use' },
        message:
          'This key is already connected for Victoria Gardens Dev. Ltd. Each company connects its own Paystack account.',
      })
      expect(gateway.calls).toEqual([])
    }))

  it('refuses a key another company still holds on an ended connection, but not its own', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      await tx.execute(sql`update paystack_connections set status = 'disconnected',
        ended_at = now() where id = ${connectionId}`)
      await expect(
        prepareAs(w.ctx.aisha, w, { entityId: w.parkview.id, account: w.access }),
      ).rejects.toMatchObject({
        data: { reason: 'key_in_use' },
        message: expect.stringContaining('Victoria Gardens Dev. Ltd'),
      })
      // Victoria may connect its own old key again.
      expect((await prepareAs(w.ctx.aisha, w)).mode).toBe('test')
    }))

  it('takes a refused balance only when the providers call proved the key', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const proved = scriptedGateway({
        checkKey: [paystackFailure('refused', 403, 'Transfers not enabled')],
        providers: [paystackOk([TEST_BANK])],
      })
      expect((await prepareAs(w.ctx.aisha, w, { transport: proved })).mode).toBe('test')
      for (const balance of [
        paystackFailure('refused', 403, 'Transfers not enabled'),
        paystackFailure('not_found', 404, 'Not found'),
      ]) {
        const unproved = scriptedGateway({
          checkKey: [balance],
          providers: [paystackFailure('refused', 400, 'Dedicated NUBAN not available')],
        })
        await expect(
          prepareAs(w.ctx.aisha, w, { key: testKey('Unproved'), transport: unproved }),
        ).rejects.toMatchObject({
          code: 'SERVICE_UNAVAILABLE',
          message: "Paystack didn't answer. Try again in a minute.",
        })
      }
    }))

  it('refuses the live key again on its own company: changing where it settles is separate', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await connected(w)
      await expect(prepareAs(w.ctx.aisha, w)).rejects.toMatchObject({
        data: { reason: 'key_in_use' },
        message: 'This key is already connected for Victoria Gardens Dev. Ltd.',
      })
    }))

  it('replaces an unsent pending row when tested again, wiping the old key', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const first = await prepareAs(w.ctx.aisha, w)
      const again = await prepareAs(w.ctx.aisha, w)
      const rows = await connections(tx, w.org.id)
      expect(rows.map((r) => [r.id, r.status])).toEqual([
        [first.pendingId, 'cancelled'],
        [again.pendingId, 'pending'],
      ])
      expect(rows[0]).toMatchObject({
        secret_key_ciphertext: null,
        secret_key_key_id: null,
        secret_key_hash: null,
        secret_key_last4: 'a91c',
      })
      const [cancelled] = await auditsOf(tx, w.org.id, 'finance.paystack.cancelled')
      expect(cancelled?.metadata).toMatchObject({
        why: 'tested_again',
        connectionId: first.pendingId,
      })
    }))

  it('refuses a settlement account that is foreign, archived, another company’s or a gateway', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const usd = await bankAccount(tx, w.org, w.victoria.id, {
        bankName: 'Zenith Bank USD',
        number: 'ZENUSD00123',
        currency: 'USD',
      })
      const archived = await bankAccount(tx, w.org, w.victoria.id, {
        bankName: 'GTBank',
        number: '0011223344',
      })
      await tx.execute(sql`update collection_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id} where id = ${archived}`)
      const gateway = await createGatewayAccount(tx, {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        createdByUserId: w.org.owner.id,
      })
      for (const account of [usd, archived, w.access, gateway]) {
        const calls = scriptedGateway()
        await expect(
          prepareAs(w.ctx.aisha, w, { account, transport: calls }),
        ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_unavailable' } })
        expect(calls.calls).toEqual([])
      }
      expect(await connections(tx, w.org.id)).toEqual([])
    }))

  it('refuses another organization’s company as not found', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const other = await paystackWorld(tx)
      const input = preparePaystackInput.parse({
        entityId: other.victoria.id,
        secretKey: KEY,
        settlementAccountId: other.wema,
      })
      await expect(
        preparePaystack(w.ctx.aisha, input, depsOf(scriptedGateway())),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('same Paystack account or not (decision 0087)', () => {
  const dva = { dedicatedAccountId: '1234567', customerCode: 'CUS_1' }
  const found = paystackOk({
    id: '1234567',
    accountNumber: '9930000737',
    accountName: 'VENTO/ADAEZE OKONKWO',
    bankName: 'Test Bank',
    bankSlug: 'test-bank',
    active: true,
    customerCode: 'CUS_1',
  })
  const bind = (g: ReturnType<typeof scriptedGateway>) => g.bind(KEY)

  it('is the same account when the new key reads a virtual account', async () => {
    const g = scriptedGateway({ fetchDedicatedAccount: [found] })
    expect(await sameAccountOf(bind(g), { mode: 'test' }, 'test', dva)).toEqual({
      ok: true,
      same: true,
    })
  })

  it('falls back to a customer, and a 404 means a different account', async () => {
    const g = scriptedGateway({
      fetchCustomer: [paystackOk({ id: '1', code: 'CUS_1', email: 'a@example.com' })],
    })
    const byCustomer = { dedicatedAccountId: null, customerCode: 'CUS_1' }
    expect(await sameAccountOf(bind(g), { mode: 'test' }, 'test', byCustomer)).toEqual({
      ok: true,
      same: true,
    })
    const missing = scriptedGateway({ fetchDedicatedAccount: [paystackFailure('not_found', 404)] })
    expect(await sameAccountOf(bind(missing), { mode: 'test' }, 'test', dva)).toEqual({
      ok: true,
      same: false,
    })
  })

  it('is a different account in another mode, without asking', async () => {
    const g = scriptedGateway()
    expect(await sameAccountOf(bind(g), { mode: 'test' }, 'live', dva)).toEqual({
      ok: true,
      same: false,
    })
    expect(g.calls).toEqual([])
  })

  it('passes a refusal or an outage on, rather than guessing', async () => {
    const g = scriptedGateway({
      fetchDedicatedAccount: [paystackFailure('unavailable', 503)],
      fetchCustomer: [paystackFailure('unavailable', 503)],
    })
    expect(await sameAccountOf(bind(g), { mode: 'test' }, 'test', dva)).toMatchObject({ ok: false })
  })
})
