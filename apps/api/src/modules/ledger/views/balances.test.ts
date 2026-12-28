import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { booksWorld } from '../openings/books-start.test-world'
import { anyBooksStarted, ledgerBalanceOn } from './balances'
import { viewsWorld } from './views.test-world'

// Bank balances and Cash (Finance slice 4 plan §9 "Bank balances and Cash", decision 0073), through
// the router: Victoria Gardens started through the real path (Wema ··6789 ₦149,000,000 after a
// reversal and a covered reversal; Wema GBP £12,600 at ₦1,960; Wema USD empty), Parkview
// Residences SPV not started. Finance view sees them, Viewer included; never a member limited to projects.

const TIMEOUT = { timeout: 120_000 }
const VICTORIA_NGN = '173696000.00'
const PARKVIEW = 'Parkview Residences SPV Ltd'

describe('bank balances', TIMEOUT, () => {
  it('gives each bank account its ledger balance today, foreign at booked rates', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const c = clientAs(tx, w.tunde.user).client
      const out = await c.finance.collectionAccounts.balances({
        ids: [w.wema, w.vgGbp, w.access],
      })
      const by = new Map(out.items.map((i) => [i.collectionAccountId, i]))
      expect(by.get(w.wema)).toEqual({
        collectionAccountId: w.wema,
        balance: { ngn: '149000000.00', currency: null },
        lastEntryOn: TODAY,
        revaluedOn: null,
        laterBooked: false,
      })
      expect(by.get(w.vgGbp)?.balance).toEqual({
        ngn: '24696000.00',
        currency: { code: 'GBP', amount: '12600.00' },
      })
      // Parkview's books haven't started: its account is left out, and the company named.
      expect(by.has(w.access)).toBe(false)
      expect(out.notStarted).toEqual([{ entityId: w.parkview.id, name: PARKVIEW }])
      const ledger = await c.accounting.ledger.accountLines({
        entityId: w.victoria.id,
        accountId: await w.wemaChild(),
        from: w.S,
        to: TODAY,
      })
      expect(by.get(w.wema)?.balance.ngn).toBe(ledger.closing.ngn)
    }))

  it('reads a past day for the balance check', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const everyCompany = { entityIds: null, projectIds: null }
      const on = (day: string) =>
        ledgerBalanceOn(tx, {
          organizationId: w.org.id,
          member: everyCompany,
          collectionAccountId: w.wema,
          on: day,
        })
      expect(await on(w.S)).toEqual({
        balance: { ngn: '150000000.00', currency: null },
        lastEntryOn: w.S,
      })
      expect(await on(addDays(w.S, -1))).toEqual({
        balance: { ngn: '0.00', currency: null },
        lastEntryOn: null,
      })
      expect(
        await ledgerBalanceOn(tx, {
          organizationId: w.org.id,
          member: everyCompany,
          collectionAccountId: w.access,
          on: TODAY,
        }),
      ).toBeNull()
    }))

  it('reads one bank account’s ledger balance only within the member’s companies', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const wema = (
        organizationId: string,
        member: { entityIds: string[] | null; projectIds: string[] | null },
      ) => ledgerBalanceOn(tx, { organizationId, member, collectionAccountId: w.wema, on: TODAY })
      const victoria = await wema(w.org.id, { entityIds: [w.victoria.id], projectIds: null })
      expect(victoria?.balance.ngn).toBe('149000000.00')
      expect(await wema(w.org.id, { entityIds: [w.parkview.id], projectIds: null })).toBeNull()
      expect(await wema(w.org.id, { entityIds: [], projectIds: null })).toBeNull()
      expect(await wema(w.org.id, { entityIds: null, projectIds: [w.vg.id] })).toBeNull()
      const other = await createOrganization(tx)
      expect(await wema(other.id, { entityIds: null, projectIds: null })).toBeNull()
    }))

  it('lets a Viewer see balances, and gives a member limited to projects none', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const seen = await clientAs(tx, viewer.user).client.finance.collectionAccounts.balances({
        ids: [w.wema],
      })
      expect(seen.items).toHaveLength(1)
      const halima = await createMember(tx, w.org, {
        role: 'finance',
        projectIds: [w.vg.id],
      })
      const none = await clientAs(tx, halima.user).client.finance.collectionAccounts.balances({
        ids: [w.wema, w.vgGbp],
      })
      expect(none).toEqual({ items: [], notStarted: [], companies: [], unfinished: [] })
    }))

  it('leaves out bank accounts of companies outside the member’s limit', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const out = await clientAs(tx, kemi.user).client.finance.collectionAccounts.balances({
        ids: [w.wema, w.access],
      })
      expect(out).toEqual({
        items: [],
        notStarted: [{ entityId: w.parkview.id, name: PARKVIEW }],
        companies: [],
        unfinished: [],
      })
    }))

  it('totals each company as Cash does, an archived account holding money included', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      await tx.execute(sql`
        update collection_accounts set archived_at = now(), archived_by_user_id = ${w.tunde.user.id}
        where id = ${w.vgGbp}
      `)
      const c = clientAs(tx, w.tunde.user).client
      // Only Wema is asked (the In use list): the archived GBP account still holds £12,600.
      const out = await c.finance.collectionAccounts.balances({ ids: [w.wema] })
      const victoria = out.companies.find((e) => e.entityId === w.victoria.id)
      const cash = (await c.finance.overview({})).cash
      const fromCash = cash?.byEntity.find((e) => e.entityId === w.victoria.id)
      expect(victoria?.amountNgn).toBe(fromCash?.amountNgn)
      expect(victoria?.accounts).toBe(fromCash?.accounts)
      expect(victoria?.byCurrency).toEqual([
        { currency: 'GBP', amount: '12600.00', revaluedOn: null, laterBooked: false },
      ])
      expect(out.unfinished).toEqual([])
    }))
})

