import type { DbOrTx } from '@/db/client'
import { createMemoryStorage } from '@/storage/memory-driver'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  createProject,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Project access limits' shared world (decision 0030): Victoria Gardens Dev. Ltd runs Phase 2
// and Phase 3, Parkview runs its own project, and Halima Yusuf is a project manager limited to
// Victoria Gardens Phase 2.

export async function projectLimitsWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const storage = createMemoryStorage()
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const parkview = await createEntity(tx, org, { name: 'Parkview Residences SPV Ltd' })
  const vg2 = await createProject(tx, org, {
    entityId: victoria.id,
    name: 'Victoria Gardens Phase 2',
    status: 'in_construction',
  })
  const vg3 = await createProject(tx, org, {
    entityId: victoria.id,
    name: 'Victoria Gardens Phase 3',
  })
  const parkviewProject = await createProject(tx, org, {
    entityId: parkview.id,
    name: 'Parkview Phase 1',
  })
  const halima = await createMember(tx, org, {
    role: 'project_manager',
    name: 'Halima Yusuf',
    projectIds: [vg2.id],
  })
  const as = (user: TestUser) => clientAs(tx, user, { storage }).client
  const ctxOf = (user: TestUser) => contextFor(tx, user, org, storage)
  return { org, storage, victoria, parkview, vg2, vg3, parkviewProject, halima, as, ctxOf }
}

export type ProjectLimitsWorld = Awaited<ReturnType<typeof projectLimitsWorld>>
