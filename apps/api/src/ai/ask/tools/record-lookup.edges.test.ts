import { type AskStoredReply, askInput, subscriptionRef } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { subscriptions, units } from '@/db/schema'
import { recordAudits } from '@/modules/audit/audit.service'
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
  createOrganization,
  createUnits,
  setOverride,
} from '@/test/factories'
import { buildLinks } from '../answer'
import { askQuestion } from '../ask.service'
import { getConversation } from '../conversation'
import { scriptedAskModel } from '../model/scripted'
import { replyFromStored } from '../reply'
import { runTool } from './index'
import { type AskRecordPage, LinkBook } from './parts'

// record_lookup's edges (plan ask-brick-2 §11): a record outside the person's limits reads
// exactly like one that isn't there, the 20-event cap, Lagos-day periods, a unit number in two
// projects, and unit links dropped when the person can't open the unit.

const T = { timeout: 60_000 }
type Out = Record<string, Record<string, unknown>>
type Opts = { reference?: string; project?: string; from?: string; to?: string }

async function lookup(
  ctx: ServiceContext,
  parts: string[],
  o: Opts = {},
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

async function unitIdOf(w: SalesRescheduleWorld, number: string): Promise<string> {
  const [row] = await w.tx
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.projectId, w.vg.id), eq(units.number, number)))
  if (!row) throw new Error(`no ${number}`)
  return row.id
}

/** `n` events on a sale or unit at the given instants (test-made trail). */
function logged(
  w: SalesRescheduleWorld,
  type: 'subscription' | 'unit',
  id: string,
  at: readonly Date[],
) {
  return recordAudits(
    w.tx,
    at.map((when) => ({
      organizationId: w.org.id,
      action: type === 'unit' ? ('sales.unit.updated' as const) : ('sales.call.logged' as const),
      actor: { userId: w.grace.user.id, name: 'Grace Umeh' },
      target: { type, id, label: 'x' },
      metadata: { outcome: 'answered' },
      at: when,
    })),
  )
}

const recently = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.now() - i * 1000))

const eventsIn = (part: Record<string, unknown> | undefined) => (part?.events ?? []) as unknown[]

describe('record_lookup: outside the limits reads as not there', T, () => {
  it('says the same words for a unit outside the company limit and a unit that doesn’t exist', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const funmi = await w.ctxOf(w.funmi.user)
      const parts = ['unit', 'unit_history']
      const theirs = await lookup(funmi, parts, { reference: 'A-02' })
      const missing = await lookup(funmi, parts, { reference: 'Z-99' })
      expect(theirs.unit).toEqual({
        not_found:
          "I can't find unit A-02 among the units you can open. Check the number and ask again.",
      })
      expect(JSON.stringify(theirs).replaceAll('A-02', 'Z-99')).toBe(JSON.stringify(missing))
    }))

  it('says the same words when the named project is outside their limits or made up', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const funmi = await w.ctxOf(w.funmi.user)
      const hidden = await lookup(funmi, ['unit'], {
        reference: 'A-02',
        project: 'Victoria Gardens Phase 2',
      })
      const made = await lookup(funmi, ['unit'], {
        reference: 'A-02',
        project: 'Nowhere Heights',
      })
      expect(JSON.stringify(hidden).replaceAll('Victoria Gardens Phase 2', 'Nowhere Heights')).toBe(
        JSON.stringify(made),
      )
    }))

  it('gives another organization nothing for a reference or a unit that only exists here', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const ref = await refOf(tx, sub)
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      const out = await lookup(outsider, ['sale', 'sale_history', 'unit', 'unit_history'], {
        reference: ref,
      })
      const sale = {
        not_found: `I can't find ${ref} among the sales you can open. Check the number and ask again.`,
      }
      expect(out.sale).toEqual(sale)
      expect(out.sale_history).toEqual(sale)
      const unit = await lookup(outsider, ['unit', 'unit_history'], { reference: 'A-02' })
      const none = {
        not_found:
          "I can't find unit A-02 among the units you can open. Check the number and ask again.",
      }
      expect(unit).toEqual({ unit: none, unit_history: none })
    }))

  it('ignores a page pointer to another organization’s sale', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const other = await createOrganization(tx)
      const out = await lookup(
        await contextFor(tx, other.owner, other),
        ['sale', 'sale_history'],
        {},
        { key: 'subscription', recordId: sub },
      )
      const unclear = { unclear: 'Which sale? Give its reference, like SUB-0044.' }
      expect(out).toEqual({ sale: unclear, sale_history: unclear })
    }))
})

