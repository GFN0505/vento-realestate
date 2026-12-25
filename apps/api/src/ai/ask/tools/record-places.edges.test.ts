import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { recordAudit, recordAudits } from '@/modules/audit/audit.service'
import { addParcel, landWorld } from '@/modules/land/land.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createCustomRole,
  createMember,
  createParcel,
  createProject,
  setOverride,
} from '@/test/factories'
import { getConversation } from '../conversation'
import { runTool } from './index'
import { type AskRecordPage, LinkBook } from './parts'

// record_lookup's parcel_history and project_history at their edges (plan ask-brick-2 §11, PR 2):
// finding by reference or name, several parcels by one name, the 20-event cap, Lagos-day periods,
// switched-off modules, Sales' events on a project, and a parcel's name in free text.

const T = { timeout: 60_000 }
const TODAY = '2026-12-25'
type Out = Record<string, Record<string, unknown>>
type Opts = { reference?: string; project?: string; from?: string; to?: string }

async function run(ctx: ServiceContext, parts: string[], o: Opts, page: AskRecordPage | null) {
  const tc = { ...ctx, today: TODAY, now: new Date(), links: new LinkBook(), page }
  const input = { parts, reference: '', project: '', from: '', to: '', ...o }
  return runTool(tc, 'record_lookup', input)
}

async function lookup(
  ctx: ServiceContext,
  parts: string[],
  o: Opts = {},
  page: AskRecordPage | null = null,
): Promise<Out> {
  const out = await run(ctx, parts, o, page)
  expect(out.isError).toBe(false)
  return JSON.parse(out.content) as Out
}

const refOf = (n: number) => `P-${String(n).padStart(4, '0')}`

type Target = { type: 'parcel' | 'project'; id: string }

/** `at.length` events on a parcel or project at those instants. */
function logged(
  tx: DbOrTx,
  organizationId: string,
  userId: string,
  target: Target,
  at: readonly string[],
) {
  return recordAudits(
    tx,
    at.map((when) => ({
      organizationId,
      action: target.type === 'parcel' ? 'land.parcel.updated' : 'projects.project.updated',
      actor: { userId, name: 'Ngozi Adeyemi' },
      target: { ...target, label: 'x' },
      at: new Date(when),
    })),
  )
}

async function places(tx: Parameters<typeof landWorld>[0]) {
  const w = await landWorld(tx)
  const parcel = await createParcel(tx, w.org, { entityId: w.lekki.id, name: 'Plot 22, Folu Ayo' })
  const project = await createProject(tx, w.org, { entityId: w.lekki.id, name: 'Lekki Gardens' })
  const ctx = await contextFor(tx, w.org.owner, w.org)
  const targets = {
    parcel: { type: 'parcel', id: parcel.id } as const,
    project: { type: 'project', id: project.id } as const,
  }
  const references = { parcel: refOf(parcel.referenceNumber), project: 'Lekki Gardens' }
  return { ...w, parcel, project, ctx, targets, references }
}

const eventsOfPart = (p: Record<string, unknown> | undefined) =>
  (p?.events ?? []) as { on: string }[]

describe('record_lookup: finding a parcel', T, () => {
  it('takes the reference however it is typed', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const n = w.parcel.referenceNumber
      for (const typed of [`P-000${n}`, `p${n}`, `p-${n}`, `${n}`, ` P ${n} `]) {
        const out = await lookup(w.ctx, ['parcel_history'], { reference: typed })
        expect(out.parcel_history?.record, typed).toBe(w.references.parcel)
      }
    }))

  it('asks which one, by reference only, when a name matches several parcels', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const second = await createParcel(tx, w.org, {
        entityId: w.lekki.id,
        name: 'Plot 23, Folu Ayo',
      })
      const out = await lookup(w.ctx, ['parcel_history'], { reference: 'Folu Ayo' })
      const [a, b] = [w.references.parcel, refOf(second.referenceNumber)]
      expect(out.parcel_history).toEqual({
        ambiguous: `More than one parcel has that name: ${a} and ${b}. Which one?`,
        matches: [a, b],
      })
      expect(JSON.stringify(out)).not.toMatch(/Folu Ayo|Plot/)
    }))

  it('takes the exact name over a longer one that contains it, and % as a plain character', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      await createParcel(tx, w.org, { entityId: w.lekki.id, name: 'Plot 22, Folu Ayo Annex' })
      const exact = await lookup(w.ctx, ['parcel_history'], { reference: 'PLOT 22, FOLU AYO' })
      expect(exact.parcel_history?.record).toBe(w.references.parcel)
      const wild = await lookup(w.ctx, ['parcel_history'], { reference: '%' })
      expect(wild.parcel_history).toHaveProperty('not_found')
    }))

  it('leaves another company’s parcels out of the ones a name matches', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      await createParcel(tx, w.org, { entityId: w.parkview.id, name: 'Folu Ayo extension' })
      const limited = await createMember(tx, w.org, {
        role: 'land_legal',
        entityIds: [w.lekki.id],
      })
      const out = await lookup(await contextFor(tx, limited.user, w.org), ['parcel_history'], {
        reference: 'Folu Ayo',
      })
      expect(out.parcel_history?.record).toBe(w.references.parcel)
    }))

  it('finds an archived parcel, whose page still opens it', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const old = await createParcel(tx, w.org, { entityId: w.lekki.id, archived: true })
      const out = await lookup(w.ctx, ['parcel_history'], {
        reference: refOf(old.referenceNumber),
      })
      expect(out.parcel_history?.record).toBe(refOf(old.referenceNumber))
    }))
})

