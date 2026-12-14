import {
  type CheckedRegisterRow,
  checkRegisterRows,
  countRegisterRows,
  type ImportProblem,
  type RegisterBuyerMatch,
  type RegisterCells,
  type RegisterCheckContext,
  type RegisterCountsOutput,
  type RegisterExistingUnit,
  type RegisterRowFixes,
  unitNumberKey,
  zonesFor,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { buyerKyc, buyerProfiles, contacts, importJobRows, projectAreas, units } from '@/db/schema'
import { visibleRoles } from '@/modules/contacts/contact-edit-rights'
import { type ImportJob, receivedRows } from '@/modules/imports/import-jobs'
import { offeredPlansReadOnly } from '@/modules/payments/seam'
import { stableJson } from '@/modules/projects/boq-import-check'
import { projectBlocks } from '../unit-blocks'
import { typesOf } from '../unit-types.service'
import type { At } from './access'

// The server's check of a staged sales register (plan §5, decision 0033): every row is read again
// from the text received, against the project and the organization's contacts as they are now,
// with the shared rules, plus what only the database knows (an archived match, an RC number
// already used, two new buyers sharing an email). What the browser previewed is never trusted.
// Two passes: the first finds each row's phone and email, so the matches are one query.

type Ctx = Pick<ServiceContext, 'organizationId' | 'member' | 'features'>

/** A row as staged, and what the last check stored. */
export type StoredRow = {
  rowNumber: number
  cells: RegisterCells
  fixes: RegisterRowFixes
  status: string
  values: unknown
  problems: unknown
}

/** What a check stores in `values`: the shared row values and whether a buyer column is filled. */
export type StoredValues = CheckedRegisterRow['values'] & { sold: boolean }

/** About a matched contact, beyond what the shared checker needs. */
type MatchInfo = { archived: boolean; kycFlagged: boolean }

/** The units, types, live areas and offered plans of the project, and its land's block. */
async function projectFacts(db: DbOrTx, ctx: Ctx, projectId: string) {
  const org = ctx.organizationId
  const unitRows = await db
    .select({
      id: units.id,
      number: units.number,
      status: units.status,
      archived: sql<boolean>`${units.archivedAt} is not null`,
      held: sql<boolean>`(exists (select 1 from reservations r
          where r.organization_id = ${qualified(units.organizationId)}
            and r.unit_id = ${qualified(units.id)} and r.status = 'active')
        or exists (select 1 from subscriptions s
          where s.organization_id = ${qualified(units.organizationId)}
            and s.unit_id = ${qualified(units.id)}
            and s.status in ('offered', 'active', 'completed')))`,
    })
    .from(units)
    .where(and(eq(units.organizationId, org), eq(units.projectId, projectId)))
  const unitMap = new Map<string, RegisterExistingUnit>(
    unitRows.map((u) => [unitNumberKey(u.number), u]),
  )
  const types = await typesOf(db, org, projectId)
  const areas = await db
    .select({ id: projectAreas.id, name: projectAreas.name })
    .from(projectAreas)
    .where(
      and(
        eq(projectAreas.organizationId, org),
        eq(projectAreas.projectId, projectId),
        isNull(projectAreas.archivedAt),
      ),
    )
    .orderBy(asc(projectAreas.name))
  const templates = await offeredPlansReadOnly(db, org, projectId)
  const block = (await projectBlocks(db, ctx, [projectId])).get(projectId)
  return {
    units: unitMap,
    types: types.map((t) => ({ id: t.id, name: t.name, kind: t.kind, sizeSqm: t.sizeSqm })),
    areas,
    templates: templates.map((t) => ({
      id: t.id,
      name: t.name,
      depositMinPercent: t.depositMinPercent,
      maxMonths: t.maxMonths,
    })),
    landBlocked: Boolean(block?.block),
  }
}

/**
 * Contacts the viewer may see with any of these phone keys or emails, in one query: the first by
 * name for each key, as Add buyer's duplicate check orders them.
 */
async function matchesFor(
  db: DbOrTx,
  ctx: Ctx,
  phoneKeys: readonly string[],
  emails: readonly string[],
): Promise<{ matches: Map<string, RegisterBuyerMatch>; info: Map<string, MatchInfo> }> {
  const matches = new Map<string, RegisterBuyerMatch>()
  const info = new Map<string, MatchInfo>()
  if (phoneKeys.length === 0 && emails.length === 0) return { matches, info }
  const rows = await db
    .select({
      id: contacts.id,
      name: contacts.name,
      roles: contacts.roles,
      phoneKey: contacts.phoneKey,
      email: sql<string | null>`lower(${contacts.email})`,
      country: contacts.country,
      hasPhone: sql<boolean>`${contacts.phone} is not null`,
      timeZone: contacts.timeZone,
      archived: sql<boolean>`${contacts.archivedAt} is not null or ${buyerProfiles.archivedAt} is not null`,
      kycFlagged: sql<boolean>`coalesce(${buyerKyc.status} = 'flagged', false)`,
    })
    .from(contacts)
    .leftJoin(
      buyerProfiles,
      and(
        eq(buyerProfiles.organizationId, contacts.organizationId),
        eq(buyerProfiles.contactId, contacts.id),
      ),
    )
    .leftJoin(
      buyerKyc,
      and(
        eq(buyerKyc.organizationId, contacts.organizationId),
        eq(buyerKyc.contactId, contacts.id),
      ),
    )
    .where(
      and(
        eq(contacts.organizationId, ctx.organizationId),
        or(
          phoneKeys.length ? inArray(contacts.phoneKey, [...phoneKeys]) : undefined,
          emails.length ? inArray(sql`lower(${contacts.email})`, [...emails]) : undefined,
        ),
      ),
    )
    .orderBy(asc(sql`lower(${contacts.name})`), asc(contacts.id))
  for (const r of rows) {
    // Only a contact the viewer could open (security M2): anyone else stays unknown here.
    if (visibleRoles(ctx, r.roles).length === 0) continue
    const zones = zonesFor(r.country)
    const reachable = r.hasPhone && r.country !== null && (r.timeZone !== null || zones.length <= 1)
    const base = { contactId: r.id, name: r.name, isBuyer: r.roles.includes('buyer'), reachable }
    if (r.phoneKey && !matches.has(`phone:${r.phoneKey}`)) {
      matches.set(`phone:${r.phoneKey}`, { ...base, via: 'phone' })
    }
    if (r.email && !matches.has(`email:${r.email}`)) {
      matches.set(`email:${r.email}`, { ...base, via: 'email' })
    }
    info.set(r.id, { archived: r.archived, kycFlagged: r.kycFlagged })
  }
  return { matches, info }
}

/** Live contacts already using these RC numbers (upper case). */
async function rcNumbersTaken(db: DbOrTx, ctx: Ctx, rcs: readonly string[]): Promise<Set<string>> {
  if (rcs.length === 0) return new Set()
  const rows = await db
    .select({ rc: sql<string>`upper(${contacts.rcNumber})` })
    .from(contacts)
    .where(
      and(
        eq(contacts.organizationId, ctx.organizationId),
        isNull(contacts.archivedAt),
        inArray(sql`upper(${contacts.rcNumber})`, [...rcs]),
      ),
    )
  return new Set(rows.map((r) => r.rc))
}

function withError(row: CheckedRegisterRow, problem: Omit<ImportProblem, 'severity'>) {
  return {
    ...row,
    status: row.status === 'skipped' ? row.status : ('needs_fix' as const),
    problems: [...row.problems, { ...problem, severity: 'error' as const }],
  }
}

/**
 * What only the database and the whole file know: a matched contact archived or with flagged
 * KYC; a new company's
 * RC number already on a live contact, or on another new buyer in the file; a new buyer's email
 * on another new buyer with a different phone (they'd be two people sharing an email).
 */
function fileAndDatabaseProblems(
  rows: readonly CheckedRegisterRow[],
  info: ReadonlyMap<string, MatchInfo>,
  rcTaken: ReadonlySet<string>,
): CheckedRegisterRow[] {
  const firstEmail = new Map<string, { key: string; row: number }>()
  const firstRc = new Map<string, { key: string; row: number }>()
  return rows.map((r) => {
    const b = r.values.buyer
    if (!r.sold || !b || r.status === 'skipped') return r
    if (b.match) {
      const about = info.get(b.match.contactId)
      if (about?.kycFlagged) {
        // Security M1: an import never puts a sale on a buyer compliance flagged. No name here:
        // the message names the row only.
        return withError(r, {
          field: 'buyerName',
          code: 'buyer_kyc_flagged',
          message: `Row ${r.rowNumber}'s buyer has flagged KYC in Vento Real Estate, so this sale can't be imported. Ask compliance to review the buyer first.`,
        })
      }
      if (!about?.archived) return r
      return withError(r, {
        field: 'buyerName',
        code: 'buyer_archived',
        message: `${b.match.name} is archived in Vento Real Estate. Restore them first, or choose Not the same person.`,
      })
    }
    let out = r
    if (b.email) {
      const seen = firstEmail.get(b.email)
      if (!seen) firstEmail.set(b.email, { key: b.key, row: r.rowNumber })
      else if (seen.key !== b.key) {
        out = withError(out, {
          field: 'email',
          code: 'email_shared',
          message: `Row ${seen.row} has this email with another phone. Give each buyer one phone, or clear the email.`,
        })
      }
    }
    if (b.rcNumber) {
      const rc = b.rcNumber.toUpperCase()
      const seen = firstRc.get(rc)
      if (rcTaken.has(rc)) {
        out = withError(out, {
          field: 'rcNumber',
          code: 'rc_number_taken',
          message: 'Another contact already uses this RC number. Check the number.',
        })
      } else if (!seen) firstRc.set(rc, { key: b.key, row: r.rowNumber })
      else if (seen.key !== b.key) {
        out = withError(out, {
          field: 'rcNumber',
          code: 'rc_number_taken',
          message: `Row ${seen.row} has this RC number with another phone. Check the number.`,
        })
      }
    }
    return out
  })
}

/** Every staged row of the job, in file order (only what the check and its comparison need). */
export async function storedRows(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  jobId: string,
): Promise<StoredRow[]> {
  return (await db
    .select({
      rowNumber: importJobRows.rowNumber,
      cells: importJobRows.cells,
      fixes: importJobRows.fixes,
      status: importJobRows.status,
      values: importJobRows.values,
      problems: importJobRows.problems,
    })
    .from(importJobRows)
    .where(
      and(eq(importJobRows.organizationId, ctx.organizationId), eq(importJobRows.jobId, jobId)),
    )
    .orderBy(asc(importJobRows.rowNumber))) as StoredRow[]
}

export const storedValuesOf = (c: CheckedRegisterRow): StoredValues => ({
  sold: c.sold,
  ...c.values,
})

const sameResult = (s: StoredRow, c: CheckedRegisterRow) =>
  s.status === c.status &&
  stableJson(s.values) === stableJson(storedValuesOf(c)) &&
  stableJson(s.problems) === stableJson(c.problems)

const WRITE_BATCH = 500

/**
 * Checks every row of the job against the project as it is now and stores the rows whose result
 * changed, in batches (a one-row fix writes that row). `write: false` only compares: Import uses
 * it to refuse with `rows_changed` when anything differs from what the person last saw.
 */
export async function checkJobRows(
  tx: DbOrTx,
  ctx: Ctx,
  job: Pick<ImportJob, 'id' | 'projectId'>,
  at: Pick<At, 'today' | 'importDay'>,
  options: { write?: boolean } = {},
): Promise<{ checked: CheckedRegisterRow[]; changed: number }> {
  if (!job.projectId) throw new Error('a sales register import has a project')
  const stored = await storedRows(tx, ctx, job.id)
  const facts = await projectFacts(tx, ctx, job.projectId)
  const input = stored.map((s) => ({ rowNumber: s.rowNumber, cells: s.cells, fixes: s.fixes }))
  const base: RegisterCheckContext = { ...facts, ...at, matches: new Map() }
  // Pass one: each row's phone and email as the rules read them.
  const first = checkRegisterRows(input, base)
  const phones = new Set<string>()
  const emails = new Set<string>()
  for (const r of first) {
    const b = r.values.buyer
    if (!b) continue
    if (b.key.startsWith('phone:')) phones.add(b.key.slice(6))
    if (b.email) emails.add(b.email)
  }
  const { matches, info } = await matchesFor(tx, ctx, [...phones], [...emails])
  const second = checkRegisterRows(input, { ...base, matches })
  const rcs = second.flatMap((r) =>
    r.values.buyer?.rcNumber && !r.values.buyer.match
      ? [r.values.buyer.rcNumber.toUpperCase()]
      : [],
  )
  const checked = fileAndDatabaseProblems(
    second,
    info,
    await rcNumbersTaken(tx, ctx, [...new Set(rcs)]),
  )
  const byNumber = new Map(stored.map((s) => [s.rowNumber, s]))
  const changed = checked.filter((c) => {
    const s = byNumber.get(c.rowNumber)
    return !s || !sameResult(s, c)
  })
  if (options.write === false) return { checked, changed: changed.length }
  for (let i = 0; i < changed.length; i += WRITE_BATCH) {
    const batch = changed.slice(i, i + WRITE_BATCH).map((c) => ({
      row_number: c.rowNumber,
      status: c.status,
      values: storedValuesOf(c),
      problems: c.problems,
    }))
    await tx.execute(sql`update import_job_rows r set
        status = v.status::import_row_status,
        values = v.values,
        problems = v.problems,
        updated_at = now()
      from jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) as v(
        row_number int, status text, values jsonb, problems jsonb)
      where r.organization_id = ${ctx.organizationId} and r.job_id = ${job.id}
        and r.row_number = v.row_number`)
  }
  return { checked, changed: changed.length }
}

/** The preview's strip and the Import step's counts, with the rows received so far. */
export async function countsOf(
  db: DbOrTx,
  job: Pick<ImportJob, 'id' | 'organizationId' | 'rowCount'>,
  rows: readonly CheckedRegisterRow[],
): Promise<RegisterCountsOutput> {
  return {
    ...countRegisterRows(rows),
    received: await receivedRows(db, job),
    rowCount: job.rowCount,
  }
}
