import { PAY_LINK_WHY } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { env } from '@/env'
import { factsOf, payUrlsOf, type ReminderSale } from '@/modules/payments/reminders/reminder-facts'
import { loadStatementForSystem } from '@/modules/payments/statement/statement-snapshot'
import { TODAY } from '@/modules/sales/sales.test-world'
import { keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { countingDb } from '@/test/counting-db'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { type MoneyWorld, moneyWorld } from './money.test-world'
import { cardOnly } from './pay.test-world'
import { type LinkFacts, linkFactsBySales, payLinkOf, payLinksFor, whyNoLink } from './pay-links'

// Finance slice 12 PR 2 (plan §9 "Pay links"; decision 0090): one link per sale, made on first
// use and the same ever after; printed only where it may take a card (naira, open, the company
// connected, the buyer's email); a batch costs the same queries for one sale or many; statements
// carry it; key rotation re-seals it under the same address; 0127 keeps it.

const T = { timeout: 120_000 }

// Slice 12's card-only links: the payment page (B2) off. With it on: the B2 describe in
// pay-links.access.test.ts, and src/public/pay.page.test.ts for the page itself.
const world = async (tx: DbOrTx) => {
  const w = await moneyWorld(tx)
  await cardOnly(tx, w)
  return { ...w, tx }
}
type W = MoneyWorld & { tx: DbOrTx }

const linkRows = async (w: W) =>
  (
    await w.tx.execute<{ n: number }>(sql`select count(*)::int as n from payment_links
      where organization_id = ${w.org.id}`)
  ).rows[0]?.n ?? 0

async function replica(tx: DbOrTx, q: ReturnType<typeof sql>) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('paystack.payLink', T, () => {
  it('makes the link once: the same address every time, one row', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const c = clientAs(tx, w.tunde.user).client
      const first = await c.paystack.payLink({ subscriptionId: w.adaezeSale })
      expect(first.url).toMatch(new RegExp(`^${env.WEB_ORIGIN}/pay/[A-Za-z0-9_-]{22}$`))
      const again = await c.paystack.payLink({ subscriptionId: w.adaezeSale })
      expect(again).toEqual(first)
      expect(await payLinkOf(tx, w.org.id, w.adaezeSale)).toBe(first.url)
      expect(await linkRows(w)).toBe(1)
      // The token itself is never stored: only its hash and a sealed copy.
      const raw = await tx.execute(
        sql`select * from payment_links where organization_id = ${w.org.id}`,
      )
      const token = first.url?.split('/pay/')[1] ?? ''
      expect(JSON.stringify(raw.rows)).not.toContain(token)
    }))

  it('says why a sale has none, and makes none', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const c = clientAs(tx, w.tunde.user).client
      await replica(tx, sql`update contacts set email = null where id = ${w.adaeze.id}`)
      expect(await c.paystack.payLink({ subscriptionId: w.adaezeSale })).toEqual({
        url: null,
        why: PAY_LINK_WHY.noEmail('Adaeze Okonkwo'),
      })
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '2000.00' } })
      const out = await c.paystack.payLink({ subscriptionId: gbp })
      expect(out).toEqual({
        url: null,
        why: expect.stringMatching(/is in GBP\. Card links take naira only\.$/),
      })
      expect(await linkRows(w)).toBe(0)
    }))

  it('a cancelled sale no longer takes payments', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const c = clientAs(tx, w.tunde.user).client
      await replica(
        tx,
        sql`update subscriptions set status = 'cancelled' where id = ${w.adaezeSale}`,
      )
      expect(await c.paystack.payLink({ subscriptionId: w.adaezeSale })).toEqual({
        url: null,
        why: expect.stringMatching(/no longer takes payments\.$/),
      })
    }))
})

