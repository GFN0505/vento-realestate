import { createHash } from 'node:crypto'
import {
  addDays,
  flagKycInput,
  newBuyerInput,
  phoneKey,
  saveKycInput,
  verifyKycInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { env } from '@/env'
import { lagosIsoDate } from '@/lib/format'
import { assertLocalOnly } from '@/lib/local-only'
import { createBuyer } from '@/modules/sales/buyers.service'
import { flagKyc, saveKyc, verifyKyc } from '@/modules/sales/kyc.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import { incomingKey, type Storage } from '@/storage'
import type { DbOrTx } from './client'
import { sampleJpeg, samplePdf } from './sample-files'
import { contacts, files } from './schema'
import { BUYER_SEEDS, type BuyerSeed } from './seed-buyers-data'

// The golden thread's buyers and KYC (Sales slice 2 plan §9), through the real services: Grace
// Umeh adds the buyers and saves their KYC with specimen scans; Ngozi Adeyemi verifies and flags.
// So the audit trail, the encryption (decision 0041) and the guards are what the app writes. Run
// after seed-sales.ts. Idempotent: a buyer whose phone already belongs to a contact is skipped.

type Person = { id: string; name: string; email: string }

export type BuyersSeedInput = {
  organizationId: string
  grace: Person
  ngozi: Person
  storage: Storage
  /** The run's clock; tests pin it. */
  now?: Date
}

async function contextOf(
  tx: DbOrTx,
  input: BuyersSeedInput,
  person: Person,
): Promise<ServiceContext> {
  const membership = await loadMembership(tx, person.id, input.organizationId)
  if (membership?.organizationId !== input.organizationId) {
    throw new Error(`${person.name} is not a member of the seed organization`)
  }
  return {
    db: tx,
    organizationId: input.organizationId,
    organizationName: membership.organizationName,
    user: person,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(tx, input.organizationId),
    storage: input.storage,
  }
}

/** A specimen scan as Grace's finished upload, exactly as `files.completeUpload` leaves one. */
async function specimenScan(
  tx: DbOrTx,
  input: BuyersSeedInput,
  title: string,
  kind: 'photo' | 'pdf',
): Promise<string> {
  // ID scans are phone photos (JPEG, no metadata); the CAC certificate is a PDF.
  const photo = kind === 'photo'
  const bytes = photo ? sampleJpeg([214, 206, 190]) : samplePdf(`SPECIMEN · ${title}`)
  const contentType = photo ? 'image/jpeg' : 'application/pdf'
  const [idRow] = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
  if (!idRow) throw new Error('uuidv7() returned nothing')
  const key = incomingKey(input.organizationId, idRow.id)
  await input.storage.putObject(key, bytes, contentType)
  await tx.insert(files).values({
    id: idRow.id,
    organizationId: input.organizationId,
    purpose: 'kyc_document',
    status: 'ready',
    objectKey: key,
    originalName: `${title}.${photo ? 'jpg' : 'pdf'}`,
    declaredType: contentType,
    contentType,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    uploadedByUserId: input.grace.id,
    completedAt: new Date(),
  })
  return idRow.id
}

async function phoneTaken(tx: DbOrTx, organizationId: string, phone: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        eq(contacts.organizationId, organizationId),
        eq(contacts.phoneKey, phoneKey(phone) ?? ''),
      ),
    )
    .limit(1)
  return Boolean(row)
}

async function seedBuyer(
  tx: DbOrTx,
  ctx: { grace: ServiceContext; ngozi: ServiceContext },
  input: BuyersSeedInput,
  spec: BuyerSeed,
  today: string,
): Promise<void> {
  const buyer = await createBuyer(
    ctx.grace,
    newBuyerInput.parse({
      kind: spec.kind,
      name: spec.name,
      phone: spec.phone,
      email: spec.email,
      country: spec.country,
      city: spec.city,
      timeZone: spec.timeZone,
      address: spec.address,
      rcNumber: spec.rcNumber,
    }),
  )
  const k = spec.kyc
  if (!k) return
  const scan = await specimenScan(tx, input, `${spec.name} · ID`, 'photo')
  const cac =
    spec.kind === 'company'
      ? await specimenScan(tx, input, `${spec.name} · CAC certificate`, 'pdf')
      : undefined
  const saved = await saveKyc(
    ctx.grace,
    saveKycInput.parse({
      contactId: buyer.id,
      expectedVersion: 1,
      directorName: k.directorName,
      idType: k.idType,
      idIssuingCountry: k.idIssuingCountry,
      idNumber: k.idNumber,
      idExpiresOn: k.expiresInDays === undefined ? undefined : addDays(today, k.expiresInDays),
      idScanFileId: scan,
      cacFileId: cac,
      occupation: k.occupation,
      sourceOfFunds: k.sourceOfFunds,
      pep: k.pep,
    }),
  )
  if (k.review?.outcome === 'verified') {
    await verifyKyc(
      ctx.ngozi,
      verifyKycInput.parse({ contactId: buyer.id, expectedVersion: saved.version }),
    )
  } else if (k.review?.outcome === 'flagged') {
    await flagKyc(
      ctx.ngozi,
      flagKycInput.parse({
        contactId: buyer.id,
        expectedVersion: saved.version,
        note: k.review.note,
      }),
    )
  }
}

export async function seedBuyers(db: DbOrTx, input: BuyersSeedInput): Promise<{ buyers: number }> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = lagosIsoDate(input.now ?? new Date())
  const ctx = {
    grace: await contextOf(db, input, input.grace),
    ngozi: await contextOf(db, input, input.ngozi),
  }
  let added = 0
  for (const spec of BUYER_SEEDS) {
    if (await phoneTaken(db, input.organizationId, spec.phone)) continue
    await seedBuyer(db, ctx, input, spec, today)
    added += 1
  }
  return { buyers: added }
}
