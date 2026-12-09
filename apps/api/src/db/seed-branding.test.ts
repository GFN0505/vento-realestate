import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import { createMemoryTransport } from '@/email/transports/memory'
import { createRateLimiter } from '@/lib/rate-limit'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { brandFor } from '@/modules/branding/brand-for'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import type { DbOrTx } from './client'
import { brandings, unitTypes } from './schema'
import { seedBranding } from './seed-branding'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'
import { seedSales } from './seed-sales'

// The golden thread's branding and shared price sheet (Sales plan §10): Vento Homes Ltd's green
// brand with its specimen logo, Parkview's own, the finish of every type, and a live link for
// Victoria Gardens Phase 2 that opens the sheet. Once only.

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const company = async (name: string) => {
    const e = await createEntity(tx, org, { name })
    return { id: e.id, name: e.name }
  }
  const companies = {
    victoria: await company('Victoria Gardens Dev. Ltd'),
    parkview: await company('Parkview Residences SPV Ltd'),
    lekki: await company('Lekki Pearl Estates Ltd'),
  }
  const ngozi = await createMember(tx, org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
  await seedDefaultRules(tx, org.id, org.ownerMemberId)
  const storage = createMemoryStorage()
  await seedLand(tx, {
    organizationId: org.id,
    companies,
    officer: ngozi.user,
    approvers: { finance: aisha.user, owner: org.owner },
    storage,
  })
  const seeded = await seedProjects(tx, {
    organizationId: org.id,
    companies,
    manager: kunle.user,
    storage,
  })
  const id = (name: string) => seeded.find((p) => p.name === name)?.id ?? ''
  const input = { organizationId: org.id, grace: grace.user, aisha: aisha.user, storage }
  return { org, grace, ngozi, input, id, storage, companies }
}

describe('seedBranding', { timeout: 90_000 }, () => {
  it('brands the organization and Parkview, shares Victoria Gardens Phase 2, once', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedSales(tx, w.input)
      const input = {
        organizationId: w.org.id,
        owner: w.org.owner,
        grace: w.grace.user,
        storage: w.storage,
      }
      const first = await seedBranding(tx, input)
      expect(first.brands).toBe(2)
      expect(first.linkUrl).toMatch(/\/p\/[A-Za-z0-9_-]{22}$/)
      expect(await seedBranding(tx, input)).toEqual({ brands: 0, linkUrl: null })

      const org = await brandFor(tx, w.org.id, w.companies.victoria.id)
      expect(org).toMatchObject({ source: 'organization', tagline: 'Homes built to last' })
      expect(org.colours.primary).toBe('#14532D')
      expect(org.logoFileId).not.toBeNull()
      expect(org.contact).toMatchObject({ whatsapp: '+2348012345678', instagram: 'ventohomes' })
      const parkview = await brandFor(tx, w.org.id, w.companies.parkview.id)
      expect(parkview).toMatchObject({ source: 'company', tagline: 'City living, Ikoyi' })
      expect(parkview.logoFileId).not.toBe(org.logoFileId)
      expect(
        await tx.select().from(brandings).where(eq(brandings.organizationId, w.org.id)),
      ).toHaveLength(2)

      const finishes = await tx
        .select({ name: unitTypes.name, finish: unitTypes.finishState })
        .from(unitTypes)
        .where(eq(unitTypes.organizationId, w.org.id))
      expect(finishes.every((t) => t.name === 'Plot' || t.finish !== null)).toBe(true)

      const app = createApp({
        db: tx as Parameters<typeof createApp>[0]['db'],
        auth: {} as Auth,
        mailer: createMemoryTransport(),
        storage: w.storage,
        rateLimiter: createRateLimiter(false),
      })
      const path = new URL(first.linkUrl ?? '').pathname
      const page = await app.request(path)
      expect(page.status).toBe(200)
      const html = await page.text()
      expect(html).toContain('Victoria Gardens Phase 2')
      expect(html).toContain('Semi finished')
      expect((await app.request(`${path}/logo`)).status).toBe(200)
    }))
})