describe('record_lookup: the 20-event cap', T, () => {
  // The offer itself writes two events on the sale.
  it.each([
    { calls: 18, more: 0 },
    { calls: 19, more: 1 },
  ])('with $calls calls on an offered sale says $more more', ({ calls, more }) =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      await logged(w, 'subscription', sub, recently(calls))
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale_history'], {
        reference: await refOf(tx, sub),
      })
      expect(eventsIn(out.sale_history)).toHaveLength(20)
      expect(out.sale_history?.more).toBe(more)
    }),
  )

  it('caps a unit’s events at 20 and counts the rest', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const id = await unitIdOf(w, 'A-02')
      const ctx = await w.ctxOf(w.org.owner)
      const before = (await lookup(ctx, ['unit_history'], { reference: 'A-02' })).unit_history
      const had = eventsIn(before).length + Number(before?.more)
      await logged(w, 'unit', id, recently(25))
      const after = (await lookup(ctx, ['unit_history'], { reference: 'A-02' })).unit_history
      expect(eventsIn(after)).toHaveLength(20)
      expect(after?.more).toBe(had + 25 - 20)
      expect(after?.rest).toBe("That's the latest 20. The rest are on A-02's Activity tab.")
    }))

  it('answers with the “latest 20” line and the Activity link', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      await logged(w, 'subscription', sub, recently(30))
      const ref = await refOf(tx, sub)
      const out = await askQuestion(
        await w.ctxOf(w.org.owner),
        askInput.parse({ question: `What happened on ${ref}?`, page: { key: 'home' } }),
        { model: scriptedAskModel() },
      )
      expect(out.turn.reply?.answer).toContain(
        `That's the latest 20. The rest are on ${ref}'s Activity tab.`,
      )
      expect(out.turn.reply?.links).toEqual([
        expect.objectContaining({ href: `/sales/subscriptions/${sub}?activity=1` }),
      ])
    }))
})

describe('record_lookup: periods are Lagos days', T, () => {
  it('counts an event at 23:30 UTC on the last day of a month into the next month', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      // 31 Jan 2024 23:30 UTC is 1 Feb in Lagos; 29 Feb 2024 23:30 UTC is 1 Mar.
      await logged(w, 'subscription', sub, [
        new Date('2024-01-31T23:30:00Z'),
        new Date('2024-02-29T22:30:00Z'),
        new Date('2024-02-29T23:30:00Z'),
      ])
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale_history'], {
        reference: await refOf(tx, sub),
        from: '2024-02-01',
        to: '2024-02-29',
      })
      expect(eventsIn(out.sale_history).map((e) => (e as { on: string }).on)).toEqual([
        '29 Feb 2024',
        '1 Feb 2024',
      ])
      expect(out.sale_history?.period).toBe('1 Feb 2024 to 29 Feb 2024')
    }))

  it('gives no events, reschedules or basis, but the link, for a period with nothing in it', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [])
      const asked = await w.ask(sub)
      await w.approved(asked.requestId)
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale_history'], {
        reference: await refOf(tx, sub),
        from: '2020-01-01',
        to: '2020-01-31',
      })
      expect(out.sale_history).toMatchObject({
        events: [],
        reschedules: [],
        more: 0,
        basis: null,
        link: 'L1',
      })
    }))

  it('narrows a unit’s price changes by the date each list took effect', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const ctx = await w.ctxOf(w.org.owner)
      const whole = (await lookup(ctx, ['unit_history'], { reference: 'A-02' })).unit_history
      expect(whole?.price_changes).not.toEqual([])
      const past = await lookup(ctx, ['unit_history'], { reference: 'A-02', to: '2020-12-31' })
      expect(past.unit_history).toMatchObject({ events: [], price_changes: [], basis: null })
    }))
})

