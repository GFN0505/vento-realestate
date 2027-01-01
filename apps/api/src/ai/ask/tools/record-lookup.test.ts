import { type AskStoredLink, type AskStoredReply, addDays, subscriptionRef } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { subscriptions } from '@/db/schema'
import { recordAudits } from '@/modules/audit/audit.service'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import {
  type SalesRescheduleWorld,
  salesRescheduleWorld,
} from '@/modules/sales/reschedule/reschedule.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createCustomRole,
  createMember,
  createUnits,
  setOverride,
} from '@/test/factories'
import { buildLinks } from '../answer'
import { recordLinkInScope, replyFromStored } from '../reply'
import { runTool } from './index'
import { type AskRecordPage, LinkBook, UNAVAILABLE } from './parts'

// record_lookup (plan ask-brick-2 §11 *Parts*): each part as its page shows the record, inside
// the person's limits, with the same not-found sentence for a record they can't open and one that
// isn't there; history newest first, 20 at most, within the period, with cleaned reasons.

const T = { timeout: 60_000 }
const NEXT = addDays(TODAY, 30)
const MONTH_START = `${TODAY.slice(0, 7)}-01`
/** How the tool words the 1st to today: on the 1st itself that is just today. */
const THIS_MONTH = MONTH_START === TODAY ? 'today' : 'this month'
type Out = Record<string, Record<string, unknown>>

async function lookup(
  ctx: ServiceContext,
  parts: string[],
  o: { reference?: string; project?: string; from?: string; to?: string } = {},
  page: AskRecordPage | null = null,
  book = new LinkBook(),
): Promise<Out> {
  const tc = { ...ctx, today: TODAY, now: new Date(), links: book, page }
  const input = { parts, reference: '', project: '', from: '', to: '', ...o }
  const out = await runTool(tc, 'record_lookup', input)
  expect(out.isError).toBe(false)
  return JSON.parse(out.content) as Out
}

async function refOf(tx: DbOrTx, id: string): Promise<string> {
  const [row] = await tx
    .select({ n: subscriptions.number })
    .from(subscriptions)
    .where(eq(subscriptions.id, id))
  if (!row) throw new Error('no sale')
  return subscriptionRef(row.n)
}

/** A-02 rescheduled from 24 to 18 months by Grace, approved by Aisha, with a messy Why?. */
async function rescheduled(w: SalesRescheduleWorld) {
  await w.rule()
  const { sub } = await w.partPaid('A-02', [INSTALMENT])
  const note = 'Lost a contract, call Mr Okafor on 0803 123 4567 or adaeze.okonkwo@example.com'
  const asked = await w.ask(sub, { months: 18, nextDueOn: NEXT, note })
  await w.approved(asked.requestId)
  return { sub, ref: await refOf(w.tx, sub) }
}

