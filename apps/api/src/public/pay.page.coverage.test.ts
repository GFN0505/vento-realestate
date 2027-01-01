import { addDays, maskedEmail, PAY_PAGE_WORDS as W } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import { type DbOrTx, db } from '@/db/client'
import { collectionAccounts } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { createFakeTransport } from '@/integrations/paystack/fake'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackFailure, scriptedGateway } from '@/integrations/paystack/scripted'
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import { payWorld } from '@/modules/finance/paystack/money/pay.test-world'
import { payLinkOf } from '@/modules/finance/paystack/money/pay-links'
import { statementsWorld } from '@/modules/finance/statements/statements.test-world'
import { subscriptionMoney } from '@/modules/payments/money-read'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { shift } from '@/modules/payments/reminders/reminders.test-world'
import { keepShownAccounts } from '@/modules/payments/shown-accounts'
import { TODAY } from '@/modules/sales/sales.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'

// Three ways to get paid B2, the cases pay.page.test.ts leaves: every sale status, two first
// views at once, another organization's link, the flag toggled between views, the page's figure
// against the statement matcher's, no buyer details on any page, and another site's post.

const T = { timeout: 120_000 }

const page = (tx: DbOrTx) => payWorld(tx, { page: true })

async function replica(tx: DbOrTx, q: SQL) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

