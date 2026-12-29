import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { ensureStarterTemplates } from '@/modules/payments/plans.service'
import { createMemoryStorage } from '@/storage/memory-driver'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import type { DbOrTx } from './client'
import { seedAllocations } from './seed-allocations'
import { seedBranding } from './seed-branding'
import { seedBuyers } from './seed-buyers'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'
import { seedReceipts } from './seed-receipts'
import { seedSales } from './seed-sales'
import { seedSubscriptions } from './seed-subscriptions'

// The golden thread's seed tests' world (Sales slice 7): an organization with the companies and
// people the seeds expect, seeded up to the allocations.

/** The golden thread up to seed-allocations.ts, through the real seeds. */
export async function threadWorld(tx: DbOrTx) {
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
  await createMember(tx, org, { role: 'viewer', name: 'Tunde Ola' })
  await seedDefaultRules(tx, org.id, org.ownerMemberId)
  const storage = createMemoryStorage()
  await seedLand(tx, {
    organizationId: org.id,
    companies,
    officer: ngozi.user,
    approvers: { finance: aisha.user, owner: org.owner },
    storage,
  })
  await seedProjects(tx, { organizationId: org.id, companies, manager: kunle.user, storage })
  await seedSales(tx, { organizationId: org.id, grace: grace.user, aisha: aisha.user, storage })
  await seedBuyers(tx, { organizationId: org.id, grace: grace.user, ngozi: ngozi.user, storage })
  await ensureStarterTemplates(tx, org.id)
  await seedBranding(tx, { organizationId: org.id, owner: org.owner, grace: grace.user, storage })
  await seedSubscriptions(tx, { organizationId: org.id, grace: grace.user, storage })
  await seedReceipts(tx, { organizationId: org.id, aisha: aisha.user, grace: grace.user, storage })
  const people = { organizationId: org.id, aisha: aisha.user, grace: grace.user, storage }
  await seedAllocations(tx, people)
  return { org, grace, aisha, kunle, storage }
}