describe('record_lookup: a sale', T, () => {
  it('gives the sale page’s facts and its link, never the buyer', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub, ref } = await rescheduled(w)
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale'], { reference: ref })
      expect(out.sale).toMatchObject({
        record: ref,
        unit: 'A-02',
        project: 'Victoria Gardens Phase 2',
        status: 'Active',
        currency: 'NGN',
        contract_value: '₦85,000,000',
        schedule_version: 2,
        rescheduled: { times: 1 },
        waiting_for_approval: { ending: false, reschedule: false },
        ended: null,
        basis: `Based on ${ref}'s page.`,
      })
      expect(JSON.stringify(out)).not.toMatch(/Adaeze|Okonkwo/)
      expect(out.sale?.link).toBe('L1')
      expect(sub).toMatch(/^[0-9a-f-]{36}$/)
    }))

  it('keeps a foreign sale in its currency, with the naira equivalent on the contract only', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub } = await w.partPaid('A-03', [], { fx: '1960' })
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale'], {
        reference: await refOf(tx, sub),
      })
      expect(out.sale?.currency).toBe('GBP')
      expect(out.sale?.contract_value).toMatch(/^£[\d,.]+ ≈ ₦[\d,.]+$/)
      expect(out.sale?.received).toMatch(/^£/)
      expect(out.sale?.balance).toMatch(/^£/)
    }))

  it('gives an ended sale’s ending with its refund figures, and the reason cleaned in history', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub } = await w.partPaid('A-01', [INSTALMENT])
      const requestId = await w.askEnd(sub, 'cancelled')
      await w.approve(w.aisha.user, requestId)
      await w.approved(requestId, w.org.owner)
      // Test-only: a messy Why? (an ending is never edited, so the guard is off for this line).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(
        sql`update subscription_endings set note = 'Adaeze Okonkwo moved to 08031234567' where subscription_id = ${sub}`,
      )
      await tx.execute(sql`set local session_replication_role = origin`)
      const ctx = await w.ctxOf(w.org.owner)
      const ref = await refOf(tx, sub)
      const out = await lookup(ctx, ['sale', 'sale_history'], { reference: ref })
      expect(out.sale?.ended).toMatchObject({
        as: 'Cancelled',
        reason: 'Buyer asked to cancel',
        refund_due: expect.stringMatching(/^₦/),
        refund_paid: expect.stringMatching(/^₦/),
      })
      const events = out.sale_history?.events as { what: string; reason: string | null }[]
      const ended = events.find((e) => e.reason !== null)
      expect(ended?.reason).toBe('someone moved to a number')
    }))
})

describe('record_lookup: a sale’s history', T, () => {
  it('gives each reschedule with its numbers, the cleaned Why?, who asked and who approved', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { ref } = await rescheduled(w)
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale_history'], { reference: ref })
      const h = out.sale_history
      expect(h?.reschedules).toEqual([
        expect.objectContaining({
          version: '1 → 2',
          months: '24 → 18',
          regular_instalment: expect.stringMatching(/^₦[\d,]+ → ₦[\d,]+$/),
          reason: 'Buyer asked for more time',
          why: 'Lost a contract, call someone on a number or someone',
          asked_by: 'Grace Umeh',
          approved_by: ['Aisha Bello'],
        }),
      ])
      const whats = ((h?.events ?? []) as { what: string; by: string }[]).map((e) => e.what)
      expect(whats).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^Payment plan rescheduled · 18 months from /),
        ]),
      )
      expect(whats).not.toContain('Replaced the unpaid rows with a new schedule')
      expect(whats.join(' ')).not.toMatch(/Grace|Aisha/)
      expect(h).toMatchObject({ period: 'whole history', more: 0, link: 'L1' })
    }))

  it('says a rejected reschedule was asked, by whom, and rejected, with the note cleaned', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 18, nextDueOn: NEXT })
      await w.client(w.aisha.user).client.approvals.decide({
        requestId: asked.requestId,
        decision: 'reject',
        comment: 'Ask Chief Bode Thomas first, his line is +44 7700 900123',
      })
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale_history'], {
        reference: await refOf(tx, sub),
      })
      const events = out.sale_history?.events as { what: string; by: string; reason: unknown }[]
      expect(events.slice(0, 2)).toEqual([
        expect.objectContaining({
          what: 'Reschedule request rejected',
          by: 'Aisha Bello',
          reason: 'Ask someone first, his line is a number',
        }),
        expect.objectContaining({
          what: expect.stringMatching(/^Asked to reschedule/),
          by: 'Grace Umeh',
        }),
      ])
    }))

  it('hands over the newest 20 and says how many more, and narrows to the period', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const old = new Date(Date.now() - 40 * 86_400_000)
      await recordAudits(
        tx,
        Array.from({ length: 30 }, (_, i) => ({
          organizationId: w.org.id,
          action: 'sales.call.logged' as const,
          actor: { userId: w.grace.user.id, name: 'Grace Umeh' },
          target: { type: 'subscription', id: sub, label: 'SUB' },
          metadata: { outcome: 'answered' },
          at: i < 10 ? old : new Date(Date.now() - i * 1000),
        })),
      )
      const ctx = await w.ctxOf(w.org.owner)
      const ref = await refOf(tx, sub)
      const all = (await lookup(ctx, ['sale_history'], { reference: ref })).sale_history
      expect(((all?.events ?? []) as unknown[]).length).toBe(20)
      const month = (
        await lookup(ctx, ['sale_history'], { reference: ref, from: MONTH_START, to: TODAY })
      ).sale_history
      // The offer's own two events are this month too; the ten old calls are left out.
      expect(month).toMatchObject({ period: THIS_MONTH, more: 2 })
      expect(all?.more).toBe(12)
      // Cut at 20: the basis says so ("the latest 20 of 22").
      expect(month?.basis).toBe(`Based on the latest 20 of 22 events on ${ref} ${THIS_MONTH}.`)
      expect(all?.basis).toBe(`Based on the latest 20 of 32 events on ${ref}.`)
    }))

  it('words an action off the list as “Other change”, with date and who only', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      await recordAudits(tx, [
        {
          organizationId: w.org.id,
          action: 'sales.unit.updated',
          actor: { userId: w.grace.user.id, name: 'Grace Umeh' },
          target: { type: 'subscription', id: sub, label: 'SUB' },
          before: { status: 'available', notes: 'Call 08031234567' },
          after: { status: 'sold', notes: 'Ifeanyi Obi' },
        },
      ])
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale_history'], {
        reference: await refOf(tx, sub),
      })
      expect(((out.sale_history?.events ?? []) as unknown[])[0]).toEqual({
        on: expect.any(String),
        by: 'Grace Umeh',
        what: 'Other change',
        changes: [],
        reason: null,
        approved_by: [],
      })
    }))

  it('refuses a malformed or reversed period', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const ctx = await w.ctxOf(w.org.owner)
      for (const o of [{ from: '2026-13-01' }, { from: TODAY, to: addDays(TODAY, -1) }]) {
        const out = await lookup(ctx, ['sale_history', 'unit_history'], { reference: '1', ...o })
        expect(out.sale_history).toEqual({
          error: 'from and to must be YYYY-MM-DD, from on or before to.',
        })
        expect(out.unit_history).toEqual(out.sale_history)
      }
    }))
})

