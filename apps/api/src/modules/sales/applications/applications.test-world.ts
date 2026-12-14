import { createHash } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { files, salesApplicationDetails, salesApplications, units } from '@/db/schema'
import { reviewKey } from '@/storage'
import { priceSheetWorld } from '../price-sheet.test-world'
import { DEFAULT_FORM_OPTIONS, snapshotOf } from './form-options.service'
import { sendApplication } from './send.service'

// The application tests' world (plan §12): the price sheet world (Victoria Gardens Phase 2 with
// sellable A-01–A-03 and C-01–C-02, A-04 sold; Parkview with no list). The public submit arrives
// in PR 2, so `submitForTest` stands in for it: the application opened and submitted, with an
// individual's details and, if asked, an ID photo held for review. Nothing here is sealed: the ID
// columns stay empty (the last four only).

export async function applicationsWorld(tx: DbOrTx) {
  const w = await priceSheetWorld(tx)
  const graceCtx = await w.ctxOf(w.grace.user)
  const unitId = async (number: string) => {
    const [u] = await tx
      .select({ id: units.id })
      .from(units)
      .where(
        and(
          eq(units.organizationId, w.org.id),
          eq(units.number, number),
          eq(units.projectId, w.vg.id),
        ),
      )
    if (!u) throw new Error(`no unit ${number}`)
    return u.id
  }
  /** Grace sends a link on Victoria Gardens Phase 2 (for Tolu Adebayo unless told otherwise). */
  const send = (options: { name?: string; at?: Date; unitId?: string } = {}) =>
    sendApplication(
      graceCtx,
      {
        projectId: w.vg.id,
        prospect: { name: options.name ?? 'Tolu Adebayo', phone: '+2348031234567' },
        ...(options.unitId ? { interest: { unitId: options.unitId } } : {}),
      },
      options.at ?? new Date(),
    )
  return { ...w, graceCtx, send, unitId }
}

export type ApplicationsWorld = Awaited<ReturnType<typeof applicationsWorld>>

/** A review file row (no bytes): what PR 2's submit will put under `review/`. */
export async function reviewFile(tx: DbOrTx, organizationId: string): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`)
  const id = rows[0]?.id
  if (!id) throw new Error('uuidv7() returned nothing')
  const now = new Date()
  await tx.insert(files).values({
    id,
    organizationId,
    purpose: 'application_document',
    status: 'ready',
    objectKey: reviewKey(organizationId, id),
    originalName: 'id.jpg',
    declaredType: 'image/jpeg',
    contentType: 'image/jpeg',
    sizeBytes: 1024,
    sha256: createHash('sha256').update(id).digest('hex'),
    uploadedByUserId: null,
    completedAt: now,
    attachedAt: now,
  })
  return id
}

/** Opens and submits the application as PR 2's submit will, with Adaeze Okonkwo's details. */
export async function submitForTest(
  tx: DbOrTx,
  app: { id: string; organizationId: string; projectId: string },
  options: { withFile?: boolean; name?: string; pep?: boolean } = {},
): Promise<{ fileId: string | null }> {
  const now = new Date()
  await tx
    .update(salesApplications)
    .set({
      status: 'submitted',
      openedAt: now,
      formSnapshot: snapshotOf(DEFAULT_FORM_OPTIONS),
      submittedAt: sql`now()`,
      version: sql`${salesApplications.version} + 1`,
    })
    .where(
      and(
        eq(salesApplications.organizationId, app.organizationId),
        eq(salesApplications.id, app.id),
      ),
    )
  const fileId = options.withFile ? await reviewFile(tx, app.organizationId) : null
  await tx.insert(salesApplicationDetails).values({
    organizationId: app.organizationId,
    applicationId: app.id,
    projectId: app.projectId,
    kind: 'individual',
    name: options.name ?? 'Adaeze Okonkwo',
    phone: '+2348039876543',
    email: 'adaeze@example.com',
    country: 'NG',
    address: '14 Admiralty Way, Lekki',
    idType: 'nin',
    idNumberLast4: '3921',
    occupation: 'Architect',
    sourceOfFunds: 'employment',
    pep: options.pep ?? false,
    pepNote: options.pep ? 'Aunt is a serving commissioner' : null,
    answers: { v: 1 },
    declarationName: options.name ?? 'Adaeze Okonkwo',
    declaredAt: now,
    idScanFileId: fileId,
  })
  return { fileId }
}