describe('record_lookup: a project by name', T, () => {
  it('takes the name from `project` when the model puts it there', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const out = await lookup(w.ctx, ['project_history'], { project: 'Lekki Gardens' })
      expect(out.project_history?.record).toBe('Lekki Gardens')
    }))

  it('asks which one when part of a name matches several', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      await createProject(tx, w.org, { entityId: w.lekki.id, name: 'Lekki Heights' })
      const out = await lookup(w.ctx, ['project_history'], { reference: 'Lekki' })
      expect(out.project_history).toEqual({
        ambiguous: 'Which project?',
        matches: ['Lekki Gardens', 'Lekki Heights'],
      })
    }))

  it('answers the first example on an archived project’s page', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const old = await createProject(tx, w.org, {
        entityId: w.lekki.id,
        name: 'Old Quarry Court',
        archived: true,
      })
      const page = { key: 'project' as const, recordId: old.id }
      const { examples } = await getConversation(w.ctx, { page })
      expect(examples[0]).toBe('What happened on Old Quarry Court this week?')
      // The example names the project, so the model passes that name.
      const out = await lookup(w.ctx, ['project_history'], { reference: 'Old Quarry Court' }, page)
      expect(out.project_history?.record).toBe('Old Quarry Court')
    }))
})

describe.each(['parcel', 'project'] as const)('record_lookup: %s_history limits', (kind) => {
  const part = `${kind}_history`

  it('hands over the newest 20 and says how many more there are', T, () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const at = Array.from(
        { length: 34 },
        (_, i) => `2026-12-${String((i % 20) + 1).padStart(2, '0')}T09:${10 + i}:00Z`,
      )
      await logged(tx, w.org.id, w.org.owner.id, w.targets[kind], at)
      const reference = w.references[kind]
      const out = (await lookup(w.ctx, [part], { reference }))[part]
      expect(eventsOfPart(out)).toHaveLength(20)
      expect(out).toMatchObject({
        more: 14,
        rest: `That's the latest 20. See the rest in Activity on ${reference}.`,
        basis: `Based on the latest 20 of 34 events on ${reference}.`,
      })
      expect(eventsOfPart(out)[0]?.on).toBe('20 Dec 2026')
    }),
  )

  it('has no "more" at exactly 20', T, () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const at = Array.from({ length: 20 }, (_, i) => `2026-12-01T09:${10 + i}:00Z`)
      await logged(tx, w.org.id, w.org.owner.id, w.targets[kind], at)
      const out = (await lookup(w.ctx, [part], { reference: w.references[kind] }))[part]
      expect(eventsOfPart(out)).toHaveLength(20)
      expect(out?.more).toBe(0)
      expect(out).not.toHaveProperty('rest')
    }),
  )

  it('keeps a period to Lagos days, from the first minute to the last', T, () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      // Lagos is UTC+1: 30 Nov 23:00Z is 1 Dec there, and 25 Dec 23:00Z is already the 26th.
      await logged(tx, w.org.id, w.org.owner.id, w.targets[kind], [
        '2026-11-30T22:59:59Z',
        '2026-11-30T23:00:00Z',
        '2026-12-25T22:59:59Z',
        '2026-12-25T23:00:00Z',
      ])
      const reference = w.references[kind]
      const out = (await lookup(w.ctx, [part], { reference, from: '2026-12-01', to: TODAY }))[part]
      expect(eventsOfPart(out).map((e) => e.on)).toEqual(['25 Dec 2026', '1 Dec 2026'])
      expect(out).toMatchObject({
        period: 'this month',
        basis: `Based on 2 events on ${reference} this month.`,
      })
      const empty = (
        await lookup(w.ctx, [part], { reference, from: '2026-01-01', to: '2026-01-31' })
      )[part]
      expect(empty).toMatchObject({ events: [], more: 0, basis: null })
    }),
  )

  it('refuses a reversed or impossible period', T, () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const reference = w.references[kind]
      for (const [from, to] of [
        ['2026-12-25', '2026-12-01'],
        ['2026-02-30', ''],
      ] as const) {
        const out = (await lookup(w.ctx, [part], { reference, from, to }))[part]
        expect(out).toEqual({ error: 'from and to must be YYYY-MM-DD, from on or before to.' })
      }
    }),
  )

  it('is unavailable when the module is switched off', T, () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      const feature = kind === 'parcel' ? 'land' : 'projects'
      await setOverride(tx, w.org, { kind: 'release', key: feature, enabled: false })
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const out = await lookup(ctx, [part], { reference: w.references[kind] })
      expect(out[part]).toEqual({ unavailable: 'Not available to you' })
    }),
  )
})