describe('whyNoLink', () => {
  const facts = (o: Partial<LinkFacts> = {}): LinkFacts => ({
    linkId: null,
    organizationId: 'o',
    entityId: 'e',
    subscriptionId: 's',
    number: 'SUB-0001',
    reference: 'SUB0001R',
    currency: 'NGN',
    status: 'active',
    contactId: 'c',
    buyerName: 'Adaeze Okonkwo',
    email: 'a@example.com',
    unitNumber: 'A-02',
    projectName: 'Victoria Gardens',
    companyName: 'Victoria Gardens Dev. Ltd',
    companyRc: null,
    companyArchived: false,
    connection: { id: 'k', accountRef: 'r', mode: 'test' },
    paystackPaused: false,
    ...o,
  })
  // The card's rules: everything on but the payment page (slice 12 as built).
  const on = { features: { has: (k: string) => k !== 'finance.payment_page' }, liveKeys: false }
  const page = { features: { has: (k: string) => k === 'finance.payment_page' }, liveKeys: false }

  it('with the payment page on, any sale that takes money prints one, with or without Paystack', () => {
    expect(whyNoLink(facts({ connection: null }), page)).toBeNull()
    expect(whyNoLink(facts({ email: null }), page)).toBeNull()
    expect(whyNoLink(facts({ currency: 'USD' }), page)).toBeNull()
    expect(whyNoLink(facts(), { ...page, liveKeys: true })).toBeNull()
    expect(whyNoLink(facts({ companyArchived: true }), page)).toBe(PAY_LINK_WHY.ended('SUB-0001'))
    expect(whyNoLink(facts({ status: 'cancelled' }), page)).toBe(PAY_LINK_WHY.ended('SUB-0001'))
    expect(whyNoLink(facts({ status: 'completed' }), page)).toBe(PAY_LINK_WHY.paid('SUB-0001'))
  })

  it('is null when it may print, and names each reason otherwise', () => {
    expect(whyNoLink(facts(), on)).toBeNull()
    expect(whyNoLink(facts({ connection: null }), on)).toBe(
      PAY_LINK_WHY.notConnected('Victoria Gardens Dev. Ltd'),
    )
    expect(whyNoLink(facts(), { features: { has: () => false }, liveKeys: false })).toBe(
      PAY_LINK_WHY.notConnected('Victoria Gardens Dev. Ltd'),
    )
    expect(whyNoLink(facts(), { ...on, liveKeys: true })).toBe(
      PAY_LINK_WHY.testMode('Victoria Gardens Dev. Ltd'),
    )
    expect(
      whyNoLink(facts({ connection: { id: 'k', accountRef: 'r', mode: 'live' } }), {
        ...on,
        liveKeys: true,
      }),
    ).toBeNull()
    expect(whyNoLink(facts({ companyArchived: true }), on)).toBe(PAY_LINK_WHY.ended('SUB-0001'))
    expect(whyNoLink(facts({ status: 'offered' }), on)).toBeNull()
    expect(whyNoLink(facts({ status: 'completed' }), on)).toBe(PAY_LINK_WHY.paid('SUB-0001'))
    expect(whyNoLink(facts({ currency: 'USD' }), on)).toBe(PAY_LINK_WHY.notNaira('SUB-0001', 'USD'))
    expect(whyNoLink(facts({ email: null }), on)).toBe(PAY_LINK_WHY.noEmail('Adaeze Okonkwo'))
  })
})

describe('links on documents', T, () => {
  it('a batch costs the same queries for one sale or many', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const more = [
        await w.sell('A-03', w.chidi.id),
        await w.sell('C-01', w.adaeze.id),
        await w.sell('C-02', w.chidi.id),
      ]
      const one = countingDb(tx)
      await payLinksFor(one.db, w.org.id, [w.adaezeSale])
      const many = countingDb(tx)
      const links = await payLinksFor(many.db, w.org.id, more)
      expect(links.size).toBe(3)
      expect(many.calls.length).toBe(one.calls.length)
      // Made already: one read of the sales, one of the links.
      const again = countingDb(tx)
      await payLinksFor(again.db, w.org.id, [w.adaezeSale, ...more])
      expect(again.calls.length).toBeLessThan(one.calls.length)
    }))

  it('a reminder stores only that it offered the link; the address is read when it is sent', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await w.sell('A-03', w.chidi.id)
      const sale = { number: 'SUB-0001', unitNumber: 'A-02', projectName: 'P', companyName: 'C' }
      const facts = factsOf(sale as ReminderSale, [], null, TODAY, true)
      expect(facts.payLink).toBe(true)
      expect(JSON.stringify(facts)).not.toContain('/pay/')
      expect(factsOf(sale as ReminderSale, [], null, TODAY)).not.toHaveProperty('payLink')
      const urls = await payUrlsOf(tx, [
        { organizationId: w.org.id, subscriptionId: w.adaezeSale, facts },
        {
          organizationId: w.org.id,
          subscriptionId: other,
          facts: { ...facts, payLink: undefined },
        },
      ])
      expect([...urls.keys()]).toEqual([w.adaezeSale])
      expect(urls.get(w.adaezeSale)).toBe(await payLinkOf(tx, w.org.id, w.adaezeSale))
    }))

  it('none with finance.paystack off', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      expect((await payLinksFor(tx, w.org.id, [w.adaezeSale])).size).toBe(0)
      expect(await linkRows(w)).toBe(0)
    }))

  it('a new statement prints the link under How to pay', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const st = await loadStatementForSystem(
        tx,
        { id: w.org.id, name: w.org.name },
        w.adaezeSale,
        TODAY,
      )
      const url = await payLinkOf(tx, w.org.id, w.adaezeSale)
      expect(url).toBeDefined()
      expect(st.snapshot.paymentInstructions.payUrl).toBe(url)
    }))

  it('key rotation re-seals every link: same address, the new key', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const before = await payLinkOf(tx, w.org.id, w.adaezeSale)
      const keyOf = async () =>
        (
          await tx.execute<{ k: string; h: Buffer }>(sql`select token_key_id as k, token_hash as h
            from payment_links where organization_id = ${w.org.id}`)
        ).rows[0]
      const old = await keyOf()
      const done = await rotateDataKey(tx, w.org.id, keyring())
      expect(done?.paymentLinks).toBe(1)
      const now = await keyOf()
      expect(now?.k).not.toBe(old?.k)
      expect(now?.h.equals(old?.h ?? Buffer.alloc(0))).toBe(true)
      expect(await payLinkOf(tx, w.org.id, w.adaezeSale)).toBe(before)
    }))
})

