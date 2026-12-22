import { createHash } from 'node:crypto'
import { addContractInput, allocateInput, Decimal, lagosTodayIso } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { subscriptionMoney } from '@/modules/payments/seam'
import { allocate } from '@/modules/sales/allocation/allocate'
import { addContract } from '@/modules/sales/contracts/contracts.service'
import { incomingKey, type Storage } from '@/storage'
import type { DbOrTx } from './client'
import { samplePdf } from './sample-files'
import {
  files,
  projectLetterTerms,
  projects,
  salesContractVersions,
  subscriptions,
  unitAllocations,
} from './schema'
import {
  ADAEZE_RECEIPT,
  CHIDI_RECEIPT,
  CHIDI_TARGET_PERCENT,
  PARKVIEW_TERMS,
} from './seed-allocations-data'
import { record, saleOn } from './seed-receipts'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's allocations (Sales slice 6 plan §7), through the real services: Aisha
// records Adaeze's ₦16.7m (52%, ready, Home's "A-14 ready for allocation") and Chidi's second
// transfer (65% cleared); Grace allocates B-02, so AL-0001 is a genuine snapshot and B-02 is
// `allocated`, and uploads Chidi's signed contract of sale as v1 (PR 3). Dated the seed day, as every seeded receipt is, so dates never rot. Letters are
// never emailed. Run after seed-receipts.ts. Idempotent: a receipt or allocation already there is
// left alone.

export type AllocationsSeedInput = {
  organizationId: string
  aisha: Person
  grace: Person
  storage: Storage
  today?: string
  now?: Date
}

export type AllocationsSeedResult = { receipts: number; allocations: number; contracts: number }

async function sale(db: DbOrTx, organizationId: string, unit: string) {
  const { id } = await saleOn(db, organizationId, unit)
  const [s] = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.organizationId, organizationId), eq(subscriptions.id, id)))
  if (!s) throw new Error(`Seed sale missing on ${unit}`)
  return s
}

async function hasAllocation(db: DbOrTx, organizationId: string, subscriptionId: string) {
  const [a] = await db
    .select({ id: unitAllocations.id })
    .from(unitAllocations)
    .where(
      and(
        eq(unitAllocations.organizationId, organizationId),
        eq(unitAllocations.subscriptionId, subscriptionId),
        isNull(unitAllocations.endedAt),
      ),
    )
  return Boolean(a)
}

/** What Chidi still pays (GBP) for cleared % paid to reach the target, rounded up to the penny. */
async function chidiShortfall(db: DbOrTx, organizationId: string, today: string) {
  const s = await sale(db, organizationId, CHIDI_RECEIPT.unit)
  const money = (await subscriptionMoney(db, organizationId, [s], today)).get(s.id)
  if (!money) throw new Error('Seed money missing on B-02')
  const cleared = new Decimal(money.received).minus(money.held)
  const target = new Decimal(money.contractTotal)
    .times(CHIDI_TARGET_PERCENT)
    .div(100)
    .toDecimalPlaces(2, Decimal.ROUND_UP)
  return target.minus(cleared)
}

async function seedParkviewTerms(db: DbOrTx, organizationId: string, by: Person) {
  const [p] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(eq(projects.organizationId, organizationId), eq(projects.name, PARKVIEW_TERMS.project)),
    )
  if (!p) throw new Error(`Seed project missing: ${PARKVIEW_TERMS.project}`)
  await db
    .insert(projectLetterTerms)
    .values({ organizationId, projectId: p.id, body: PARKVIEW_TERMS.body, updatedByUserId: by.id })
    .onConflictDoNothing()
}

export async function seedAllocations(
  db: DbOrTx,
  input: AllocationsSeedInput,
): Promise<AllocationsSeedResult> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = input.today ?? lagosTodayIso()
  const now = input.now ?? new Date()
  const base = { organizationId: input.organizationId, storage: input.storage }
  const aisha = await seedContextOf(db, { ...base, grace: input.aisha })
  const grace = await seedContextOf(db, { ...base, grace: input.grace })
  const out: AllocationsSeedResult = { receipts: 0, allocations: 0, contracts: 0 }

  if (await record(aisha, { ...ADAEZE_RECEIPT, currency: 'NGN', receivedOn: today })) {
    out.receipts++
  }

  const chidi = await sale(db, input.organizationId, CHIDI_RECEIPT.unit)
  if (!(await hasAllocation(db, input.organizationId, chidi.id))) {
    await allocateChidi(db, input, { aisha, grace }, { now, today, out })
  }
  if (await seedChidiContract(db, grace, chidi.id, today)) out.contracts++
  return out
}

async function allocateChidi(
  db: DbOrTx,
  input: AllocationsSeedInput,
  as: { aisha: ServiceContext; grace: ServiceContext },
  at: { now: Date; today: string; out: AllocationsSeedResult },
): Promise<void> {
  const { aisha, grace } = as
  const { now, today, out } = at
  const shortfall = await chidiShortfall(db, input.organizationId, today)
  if (shortfall.greaterThan(0)) {
    await record(aisha, {
      ...CHIDI_RECEIPT,
      amount: shortfall.toFixed(2),
      currency: 'GBP',
      receivedOn: today,
    })
    out.receipts++
  }
  await seedParkviewTerms(db, input.organizationId, input.grace)
  const current = await sale(db, input.organizationId, CHIDI_RECEIPT.unit)
  await allocate(
    grace,
    allocateInput.parse({ id: current.id, expectedVersion: current.version, emailLetter: false }),
    { mailer: createMemoryTransport() },
    { now, today },
  )
  out.allocations++
}

/**
 * Chidi's signed contract v1 through the real service: a fictional sample PDF put in the bucket as
 * Grace's finished upload (as files.completeUpload leaves one), then attached by addContract.
 * Signed the day of the sale, which the seed dates on the seed day. Nothing when he has one.
 */
async function seedChidiContract(
  db: DbOrTx,
  grace: ServiceContext,
  subscriptionId: string,
  today: string,
): Promise<boolean> {
  const [existing] = await db
    .select({ id: salesContractVersions.id })
    .from(salesContractVersions)
    .where(
      and(
        eq(salesContractVersions.organizationId, grace.organizationId),
        eq(salesContractVersions.subscriptionId, subscriptionId),
      ),
    )
  if (existing) return false
  const [s] = await db
    .select({ subscribedOn: subscriptions.subscribedOn })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, grace.organizationId),
        eq(subscriptions.id, subscriptionId),
      ),
    )
  if (!s) throw new Error('Seed sale missing on B-02')
  const bytes = samplePdf('Contract of sale · Parkview Residences B-02')
  const [idRow] = (await db.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
  if (!idRow) throw new Error('uuidv7() returned nothing')
  const key = incomingKey(grace.organizationId, idRow.id)
  await grace.storage.putObject(key, bytes, 'application/pdf')
  await db.insert(files).values({
    id: idRow.id,
    organizationId: grace.organizationId,
    purpose: 'sales_contract',
    status: 'ready',
    objectKey: key,
    originalName: 'Signed contract of sale.pdf',
    declaredType: 'application/pdf',
    contentType: 'application/pdf',
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    uploadedByUserId: grace.user.id,
    completedAt: new Date(),
  })
  await addContract(
    grace,
    addContractInput.parse({ subscriptionId, fileId: idRow.id, signedOn: s.subscribedOn }),
    today,
  )
  return true
}