const count = async (tx: DbOrTx, organizationId: string, table: 'accounts' | 'checkouts') => {
  const name = sql.raw(table === 'accounts' ? 'payment_page_accounts' : 'paystack_checkouts')
  const r = await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${name}
    where organization_id = ${organizationId}`)
  return r.rows[0]?.n
}

function appOn(o: {
  db: DbOrTx
  transport?: PaystackTransport
  limiter?: RateLimiter
  startBudgetMs?: number
}) {
  const limiter = o.limiter ?? createRateLimiter(false)
  return createApp({
    db: o.db as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: createMemoryTransport(),
    storage: createMemoryStorage(),
    paystack: o.transport ?? createFakeTransport({ origin: env.WEB_ORIGIN }),
    webhookFollowUp: null,
    rateLimiter: limiter,
    publicRateLimiter: limiter,
    ...(o.startBudgetMs && { payStartBudgetMs: o.startBudgetMs }),
  })
}

const read = async (app: ReturnType<typeof createApp>, path: string, init?: RequestInit) => {
  const res = await app.request(path, init)
  return { status: res.status, html: await res.text() }
}

const form = (amount: string, headers: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
  body: new URLSearchParams({ amount }).toString(),
})

describe('Try again, and a sale only a transfer can pay', T, () => {
  it('Try again from Paystack opens Other ways to pay, where the kept amount is', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const reference = w.referenceOf(await w.post(token, '5000'))
      const res = await read(w.app, `/pay/${token}?from=${reference}`)
      expect(res.html).toContain('value="5,000.00"')
      expect(res.html).toContain(`<details open><summary>${W.otherWays}</summary>`)
    }))

  it('a foreign sale with no account in its currency: details will follow, nothing else', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf(await w.offer('A-03', w.chidi.id, { fx: { rate: '2000.00' } }))
      await replica(
        tx,
        sql`update collection_accounts set show_on_letters = false
          where organization_id = ${w.org.id} and currency = 'GBP'`,
      )
      const res = await read(w.app, `/pay/${token}`)
      expect(res.status).toBe(200)
      expect(res.html).toContain(W.detailsFollow)
      expect(res.html).not.toContain('<details')
      expect(res.html).not.toContain('0123456789')
      expect(await count(tx, w.org.id, 'accounts')).toBe(0)
    }))
})

describe('every sale status', T, () => {
  it.each([
    ['offered', 200, sql`status = 'offered'`],
    ['active', 200, sql`status = 'active', activated_at = now()`],
    ['completed', 404, sql`status = 'completed', activated_at = now(), completed_at = now()`],
    ['lapsed', 404, sql`status = 'lapsed', lapsed_at = now()`],
    ['cancelled', 404, sql`status = 'cancelled'`],
    ['defaulted', 404, sql`status = 'defaulted', activated_at = now()`],
  ])('%s answers %i', (_, status, set) =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await replica(tx, sql`update subscriptions set ${set} where id = ${w.adaezeSale}`)
      const res = await read(w.app, `/pay/${token}`)
      expect(res.status).toBe(status)
      expect(res.html.includes('0123456789')).toBe(status === 200)
      expect(await count(tx, w.org.id, 'accounts')).toBe(status === 200 ? 1 : 0)
    }),
  )

  it('a sale with nothing left to pay says so and shows no account', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const money = await subscriptionMoney(
        tx,
        w.org.id,
        [{ id: w.adaezeSale, currency: 'NGN' }],
        TODAY,
      )
      const balance = money.get(w.adaezeSale)?.balance ?? ''
      await w.record(w.tunde.user, w.adaezeSale, balance, { email: false })
      await replica(
        tx,
        sql`update subscriptions set status = 'active', completed_at = null
          where id = ${w.adaezeSale}`,
      )
      const res = await read(w.app, `/pay/${token}`)
      expect(res.status).toBe(200)
      expect(res.html).toContain('Nothing')
      expect(res.html).not.toContain('0123456789')
      expect(await count(tx, w.org.id, 'accounts')).toBe(0)
    }))
})

describe('two views at once (committed rows)', T, () => {
  it('ten concurrent first views of one link keep exactly one set', async () => {
    const w = await db.transaction((tx) => payWorld(tx, { page: true }))
    const token = (await payLinkOf(db, w.org.id, w.adaezeSale))?.split('/pay/')[1] ?? ''
    const app = appOn({ db })
    const seen = await Promise.all(Array.from({ length: 10 }, () => read(app, `/pay/${token}`)))
    expect(seen.map((s) => s.status)).toEqual(Array(10).fill(200))
    expect(await count(db, w.org.id, 'accounts')).toBe(1)
  })

  it('a second insert that waits on the first still gets the first one’s row', async () => {
    const w = await db.transaction((tx) => payWorld(tx, { page: true }))
    await payLinkOf(db, w.org.id, w.adaezeSale)
    const r = await db.execute<{ id: string; entity_id: string }>(sql`
      select id, entity_id from payment_links where organization_id = ${w.org.id}`)
    const link = {
      organizationId: w.org.id,
      entityId: r.rows[0]?.entity_id ?? '',
      linkId: r.rows[0]?.id ?? '',
    }
    const banks = [{ bankName: 'Wema Bank', accountName: 'VG', accountNumber: '0123456789' }]
    let second: ReturnType<typeof keepShownAccounts> | undefined
    const first = await db.transaction(async (tx) => {
      const kept = await keepShownAccounts(tx, link, 'NGN', banks)
      second = keepShownAccounts(db, link, 'NGN', banks)
      // Wait until the second insert is blocked on the first's uncommitted row.
      await expect
        .poll(
          async () =>
            (
              await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock'
                and query like '%payment_page_accounts%'`)
            ).rows[0]?.n,
        )
        .toBeGreaterThan(0)
      return kept
    })
    expect(await second).toEqual({ id: first?.id, changedAt: null })
    expect(await count(db, w.org.id, 'accounts')).toBe(1)
  })
})

describe('another organization or company', T, () => {
  it('each link shows only its own company’s accounts and keeps its own rows', () =>
    withRollback(async (tx) => {
      const a = await page(tx)
      const b = await page(tx)
      await replica(
        tx,
        sql`update collection_accounts set account_number = '0999888777'
          where organization_id = ${b.org.id} and id = ${b.wema}`,
      )
      const aPage = await read(a.app, `/pay/${await a.tokenOf()}`)
      const bPage = await read(a.app, `/pay/${await b.tokenOf()}`)
      expect(aPage.html).toContain('0123456789')
      expect(aPage.html).not.toContain('0999888777')
      expect(bPage.html).toContain('0999888777')
      expect(bPage.html).not.toContain('0123456789')
      // Parkview's account (same organization, another company) is on neither.
      expect(aPage.html + bPage.html).not.toContain('0987654321')
      expect(await count(tx, a.org.id, 'accounts')).toBe(1)
      expect(await count(tx, b.org.id, 'accounts')).toBe(1)
    }))

  it('another link’s checkout reference on the done page is the neutral 404', () =>
    withRollback(async (tx) => {
      const a = await page(tx)
      const b = await page(tx)
      const reference = a.referenceOf(await a.post(await a.tokenOf(), '50000'))
      const res = await read(a.app, `/pay/${await b.tokenOf()}/done?reference=${reference}`)
      expect(res.status).toBe(404)
      expect(res.html).not.toContain('₦50,000')
    }))
})