describe('record_lookup: finding the record', T, () => {
  it('answers a sale outside a limited member’s company as one that isn’t there', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const ref = await refOf(tx, sub)
      const funmi = await w.ctxOf(w.funmi.user)
      const theirs = await lookup(funmi, ['sale', 'sale_history'], { reference: ref })
      expect(theirs.sale).toEqual({
        not_found: `I can't find ${ref} among the sales you can open. Check the number and ask again.`,
      })
      expect(theirs.sale_history).toEqual(theirs.sale)
      const missing = await lookup(funmi, ['sale'], { reference: 'SUB-9999' })
      expect(missing.sale).toEqual({
        not_found:
          "I can't find SUB-9999 among the sales you can open. Check the number and ask again.",
      })
      const typed = await lookup(funmi, ['sale'], { reference: 'Adaeze Okonkwo' })
      expect(typed.sale).toEqual({
        not_found:
          "I can't find that sale among the sales you can open. Check the number and ask again.",
      })
    }))

  it('gives each organization only its own sale with the same reference', () =>
    withRollback(async (tx) => {
      const a = await salesRescheduleWorld(tx)
      const b = await salesRescheduleWorld(tx)
      const saleA = await a.offer('A-02')
      const saleB = await b.offer('A-03')
      const ref = await refOf(tx, saleA)
      expect(await refOf(tx, saleB)).toBe(ref)
      const outA = await lookup(await a.ctxOf(a.org.owner), ['sale'], { reference: ref })
      const outB = await lookup(await b.ctxOf(b.org.owner), ['sale'], { reference: ref })
      expect(outA.sale?.unit).toBe('A-02')
      expect(outB.sale?.unit).toBe('A-03')
    }))

  it('asks which unit when the number is in two projects, and answers when one is visible', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await createUnits(tx, w.org, w.pv, { numbers: ['A-02'] })
      const owner = await lookup(await w.ctxOf(w.org.owner), ['unit'], { reference: 'a-02' })
      expect(owner.unit).toEqual({
        ambiguous:
          "There's an A-02 in Parkview Residences and in Victoria Gardens Phase 2. Which one?",
        matches: ['Parkview Residences', 'Victoria Gardens Phase 2'],
      })
      const narrowed = await lookup(await w.ctxOf(w.org.owner), ['unit'], {
        reference: 'unit A-02',
        project: 'Parkview Residences',
      })
      expect(narrowed.unit).toMatchObject({ record: 'A-02', project: 'Parkview Residences' })
      const halima = await lookup(await w.ctxOf(w.halima.user), ['unit'], { reference: 'A-02' })
      expect(halima.unit).toMatchObject({ project: 'Victoria Gardens Phase 2' })
    }))

  it('uses the page pointer for "", and asks which when there is none', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const ctx = await w.ctxOf(w.org.owner)
      const page: AskRecordPage = { key: 'subscription', recordId: sub }
      const out = await lookup(ctx, ['sale', 'unit'], {}, page)
      expect(out.sale?.record).toBe(await refOf(tx, sub))
      expect(out.unit).toEqual({ unclear: 'Which unit? Give its number, like B-12.' })
      const none = await lookup(ctx, ['sale'])
      expect(none.sale).toEqual({ unclear: 'Which sale? Give its reference, like SUB-0044.' })
    }))
})

