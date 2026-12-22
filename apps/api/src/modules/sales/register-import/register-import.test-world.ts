import {
  addDays,
  addMonthsKeepDay,
  lagosTodayIso,
  type RegisterCells,
  type RegisterMapping,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { units } from '@/db/schema'
import { salesWorld } from '@/modules/sales/sales.test-world'
import {
  createBuyer,
  createMember,
  createPlanTemplate,
  createUnits,
  createUnitType,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Sales register imports through the real procedures (Sales slice 5 plan §8, PR 2): Victoria
// Gardens Phase 2 (Blocks A–C) with the type "3-bed terrace", the 24-month plan (30% at least),
// A-01 and A-02 already in Vento Real Estate (available), and Chidi Eze already a buyer. Olumide
// is the owner, Ngozi an admin of every company; Grace (Sales) may sell but not import. Dates are
// relative to today in Lagos: sold six months ago, paid up to 13 days ago.

export const TODAY = lagosTodayIso()
export const SOLD_ON = addMonthsKeepDay(TODAY, -6)
export const AS_AT = addDays(TODAY, -13)

/** "15/06/2026": the register's day-first dates. */
export const dmy = (iso: string) => iso.split('-').reverse().join('/')

/** Every field mapped, columns A to V. */
export const MAPPING: RegisterMapping = {
  unitNumber: 'A',
  block: 'B',
  unitType: 'C',
  sizeSqm: 'D',
  buyerName: 'E',
  phone: 'F',
  email: 'G',
  country: 'H',
  rcNumber: 'I',
  contractPrice: 'J',
  currency: 'K',
  fxRate: 'L',
  fxRateSource: 'M',
  fxRateDate: 'N',
  subscribedOn: 'O',
  plan: 'P',
  deposit: 'Q',
  months: 'R',
  firstDueOn: 'S',
  paidToDate: 'T',
  paidAsAt: 'U',
  allocatedOn: 'V',
}

/** Without the paid-to-date columns. */
export const SALES_ONLY: RegisterMapping = Object.fromEntries(
  Object.entries(MAPPING).filter(([k]) => k !== 'paidToDate' && k !== 'paidAsAt'),
)

/** A sold row: B-xx, 3-bed terrace in Block B, ₦85m on 24 months at 30%, ₦40m paid. */
export function soldRow(n: number, over: RegisterCells = {}): RegisterCells {
  const nn = String(n).padStart(2, '0')
  return {
    unitNumber: `B-${nn}`,
    block: 'Block B',
    unitType: '3-bed terrace',
    buyerName: `Register Buyer ${nn}`,
    phone: `0805 555 ${String(1000 + n).slice(-4)}`,
    contractPrice: '85m',
    subscribedOn: dmy(SOLD_ON),
    plan: '24 months',
    deposit: '30%',
    months: '24',
    paidToDate: '₦40,000,000',
    paidAsAt: dmy(AS_AT),
    ...over,
  }
}

/** An unsold row: C-xx, 3-bed terrace in Block C. */
export function unsoldRow(n: number, over: RegisterCells = {}): RegisterCells {
  return {
    unitNumber: `C-${String(n).padStart(2, '0')}`,
    block: 'Block C',
    unitType: '3-bed terrace',
    ...over,
  }
}

export type Client = ReturnType<typeof clientAs>['client']

/** Starts a job and sends `cells` from row 2 on, in batches of 500; returns the job id. */
export async function stage(
  client: Client,
  projectId: string,
  cells: readonly RegisterCells[],
  options: { mapping?: RegisterMapping; fileName?: string; sha?: string } = {},
): Promise<string> {
  const { jobId } = await client.sales.registerImport.start({
    projectId,
    fileName: options.fileName ?? 'vg2-sales-register.xlsx',
    fileBytes: 21_400,
    fileSha256: options.sha ?? 'c'.repeat(64),
    sheetName: 'Register',
    headerRow: 1,
    mapping: options.mapping ?? MAPPING,
    rowCount: cells.length,
  })
  const rows = cells.map((c, i) => ({ rowNumber: i + 2, cells: c }))
  for (let i = 0; i < rows.length; i += 500) {
    await client.sales.registerImport.addRows({ jobId, rows: rows.slice(i, i + 500) })
  }
  return jobId
}

export async function registerWorld(tx: DbOrTx) {
  const w = await salesWorld(tx)
  const type = await createUnitType(tx, w.org, w.vg, { name: '3-bed terrace', sizeSqm: '180.00' })
  const plan24 = await createPlanTemplate(tx, w.org, {
    name: '24 months',
    depositMinPercent: '30.00',
    maxMonths: 24,
  })
  const existing = await createUnits(tx, w.org, w.vg, { type, numbers: ['A-01', 'A-02'] })
  const chidi = await createBuyer(tx, w.org, {
    name: 'Chidi Eze',
    phone: '+447911123456',
    email: 'chidi.eze@example.com',
  })
  const ngozi = await createMember(tx, w.org, { role: 'admin', name: 'Ngozi Okafor' })
  const client = (user: TestUser = w.olumide.user) => clientAs(tx, user).client
  return { ...w, type, plan24, existing: existing.units, chidi, ngozi, client }
}

export type RegisterWorld = Awaited<ReturnType<typeof registerWorld>>

/** Row counts of every table an import writes, in one organization. */
export async function tableCounts(tx: DbOrTx, organizationId: string) {
  const n = async (table: string) =>
    Number(
      (
        await tx.execute<{ n: string }>(
          sql`select count(*)::text as n from ${sql.identifier(table)} where organization_id = ${organizationId}`,
        )
      ).rows[0]?.n ?? 0,
    )
  const tables = [
    'units',
    'unit_types',
    'contacts',
    'buyer_profiles',
    'buyer_kyc',
    'subscriptions',
    'schedule_rows',
    'receipts',
    'receipt_allocations',
    'unit_allocations',
  ] as const
  type Table = (typeof tables)[number]
  const out = {} as Record<Table, number>
  for (const t of tables) out[t] = await n(t)
  return out
}

/** The units of a project by number, with their status. */
export async function unitStatuses(tx: DbOrTx, projectId: string) {
  const rows = await tx
    .select({ number: units.number, status: units.status })
    .from(units)
    .where(eq(units.projectId, projectId))
  return Object.fromEntries(rows.map((r) => [r.number, r.status]))
}