describe('the flag toggled between views', T, () => {
  it('off shows the card page and keeps nothing; back on compares with the first set', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const flag = (enabled: boolean) =>
        tx.execute(sql`update organization_overrides set enabled = ${enabled}
          where organization_id = ${w.org.id} and key = 'finance.payment_page'`)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.payment_page', enabled: true })
      expect((await read(w.app, `/pay/${token}`)).html).toContain(W.payInto)
      await flag(false)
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
      const off = await read(w.app, `/pay/${token}`)
      expect(off.html).toContain(W.orTransfer)
      expect(off.html).not.toContain(W.payInto)
      expect(off.html).not.toContain('These bank details changed')
      expect(await count(tx, w.org.id, 'accounts')).toBe(1)
      await flag(true)
      expect((await read(w.app, `/pay/${token}`)).html).toContain('These bank details changed')
      expect(await count(tx, w.org.id, 'accounts')).toBe(2)
    }))
})

describe('the amount to send and the statement matcher, the same day', T, () => {
  async function onPage(tx: DbOrTx, change: 'none' | 'part_paid' | 'second_due_today') {
    const w = await statementsWorld(tx)
    if (change === 'part_paid') await w.record(w.tunde.user, w.sale, '1000000.50')
    if (change === 'second_due_today') {
      const r = await tx.execute<{ due: string }>(sql`select due_on::text as due from schedule_rows
        where subscription_id = ${w.sale} order by due_on offset 1 limit 1`)
      const due = Date.parse(r.rows[0]?.due ?? TODAY)
      await shift(tx, w.sale, Math.round((Date.parse(TODAY) - due) / 86_400_000))
    }
    const token = (await payLinkOf(tx, w.org.id, w.sale))?.split('/pay/')[1] ?? ''
    const { html } = await read(appOn({ db: tx }), `/pay/${token}`)
    const amount = /data-value="([\d.]+)"/.exec(html)?.[1] ?? ''
    const reference = /id="reference">([^<]+)</.exec(html)?.[1] ?? ''
    return { w, amount, reference }
  }

  const proposalFor = async (
    w: Awaited<ReturnType<typeof statementsWorld>>,
    narration: string,
    credit: string,
  ) => {
    const id = await w.importLines([{ narration, credit, on: TODAY }], { closing: '0.00' })
    return (await w.only(id)).proposal
  }

  it.each(['none', 'part_paid', 'second_due_today'] as const)(
    'a transfer of the page’s figure with its reference is Exact (%s)',
    (change) =>
      withRollback(async (tx) => {
        const { w, amount, reference } = await onPage(tx, change)
        expect(Number(amount)).toBeGreaterThan(0)
        expect(await proposalFor(w, reference, amount)).toBe('exact')
      }),
  )

  it('counts the instalment due today, on top of the overdue one', () =>
    withRollback(async (tx) => {
      const { w, amount } = await onPage(tx, 'second_due_today')
      const r = await tx.execute<{ owed: string }>(sql`select sum(amount)::numeric(14,2)::text as
        owed from schedule_rows where subscription_id = ${w.sale} and due_on <= ${TODAY}::date`)
      expect(amount).toBe(r.rows[0]?.owed)
    }))

  it('leaves out the instalment due tomorrow', () =>
    withRollback(async (tx) => {
      const { w } = await onPage(tx, 'second_due_today')
      await shift(tx, w.sale, 1)
      const token = (await payLinkOf(tx, w.org.id, w.sale))?.split('/pay/')[1] ?? ''
      const { html } = await read(appOn({ db: tx }), `/pay/${token}`)
      const r = await tx.execute<{ owed: string }>(sql`select sum(amount)::numeric(14,2)::text as
        owed from schedule_rows where subscription_id = ${w.sale}
        and due_on <= ${addDays(TODAY, 0)}::date`)
      expect(html).toContain(`data-value="${r.rows[0]?.owed}"`)
    }))

  it('after the deposit, the figure is what the schedule says next', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await w.record(w.tunde.user, w.sale, DEPOSIT)
      const token = (await payLinkOf(tx, w.org.id, w.sale))?.split('/pay/')[1] ?? ''
      const { html } = await read(appOn({ db: tx }), `/pay/${token}`)
      const r = await tx.execute<{ next: string }>(sql`select amount::text as next
        from schedule_rows where subscription_id = ${w.sale} order by due_on offset 1 limit 1`)
      expect(html).toContain(`data-value="${r.rows[0]?.next}"`)
    }))
})

