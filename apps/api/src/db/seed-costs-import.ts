import { createHash } from 'node:crypto'
import {
  addBoqImportRowsInput,
  addBoqItemInput,
  type BoqCells,
  Decimal,
  IMPORT_BATCH_ROWS,
  lineAmount,
  PHASE_LABELS,
  PROJECT_PHASES,
  type ProjectDetail,
  type ProjectPhase,
  startBoqImportInput,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { addBoqItem } from '@/modules/projects/boq.service'
import {
  addBoqImportRows,
  checkBoqImport,
  commitBoqImport,
  startBoqImport,
} from '@/modules/projects/boq-import.service'
import { keepOriginalBudget } from '@/modules/projects/budget.service'
import type { DbOrTx } from './client'
import { boqItems, importJobs } from './schema'

// Victoria Gardens Phase 2's BoQ (plan §10, PR 2): the QS's 612-item file imported through the
// real import path as Kunle, 60 days ago (so Undo has expired); kept as the original budget by
// the owner (₦3,050,000,000, decision 0035); then "Additional columns, Block C" (₦50,000,000)
// added by hand through approval (Kunle asks, Olumide approves: decision 0038), so the page reads
// "Revised from ₦3,050,000,000". Budgets end in the default proportions (₦3.1bn split
// 5/15/30/10/15/15/7/3), so the seeded 46% holds. The baseline history shows v1.

export const VG_FILE = 'VG2-BoQ-rev3.xlsx'
/** Fixed per project: a rerun finds the imported job and stops. */
export const VG_SHA = createHash('sha256').update('golden thread · VG2-BoQ-rev3').digest('hex')
export const VG_REVISION = 'Additional columns, Block C'
export const VG_REVISION_REASON = 'The structural engineer added 20 columns to Block C'

/** What the import brings per phase (superstructure is ₦880m; the hand-added ₦50m follows). */
const TARGETS: Record<ProjectPhase, string> = {
  site_prep: '155000000',
  substructure: '465000000',
  superstructure: '880000000',
  roofing: '310000000',
  mep: '465000000',
  finishing: '465000000',
  external_works: '217000000',
  handover: '93000000',
}

/** Items per phase, provisional sum included: 612 in all. */
const COUNTS: Record<ProjectPhase, number> = {
  site_prep: 60,
  substructure: 80,
  superstructure: 120,
  roofing: 50,
  mep: 90,
  finishing: 90,
  external_works: 72,
  handover: 50,
}

/** The bill headings, as a QS writes them: each one reads as its phase. */
const BILLS: Record<ProjectPhase, string> = {
  site_prep: 'Bill No. 1: Preliminaries and site clearance',
  substructure: 'Bill No. 2: Substructure',
  superstructure: 'Bill No. 3: Frame and superstructure',
  roofing: 'Bill No. 4: Roof',
  mep: 'Bill No. 5: Electrical and plumbing',
  finishing: 'Bill No. 6: Finishes',
  external_works: 'Bill No. 7: External works and drainage',
  handover: 'Bill No. 8: Handover and commissioning',
}

type Line = [description: string, unit: string, rate: string, material?: string]

const LINES: Record<ProjectPhase, Line[]> = {
  site_prep: [
    ['Site clearance and grubbing', 'm²', '1500'],
    ['Excavation to reduced level', 'm³', '3500'],
    ['Setting out', 'item', '250000'],
    ['Diesel for plant', 'litre', '1200', 'Diesel'],
  ],
  substructure: [
    ['Cement for foundations', 'bag', '8600', 'Cement 42.5R'],
    ['Y12 rebar for footings', 'tonne', '1150000', 'Y12 rebar'],
    ['Granite for blinding', 'tonne', '28000'],
    ['Formwork to bases', 'm²', '8500'],
  ],
  superstructure: [
    ['Cement for columns and blockwork', 'bag', '8600', 'Cement 42.5R'],
    ['Y12 rebar for columns and beams', 'tonne', '1150000', 'Y12 rebar'],
    ['Sandcrete blockwork 9 inch', 'pc', '550'],
    ['Formwork to slabs', 'm²', '9500'],
  ],
  roofing: [
    ['Roofing sheet 0.55 mm, long span', 'm²', '6500'],
    ['Treated timber trusses', 'm', '4200'],
    ['Fascia boards and gutters', 'm', '8500'],
  ],
  mep: [
    ['Conduit and wiring', 'm', '2500'],
    ['Socket outlets', 'nr', '18000'],
    ['Plumbing pipework', 'm', '9800'],
    ['Sanitary fittings', 'nr', '150000'],
  ],
  finishing: [
    ['Porcelain floor tiles', 'm²', '7500'],
    ['Emulsion paint', 'm²', '1800'],
    ['Doors and ironmongery', 'nr', '150000'],
    ['Cement for screeds', 'bag', '8600', 'Cement 42.5R'],
  ],
  external_works: [
    ['Interlocking paving', 'm²', '7200'],
    ['Perimeter fence', 'm', '45000'],
    ['Street lighting', 'nr', '250000'],
  ],
  handover: [
    ['Final cleaning', 'item', '500000'],
    ['As-built drawings and manuals', 'item', '300000'],
    ['Snagging allowance', 'item', '800000'],
  ],
}

const BLOCKS = ['Block A', 'Block B', 'Block C']

/**
 * The file's rows after its heading row: per bill, a heading, its lines (about 60% of the
 * bill), a provisional sum making the bill exact, and the QS's "Total carried to collection".
 */
export function victoriaGardensFile(): BoqCells[] {
  const rows: BoqCells[] = []
  PROJECT_PHASES.forEach((phase, b) => {
    const target = new Decimal(TARGETS[phase])
    const lines = LINES[phase]
    const n = COUNTS[phase] - 1
    rows.push({ description: BILLS[phase] })
    let used = new Decimal(0)
    for (let i = 0; i < n; i++) {
      const [description, unit, rate, material] = lines[i % lines.length] as Line
      const share = target.times('0.6').div(n)
      const quantity = Decimal.max(1, share.div(rate).toDecimalPlaces(0)).toFixed(0)
      used = used.plus(lineAmount(quantity, rate))
      rows.push({
        itemRef: `${b + 1}.${i + 1}`,
        description: `${description}, ${BLOCKS[i % 3]} (${Math.floor(i / 3) + 1})`,
        unit,
        quantity,
        rate: new Decimal(rate).toFixed(2),
        ...(material && { material }),
      })
    }
    const rest = target.minus(used)
    if (rest.lte(0)) throw new Error(`${PHASE_LABELS[phase]} has no room for its provisional sum`)
    rows.push({
      itemRef: `${b + 1}.${n + 1}`,
      description: `Provisional sum, ${PHASE_LABELS[phase]}`,
      unit: 'sum',
      quantity: '1',
      rate: rest.toFixed(2),
    })
    rows.push({ description: 'Total carried to collection', amount: target.toFixed(2) })
  })
  return rows
}

const MAPPING = {
  itemRef: 'A',
  description: 'B',
  unit: 'C',
  quantity: 'D',
  rate: 'E',
  amount: 'F',
  material: 'G',
} as const

/** Imported, kept and revised; each step skipped when already done. Returns items added. */
export async function seedVictoriaGardensBoq(
  tx: DbOrTx,
  kunle: ServiceContext,
  owner: ServiceContext,
  project: ProjectDetail,
  today: Date,
): Promise<number> {
  let added = 0
  const [job] = await tx
    .select({ id: importJobs.id })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.organizationId, kunle.organizationId),
        eq(importJobs.projectId, project.id),
        eq(importJobs.fileSha256, VG_SHA),
        eq(importJobs.status, 'imported'),
      ),
    )
  if (!job) {
    const [any] = await tx
      .select({ id: boqItems.id })
      .from(boqItems)
      .where(eq(boqItems.projectId, project.id))
      .limit(1)
    if (any) return 0
    const rows = victoriaGardensFile()
    // The whole import happened 60 days ago, so its job reads as it would have then.
    const then = new Date(today.getTime() - 60 * 86_400_000)
    const { jobId } = await startBoqImport(
      kunle,
      startBoqImportInput.parse({
        projectId: project.id,
        fileName: VG_FILE,
        fileBytes: 184_320,
        fileSha256: VG_SHA,
        sheetName: 'Bill of quantities',
        headerRow: 6,
        mapping: MAPPING,
        rowCount: rows.length,
      }),
      then,
    )
    const numbered = rows.map((cells, i) => ({ rowNumber: i + 7, cells }))
    for (let i = 0; i < numbered.length; i += IMPORT_BATCH_ROWS) {
      await addBoqImportRows(
        kunle,
        addBoqImportRowsInput.parse({ jobId, rows: numbered.slice(i, i + IMPORT_BATCH_ROWS) }),
        then,
      )
    }
    await checkBoqImport(kunle, { jobId })
    const done = await commitBoqImport(
      kunle,
      { jobId },
      new Date(today.getTime() - 60 * 86_400_000),
    )
    added += done.job.itemCount
  }
  if (!project.costs?.baselinedAt) {
    await keepOriginalBudget(owner, {
      projectId: project.id,
      expectedTotal: '3050000000.00',
    }).catch((e: unknown) => {
      // Already kept by an earlier run (the project detail was read before it).
      if ((e as { data?: { reason?: string } }).data?.reason !== 'already_baselined') throw e
    })
  }
  const [revised] = await tx
    .select({ id: boqItems.id })
    .from(boqItems)
    .where(and(eq(boqItems.projectId, project.id), eq(boqItems.description, VG_REVISION)))
  if (!revised) {
    const superstructure = project.phases.find((p) => p.phase === 'superstructure')
    if (!superstructure) throw new Error('Victoria Gardens Phase 2 has no superstructure')
    // After the baseline, so it goes through projects.boq.change (decision 0038): Kunle asks,
    // Olumide approves. Without the default rule (an organization that removed it) it runs at once.
    const sent = await addBoqItem(
      kunle,
      addBoqItemInput.parse({
        projectId: project.id,
        phaseId: superstructure.id,
        description: VG_REVISION,
        unit: 'nr',
        quantity: '20',
        rate: '2500000',
        section: BILLS.superstructure,
        reason: VG_REVISION_REASON,
      }),
    )
    if (sent.waiting) {
      await decide(
        owner,
        {
          requestId: sent.waiting.requestId,
          decision: 'approve',
          comment: 'Matches the structural engineer’s drawing',
        },
        approvalPlugins(),
      )
    }
    added += 1
  }
  return added
}