describe('record_lookup: project_history and Sales view', T, () => {
  it('gives Sales’ events only to someone with Sales view, and counts only what it gives', () =>
    withRollback(async (tx) => {
      const w = await places(tx)
      await logged(tx, w.org.id, w.org.owner.id, w.targets.project, ['2026-12-01T09:00:00Z'])
      await recordAudit(tx, {
        organizationId: w.org.id,
        action: 'sales.units.created',
        actor: { userId: w.org.owner.id, name: 'Grace Umeh' },
        target: { ...w.targets.project, label: 'x' },
        metadata: { count: 12, first: 'A-01', last: 'A-12' },
      })
      const reference = w.references.project
      const all = await lookup(w.ctx, ['project_history'], { reference })
      expect(eventsOfPart(all.project_history)).toHaveLength(2)
      const role = await createCustomRole(tx, w.org, {
        name: 'Site engineer',
        permissions: { projects: ['view'], ai: ['view'] },
      })
      const engineer = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const ctx = await contextFor(tx, engineer.user, w.org)
      const out = await lookup(ctx, ['project_history'], { reference })
      expect(out.project_history).toMatchObject({
        basis: `Based on 1 event on ${reference}.`,
        more: 0,
      })
      expect(JSON.stringify(out)).not.toMatch(/A-01|Grace/)
    }))
})

describe('record_lookup: a parcel’s name in free text', T, () => {
  // Spec "Privacy": a parcel whose name holds a person's name, then no output carries it.
  it('cleans the parcel’s own name out of a removed document’s reason', () =>
    withRollback(async (tx) => {
      const w = await landWorld(tx)
      const parcel = await w.client.land.parcels.create(addParcel(w.lekki.id))
      const plan = await w.client.land.documents.upload({
        parcelId: parcel.id,
        type: 'survey_plan',
        fileId: await w.file(),
      })
      await w.client.land.documents.removeVersion({
        versionId: plan.version.id,
        reason: 'Folu Ayo asked for a new scan of Plot 22',
      })
      const ctx = await contextFor(tx, w.ngozi.user, w.org)
      const out = await lookup(ctx, ['parcel_history'], {
        reference: refOf(parcel.referenceNumber),
      })
      expect(JSON.stringify(out)).not.toMatch(/Folu Ayo/)
    }))
})

describe('record_lookup: two organizations with the same parcel and project', T, () => {
  it('gives each member only their own events', () =>
    withRollback(async (tx) => {
      const mine = await places(tx)
      const theirs = await places(tx)
      expect(mine.references).toEqual(theirs.references)
      for (const kind of ['parcel', 'project'] as const) {
        await logged(tx, theirs.org.id, theirs.org.owner.id, theirs.targets[kind], [
          '2026-12-01T09:00:00Z',
        ])
        const part = `${kind}_history`
        const out = (await lookup(mine.ctx, [part], { reference: mine.references[kind] }))[part]
        expect(out).toMatchObject({ record: mine.references[kind], events: [], more: 0 })
      }
    }))
})
