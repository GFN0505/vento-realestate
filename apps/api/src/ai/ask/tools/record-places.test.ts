import { type AskStoredLink, askInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import { addParcel, landWorld, recordCaveat } from '@/modules/land/land.test-world'
import { reverseGoods } from '@/modules/projects/goods.service'
import { cementPo, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createCustomRole,
  createMember,
  createOrganization,
  createPurchaseOrder,
} from '@/test/factories'
import { buildLinks } from '../answer'
import { askQuestion } from '../ask.service'
import { getConversation } from '../conversation'
import { scriptedAskModel } from '../model/scripted'
import { contextLines } from '../prompt'
import { recordLinkInScope } from '../reply'
import { runTool } from './index'
import { type AskRecordPage, LinkBook } from './parts'

// record_lookup's parcel_history and project_history (plan ask-brick-2 §6 and §11, PR 2): the
// Activity tab's events, a parcel named only by its reference (its name carries a landowner's),
// a PO's vendor and free reasons kept out of the words, and links checked against the scope.

const T = { timeout: 60_000 }
const TODAY = '2026-12-25'
const LATER = '2099-01-01'
type Out = Record<string, Record<string, unknown>>

async function lookup(
  ctx: ServiceContext,
  parts: string[],
  o: { reference?: string; project?: string } = {},
  page: AskRecordPage | null = null,
  book = new LinkBook(),
): Promise<Out> {
  const tc = { ...ctx, today: TODAY, now: new Date(), links: book, page }
  const input = { parts, reference: '', project: '', from: '', to: '', ...o }
  const out = await runTool(tc, 'record_lookup', input)
  expect(out.isError).toBe(false)
  return JSON.parse(out.content) as Out
}

/** Lekki Pearl's "Plot 22, Folu Ayo": a stage, a removed survey plan, a caveat recorded. */
async function parcelWorld(tx: Parameters<typeof landWorld>[0]) {
  const w = await landWorld(tx)
  const parcel = await w.client.land.parcels.create(
    addParcel(w.lekki.id, { seller: 'Chief Adebayo Ogunleye' }),
  )
  const plan = await w.client.land.documents.upload({
    parcelId: parcel.id,
    type: 'survey_plan',
    fileId: await w.file(),
  })
  await w.client.land.documents.removeVersion({
    versionId: plan.version.id,
    reason: 'Wrong scan, Chief Adebayo Ogunleye sent it from 0803 123 4567',
  })
  await w.client.land.encumbrances.record(recordCaveat(parcel.id, await w.file()))
  const reference = `P-${String(parcel.referenceNumber).padStart(4, '0')}`
  return { ...w, parcel, reference }
}

// The phone as a phone: a UUID v7 in the output can hold 0803 between its dashes.
const PARCEL_NEVER = [/Folu Ayo/, /Plot 22/, /Adebayo/, /Ogunleye/, /0803[\s\d]{7}/]

describe('record_lookup: parcel_history', T, () => {
  it("gives the parcel's events by reference, never its name, seller or claimant", () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const book = new LinkBook()
      const ctx = await contextFor(tx, w.ngozi.user, w.org)
      const out = await lookup(ctx, ['parcel_history'], { reference: w.reference }, null, book)
      const h = out.parcel_history ?? {}
      expect(h).toMatchObject({
        record: w.reference,
        company: 'Lekki Pearl Estates Ltd',
        period: 'whole history',
        more: 0,
        basis: expect.stringMatching(new RegExp(`^Based on \\d+ events on ${w.reference}\\.$`)),
      })
      const events = h.events as { what: string; by: string; reason: string | null }[]
      expect(events.map((e) => e.what)).toEqual(
        expect.arrayContaining(['Added the parcel', 'Recorded a caveat, blocking sales']),
      )
      expect(events.find((e) => e.what.startsWith('Removed'))?.reason).toBe(
        'Wrong scan, someone sent it from a number',
      )
      expect(events.every((e) => e.by === 'Ngozi Adeyemi')).toBe(true)
      for (const p of PARCEL_NEVER) expect(JSON.stringify(out)).not.toMatch(p)
      expect(book.get(String(h.link))).toMatchObject({
        key: 'parcel',
        label: `${w.reference} · Activity`,
        params: { parcelId: w.parcel.id },
        search: { tab: 'activity', activity: '1' },
        scope: { entity: w.lekki.id },
      })
    }))

  it('finds a parcel by its name and still names it only by reference', () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const ctx = await contextFor(tx, w.ngozi.user, w.org)
      const out = await lookup(ctx, ['parcel_history'], { reference: 'plot 22, folu ayo' })
      expect(out.parcel_history?.record).toBe(w.reference)
      for (const p of PARCEL_NEVER) expect(JSON.stringify(out)).not.toMatch(p)
      const missing = await lookup(ctx, ['parcel_history'], { reference: 'Mama Nkechi land' })
      expect(missing.parcel_history).toEqual({
        not_found:
          "I can't find that parcel among the parcels you can open. Check the name and ask again.",
      })
    }))

  it('reads a parcel outside the company limits exactly like one that isn’t there', () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const pv = await createMember(tx, w.org, { role: 'land_legal', entityIds: [w.parkview.id] })
      const ctx = await contextFor(tx, pv.user, w.org)
      const theirs = await lookup(ctx, ['parcel_history'], { reference: w.reference })
      const made = await lookup(ctx, ['parcel_history'], { reference: 'P-9999' })
      expect(theirs.parcel_history).toEqual({
        not_found: `I can't find ${w.reference} among the parcels you can open. Check the number and ask again.`,
      })
      expect(JSON.stringify(theirs).replace(w.reference, 'P-9999')).toBe(JSON.stringify(made))
      const byName = await lookup(ctx, ['parcel_history'], { reference: 'Plot 22, Folu Ayo' })
      expect(JSON.stringify(byName)).not.toMatch(/Folu Ayo/)
    }))

  it('is unavailable without Land view, and the page pointer means the parcel', () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const role = await createCustomRole(tx, w.org, {
        name: 'Site office',
        permissions: { projects: ['view'], ai: ['view'] },
      })
      const site = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const none = await lookup(await contextFor(tx, site.user, w.org), ['parcel_history'], {
        reference: w.reference,
      })
      expect(none.parcel_history).toEqual({ unavailable: 'Not available to you' })
      const here = await lookup(
        await contextFor(tx, w.ngozi.user, w.org),
        ['parcel_history'],
        {},
        { key: 'parcel', recordId: w.parcel.id },
      )
      expect(here.parcel_history?.record).toBe(w.reference)
    }))
})

