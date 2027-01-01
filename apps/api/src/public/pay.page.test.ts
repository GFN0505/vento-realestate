import {
  addDays,
  dueDateText,
  lagosTodayIso,
  moneyText,
  paymentReference,
  PAY_PAGE_WORDS as W,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts } from '@/db/schema'
import { env } from '@/env'
import { createFakeTransport } from '@/integrations/paystack/fake'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackFailure, scriptedGateway } from '@/integrations/paystack/scripted'
import { pgErrorCode } from '@/lib/errors'
import { createRateLimiter } from '@/lib/rate-limit'
import { type PayWorld, payWorld } from '@/modules/finance/paystack/money/pay.test-world'
import { shift } from '@/modules/payments/reminders/reminders.test-world'
import { keepShownAccounts } from '@/modules/payments/shown-accounts'
import { countingDb } from '@/test/counting-db'
import { withRollback } from '@/test/db'
import { createOrganization, setOverride } from '@/test/factories'

// Three ways to get paid B2 (plan §10 "Payment page", §3 rules 1, 2, 4, 8, §8.9; decision 0091):
// with `finance.payment_page` the page opens for any sale that takes money, bank account first,
// with or without Paystack and in the sale's own currency; each set of bank details shown is
// kept, append-only, and a change is said; Pay sends the buyer back to the bank account when
// Paystack doesn't answer. The buyer's own virtual account is never drawn (slice 12's rule). Dead links stay the neutral 404. The card page with the flag off is
// pay.routes.test.ts's (its world turns the page off). No test reaches Paystack.

const T = { timeout: 120_000 }

const page = (tx: DbOrTx, o: Parameters<typeof payWorld>[1] = {}) =>
  payWorld(tx, { page: true, ...o })

/** The buyer's details and their own account's name never reach the page (it's theirs). */
const NEVER_SHOWN = ['Adaeze', 'Okonkwo', 'adaeze.', 'VENTO/', 'CUS_', '+234']

function expectNoBuyer(html: string) {
  for (const word of NEVER_SHOWN) expect(html).not.toContain(word)
}

async function replica(tx: DbOrTx, q: SQL) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

const get = async (w: PayWorld, token: string) => {
  const res = await w.app.request(`/pay/${token}`)
  return { status: res.status, html: await res.text() }
}

const shownRows = async (w: PayWorld) =>
  (
    await w.db.execute<{ accounts: { accounts: { accountNumber: string }[] } }>(sql`
      select accounts from payment_page_accounts where organization_id = ${w.org.id}
      order by first_shown_at, id`)
  ).rows

const noPaystack = (w: PayWorld) =>
  setOverride(w.db, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })

/** The sale's payment reference, as the page and documents print it. */
const referenceOf = async (w: PayWorld, saleId: string) => {
  const r = await w.db.execute<{ n: number }>(sql`select number as n from subscriptions
    where id = ${saleId}`)
  return paymentReference(r.rows[0]?.n ?? 0)
}