describe('record_lookup: one number in two projects', T, () => {
  it('gives no figures or history until the project is said', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await createUnits(tx, w.org, w.pv, { numbers: ['A-02'] })
      const out = await lookup(await w.ctxOf(w.org.owner), ['unit', 'unit_history'], {
        reference: 'A-02',
      })
      for (const part of ['unit', 'unit_history']) {
        expect(Object.keys(out[part] ?? {})).toEqual(['ambiguous', 'matches'])
      }
      expect(JSON.stringify(out)).not.toContain('₦')
    }))

  it('asks which one in the panel, with no link', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await createUnits(tx, w.org, w.pv, { numbers: ['A-02'] })
      const out = await askQuestion(
        await w.ctxOf(w.org.owner),
        askInput.parse({ question: 'Who changed the price of unit A-02?', page: { key: 'home' } }),
        { model: scriptedAskModel() },
      )
      expect(out.turn.reply).toMatchObject({
        kind: 'unclear',
        answer: expect.stringContaining('in Parkview Residences and in Victoria Gardens Phase 2'),
        links: [],
      })
    }))

  it('says “an” before a unit number that starts with a vowel sound', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await createUnits(tx, w.org, w.pv, { numbers: ['A-02'] })
      const out = await lookup(await w.ctxOf(w.org.owner), ['unit'], { reference: 'A-02' })
      expect(out.unit?.ambiguous).toContain("There's an A-02")
    }))
})

describe('record_lookup: who, as the Activity tab names them', T, () => {
  // The sale's Activity names the approver under "Payment plan rescheduled" (`activityLine.by`),
  // and the spec says `by` is the name as the Activity tab shows it.
  it('names the approver, not the asker, on an applied reschedule', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [])
      const asked = await w.ask(sub)
      await w.approved(asked.requestId)
      const out = await lookup(await w.ctxOf(w.org.owner), ['sale_history'], {
        reference: await refOf(tx, sub),
      })
      const events = eventsIn(out.sale_history) as { what: string; by: string }[]
      const applied = events.find((e) => e.what.startsWith('Payment plan rescheduled'))
      expect(applied?.by).toBe('Aisha Bello')
    }))
})

describe('unit links', T, () => {
  async function unitLinkFor(w: SalesRescheduleWorld) {
    const owner = await w.ctxOf(w.org.owner)
    const book = new LinkBook()
    const out = await lookup(owner, ['unit_history'], { reference: 'A-02' }, null, book)
    const cited = [{ key: 'unit' as const, ref: out.unit_history?.link as string }]
    const links = await buildLinks(owner, book, cited)
    const stored: AskStoredReply = {
      kind: 'answered',
      answer: 'x',
      basis: null,
      suggestions: [],
      links,
    }
    return { owner, book, cited, stored }
  }

  it('opens the unit on its Activity, and is dropped outside the member’s limits', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const id = await unitIdOf(w, 'A-02')
      const { owner, book, cited, stored } = await unitLinkFor(w)
      expect(replyFromStored(owner, stored).links).toEqual([
        {
          key: 'unit',
          label: 'Unit A-02 · Victoria Gardens Phase 2',
          href: `/sales/units/${id}?activity=1`,
        },
      ])
      const funmi = await w.ctxOf(w.funmi.user)
      expect(await buildLinks(funmi, book, cited)).toEqual([])
      expect(replyFromStored(funmi, stored).links).toEqual([])
    }))

  it('is dropped on replay without Sales view, and when Sales is switched off', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { stored } = await unitLinkFor(w)
      const role = await createCustomRole(tx, w.org, {
        name: 'Site office',
        permissions: { projects: ['view'], ai: ['view'] },
      })
      const site = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      expect(replyFromStored(await contextFor(tx, site.user, w.org), stored).links).toEqual([])
      await setOverride(tx, w.org, { kind: 'release', key: 'sales', enabled: false })
      expect(replyFromStored(await w.ctxOf(w.org.owner), stored).links).toEqual([])
    }))
})

describe('record pages: examples and archived units', T, () => {
  it('offers no record example for another organization’s unit', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const id = await unitIdOf(w, 'A-02')
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      const forged = await getConversation(outsider, { page: { key: 'unit', recordId: id } })
      expect(forged.examples).toEqual((await getConversation(outsider, {})).examples)
      expect(forged.examples.join(' ')).not.toContain('A-02')
    }))

  it('still answers about an archived unit, and says it is archived', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const id = await unitIdOf(w, 'C-01')
      await tx.execute(sql`update units set archived_at = now() where id = ${id}`)
      const out = await lookup(await w.ctxOf(w.org.owner), ['unit'], { reference: 'C-01' })
      expect(out.unit).toMatchObject({ record: 'C-01', archived: true })
    }))
})