describe('a parcel page', T, () => {
  it('says "the parcel P-…", never its name, and its first example names the reference', () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const ctx = await contextFor(tx, w.ngozi.user, w.org)
      const page = { key: 'parcel' as const, recordId: w.parcel.id }
      const lines = await contextLines(ctx, page, new Date(`${TODAY}T10:00:00Z`))
      expect(lines).toContain(`Looking at: the parcel ${w.reference}`)
      expect(lines).not.toMatch(/Folu Ayo|Plot 22/)
      const { examples } = await getConversation(ctx, { page })
      expect(examples[0]).toBe(`What happened on ${w.reference} this month?`)
    }))

  it('answers "what happened on this parcel" with the scripted model and its Activity link', () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const ctx = await contextFor(tx, w.ngozi.user, w.org)
      const out = await askQuestion(
        ctx,
        askInput.parse({
          question: 'What happened on this parcel?',
          page: { key: 'parcel', recordId: w.parcel.id },
        }),
        { model: scriptedAskModel() },
      )
      expect(out.turn.reply).toMatchObject({
        kind: 'answered',
        answer: expect.stringContaining(w.reference),
        links: [
          {
            key: 'parcel',
            label: `${w.reference} · Activity`,
            href: `/land/${w.parcel.id}?tab=activity&activity=1`,
          },
        ],
      })
      expect(JSON.stringify(out.turn.reply)).not.toMatch(/Folu Ayo|Plot 22/)
    }))
})

describe('parcel links', T, () => {
  const linkOf = (parcelId: string, entity: string): AskStoredLink => ({
    key: 'parcel',
    label: 'P-0001 · Activity',
    params: { parcelId },
    search: { tab: 'activity', activity: '1' },
    scope: { entity },
  })

  it('pass only for a parcel in the person’s companies, minted with its own company', () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const ngozi = await contextFor(tx, w.ngozi.user, w.org)
      expect(await recordLinkInScope(ngozi, linkOf(w.parcel.id, w.lekki.id))).toBe(true)
      expect(await recordLinkInScope(ngozi, linkOf(w.parcel.id, w.parkview.id))).toBe(false)
      expect(
        await recordLinkInScope(ngozi, { ...linkOf(w.parcel.id, w.lekki.id), params: {} }),
      ).toBe(false)
      const pv = await createMember(tx, w.org, { role: 'land_legal', entityIds: [w.parkview.id] })
      const limited = await contextFor(tx, pv.user, w.org)
      expect(await recordLinkInScope(limited, linkOf(w.parcel.id, w.lekki.id))).toBe(false)
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      expect(await recordLinkInScope(outsider, linkOf(w.parcel.id, w.lekki.id))).toBe(false)
    }))

  it('drop out of an answer for a person who can’t open the parcel', () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const book = new LinkBook()
      const ngozi = await contextFor(tx, w.ngozi.user, w.org)
      const out = await lookup(ngozi, ['parcel_history'], { reference: w.reference }, null, book)
      const cited = [{ key: 'parcel' as const, ref: String(out.parcel_history?.link) }]
      expect(await buildLinks(ngozi, book, cited)).toHaveLength(1)
      const pv = await createMember(tx, w.org, { role: 'land_legal', entityIds: [w.parkview.id] })
      expect(await buildLinks(await contextFor(tx, pv.user, w.org), book, cited)).toEqual([])
    }))
})