describe('GET /pay/:token with the payment page', T, () => {
  it('leads with the bank account, reference and amount; other ways closed; no buyer details', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const { status, html } = await get(w, token)
      expect(status).toBe(200)
      const bank = html.indexOf(`<h2>${W.payInto}</h2>`)
      const other = html.indexOf(`<details><summary>${W.otherWays}</summary>`)
      expect(bank).toBeGreaterThan(html.indexOf('class="big"'))
      expect(other).toBeGreaterThan(bank)
      expect(html).toMatch(/<dt>Bank<\/dt><dd><span class="v" id="b0-bank">Wema Bank<\/span>/)
      expect(html).toContain('id="b0-number">0123456789</span>')
      expect(html).toContain(`id="reference">${await referenceOf(w, w.adaezeSale)}</span>`)
      expect(html).toContain('id="amount-due">₦25,500,000.00</span>')
      expect(html).toContain('data-value="25500000.00"')
      expect(html).toContain(W.putReference)
      // Copy is drawn hidden: the script shows it, so the page works without scripts.
      expect(html.match(/class="copy"[^>]* hidden>/g)?.length).toBe(
        html.match(/class="copy"/g)?.length,
      )
      // Other ways: the card form only. The buyer's own account is a line, never its number.
      expect(html.slice(other)).toContain(`<h3>${W.byCard}</h3>`)
      expect(html.slice(bank, other)).toContain(W.ownAccountToo)
      expect(html.slice(other)).toContain(`action="/pay/${token}"`)
      expect(html).not.toContain('Narration')
      // B3a: "I've sent it" under the bank details, before the other ways.
      expect(html.indexOf('<details id="sent">')).toBeGreaterThan(bank)
      expect(html.indexOf('<details id="sent">')).toBeLessThan(other)
      expectNoBuyer(html)
    }))

  it('opens without Paystack: the bank account only, no card and no own account', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await noPaystack(w)
      const { status, html } = await get(w, token)
      expect(status).toBe(200)
      expect(html).toContain('id="b0-number">0123456789</span>')
      expect(html).not.toContain('id="payform"')
      expect(html).not.toContain(W.otherWays)
      // A post anyway (a page left open as the card went): the bank account, nothing started.
      const post = await w.post(token, '50000')
      expect(post.status).toBe(422)
      const answer = await post.text()
      expect(answer).toContain('id="b0-number">0123456789</span>')
      expect(answer).not.toContain('id="payform"')
      expectNoBuyer(html)
    }))

  it('opens for a buyer with no email: the bank account, no card', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await replica(tx, sql`update contacts set email = null where id = ${w.adaeze.id}`)
      const { status, html } = await get(w, token)
      expect(status).toBe(200)
      expect(html).toContain(W.payInto)
      expect(html).not.toContain('id="payform"')
    }))

  it('opens for a foreign-currency sale: its own currency’s account and amount, no card', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '2000.00' } })
      const token = await w.tokenOf(gbp)
      const { status, html } = await get(w, token)
      expect(status).toBe(200)
      expect(html).toContain('id="b0-bank">Wema Bank GBP</span>')
      expect(html).toContain('GB29NWBK60161331926819')
      expect(html).not.toContain('0123456789')
      expect(html).toMatch(/<p class="big">£[\d,]+\.\d{2}<\/p>/)
      expect(html).toContain(`id="reference">${await referenceOf(w, gbp)}</span>`)
      expect(html).not.toContain('id="payform"')
      expect(html).not.toContain(W.otherWays)
    }))

  it('a company with no account shown: details follow, the other ways open', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await replica(
        tx,
        sql`update collection_accounts set show_on_letters = false
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} and kind = 'bank'`,
      )
      const { status, html } = await get(w, token)
      expect(status).toBe(200)
      expect(html).toContain(`${w.victoria.name} ${W.detailsFollow}`)
      expect(html).not.toContain('<h2>')
      expect(html).toContain(`<details open><summary>${W.otherWays}</summary>`)
      expect(await shownRows(w)).toHaveLength(0)
    }))

  it('keeps each set shown once, and says when the details changed since the first', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      expect((await get(w, token)).html).not.toContain('These bank details changed')
      expect((await get(w, token)).status).toBe(200)
      expect(await shownRows(w)).toHaveLength(1)
      await tx.insert(collectionAccounts).values({
        organizationId: w.org.id,
        entityId: w.victoria.id,
        bankCode: '058',
        bankName: 'GTBank',
        accountName: 'Collections',
        accountNumber: '0555000111',
        currency: 'NGN',
        createdByUserId: w.org.owner.id,
      })
      const changed = `These bank details changed on ${dueDateText(lagosTodayIso())}.`
      const second = (await get(w, token)).html
      expect(second).toContain(changed)
      expect(second).toContain('id="b1-number">0555000111</span>')
      // Two accounts: the heading says one of them, each box names its bank, and so does Copy.
      expect(second).toContain(`<h2>${W.bankHeading('NGN', true)}</h2>`)
      expect(second).toContain('<h3>GTBank</h3>')
      expect(second).toContain('aria-label="Copy account number, gtbank"')
      expect((await get(w, token)).html).toContain(changed)
      const rows = await shownRows(w)
      expect(rows.map((r) => r.accounts.accounts.map((a) => a.accountNumber))).toEqual([
        ['0123456789'],
        ['0123456789', '0555000111'],
      ])
    }))

  it('every dead cause is still the neutral 404, and keeps nothing', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const gone = await (await w.app.request(`/pay/${'A'.repeat(22)}`)).text()
      const neutral = (s: string) => s.replace(/nonce="[^"]*"/g, '')
      const dead = async (change: SQL, undo: SQL) => {
        await replica(tx, change)
        const res = await w.app.request(`/pay/${token}`)
        expect(res.status).toBe(404)
        expect(neutral(await res.text())).toBe(neutral(gone))
        await replica(tx, undo)
      }
      await dead(
        sql`update subscriptions set status = 'cancelled' where id = ${w.adaezeSale}`,
        sql`update subscriptions set status = 'offered' where id = ${w.adaezeSale}`,
      )
      await dead(
        sql`update entities set status = 'archived', archived_at = now() where id = ${w.victoria.id}`,
        sql`update entities set status = 'active', archived_at = null where id = ${w.victoria.id}`,
      )
      expect(await shownRows(w)).toHaveLength(0)
    }))

  it('with the flag off, no Paystack or a foreign sale is the 404 again (slice 12)', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const gbp = await w.tokenOf(await w.offer('A-03', w.chidi.id, { fx: { rate: '2000.00' } }))
      await setOverride(tx, w.org, {
        kind: 'release',
        key: 'finance.payment_page',
        enabled: false,
      })
      expect((await get(w, gbp)).status).toBe(404)
      const card = await get(w, token)
      expect(card.status).toBe(200)
      expect(card.html).toContain(W.orTransfer)
      expect(card.html).not.toContain(W.payInto)
      await noPaystack(w)
      expect((await get(w, token)).status).toBe(404)
      expect(await shownRows(w)).toHaveLength(0)
    }))

  it('a buyer with their own account: one line says so, the number never shows', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const { accountNumber } = await w.va(w.adaeze.id)
      const { html } = await get(w, await w.tokenOf())
      expect(html).toContain(W.ownAccountToo)
      expect(html).not.toContain(accountNumber)
      expectNoBuyer(html)
    }))

  it('labels the amount from the schedule: next due until the day, due now on it', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const r = await tx.execute<{ first: string }>(sql`select min(due_on)::text as first
        from schedule_rows where subscription_id = ${w.adaezeSale}`)
      const first = r.rows[0]?.first ?? ''
      const today = lagosTodayIso()
      const toTomorrow = Math.round(
        (Date.parse(addDays(today, 1)) - Date.parse(first)) / 86_400_000,
      )
      await shift(tx, w.adaezeSale, toTomorrow)
      expect((await get(w, token)).html).toContain(
        `<p class="due">${W.nextDue(addDays(today, 1))}</p>`,
      )
      await shift(tx, w.adaezeSale, -1)
      expect((await get(w, token)).html).toContain(`<p class="due">${W.dueNow}</p>`)
    }))

  it('a HEAD request keeps no shown set (nobody saw it)', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const res = await w.app.request(`/pay/${await w.tokenOf()}`, { method: 'HEAD' })
      expect(res.status).toBe(200)
      expect(await shownRows(w)).toHaveLength(0)
    }))

  it('reads a fixed number of times, however many accounts are shown', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const count = async () => {
        const c = countingDb(tx)
        const app = appOn(w, c.db)
        expect((await app.request(`/pay/${token}`)).status).toBe(200)
        return c.calls.length
      }
      const one = await count()
      for (const n of ['0555000111', '0555000112', '0555000113']) {
        await tx.insert(collectionAccounts).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          bankCode: '058',
          bankName: 'GTBank',
          accountName: 'Collections',
          accountNumber: n,
          currency: 'NGN',
          createdByUserId: w.org.owner.id,
        })
      }
      expect(await count()).toBe(one)
      // The link, plan and release stages, money, brand, logo, accounts, the shown set, own account.
      expect(one).toBeLessThanOrEqual(14)
    }))
})