describe('0127: links and checkouts are kept', T, () => {
  const refused = async (tx: DbOrTx, q: ReturnType<typeof sql>, constraint: string) => {
    await tx.execute(sql`savepoint g`)
    let caught: { cause?: { constraint?: string } } | null = null
    try {
      await tx.execute(q)
    } catch (e) {
      caught = e as { cause?: { constraint?: string } }
    }
    await tx.execute(sql`rollback to savepoint g`)
    expect(caught?.cause?.constraint).toBe(constraint)
  }

  it("a link's hash, sale and company never change; a link is never deleted", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await payLinkOf(tx, w.org.id, w.adaezeSale)
      const where = sql`organization_id = ${w.org.id}`
      await refused(
        tx,
        sql`update payment_links set token_hash = sha256('x') where ${where}`,
        'payment_links_kept',
      )
      await refused(
        tx,
        sql`update payment_links set token_key_id = gen_random_uuid() where ${where}`,
        'payment_links_kept',
      )
      await refused(tx, sql`delete from payment_links where ${where}`, 'payment_links_kept')
    }))

  it("a checkout's amount and reference never change; a final status is final", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const [f] = await linkFactsBySales(tx, w.org.id, [w.adaezeSale])
      await payLinkOf(tx, w.org.id, w.adaezeSale)
      const [f2] = await linkFactsBySales(tx, w.org.id, [w.adaezeSale])
      if (!f || !f2?.linkId) throw new Error('no link')
      const r = await tx.execute<{ id: string }>(sql`
        with n as (select uuidv7() as id)
        insert into paystack_checkouts (id, organization_id, entity_id, subscription_id, link_id,
          connection_id, account_ref, mode, reference, amount, expires_at, next_check_at)
        select n.id, ${w.org.id}, ${w.victoria.id}, ${w.adaezeSale}, ${f2.linkId}, ${w.live.id},
          ${w.live.account_ref}, ${w.live.mode}::paystack_mode, 'vnt-' || n.id::text, 5000,
          now() + interval '1 day', now() + interval '2 minutes'
        from n returning id`)
      const id = r.rows[0]?.id
      const where = sql`organization_id = ${w.org.id} and id = ${id}`
      await refused(
        tx,
        sql`update paystack_checkouts set amount = 1 where ${where}`,
        'paystack_checkouts_flow',
      )
      await refused(
        tx,
        sql`delete from paystack_checkouts where ${where}`,
        'paystack_checkouts_flow',
      )
      await tx.execute(sql`update paystack_checkouts set attempts = 2 where ${where}`)
      await refused(
        tx,
        sql`update paystack_checkouts set attempts = 1 where ${where}`,
        'paystack_checkouts_flow',
      )
      await tx.execute(sql`update paystack_checkouts set status = 'expired', next_check_at = null
        where ${where}`)
      await refused(
        tx,
        sql`update paystack_checkouts set status = 'open', next_check_at = now() where ${where}`,
        'paystack_checkouts_flow',
      )
      // Expired becomes paid only with its own transaction (a late payment), never by hand.
      await refused(
        tx,
        sql`update paystack_checkouts set status = 'paid' where ${where}`,
        'paystack_checkouts_flow',
      )
      // A failed checkout never reached Paystack: final.
      const failed = await tx.execute<{ id: string }>(sql`
        with n as (select uuidv7() as id)
        insert into paystack_checkouts (id, organization_id, entity_id, subscription_id, link_id,
          connection_id, account_ref, mode, reference, amount, expires_at, next_check_at)
        select n.id, ${w.org.id}, ${w.victoria.id}, ${w.adaezeSale}, ${f2.linkId}, ${w.live.id},
          ${w.live.account_ref}, ${w.live.mode}::paystack_mode, 'vnt-' || n.id::text, 5000,
          now() + interval '1 day', now() + interval '2 minutes'
        from n returning id`)
      const f3 = sql`organization_id = ${w.org.id} and id = ${failed.rows[0]?.id}`
      await tx.execute(sql`update paystack_checkouts set status = 'failed', next_check_at = null
        where ${f3}`)
      await refused(
        tx,
        sql`update paystack_checkouts set status = 'paid' where ${f3}`,
        'paystack_checkouts_flow',
      )
    }))

  it("a virtual account's last requery only moves forward", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const where = sql`organization_id = ${w.org.id} and id = ${w.adaezeVa.id}`
      await tx.execute(sql`update virtual_accounts set requeried_at = now() where ${where}`)
      await refused(
        tx,
        sql`update virtual_accounts set requeried_at = now() - interval '1 hour' where ${where}`,
        'virtual_accounts_flow',
      )
      await refused(
        tx,
        sql`update virtual_accounts set requeried_at = null where ${where}`,
        'virtual_accounts_flow',
      )
    }))
})