describe('record_lookup: project_history', T, () => {
  it("gives a project's purchases without the vendor, site contact or free text", () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const kunle = w.as(w.kunle.user)
      const draft = await kunle.projects.po.create(
        cementPo(w, {
          deliverBy: LATER,
          siteContactName: 'Mama Nkechi',
          siteContactPhone: '08031234567',
        }),
      )
      await kunle.projects.po.send({ id: draft.id, expectedVersion: draft.version })
      await kunle.projects.po.cancel({ id: draft.id, reason: 'Call Mama Nkechi on 0803 123 4567' })
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const got = await receive(w, po)
      const ctx = await w.ctxOf(w.kunle.user)
      await reverseGoods(ctx, { id: got.receipt.id, reason: 'Wrong PO' })
      const book = new LinkBook()
      const out = await lookup(
        ctx,
        ['project_history'],
        { reference: 'Victoria Gardens' },
        null,
        book,
      )
      const h = out.project_history ?? {}
      expect(h.record).toBe('Victoria Gardens Phase 2')
      const events = h.events as { what: string; by: string; reason: string | null }[]
      expect(events.some((e) => /^Drafted PO PO-\d+$/.test(e.what))).toBe(true)
      expect(events.find((e) => e.what.startsWith('Cancelled PO'))?.reason).toBe(
        'Call someone on a number',
      )
      expect(events.map((e) => e.by)).toContain('Kunle Ojo')
      const text = JSON.stringify(out)
      expect(text).not.toMatch(/Mama Nkechi|0803|BUA|08031234567/)
      expect(text).not.toMatch(/[£$]/)
      expect(book.get(String(h.link))).toMatchObject({
        key: 'project',
        label: 'Victoria Gardens Phase 2 · Activity',
        params: { projectId: w.vg.id },
        search: { tab: 'activity', activity: '1' },
        scope: { entity: w.victoria.id, project: w.vg.id },
      })
    }))

  it('reads a project outside the limits like a made-up one, and needs Projects view', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const halima = await w.ctxOf(w.halima.user)
      const theirs = await lookup(halima, ['project_history'], { reference: 'Parkview Residences' })
      const made = await lookup(halima, ['project_history'], { reference: 'Nowhere Heights' })
      expect(theirs).toEqual(made)
      expect(theirs.project_history).toEqual({
        not_found:
          "I can't find that project among the projects you can open. Check the name and ask again.",
      })
      const role = await createCustomRole(tx, w.org, {
        name: 'Sales desk',
        permissions: { sales: ['view'], ai: ['view'] },
      })
      const desk = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const none = await lookup(await w.ctxOf(desk.user), ['project_history'], {
        reference: 'Victoria Gardens Phase 2',
      })
      expect(none.project_history).toEqual({ unavailable: 'Not available to you' })
    }))

  it('answers "what happened on {project} this week" with the scripted model', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await w.as(w.kunle.user).projects.po.create(cementPo(w, { deliverBy: LATER }))
      const out = await askQuestion(
        await w.ctxOf(w.olumide.user),
        askInput.parse({
          question: 'What happened on Victoria Gardens Phase 2 this week?',
          page: { key: 'home' },
        }),
        { model: scriptedAskModel() },
      )
      expect(out.turn.reply).toMatchObject({
        kind: 'answered',
        answer: expect.stringContaining('Victoria Gardens Phase 2'),
        // On a Monday "this week" starts today, so the period reads "today".
        basis: expect.stringMatching(
          /^Based on \d+ events? on Victoria Gardens Phase 2 (?:this week|today)\.$/,
        ),
        links: [expect.objectContaining({ href: `/projects/${w.vg.id}?tab=activity&activity=1` })],
      })
      expect(JSON.stringify(out.turn.reply)).not.toMatch(/BUA/)
    }))
})