/** The world's app on another database handle or transport. */
function appOn(w: PayWorld, db: DbOrTx, transport: PaystackTransport = w.transport, o = {}) {
  return createApp({
    db: db as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: w.mailer,
    storage: w.storage,
    paystack: transport,
    webhookFollowUp: null,
    rateLimiter: createRateLimiter(false),
    publicRateLimiter: createRateLimiter(false),
    ...o,
  })
}

/** The fake Paystack, except that starting a checkout never answers. */
function silentStart(): PaystackTransport {
  const fake = createFakeTransport({ origin: env.WEB_ORIGIN })
  return {
    kind: 'scripted',
    bind: (key, scope) => ({
      ...fake.bind(key, scope),
      initializeTransaction: () => new Promise(() => {}),
    }),
  }
}

const postOn = (app: ReturnType<typeof createApp>, token: string, amount: string) =>
  app.request(`/pay/${token}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: env.WEB_ORIGIN },
    body: new URLSearchParams({ amount }).toString(),
  })

describe('POST /pay/:token with the payment page', T, () => {
  it('starts the card checkout from Other ways to pay', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const res = await w.post(token, '50000')
      expect(res.status).toBe(303)
      expect((await w.checkoutOf(w.referenceOf(res))).status).toBe('open')
    }))

  it('an amount it can’t take: the words, with Other ways to pay open', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const res = await w.post(token, '12.345')
      expect(res.status).toBe(422)
      const html = await res.text()
      expect(html).toContain(`<details open><summary>${W.otherWays}</summary>`)
      expect(html).toContain(W.amountUnreadable)
      expect(html).toContain(W.payInto)
    }))

  /** Pay on `app`, then the page Paystack's silence sends the buyer back to. */
  async function downPage(w: PayWorld, app: ReturnType<typeof createApp>, token: string) {
    const res = await postOn(app, token, '50000')
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(`/pay/${token}?down=1`)
    const back = await w.app.request(`/pay/${token}?down=1`)
    expect(back.status).toBe(200)
    return back.text()
  }

  it('Paystack not answering in time: back to the bank account and the amount, checked later', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const app = appOn(w, tx, silentStart(), { payStartBudgetMs: 50 })
      const html = await downPage(w, app, token)
      expect(html).toContain(W.cardDown.replaceAll("'", '&#39;'))
      expect(html).toContain(`<a class="again" href="/pay/${token}">${W.tryCardAgain}</a>`)
      expect(html).toContain('id="b0-number">0123456789</span>')
      // The amount before fees: what's due, not what was typed for the card.
      expect(html).toContain(`id="amount-due">${moneyText('25500000.00', 'NGN')}</span>`)
      expect(html).not.toContain('id="payform"')
      // The checkout stays open with its first check due, so the sweep still checks it.
      const r = await tx.execute<{ status: string; due: boolean }>(sql`
        select status::text as status, next_check_at is not null as due from paystack_checkouts
        where organization_id = ${w.org.id}`)
      expect(r.rows).toEqual([{ status: 'open', due: true }])
    }))

  it('Paystack refusing: the same bank fallback', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const refuse = scriptedGateway({
        initializeTransaction: [paystackFailure('rejected', 400)],
      })
      const html = await downPage(w, appOn(w, tx, refuse), token)
      expect(html).toContain(W.cardDownTitle.replaceAll("'", '&#39;'))
    }))

  it('the transport throwing: the same fallback, never the 503', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const fake = createFakeTransport({ origin: env.WEB_ORIGIN })
      const throwing: PaystackTransport = {
        kind: 'scripted',
        bind: (key, scope) => ({
          ...fake.bind(key, scope),
          initializeTransaction: () => {
            throw new Error('socket hang up')
          },
        }),
      }
      const html = await downPage(w, appOn(w, tx, throwing), token)
      expect(html).toContain(W.cardDownTitle.replaceAll("'", '&#39;'))
    }))

  it('our side throwing while starting (the database): the same fallback', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      // Every read the page makes works; the checkout's own insert fails.
      const dialect = new PgDialect()
      const broken = new Proxy(tx, {
        get(target, prop, receiver) {
          if (prop !== 'execute') return Reflect.get(target, prop, receiver)
          return (q: SQL) =>
            dialect.sqlToQuery(q).sql.includes('insert into paystack_checkouts')
              ? Promise.reject(new Error('connection lost'))
              : target.execute(q)
        },
      })
      const html = await downPage(w, appOn(w, broken), token)
      expect(html).toContain(W.cardDownTitle.replaceAll("'", '&#39;'))
    }))

  it('the ?down page without a card now (Paystack off) has no warning', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await noPaystack(w)
      const html = await (await w.app.request(`/pay/${token}?down=1`)).text()
      expect(html).not.toContain(W.tryCardAgain)
      expect(html).toContain('id="b0-number">0123456789</span>')
    }))
})

describe('payment_page_accounts', T, () => {
  async function refusal(tx: DbOrTx, statement: SQL) {
    try {
      await tx.transaction((s) => s.execute(statement))
      return null
    } catch (error) {
      const cause = (error as { cause?: { constraint?: string } }).cause
      return { code: pgErrorCode(error), constraint: cause?.constraint }
    }
  }

  it('refuses every change and removal', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      await get(w, await w.tokenOf())
      const guard = { code: '23514', constraint: 'payment_page_accounts_append_only' }
      const q = (s: SQL) => refusal(tx, s)
      const mine = sql`organization_id = ${w.org.id}`
      expect(
        await q(sql`update payment_page_accounts set first_shown_at = now() where ${mine}`),
      ).toMatchObject(guard)
      expect(await q(sql`delete from payment_page_accounts where ${mine}`)).toMatchObject(guard)
      // With transfer_notices (0138) and paid_twice_checks (0139) pointing here, all go in one
      // statement, and a guard refuses.
      expect(
        await q(sql`truncate payment_page_accounts, transfer_notices, paid_twice_checks`),
      ).toMatchObject({
        code: '23514',
        constraint: expect.stringMatching(
          /^(payment_page_accounts_append_only|transfer_notices_flow|paid_twice_checks_flow)$/,
        ),
      })
      expect(await shownRows(w)).toHaveLength(1)
    }))

  it('keeps sets apart per organization: another’s link can’t take a row, or be read', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      await get(w, await w.tokenOf())
      const other = await createOrganization(tx)
      const link = await tx.execute<{ id: string; entity_id: string }>(sql`
        select id, entity_id from payment_links where organization_id = ${w.org.id}`)
      const mine = link.rows[0]
      if (!mine) throw new Error('no link')
      const banks = [{ bankName: 'Wema Bank', accountName: 'X', accountNumber: '0123456789' }]
      await expect(
        tx.transaction((s) =>
          keepShownAccounts(
            s,
            { organizationId: other.id, entityId: mine.entity_id, linkId: mine.id },
            'NGN',
            banks,
          ),
        ),
      ).rejects.toMatchObject({ cause: { code: '23503' } })
      // A company of the same organization that isn't the link's is refused too.
      await expect(
        tx.transaction((s) =>
          keepShownAccounts(
            s,
            { organizationId: w.org.id, entityId: w.parkview.id, linkId: mine.id },
            'NGN',
            banks,
          ),
        ),
      ).rejects.toMatchObject({ cause: { code: '23503' } })
      const theirs = await tx.execute(sql`select 1 from payment_page_accounts
        where organization_id = ${other.id}`)
      expect(theirs.rows).toHaveLength(0)
    }))
})