describe('record_lookup: a unit', T, () => {
  it('gives the unit page’s facts, and each price change with who sent and approved it', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const ctx = await w.ctxOf(w.org.owner)
      const out = await lookup(ctx, ['unit', 'unit_history'], { reference: 'A-02' })
      expect(out.unit).toMatchObject({
        record: 'A-02',
        project: 'Victoria Gardens Phase 2',
        status: 'Available',
        price: '₦85,000,000',
        blocked_by_land: false,
        archived: false,
        basis: "Based on A-02's page.",
      })
      const changes = out.unit_history?.price_changes as { list: string; price: string }[]
      expect(changes[0]).toMatchObject({ price: '₦85,000,000', approved_by: expect.any(Array) })
      // The events' basis by default; the price changes' for an answer about prices, whose link
      // opens the top of the unit page when the unit has no events to show.
      expect(String(out.unit_history?.basis)).toMatch(/^Based on \d+ events? on A-02\.$|^null$/)
      expect(out.unit_history?.for_prices).toMatchObject({
        basis: expect.stringMatching(/^Based on \d+ price changes? on A-02\.$/),
        link: expect.stringMatching(/^L\d+$/),
      })
    }))

  it('links a price answer to the top of the unit page when the unit has no events', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const ctx = await w.ctxOf(w.org.owner)
      const book = new LinkBook()
      const out = await lookup(ctx, ['unit_history'], { reference: 'A-02' }, null, book)
      const h = out.unit_history ?? {}
      const prices = h.for_prices as { link: string }
      const events = h.events as unknown[]
      const minted = book.get(prices.link)
      expect(minted?.search).toEqual(events.length > 0 ? { activity: '1' } : {})
    }))

  it('counts the reschedules for an answer about them', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [])
      await w.approved((await w.ask(sub)).requestId)
      const ref = await refOf(tx, sub)
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale_history'], { reference: ref })
      expect(out.sale_history?.for_reschedules).toEqual({
        basis: `Based on 1 reschedule on ${ref}.`,
      })
    }))
})

