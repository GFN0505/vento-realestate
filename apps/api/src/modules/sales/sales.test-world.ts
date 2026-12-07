import { addDays, lagosTodayIso, type UnitRunInput, unitRunInput } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import {
  contextFor,
  createApprovalRule,
  createArea,
  createEntity,
  createMember,
  createOrganization,
  createProject,
  type TestOrg,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { bulkCreateUnits } from './units-create.service'

// The Sales tests' shared world (plan §11): Victoria Gardens Phase 2 (Victoria Gardens Dev. Ltd,
// Blocks A–C) and Parkview Residences (Parkview SPV) in construction; Olumide (owner), Grace
// (sales manager), Aisha (Finance), Kunle (project manager), Funmi (an admin limited to
// Parkview), Halima (a project manager limited to Victoria Gardens Phase 2) and a viewer. No
// approval rule unless a test adds the default one (`defaultPriceRule`).

export type SalesClient = ReturnType<typeof clientAs>['client']

/** Today in Lagos, and the days the price-list tests use, relative to it (dates never rot). */
export const TODAY = lagosTodayIso()
export const IN_A_WEEK = addDays(TODAY, 7)
export const IN_8_WEEKS = addDays(TODAY, 56)

export async function salesWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const parkview = await createEntity(tx, org, { name: 'Parkview Residences SPV Ltd' })
  const vg = await createProject(tx, org, {
    entityId: victoria.id,
    name: 'Victoria Gardens Phase 2',
    status: 'in_construction',
  })
  const pv = await createProject(tx, org, {
    entityId: parkview.id,
    name: 'Parkview Residences',
    status: 'in_construction',
  })
  const blockA = await createArea(tx, org, vg, 'Block A')
  const blockB = await createArea(tx, org, vg, 'Block B')
  const blockC = await createArea(tx, org, vg, 'Block C')
  const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const funmi = await createMember(tx, org, {
    role: 'admin',
    name: 'Funmi Akande',
    entityIds: [parkview.id],
  })
  const halima = await createMember(tx, org, {
    role: 'project_manager',
    name: 'Halima Yusuf',
    projectIds: [vg.id],
  })
  const viewer = await createMember(tx, org, { role: 'viewer', name: 'Tobi Adams' })
  const as = (user: TestUser): SalesClient => clientAs(tx, user).client
  return {
    tx,
    org,
    victoria,
    parkview,
    vg,
    pv,
    blocks: { a: blockA, b: blockB, c: blockC },
    olumide: { user: org.owner },
    grace,
    aisha,
    kunle,
    funmi,
    halima,
    viewer,
    as,
    ctxOf: (user: TestUser) => contextFor(tx, user, org),
  }
}

export type SalesWorld = Awaited<ReturnType<typeof salesWorld>>

/** The default rule *Change a price list*: any amount, Finance, all companies (0047). */
export function defaultPriceRule(tx: DbOrTx, org: TestOrg): Promise<string> {
  return createApprovalRule(tx, org, {
    actionKey: 'sales.price_list.approve',
    steps: [['finance']],
  })
}

/**
 * Grace's 60 units on Victoria Gardens Phase 2: A-01–A-20 and B-01–B-20 *3-bed terrace* (180 m²),
 * C-01–C-20 *4-bed terrace* (220 m²), both types added inline.
 */
export function sixtyUnits(w: Pick<SalesWorld, 'vg'>): UnitRunInput {
  return {
    projectId: w.vg.id,
    rows: [
      { blockName: 'Block A', from: 'A-01', to: 'A-20', newTypeKey: 't3' },
      { blockName: 'Block B', from: 'B-01', to: 'B-20', newTypeKey: 't3' },
      { blockName: 'Block C', from: 'C-01', to: 'C-20', newTypeKey: 't4' },
    ],
    newTypes: [
      { key: 't3', name: '3-bed terrace', kind: 'house', bedrooms: 3, sizeSqm: '180' },
      { key: 't4', name: '4-bed terrace', kind: 'house', bedrooms: 4, sizeSqm: '220' },
    ],
  }
}

/** Adds the 60 units through the real service as `user` (Grace by default). */
export async function addSixty(w: SalesWorld, user: TestUser = w.grace.user) {
  return bulkCreateUnits(await w.ctxOf(user), unitRunInput.parse(sixtyUnits(w)))
}
