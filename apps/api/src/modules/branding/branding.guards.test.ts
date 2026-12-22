import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { brandings, files, priceSheetLinks } from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { priceSheetWorld } from '@/modules/sales/price-sheet.test-world'
import { createLink, turnOffLink } from '@/modules/sales/price-sheet-links'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { createEntity, createReadyFile } from '@/test/factories'

// Every trigger in 0055 (plan §3): the services check first, so these prove a raw write or a
// forgotten path still can't break the rules.

async function refusedBy(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

async function world(tx: DbOrTx) {
  const w = await priceSheetWorld(tx)
  const logo = await createReadyFile(tx, w.org, {
    uploadedBy: w.org.owner,
    purpose: 'brand_logo',
    attached: true,
  })
  const [org] = await tx
    .insert(brandings)
    .values({
      organizationId: w.org.id,
      logoFileId: logo.id,
      primaryColour: '#14532D',
      updatedByUserId: w.org.owner.id,
    })
    .returning()
  const [company] = await tx
    .insert(brandings)
    .values({
      organizationId: w.org.id,
      entityId: w.parkview.id,
      primaryColour: '#1E3A8A',
      updatedByUserId: w.org.owner.id,
    })
    .returning()
  if (!org || !company) throw new Error('branding insert failed')
  const { link } = await createLink(await w.ctxOf(w.grace.user), w.vg.id)
  return { ...w, brand: org, companyBrand: company, link }
}

const expectGuard = (error: unknown, guard: GuardName) =>
  expect(isGuardViolation(error, guard), String(error)).toBe(true)

describe('0055 guards', () => {
  it("a ready logo's measured size never changes", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expectGuard(
        await refusedBy(tx, (t) =>
          t
            .update(files)
            .set({ imageWidth: 4000 })
            .where(eq(files.id, w.brand.logoFileId ?? '')),
        ),
        'files_image_size_fixed',
      )
    }))

  it("the organization's brand is never deleted; a company's may be", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expectGuard(
        await refusedBy(tx, (t) => t.delete(brandings).where(eq(brandings.id, w.brand.id))),
        'brandings_organization_kept',
      )
      await tx.delete(brandings).where(eq(brandings.id, w.companyBrand.id))
    }))

  it('a brand never moves to another company', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await createEntity(tx, w.org, { name: 'Lekki Pearl Estates Ltd' })
      expectGuard(
        await refusedBy(tx, (t) =>
          t
            .update(brandings)
            .set({ entityId: other.id })
            .where(eq(brandings.id, w.companyBrand.id)),
        ),
        'brandings_fixed',
      )
    }))

  it('the logo is a kept brand_logo file: never a title document or a loose upload', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const scan = await createReadyFile(tx, w.org, { uploadedBy: w.org.owner, attached: true })
      const loose = await createReadyFile(tx, w.org, {
        uploadedBy: w.org.owner,
        purpose: 'brand_logo',
      })
      for (const file of [scan, loose]) {
        expectGuard(
          await refusedBy(tx, (t) =>
            t.update(brandings).set({ logoFileId: file.id }).where(eq(brandings.id, w.brand.id)),
          ),
          'brandings_logo_purpose',
        )
      }
    }))

  it('a link is never deleted, its token and project never change', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expectGuard(
        await refusedBy(tx, (t) =>
          t.delete(priceSheetLinks).where(eq(priceSheetLinks.id, w.link.id)),
        ),
        'price_sheet_links_never_deleted',
      )
      expectGuard(
        await refusedBy(tx, (t) =>
          t
            .update(priceSheetLinks)
            .set({ tokenHash: Buffer.alloc(32, 1) })
            .where(eq(priceSheetLinks.id, w.link.id)),
        ),
        'price_sheet_links_fixed',
      )
    }))

  it('a link turned off by the system stays off', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx
        .update(priceSheetLinks)
        .set({ turnedOffAt: new Date(), turnedOffReason: 'project_archived' })
        .where(eq(priceSheetLinks.id, w.link.id))
      expectGuard(
        await refusedBy(tx, (t) =>
          t
            .update(priceSheetLinks)
            .set({ turnedOffAt: null, turnedOffReason: null })
            .where(eq(priceSheetLinks.id, w.link.id)),
        ),
        'price_sheet_links_turn_off',
      )
    }))

  it('a person’s turn-off can only be undone, not edited', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await turnOffLink(await w.ctxOf(w.grace.user), w.vg.id)
      expectGuard(
        await refusedBy(tx, (t) =>
          t
            .update(priceSheetLinks)
            .set({ turnedOffReason: 'feature_off', turnedOffByUserId: null })
            .where(eq(priceSheetLinks.id, w.link.id)),
        ),
        'price_sheet_links_turn_off',
      )
    }))

  it('both tables refuse TRUNCATE', () =>
    withRollback(async (tx) => {
      const guarded = await truncateGuardedTables(tx)
      expect(guarded).toEqual(expect.arrayContaining(['brandings', 'price_sheet_links']))
    }))
})
