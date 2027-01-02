import { PAY_LINK_WHY, paystackCompaniesInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { paymentInstructions } from '@/modules/payments/payment-instructions'
import { setCompany, setSwitch } from '@/platform/operations/paystack-switches'
import type { PlatformActor } from '@/platform/platform-audit'
import { withRollback } from '@/test/db'
import { createEntity, createOrganization, createSuperAdmin } from '@/test/factories'
import { disconnectPaystack } from './disconnect'
import { processEvent } from './money/events'
import { type MoneyWorld, moneyWorld, paystackReceipts } from './money/money.test-world'
import { linkFactsBySales, takesCardNow } from './money/pay-links'
import { testKey, WEB_ORIGIN } from './paystack.test-world'
import { paystackCompanies } from './read'
import { paystackStopped } from './stops'
import { printableVirtualAccount } from './virtual-accounts/printable'

// Turning Paystack off from the console (three ways to get paid, plan §9a tests; B6), at the
// gates: while off nothing new is charged or made (no card, no buyer account printed or created);
// money already on its way is still receipted; another company is untouched; reconnecting while
// stopped stays stopped. Through the real services and the console's own operations.

const T = { timeout: 120_000 }
const ALL_ON = { has: () => true }
const WORDS = 'Card payments are paused while we check something.'

async function staff(tx: DbOrTx): Promise<PlatformActor> {
  const admin = await createSuperAdmin(tx)
  return { userId: admin.id, name: admin.name, channel: 'console', operator: 'test' }
}

const everyone = (tx: DbOrTx, actor: PlatformActor, isOn: boolean) =>
  setSwitch(tx, actor, {
    scope: 'all',
    isOn,
    reason: 'Paystack incident INC-42',
    ...(!isOn && { customerMessage: WORDS }),
  })

const company = (
  tx: DbOrTx,
  actor: PlatformActor,
  w: MoneyWorld,
  stop: boolean,
  entityId?: string,
) =>
  setCompany(
    tx,
    actor,
    {
      organizationId: w.org.id,
      entityId: entityId ?? w.victoria.id,
      customerMessage: stop ? WORDS : 'Paystack is back on. Thank you for your patience.',
      reason: 'Chargebacks under review (internal)',
    },
    stop,
  )

/** What a buyer could be offered now: a card, their own account printed. */
async function offered(tx: DbOrTx, w: MoneyWorld) {
  const [facts] = await linkFactsBySales(tx, w.org.id, [w.adaezeSale])
  if (!facts) throw new Error('no facts')
  const account = await printableVirtualAccount(
    tx,
    w.org.id,
    { entityId: w.victoria.id, contactId: w.adaeze.id, currency: 'NGN' },
    { features: ALL_ON, liveKeys: false },
  )
  return {
    card: takesCardNow(facts, { features: ALL_ON, liveKeys: false }),
    paused: facts.paystackPaused,
    account: account?.accountNumber ?? null,
  }
}

/** A buyer with no account yet, so the runner has something to make. */
async function newBuyer(w: MoneyWorld) {
  const b = await w.buyer('Chidi Eze')
  await w.sell('A-03', b.id)
  await w.seed()
  return b
}

describe('all Paystack off for everyone', T, () => {
  it('stops cards, printed accounts and new accounts, and says why on the sale page', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const actor = await staff(tx)
      expect(await offered(tx, w)).toEqual({
        card: true,
        paused: false,
        account: w.adaezeVa.accountNumber,
      })
      await everyone(tx, actor, false)
      expect(await offered(tx, w)).toEqual({ card: false, paused: true, account: null })
      // Staff still see it on the sale, marked (decision 4); letters and the payment page don't.
      const staffView = await w
        .client(w.grace.user)
        .client.paystack.saleAccount({ subscriptionId: w.adaezeSale })
      expect(staffView).toMatchObject({
        accountNumber: w.adaezeVa.accountNumber,
        pausedByVento: true,
      })
      const letter = await paymentInstructions(
        tx,
        { organizationId: w.org.id, features: ALL_ON },
        { entityId: w.victoria.id, currency: 'NGN', number: 1, contactId: w.adaeze.id },
        { liveKeys: false },
      )
      expect(letter.accounts.map((a) => a.accountNumber)).not.toContain(w.adaezeVa.accountNumber)
      await newBuyer(w)
      expect((await w.run()).outcome).toBe('stopped')
      const made = await tx.execute(sql`select 1 from virtual_accounts
        where organization_id = ${w.org.id} and status = 'active'`)
      expect(made.rows).toHaveLength(1)
      const page = await w.client(w.grace.user).client.paystack.payLink({
        subscriptionId: w.adaezeSale,
      })
      // With the payment page on, the link still prints: the page shows the bank account.
      expect(page.url).not.toBeNull()
    }))

  it('comes back when turned on again, and the runner carries on where it stopped', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const actor = await staff(tx)
      await everyone(tx, actor, false)
      const chidi = await newBuyer(w)
      expect((await w.run()).outcome).toBe('stopped')
      await everyone(tx, actor, true)
      expect(await offered(tx, w)).toMatchObject({ card: true, paused: false })
      const run = await w.run()
      expect(run).toMatchObject({ outcome: 'done', assigned: 1 })
      const r = await tx.execute<{ status: string }>(sql`select status::text as status
        from virtual_accounts where organization_id = ${w.org.id} and contact_id = ${chidi.id}`)
      expect(r.rows[0]?.status).toBe('active')
    }))

  it('still receipts a transfer to a buyer’s own account that arrives while off', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      await everyone(tx, await staff(tx), false)
      const v = w.transfer('2500000.00')
      const id = await w.store(v)
      expect(await processEvent(w.deps(w.answer(v)), w.org.id, id)).toBe('verified')
      const [receipt, ...more] = await paystackReceipts(tx, w.org.id)
      expect(more).toEqual([])
      expect(receipt).toMatchObject({
        subscription_id: w.adaezeSale,
        amount: '2500000.00',
        method: 'bank_transfer',
        status: 'recorded',
      })
    }))

  it('names the words staff chose on every company’s card, never the reason', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      await everyone(tx, await staff(tx), false)
      const page = await paystackCompanies(w.ctx.owner, paystackCompaniesInput.parse({}), {
        webOrigin: WEB_ORIGIN,
      })
      for (const card of page.items) {
        expect(card.paused).toMatchObject({ by: 'everyone', message: WORDS })
      }
      expect(JSON.stringify(page)).not.toContain('INC-42')
    }))
})

