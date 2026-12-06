import { createHash } from 'node:crypto'
import { addDays, createVendorInput, registrationBodyName, toMoneyString } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { env } from '@/env'
import { lagosIsoDate } from '@/lib/format'
import { assertLocalOnly } from '@/lib/local-only'
import { addRate } from '@/modules/projects/rates.service'
import { addRegistration, createVendor } from '@/modules/projects/vendors.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import { incomingKey, type Storage } from '@/storage'
import type { DbOrTx } from './client'
import { samplePdf } from './sample-files'
import { contacts, files, materialRates, materials, vendorProfiles } from './schema'
import { VENDOR_SEEDS, type VendorSeed } from './seed-procurement-data'

// The golden thread's procurement (plan §10): vendors and contractors now (PR 2); requests, POs
// and goods received with PRs 4 and 6. Written through the real services as Kunle Ojo, so the
// audit trail and certificates are what the app writes. Run after seed-costs.ts. Safe to run
// again: a vendor whose name exists is left as it is.

type Person = { id: string; name: string; email: string }

export type ProcurementSeedInput = {
  organizationId: string
  /** Kunle Ojo: adds the vendors, their registrations and quotes. */
  kunle: Person
  storage: Storage
  /** The run's clock; tests pin it. */
  now?: Date
}

async function contextOf(tx: DbOrTx, input: ProcurementSeedInput): Promise<ServiceContext> {
  const membership = await loadMembership(tx, input.kunle.id, input.organizationId)
  if (membership?.organizationId !== input.organizationId) {
    throw new Error(`${input.kunle.name} is not a member of the seed organization`)
  }
  return {
    db: tx,
    organizationId: input.organizationId,
    organizationName: membership.organizationName,
    user: input.kunle,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(tx, input.organizationId),
    storage: input.storage,
  }
}

/**
 * The certificate as Kunle's finished upload, in the bucket's incoming/ and not attached, exactly
 * as `files.completeUpload` leaves one; addRegistration then keeps and attaches it.
 */
async function certificateUpload(
  tx: DbOrTx,
  input: ProcurementSeedInput,
  title: string,
): Promise<string> {
  const bytes = samplePdf(title)
  const [idRow] = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
  if (!idRow) throw new Error('uuidv7() returned nothing')
  const key = incomingKey(input.organizationId, idRow.id)
  await input.storage.putObject(key, bytes, 'application/pdf')
  await tx.insert(files).values({
    id: idRow.id,
    organizationId: input.organizationId,
    purpose: 'vendor_certificate',
    status: 'ready',
    objectKey: key,
    originalName: `${title}.pdf`,
    declaredType: 'application/pdf',
    contentType: 'application/pdf',
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    uploadedByUserId: input.kunle.id,
    completedAt: new Date(),
  })
  return idRow.id
}

/** Live vendors by name. */
async function vendorsByName(tx: DbOrTx, organizationId: string): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: contacts.id, name: contacts.name })
    .from(contacts)
    .innerJoin(
      vendorProfiles,
      and(
        eq(vendorProfiles.organizationId, contacts.organizationId),
        eq(vendorProfiles.contactId, contacts.id),
      ),
    )
    .where(and(eq(contacts.organizationId, organizationId), isNull(vendorProfiles.archivedAt)))
  return new Map(rows.map((r) => [r.name, r.id]))
}

/** One new vendor with its registration and quotes. */
async function seedVendor(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: ProcurementSeedInput,
  spec: VendorSeed,
  today: string,
): Promise<string> {
  const v = await createVendor(
    ctx,
    createVendorInput.parse({
      kind: spec.kind,
      name: spec.name,
      roles: spec.roles,
      trades: spec.trades,
      rcNumber: spec.rcNumber,
      tin: spec.tin,
      vatRegistered: spec.vatRegistered,
      phone: spec.phone,
      paymentTerms: spec.paymentTerms,
    }),
  )
  if (spec.registration) {
    const r = spec.registration
    const body = registrationBodyName(r.body, null)
    const fileId = await certificateUpload(tx, input, `${spec.name} · ${body} certificate`)
    await addRegistration(ctx, {
      vendorId: v.id,
      body: r.body,
      bodyOther: null,
      number: r.number,
      expiresOn: addDays(today, r.expiresInDays),
      certificateFileId: fileId,
    })
  }
  for (const q of spec.quotes ?? []) {
    const [m] = await tx
      .select({ id: materials.id })
      .from(materials)
      .where(and(eq(materials.organizationId, ctx.organizationId), eq(materials.name, q.material)))
    if (!m) throw new Error(`Seed material missing: ${q.material}`)
    await addRate(
      ctx,
      { materialId: m.id, rate: toMoneyString(q.rate), rateOn: today, vendorId: v.id },
      today,
    )
  }
  return v.id
}

/**
 * Quotes typed before vendors existed, linked to the vendor whose name they carry (Lekki
 * Building Supplies' sand, granite and blocks; Lagos Roofing Co.'s sheets). The one change the
 * rates guard allows: a link from none to a vendor, once.
 */
async function relinkTypedQuotes(
  tx: DbOrTx,
  organizationId: string,
  vendors: Map<string, string>,
): Promise<number> {
  let linked = 0
  for (const [name, id] of vendors) {
    const rows = await tx
      .update(materialRates)
      .set({ vendorId: id })
      .where(
        and(
          eq(materialRates.organizationId, organizationId),
          isNull(materialRates.vendorId),
          sql`lower(${materialRates.supplierName}) = lower(${name})`,
        ),
      )
      .returning({ id: materialRates.id })
    linked += rows.length
  }
  return linked
}

export async function seedProcurement(
  db: DbOrTx,
  input: ProcurementSeedInput,
): Promise<{ vendors: number; relinked: number }> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = lagosIsoDate(input.now ?? new Date())
  return db.transaction(async (tx) => {
    const ctx = await contextOf(tx, input)
    const existing = await vendorsByName(tx, input.organizationId)
    let added = 0
    for (const spec of VENDOR_SEEDS) {
      if (existing.has(spec.name)) continue
      existing.set(spec.name, await seedVendor(tx, ctx, input, spec, today))
      added += 1
    }
    const relinked = await relinkTypedQuotes(tx, input.organizationId, existing)
    return { vendors: added, relinked }
  })
}