describe('the Cash tile', TIMEOUT, () => {
  it('sums the started companies’ bank balances and names the ones not started', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const overview = await clientAs(tx, w.org.owner).client.finance.overview({})
      expect(overview.cash).toEqual({
        amountNgn: VICTORIA_NGN,
        accounts: 3,
        byCurrency: [{ currency: 'GBP', amount: '12600.00', revaluedOn: null, laterBooked: false }],
        byEntity: [
          {
            entityId: w.victoria.id,
            name: 'Victoria Gardens Dev. Ltd',
            amountNgn: VICTORIA_NGN,
            accounts: 3,
          },
        ],
        notStarted: [{ entityId: w.parkview.id, name: PARKVIEW }],
        unfinished: [],
      })
      const one = await clientAs(tx, w.org.owner).client.finance.overview({
        entityId: w.victoria.id,
      })
      expect(one.cash).toMatchObject({ amountNgn: VICTORIA_NGN, byEntity: [], notStarted: [] })
    }))

  it('names no archived company that never started, and still counts an archived started one', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      await tx.execute(sql`update entities set status = 'archived', archived_at = now()
        where organization_id = ${w.org.id} and id in (${w.parkview.id}, ${w.victoria.id})`)
      const overview = await clientAs(tx, w.org.owner).client.finance.overview({})
      expect(overview.cash).toMatchObject({
        amountNgn: VICTORIA_NGN,
        accounts: 3,
        byEntity: [{ entityId: w.victoria.id, amountNgn: VICTORIA_NGN, accounts: 3 }],
        notStarted: [],
      })
      expect((await clientAs(tx, w.org.owner).client.finance.home({})).cash).toMatchObject({
        amountNgn: VICTORIA_NGN,
        notStarted: [],
      })
    }))

  it('flags a company still posting', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      // Raw, past the flow guard (the catch-up only moves forward): as if it were mid-run.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update books_settings
        set catch_up_finished_at = null, catch_up_total = 214, catch_up_done = 120
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const overview = await clientAs(tx, w.org.owner).client.finance.overview({})
      expect(overview.cash?.unfinished).toEqual([
        {
          entityId: w.victoria.id,
          name: 'Victoria Gardens Dev. Ltd',
          state: 'posting',
          done: 120,
          total: 214,
        },
      ])
      expect(overview.cash?.amountNgn).toBe(VICTORIA_NGN)
    }))

  it('is left out when no company in scope has started, and for a member limited to projects', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      for (const user of [parkviewOnly.user, halima.user]) {
        const overview = await clientAs(tx, user).client.finance.overview({})
        expect(overview).not.toHaveProperty('cash')
        expect(overview).toHaveProperty('collected')
      }
      const narrowed = await clientAs(tx, w.org.owner).client.finance.overview({
        entityId: w.parkview.id,
      })
      expect(narrowed).not.toHaveProperty('cash')
    }))

  it('counts only a company-limited member’s companies, and a Viewer sees it', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const ada = await createMember(tx, w.org, { role: 'viewer', entityIds: [w.victoria.id] })
      const overview = await clientAs(tx, ada.user).client.finance.overview({})
      expect(overview.cash).toMatchObject({ amountNgn: VICTORIA_NGN, notStarted: [] })
    }))

  it('is left out before any company has started', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const overview = await clientAs(tx, w.org.owner).client.finance.overview({})
      expect(overview).not.toHaveProperty('cash')
      expect(await anyBooksStarted(tx, w.org.id)).toBe(false)
    }))

  it('feeds Home’s Cash, all companies, but not under a project filter', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const c = clientAs(tx, w.org.owner).client
      expect((await c.finance.home({})).cash?.amountNgn).toBe(VICTORIA_NGN)
      expect(await c.finance.home({ projectId: w.vg.id })).not.toHaveProperty('cash')
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      expect(await clientAs(tx, halima.user).client.finance.home({})).not.toHaveProperty('cash')
    }))
})