describe('one company stopped', T, () => {
  it('stops that company only: the other company and another organization are untouched', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const other = await createOrganization(tx)
      const otherEntity = (await createEntity(tx, other)).id
      const actor = await staff(tx)
      await company(tx, actor, w, true)
      expect(await offered(tx, w)).toEqual({ card: false, paused: true, account: null })
      expect(await paystackStopped(tx, w.org.id, w.parkview.id)).toBe(false)
      expect(await paystackStopped(tx, other.id, otherEntity)).toBe(false)
      const page = await paystackCompanies(w.ctx.owner, paystackCompaniesInput.parse({}), {
        webOrigin: WEB_ORIGIN,
      })
      const byId = new Map(page.items.map((c) => [c.entity.id, c.paused]))
      expect(byId.get(w.victoria.id)).toMatchObject({ by: 'company', message: WORDS })
      expect(byId.get(w.parkview.id)).toBeNull()
      expect(JSON.stringify(page)).not.toContain('(internal)')
    }))

  it("doesn't touch this company when another organization's company is stopped", () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const other = await moneyWorld(tx)
      await company(tx, await staff(tx), other, true)
      expect(await offered(tx, w)).toMatchObject({ card: true, paused: false })
      expect(await offered(tx, other)).toMatchObject({ card: false, paused: true })
    }))

  it('stays stopped through a disconnect and a reconnect with another key', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      await company(tx, await staff(tx), w, true)
      const live = await tx.execute<{ id: string; version: number }>(sql`select id, version
        from paystack_connections where organization_id = ${w.org.id} and status = 'live'`)
      const head = live.rows[0]
      if (!head) throw new Error('not connected')
      await disconnectPaystack(w.ctx.tunde, { connectionId: head.id, version: head.version })
      await w.connect({ key: testKey('Again') })
      expect(await offered(tx, w)).toMatchObject({ card: false, paused: true, account: null })
      await w.seed()
      expect((await w.run()).outcome).toBe('stopped')
    }))

  it('still receipts a transfer that arrives while the company is stopped', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      await company(tx, await staff(tx), w, true)
      const v = w.transfer('1000000.00')
      const id = await w.store(v)
      expect(await processEvent(w.deps(w.answer(v)), w.org.id, id)).toBe('verified')
      expect(await paystackReceipts(tx, w.org.id)).toHaveLength(1)
    }))
})

describe('both controls together', T, () => {
  it('any off wins: everyone back on keeps a stopped company stopped, and the reverse', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const actor = await staff(tx)
      await company(tx, actor, w, true)
      await everyone(tx, actor, false)
      await everyone(tx, actor, true)
      expect(await offered(tx, w)).toMatchObject({ card: false, paused: true })
      await everyone(tx, actor, false)
      await company(tx, actor, w, false)
      expect(await offered(tx, w)).toMatchObject({ card: false, paused: true })
      await everyone(tx, actor, true)
      expect(await offered(tx, w)).toMatchObject({ card: true, paused: false })
    }))
})

describe('the seam for Vento’s Paystack (V4)', T, () => {
  it('keeps a `vento` connection off until its own switch is on; `own` ignores that switch', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const actor = await staff(tx)
      const before = await tx.execute<{ on: boolean }>(sql`select exists (select 1 from
        paystack_switches where scope = 'vento') as on`)
      // Only when no other test committed a `vento` row (the race test may have).
      if (!before.rows[0]?.on) {
        expect(await paystackStopped(tx, w.org.id, w.victoria.id, 'vento')).toBe(true)
        await setSwitch(tx, actor, { scope: 'vento', isOn: true, reason: 'Vento collections live' })
      }
      const ventoOn = await tx.execute<{ on: boolean }>(sql`select s.is_on as on
        from paystack_switches s where s.scope = 'vento' and not exists (select 1 from
          paystack_switches n where n.scope = s.scope and n.previous_id = s.id)`)
      expect(await paystackStopped(tx, w.org.id, w.victoria.id, 'vento')).toBe(!ventoOn.rows[0]?.on)
      expect(await paystackStopped(tx, w.org.id, w.victoria.id, 'own')).toBe(false)
      await company(tx, actor, w, true)
      expect(await paystackStopped(tx, w.org.id, w.victoria.id, 'vento')).toBe(true)
    }))

  it('answers a pay link’s why in plain words', () => {
    expect(PAY_LINK_WHY.paused('Victoria Gardens Dev. Ltd')).toBe(
      "Vento Real Estate has paused Paystack for Victoria Gardens Dev. Ltd, so card payments aren't taken.",
    )
  })
})
