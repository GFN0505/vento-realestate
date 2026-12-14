import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization, createProject } from '@/test/factories'
import { applicationFormOptions, auditEvents, salesApplications } from './schema'
import { seedApplications } from './seed-applications'

// The golden thread's application form (plan §10, PR 1): Victoria Gardens Dev. Ltd's options,
// Tolu's link sent and one expired by the sweep. Once only.

describe('seedApplications', () => {
  it('saves the options, sends one link and expires one, then changes nothing', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      await createProject(tx, org, {
        entityId: victoria.id,
        name: 'Victoria Gardens Phase 2',
        status: 'in_construction',
      })
      const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
      const input = { organizationId: org.id, grace: grace.user, storage: createMemoryStorage() }
      const first = await seedApplications(tx, input)
      expect(first).toMatchObject({ options: 1, sent: 1, expired: 1 })
      expect(first.url).toMatch(/\/apply\/[A-Za-z0-9_-]{22}$/)
      const rows = await tx
        .select({ name: salesApplications.prefillName, status: salesApplications.status })
        .from(salesApplications)
        .where(eq(salesApplications.organizationId, org.id))
      expect(rows).toEqual(
        expect.arrayContaining([
          { name: 'Tolu Adebayo', status: 'sent' },
          { name: 'Seyi Martins', status: 'expired' },
        ]),
      )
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
        url: null,
      })
    }))
})