describe('no buyer details on any page', T, () => {
  const PRIVATE = ['adaeze', 'okonkwo', '8030000001', 'victoria gardens/', 'cus_', '@example.com']
  const expectNoBuyer = (html: string) => {
    for (const word of PRIVATE) expect(html.toLowerCase()).not.toContain(word)
  }

  it('bank first, refused amount, Paystack refusing, other site, unknown and too many', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const own = { origin: env.WEB_ORIGIN }
      const refusing = scriptedGateway({
        initializeTransaction: [paystackFailure('rejected', 400)],
      })
      const tight = { ...createRateLimiter(true), hit: () => 30 } as RateLimiter
      const answers = [
        await read(w.app, `/pay/${token}`),
        await read(w.app, `/pay/${token}`, form('abc', own)),
        await read(appOn({ db: tx, transport: refusing }), `/pay/${token}`, form('50000', own)),
        await read(w.app, `/pay/${token}`, form('50000', { origin: 'https://evil.example' })),
        await read(w.app, `/pay/${'B'.repeat(22)}`),
        await read(appOn({ db: tx, limiter: tight }), `/pay/${token}`),
      ]
      // Paystack refusing sends the buyer back to the page by GET (review 10): a 303, no body.
      expect(answers.map((a) => a.status)).toEqual([200, 422, 303, 403, 404, 429])
      for (const a of answers) expectNoBuyer(a.html)
    }))

  it('the done page masks the email', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const reference = w.referenceOf(await w.post(token, '50000'))
      w.pay(reference)
      const res = await read(w.app, `/pay/${token}/done?reference=${reference}`)
      await w.settled()
      expect(res.status).toBe(200)
      expect(res.html).toContain(maskedEmail('adaeze.okonkwo@example.com'))
      expect(res.html).not.toContain('adaeze.okonkwo@')
      expect(res.html.toLowerCase()).not.toContain('okonkwo')
    }))

  // Owner's rule from slice 12: the buyer's own account is named after them and stays off the
  // public page, number included.
  it('the buyer’s own virtual account number is not on the page', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const { accountNumber } = await w.va(w.adaeze.id)
      const res = await read(w.app, `/pay/${await w.tokenOf()}`)
      expect(res.html).not.toContain(accountNumber)
    }))
})

describe('a post from another site', T, () => {
  it.each([
    ['another origin', { origin: 'https://evil.example' }],
    ['a null origin', { origin: 'null' }],
    ['cross-site', { origin: env.WEB_ORIGIN, 'sec-fetch-site': 'cross-site' }],
    ['same-site, not same-origin', { origin: env.WEB_ORIGIN, 'sec-fetch-site': 'same-site' }],
  ] as [string, Record<string, string>][])('%s is refused and starts nothing', (_, headers) =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const res = await read(w.app, `/pay/${await w.tokenOf()}`, form('50000', headers))
      expect(res.status).toBe(403)
      expect(res.html).not.toContain('0123456789')
      expect(await count(tx, w.org.id, 'checkouts')).toBe(0)
    }),
  )
})
