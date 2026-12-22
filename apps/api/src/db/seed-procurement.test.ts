import { listVendorsInput } from '@vento/shared'
import { and, eq, isNotNull } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { listVendors, vendorDetail } from '@/modules/projects/vendors-read'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createMaterial,
  createMember,
  createOrganization,
  createRate,
} from '@/test/factories'
import type { DbOrTx } from './client'
import { files, materialRates } from './schema'
import { seedProcurement } from './seed-procurement'

// The seed at any hour: the run's clock is pinned to the small hours and to the evening in Lagos
// (both 2 Dec 2026 there), so registration states never depend on when the test runs.
const NIGHT = new Date('2026-12-01T23:30:00Z')
const EVENING = new Date('2026-12-02T20:00:00Z')
const TODAY = '2026-12-02'

/** The slice 3 library the vendors seed builds on: typed quotes, some with vendors' names. */
async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const cement = await createMaterial(tx, org)
  await createMaterial(tx, org, { name: 'Y12 rebar', unit: 'tonne', group: 'steel' })
  const sand = await createMaterial(tx, org, { name: 'Sharp sand (30 t)', unit: 'trip' })
  await createRate(tx, org, cement, { rate: '9800.00', supplierName: 'Okafor Cement Depot' })
  await createRate(tx, org, sand, { rate: '180000.00', supplierName: 'Lekki Building Supplies' })
  await createRate(tx, org, sand, { rate: '175000.00', supplierName: 'lekki building supplies' })
  const storage = createMemoryStorage()
  const input = { organizationId: org.id, kunle: kunle.user, storage }
  return { org, kunle, cement, sand, storage, input }
}

describe('seedProcurement', { timeout: 30_000 }, () => {
  it.each([
    ['in the small hours', NIGHT],
    ['in the evening', EVENING],
  ])('seeds the six vendors with registrations dated from the run day (%s)', (_, now) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await seedProcurement(tx, { ...w.input, now })).toEqual({ vendors: 6, relinked: 2 })
      const ctx = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const list = await listVendors(ctx, listVendorsInput.parse({}), TODAY)
      expect(
        Object.fromEntries(list.items.map((v) => [v.name, v.registration?.state ?? null])),
      ).toEqual({
        'African Steel Mills': null,
        'Bayo Finishes Ltd': 'expiring',
        'BUA Distributors Ltd': null,
        'Ikeja Piling Services': 'expired',
        'Lagos Roofing Co.': 'valid',
        'Lekki Building Supplies': null,
      })
      const bayo = list.items.find((v) => v.name === 'Bayo Finishes Ltd')
      expect(bayo?.registration).toMatchObject({ body: 'corbon', expiresOn: '2026-12-12' })
      const ikeja = list.items.find((v) => v.name === 'Ikeja Piling Services')
      expect(ikeja?.registration?.expiresOn).toBe('2026-10-03')
    }),
  )

  it('gives BUA its TIN and VAT, and its cement quote at ₦9,800 as the latest', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedProcurement(tx, { ...w.input, now: NIGHT })
      const ctx = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const list = await listVendors(ctx, listVendorsInput.parse({ search: 'BUA' }), TODAY)
      const bua = await vendorDetail(tx, ctx, list.items[0]?.id ?? '', TODAY)
      expect(bua).toMatchObject({ vatRegistered: true, tin: '20417765-0001' })
      const [latest] = await tx
        .select()
        .from(materialRates)
        .where(and(eq(materialRates.materialId, w.cement.id), eq(materialRates.vendorId, bua.id)))
      expect(latest).toMatchObject({
        rate: '9800.00',
        rateOn: TODAY,
        source: 'quote',
        supplierName: 'BUA Distributors Ltd',
      })
    }))

  it('links typed quotes to the vendor whose name they carry, in any case', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedProcurement(tx, { ...w.input, now: NIGHT })
      const sand = await tx
        .select({ vendorId: materialRates.vendorId })
        .from(materialRates)
        .where(eq(materialRates.materialId, w.sand.id))
      expect(sand.every((r) => r.vendorId !== null)).toBe(true)
      // Okafor Cement Depot isn't a vendor: its quote stays typed.
      const typed = await tx
        .select({ vendorId: materialRates.vendorId })
        .from(materialRates)
        .where(eq(materialRates.supplierName, 'Okafor Cement Depot'))
      expect(typed).toEqual([{ vendorId: null }])
    }))

  it('attaches each certificate as an upload is, and is safe to run again', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedProcurement(tx, { ...w.input, now: NIGHT })
      const kept = await tx
        .select({ id: files.id })
        .from(files)
        .where(
          and(
            eq(files.organizationId, w.org.id),
            eq(files.purpose, 'vendor_certificate'),
            isNotNull(files.attachedAt),
          ),
        )
      expect(kept).toHaveLength(3)
      expect(await seedProcurement(tx, { ...w.input, now: EVENING })).toEqual({
        vendors: 0,
        relinked: 0,
      })
    }))
})