describe('record_lookup: feature and permission', T, () => {
  it('says not available without Sales view, and when Sales is off', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const role = await createCustomRole(tx, w.org, {
        name: 'Site office',
        permissions: { projects: ['view'], ai: ['view'] },
      })
      const site = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const parts = ['sale', 'sale_history', 'unit', 'unit_history']
      const blocked = await lookup(await contextFor(tx, site.user, w.org), parts, {
        reference: 'SUB-0001',
      })
      for (const p of parts) expect(blocked[p]).toEqual(UNAVAILABLE)
      await setOverride(tx, w.org, { kind: 'release', key: 'sales', enabled: false })
      const off = await lookup(await w.ctxOf(w.org.owner), parts, { reference: 'SUB-0001' })
      for (const p of parts) expect(off[p]).toEqual(UNAVAILABLE)
    }))
})

describe('record links', T, () => {
  it('builds a sale’s Activity link, and drops one outside the member’s limits', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const owner = await w.ctxOf(w.org.owner)
      const book = new LinkBook()
      const tc = { ...owner, today: TODAY, now: new Date(), links: book, page: null }
      const out = await runTool(tc, 'record_lookup', {
        parts: ['sale_history'],
        reference: await refOf(tx, sub),
        project: '',
        from: '',
        to: '',
      })
      const ref = (JSON.parse(out.content) as Out).sale_history?.link as string
      const links = await buildLinks(owner, book, [{ key: 'subscription', ref }])
      expect(links).toEqual([
        expect.objectContaining({
          label: `${await refOf(tx, sub)} · Activity`,
          scope: { entity: w.victoria.id, project: w.vg.id },
        }),
      ])
      expect(replyFromStored(owner, storedWith(links)).links[0]?.href).toBe(
        `/sales/subscriptions/${sub}?activity=1`,
      )
      // Funmi (Parkview's company only) gets neither the built link nor the replayed one.
      const funmi = await w.ctxOf(w.funmi.user)
      expect(await buildLinks(funmi, book, [{ key: 'subscription', ref }])).toEqual([])
      expect(replyFromStored(funmi, storedWith(links)).links).toEqual([])
    }))

  it('drops a record link whose stored company or project no longer match the record', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const owner = await w.ctxOf(w.org.owner)
      const forged = {
        key: 'subscription' as const,
        label: 'SUB',
        params: { subscriptionId: sub },
        search: {},
        scope: { entity: w.parkview.id, project: w.pv.id },
      }
      expect(await recordLinkInScope(owner, forged)).toBe(false)
      expect(
        await recordLinkInScope(owner, {
          ...forged,
          scope: { entity: w.victoria.id, project: w.vg.id },
        }),
      ).toBe(true)
    }))

  it('links offers waiting to Subscriptions · Offered', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const owner = await w.ctxOf(w.org.owner)
      const book = new LinkBook()
      const tc = { ...owner, today: TODAY, now: new Date(), links: book, page: null }
      const out = await runTool(tc, 'sales_figures', {
        parts: ['sales'],
        project: 'Victoria Gardens Phase 2',
        company: '',
      })
      const offers = (JSON.parse(out.content) as Out).sales?.offers_waiting as { link: string }
      const [link] = await buildLinks(owner, book, [{ key: 'subscriptions', ref: offers.link }])
      expect(link).toMatchObject({
        label: 'Subscriptions · Offered · Victoria Gardens Phase 2',
        search: { entity: w.victoria.id, project: w.vg.id, status: 'offered' },
      })
    }))
})

function storedWith(links: AskStoredLink[]): AskStoredReply {
  return { kind: 'answered', answer: 'x', basis: null, suggestions: [], links }
}

describe('record_lookup: a unit number on its own page', T, () => {
  it('means the page’s unit when the number is in two projects', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const {
        units: [pv],
      } = await createUnits(tx, w.org, w.pv, { numbers: ['A-02'] })
      if (!pv) throw new Error('no unit')
      const out = await lookup(
        await w.ctxOf(w.org.owner),
        ['unit'],
        { reference: 'A-02' },
        { key: 'unit', recordId: pv.id },
      )
      expect(out.unit).toMatchObject({ record: 'A-02', project: 'Parkview Residences' })
    }))
})
