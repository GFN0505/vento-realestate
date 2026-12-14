import { lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createMemoryStorage as memory } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import {
  createEntity,
  createMember,
  createOrganization,
  createParcel,
  createPlanTemplate,
  createPriceList,
  createProject,
  createUnits,
  createUnitType,
} from '@/test/factories'
import {
  applicationFormOptions,
  auditEvents,
  files,
  projectParcels,
  salesApplicationDetails,
  salesApplications,
} from './schema'
import { seedApplications } from './seed-applications'
import { SUBMITTED_SEED } from './seed-applications-data'

// The golden thread's application form (plan §10, PR 1): Victoria Gardens Dev. Ltd's options,
// Tolu's link sent, one expired by the sweep, and Emeka's application submitted through the public
// form's checks (NIN sealed, the photo under review/). Once only.

describe('seedApplications', () => {
  it('saves the options, sends one link and expires one, then changes nothing', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const vg = await createProject(tx, org, {
        entityId: victoria.id,
        name: 'Victoria Gardens Phase 2',
        status: 'in_construction',
      })
      // Land is on for a new organization: a unit sells only on a project with its land linked.
      const plot = await createParcel(tx, org, { entityId: victoria.id, name: 'Plot 22, Folu Ayo' })
      await tx.insert(projectParcels).values({
        organizationId: org.id,
        projectId: vg.id,
        parcelId: plot.id,
        linkedByUserId: org.owner.id,
      })
      const t4 = await createUnitType(tx, org, vg, { name: '4-bed terrace', sizeSqm: '220.00' })
      await createUnits(tx, org, vg, { type: t4, numbers: ['C-06', 'C-07'] })
      await createPriceList(tx, org, vg, {
        status: 'approved',
        effectiveFrom: lagosTodayIso(),
        prices: [{ typeId: t4.id, price: '98000000.00' }],
      })
      await createPlanTemplate(tx, org, { name: '12 months', maxMonths: 12, projectIds: [vg.id] })
      const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
      const storage = memory()
      const input = { organizationId: org.id, grace: grace.user, storage }
      const first = await seedApplications(tx, input)
      expect(first).toMatchObject({ options: 1, sent: 1, expired: 1, submitted: 1 })
      expect(first.url).toMatch(/\/apply\/[A-Za-z0-9_-]{22}$/)
      const rows = await tx
        .select({ name: salesApplications.prefillName, status: salesApplications.status })
        .from(salesApplications)
        .where(eq(salesApplications.organizationId, org.id))
      expect(rows).toEqual(
        expect.arrayContaining([
          { name: 'Tolu Adebayo', status: 'sent' },
          { name: 'Seyi Martins', status: 'expired' },
          { name: 'Emeka Obi', status: 'submitted' },
        ]),
      )
      const [emeka] = await tx
        .select()
        .from(salesApplicationDetails)
        .where(eq(salesApplicationDetails.organizationId, org.id))
      expect(emeka).toMatchObject({ name: 'Emeka Obi', idNumberLast4: '8901' })
      expect(emeka?.interestUnitId).not.toBeNull()
      expect(emeka?.interestPlanTemplateId).not.toBeNull()
      // No plain ID anywhere in the row: sealed and hashed only.
      expect(JSON.stringify(emeka)).not.toContain(SUBMITTED_SEED.fields.idNumber)
      const [photo] = await tx
        .select()
        .from(files)
        .where(eq(files.id, emeka?.idScanFileId ?? ''))
      expect(photo?.objectKey.startsWith('review/')).toBe(true)
      expect(storage.hasObject(photo?.objectKey ?? '')).toBe(true)
      const [options] = await tx
        .select()
        .from(applicationFormOptions)
        .where(eq(applicationFormOptions.organizationId, org.id))
      expect(options).toMatchObject({ askNextOfKin: true, askHeardFrom: true, version: 1 })
      const events = await tx
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, org.id))
      // The token is a credential: never in the trail.
      expect(JSON.stringify(events)).not.toContain(first.url?.split('/apply/')[1] ?? 'none')
      expect(await seedApplications(tx, input)).toEqual({
        options: 0,
        sent: 0,
        expired: 0,
        submitted: 0,
        url: null,
      })
    }))
})
