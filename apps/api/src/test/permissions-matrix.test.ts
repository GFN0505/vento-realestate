import {
  addDays,
  defaultRoleAllows,
  lagosTodayIso,
  type PermissionAction,
  type PermissionModule,
  SYSTEM_ROLE_KEYS,
  type SystemRoleKey,
} from '@vento/shared'
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  memberProjectLimits,
  milestoneEvidence,
  projectParcels,
  projects,
  salesApplications,
  units,
} from '@/db/schema'
import { boundaryOf, PLOT22_CENTRE, squareBeacons } from '@/modules/land/boundary.test-world'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { inLagosAt, remindersWorld } from '@/modules/payments/reminders/reminders.test-world'
import { allocationWorld, TO_FIFTY } from '@/modules/sales/allocation/allocation.test-world'
import {
  applicationsWorld,
  submitForTest,
} from '@/modules/sales/applications/applications.test-world'
import { createLink, turnOffLink } from '@/modules/sales/price-sheet-links'
import { publicWorld } from '@/public/application.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { uniqueEmail, withRollback } from './db'
import {
  archiveEntityRow,
  contextFor,
  createApprovalRule,
  createBoqItem,
  createBoundary,
  createBuyer,
  createCoordinateSystem,
  createCustomRole,
  createDiaryEntry,
  createEncumbrance,
  createEntity,
  createGoodsReceipt,
  createImportJob,
  createInvitation,
  createIssue,
  createKyc,
  createKycFile,
  createMaterial,
  createMaterialRequest,
  createMember,
  createMilestone,
  createOrganization,
  createParcel,
  createPhotoFiles,
  createPlanTemplate,
  createPriceList,
  createProject,
  createPurchaseOrder,
  createRate,
  createReadyFile,
  createRegistration,
  createSalesRegisterJob,
  createTitleDocument,
  createUnits,
  createUnitType,
  createVendor,
  keepOriginalBudgetOf,
  phaseSplitOf,
  setOverride,
  setStage,
  type TestOrg,
  type TestUser,
} from './factories'
import { clientAs } from './router-client'

type Client = ReturnType<typeof clientAs>['client']
type Case = {
  name: string
  action: PermissionAction | 'member'
  /** Organization-wide: needs access to every company too (brick 3c). */
  allEntities?: boolean
  call: (c: Client) => Promise<unknown>
}

/**
 * Who calls: a built-in role, an admin limited to Parkview, an admin limited to one Parkview
 * project (decision 0030), or a Settings: View-only role.
 */
type Actor = SystemRoleKey | 'parkview_admin' | 'project_admin' | 'settings_view_only'

/** Builds an organization with something to act on for every Settings procedure. */
async function world(tx: DbOrTx, who: Actor) {
  const org = await createOrganization(tx)
  const parkview = await createEntity(tx, org)
  const lekki = await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
  const old = await archiveEntityRow(tx, await createEntity(tx, org, { name: 'Ikoyi Crest Ltd' }))
  const siteEngineer = await createCustomRole(tx, org, { permissions: { projects: ['view'] } })
  const auditor = await createCustomRole(tx, org, {
    name: 'Auditor',
    permissions: { land: ['view'], settings: ['view'] },
  })
  const actor =
    who === 'owner'
      ? { user: org.owner }
      : who === 'parkview_admin'
        ? await createMember(tx, org, { role: 'admin', entityIds: [parkview.id] })
        : who === 'project_admin'
          ? await createMember(tx, org, {
              role: 'admin',
              projectIds: [(await createProject(tx, org, { entityId: parkview.id })).id],
            })
          : who === 'settings_view_only'
            ? await createMember(tx, org, { role: 'viewer', roleId: auditor.id })
            : await createMember(tx, org, { role: who })
  const [a, b, c] = [
    await createMember(tx, org, { role: 'sales' }),
    await createMember(tx, org, { role: 'sales' }),
    await createMember(tx, org, { role: 'sales' }),
  ]
  const inv1 = await createInvitation(tx, org, { role: 'viewer' })
  const inv2 = await createInvitation(tx, org, { role: 'viewer' })
  const viewer = org.roleIds.get('viewer') ?? ''
  const cases: Case[] = [
    { name: 'organization.get', action: 'member', call: (x) => x.organization.get() },
    { name: 'entities.list', action: 'member', call: (x) => x.entities.list({}) },
    { name: 'entities.get', action: 'member', call: (x) => x.entities.get({ id: parkview.id }) },
    {
      name: 'organization.update',
      action: 'edit',
      allEntities: true,
      call: (x) => x.organization.update({ name: 'Vento Homes Ltd' }),
    },
    {
      name: 'entities.create',
      action: 'create',
      allEntities: true,
      call: (x) => x.entities.create({ name: 'New SPV Ltd', type: 'spv' }),
    },
    {
      name: 'entities.update',
      action: 'edit',
      call: (x) => x.entities.update({ id: parkview.id, name: 'Parkview Ltd' }),
    },
    {
      name: 'entities.archivePreview',
      action: 'delete',
      allEntities: true,
      call: (x) => x.entities.archivePreview({ id: lekki.id }),
    },
    {
      name: 'entities.archive',
      action: 'delete',
      allEntities: true,
      call: (x) => x.entities.archive({ id: lekki.id }),
    },
    {
      name: 'entities.restore',
      action: 'delete',
      allEntities: true,
      call: (x) => x.entities.restore({ id: old.id }),
    },
    { name: 'roles.list', action: 'view', call: (x) => x.roles.list() },
    { name: 'roles.get', action: 'view', call: (x) => x.roles.get({ id: siteEngineer.id }) },
    {
      name: 'roles.create',
      action: 'create',
      allEntities: true,
      call: (x) => x.roles.create({ name: 'New role', sourceRoleId: viewer }),
    },
    {
      name: 'roles.update',
      action: 'edit',
      allEntities: true,
      call: (x) => x.roles.update({ id: siteEngineer.id, version: 1, description: 'On site' }),
    },
    {
      name: 'roles.delete',
      action: 'delete',
      allEntities: true,
      call: (x) => x.roles.delete({ id: siteEngineer.id }),
    },
    {
      name: 'checklist.answerSingleCompany',
      action: 'create',
      allEntities: true,
      call: (x) => x.checklist.answerSingleCompany({ singleCompany: true }),
    },
    { name: 'team.list', action: 'view', call: (x) => x.team.list({}) },
    { name: 'checklist.get', action: 'create', call: (x) => x.checklist.get() },
    { name: 'checklist.hide', action: 'create', call: (x) => x.checklist.hide() },
    { name: 'checklist.show', action: 'create', call: (x) => x.checklist.show() },
    {
      name: 'members.updateAccess',
      action: 'edit',
      call: (x) =>
        x.members.updateAccess({ memberId: a.member.id, roleId: viewer, entityIds: null }),
    },
    {
      name: 'members.remove',
      action: 'delete',
      call: (x) => x.members.remove({ memberId: b.member.id }),
    },
    {
      name: 'members.resetTwoStep',
      action: 'edit',
      call: (x) => x.members.resetTwoStep({ memberId: c.member.id }),
    },
    {
      name: 'invitations.create',
      action: 'create',
      call: (x) =>
        x.invitations.create({
          items: [{ email: uniqueEmail(), roleId: viewer }],
          entityIds: null,
        }),
    },
    {
      name: 'invitations.resend',
      action: 'create',
      call: (x) => x.invitations.resend({ id: inv1.invitation.id }),
    },
    {
      name: 'invitations.withdraw',
      action: 'delete',
      call: (x) => x.invitations.withdraw({ id: inv2.invitation.id }),
    },
    // Brick 4. Changing rules is owners-only on top of Settings edit (approval-rules tests).
    { name: 'approvals.list', action: 'member', call: (x) => x.approvals.list({}) },
    {
      name: 'approvals.preview',
      action: 'edit',
      call: (x) =>
        x.approvals.preview({
          actionKey: 'access.role.update',
          subject: { type: 'role', id: siteEngineer.id },
        }),
    },
    { name: 'approvalRules.list', action: 'view', call: (x) => x.approvalRules.list() },
    {
      name: 'audit.list',
      action: 'edit',
      allEntities: true,
      call: (x) => x.audit.list({ from: '2026-11-01', to: '2026-11-27' }),
    },
    {
      name: 'audit.people',
      action: 'edit',
      allEntities: true,
      call: (x) => x.audit.people({ from: '2026-11-01', to: '2026-11-27' }),
    },
    {
      name: 'audit.export',
      action: 'edit',
      allEntities: true,
      call: (x) => x.audit.export({ from: '2026-11-01', to: '2026-11-27' }),
    },
  ]
  return { client: clientAs(tx, actor.user).client, cases }
}

async function outcome(call: () => Promise<unknown>): Promise<'allowed' | 'denied'> {
  const result = await reasonOf(call)
  if (result === 'allowed' || result === 'permission')
    return result === 'allowed' ? result : 'denied'
  throw new Error(`Unexpected refusal: ${result}`)
}

/** 'allowed', or the FORBIDDEN reason; anything else is a broken test world. */
async function reasonOf(call: () => Promise<unknown>): Promise<string> {
  try {
    await call()
    return 'allowed'
  } catch (error) {
    const e = error as { code?: string; data?: { reason?: string } }
    if (e.code === 'FORBIDDEN' && e.data?.reason) return e.data.reason
    throw error
  }
}

// Each matrix test calls dozens of procedures in one transaction: under half a second alone,
// but past the 5 s default when the whole suite runs in parallel, as the seed tests found.
const MATRIX = { timeout: 30_000 }

describe('permissions matrix: the default role table is the expected result', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { client, cases } = await world(tx, role)
      for (const c of cases) {
        const expected =
          c.action === 'member' || defaultRoleAllows(role, 'settings', c.action)
            ? 'allowed'
            : 'denied'
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: expected,
        })
      }
    }),
  )

  it.each(['parkview_admin', 'project_admin'] as const)(
    'refuses %s exactly the organization-wide changes',
    (who) =>
      withRollback(async (tx) => {
        const { client, cases } = await world(tx, who)
        for (const c of cases) {
          const reason = await reasonOf(() => c.call(client))
          expect({
            procedure: c.name,
            allEntitiesRefused: reason === 'all_entities_required',
          }).toEqual({ procedure: c.name, allEntitiesRefused: Boolean(c.allEntities) })
        }
      }),
  )

  it('lets a Settings: View-only role read everything and change nothing', () =>
    withRollback(async (tx) => {
      const { client, cases } = await world(tx, 'settings_view_only')
      for (const c of cases) {
        const expected = c.action === 'member' || c.action === 'view' ? 'allowed' : 'denied'
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: expected,
        })
      }
    }))

  it('names the roles and a person who can grant it', () =>
    withRollback(async (tx) => {
      const { client } = await world(tx, 'viewer')
      await expect(
        client.invitations.create({
          items: [{ email: uniqueEmail(), roleId: '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f' }],
          entityIds: null,
        }),
      ).rejects.toMatchObject({
        message: 'Only owners and admins can invite people. Ask Olumide Bankole (owner).',
        data: { reason: 'permission', askName: 'Olumide Bankole', askRole: 'owner' },
      })
    }))
})

/** `action`: the permission the call needs; a list means any one of them (boundaries.check). */
type LandCase = {
  name: string
  action: PermissionAction | readonly PermissionAction[]
  call: (c: Client) => Promise<unknown>
}

/**
 * A parcel per changing call (so one call never spoils the next), under Parkview, and the
 * cases every land procedure takes. Files are uploaded by the caller, as attaching requires.
 */
async function landWorld(tx: DbOrTx, org: TestOrg, actor: TestUser, entityId: string) {
  const { client, storage } = clientAs(tx, actor)
  const file = async () => (await createReadyFile(tx, org, { uploadedBy: actor, storage })).id
  const parcel = (name: string) => createParcel(tx, org, { entityId, name })
  const viewed = await parcel('Viewed plot')
  const doc = await createTitleDocument(tx, org, viewed, { type: 'survey_plan', storage })
  const staged = await parcel('Staged plot')
  const stage = staged.stageOf('c_of_o')
  const reshaped = await parcel('Reshaped plot')
  const edited = await parcel('Edited plot')
  const archived = await parcel('Archived plot')
  const restored = await createParcel(tx, org, { entityId, name: 'Restored plot', archived: true })
  const vault = await parcel('Vault plot')
  const twice = await createTitleDocument(tx, org, vault, { type: 'family_receipt' })
  const gone = await createTitleDocument(tx, org, vault, {
    type: 'other',
    removedReason: 'Wrong parcel',
  })
  const [createFile, uploadFile] = [await file(), await file()]
  const [evidenceFile, clearanceFile] = [await file(), await file()]
  const claimed = await parcel('Claimed plot')
  const edited2 = await createEncumbrance(tx, org, claimed, { reference: 'CV/1' })
  const cleared = await createEncumbrance(tx, org, claimed, { reference: 'CV/2' })
  // Slice 3: a system, a parcel to give a boundary, and one whose boundary goes.
  const system = await createCoordinateSystem(tx)
  const beacons = squareBeacons(system, PLOT22_CENTRE, 100)
  const boundary = boundaryOf(system, beacons)
  const surveyed = await parcel('Surveyed plot')
  const unsurveyed = await parcel('Unsurveyed plot')
  await createBoundary(tx, org, surveyed, { system, beacons })
  const cases: LandCase[] = [
    { name: 'land.parcels.list', action: 'view', call: (x) => x.land.parcels.list({}) },
    {
      name: 'land.parcels.get',
      action: 'view',
      call: (x) => x.land.parcels.get({ id: viewed.id }),
    },
    {
      name: 'land.parcels.nameTaken',
      action: 'view',
      call: (x) => x.land.parcels.nameTaken({ name: 'Viewed plot' }),
    },
    {
      name: 'land.parcels.activity',
      action: 'view',
      call: (x) => x.land.parcels.activity({ id: viewed.id }),
    },
    {
      name: 'land.documents.versions',
      action: 'view',
      call: (x) => x.land.documents.versions({ documentId: doc.document.id }),
    },
    {
      name: 'land.documents.link',
      action: 'view',
      call: (x) => x.land.documents.link({ versionId: doc.version.id, disposition: 'inline' }),
    },
    { name: 'land.home', action: 'view', call: (x) => x.land.home({}) },
    { name: 'land.blockers', action: 'view', call: (x) => x.land.blockers({}) },
    { name: 'land.mapSetup', action: 'view', call: (x) => x.land.mapSetup({}) },
    { name: 'land.parcels.map', action: 'view', call: (x) => x.land.parcels.map({}) },
    {
      name: 'land.boundaries.get',
      action: 'view',
      call: (x) => x.land.boundaries.get({ parcelId: surveyed.id }),
    },
    {
      name: 'land.boundaries.check',
      action: ['create', 'edit'],
      call: (x) => x.land.boundaries.check({ parcelId: surveyed.id, boundary }),
    },
    {
      name: 'land.boundaries.set',
      action: 'edit',
      call: (x) => x.land.boundaries.set({ parcelId: unsurveyed.id, expectedVersion: 0, boundary }),
    },
    {
      name: 'land.boundaries.remove',
      action: 'edit',
      call: (x) => x.land.boundaries.remove({ parcelId: surveyed.id, expectedVersion: 1 }),
    },
    {
      name: 'land.parcels.create (with a boundary)',
      action: 'create',
      call: (x) =>
        x.land.parcels.create({
          name: 'Surveyed new plot',
          state: 'Lagos',
          lga: 'Epe',
          size: { value: '1', unit: 'ha' },
          entityId,
          boundary,
        }),
    },
    {
      name: 'land.encumbrances.record',
      action: 'create',
      call: (x) =>
        x.land.encumbrances.record({
          parcelId: claimed.id,
          type: 'court_order',
          blocksSales: true,
          claimant: 'Ogunleye family',
          servedOn: '2026-11-04',
          evidence: { fileId: evidenceFile },
        }),
    },
    {
      name: 'land.encumbrances.update',
      action: 'edit',
      call: (x) =>
        x.land.encumbrances.update({ id: edited2.id, expectedVersion: 1, lawyer: 'A. Okoro' }),
    },
    {
      name: 'land.encumbrances.requestClear',
      action: 'edit',
      call: (x) =>
        x.land.encumbrances.requestClear({
          id: cleared.id,
          expectedVersion: 1,
          clearedOn: '2026-11-20',
          evidence: { fileId: clearanceFile },
          reason: 'Withdrawn',
        }),
    },
    {
      name: 'land.parcels.create',
      action: 'create',
      call: (x) =>
        x.land.parcels.create({
          name: 'New plot',
          state: 'Lagos',
          lga: 'Epe',
          size: { value: '2', unit: 'ha' },
          entityId,
          documents: [{ fileId: createFile, type: 'survey_plan' }],
        }),
    },
    {
      name: 'land.documents.upload',
      action: 'create',
      call: (x) =>
        x.land.documents.upload({ parcelId: viewed.id, type: 'c_of_o', fileId: uploadFile }),
    },
    {
      name: 'land.parcels.update',
      action: 'edit',
      call: (x) => x.land.parcels.update({ id: edited.id, expectedVersion: 1, notes: 'Fenced' }),
    },
    {
      name: 'land.stages.update',
      action: 'edit',
      call: (x) =>
        x.land.stages.update({
          id: stage.id,
          expectedVersion: 1,
          status: 'submitted',
          on: '2026-11-02',
        }),
    },
    // Undoes the update just above (the caller's own), so it needs that one to have run.
    {
      name: 'land.stages.undo',
      action: 'edit',
      call: (x) => x.land.stages.undo({ id: stage.id, expectedVersion: 2 }),
    },
    {
      name: 'land.stages.set',
      action: 'edit',
      call: (x) =>
        x.land.stages.set({
          parcelId: reshaped.id,
          expectedVersion: 1,
          types: ['survey_plan', 'c_of_o'],
        }),
    },
    {
      name: 'land.parcels.archive',
      action: 'delete',
      call: (x) => x.land.parcels.archive({ id: archived.id }),
    },
    {
      name: 'land.parcels.restore',
      action: 'delete',
      call: (x) => x.land.parcels.restore({ id: restored.id }),
    },
    {
      name: 'land.documents.removeVersion',
      action: 'delete',
      call: (x) =>
        x.land.documents.removeVersion({ versionId: twice.version.id, reason: 'Wrong parcel' }),
    },
    {
      name: 'land.documents.restoreVersion',
      action: 'delete',
      call: (x) => x.land.documents.restoreVersion({ versionId: gone.version.id }),
    },
  ]
  return { client, cases }
}

async function landActor(
  tx: DbOrTx,
  role: SystemRoleKey | 'parkview_land_legal' | 'project_land_legal',
) {
  const org = await createOrganization(tx)
  const parkview = await createEntity(tx, org)
  const lekki = await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
  // Limited to one Parkview project (decision 0030): in Land that reads as Parkview only.
  const projectIds = async () => [
    (await createProject(tx, org, { entityId: parkview.id, name: 'Parkview Phase 1' })).id,
  ]
  const actor =
    role === 'owner'
      ? org.owner
      : role === 'parkview_land_legal'
        ? (await createMember(tx, org, { role: 'land_legal', entityIds: [parkview.id] })).user
        : role === 'project_land_legal'
          ? (await createMember(tx, org, { role: 'land_legal', projectIds: await projectIds() }))
              .user
          : (await createMember(tx, org, { role })).user
  // Clearing needs a rule and someone besides the maker to approve it (decision 0026).
  await createMember(tx, org, { role: 'admin', name: 'Second admin' })
  await createApprovalRule(tx, org, {
    actionKey: 'land.encumbrance.clear',
    steps: [['owner', 'admin']],
  })
  return { org, parkview, lekki, actor }
}

describe('permissions matrix: Land & title', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, parkview, actor } = await landActor(tx, role)
      const { client, cases } = await landWorld(tx, org, actor, parkview.id)
      for (const c of cases) {
        const allows = [c.action].flat().some((a) => defaultRoleAllows(role, 'land', a))
        const expected = allows ? 'allowed' : 'denied'
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: expected,
        })
      }
    }),
  )

  it.each(['parkview_land_legal', 'project_land_legal'] as const)(
    'lets %s do everything on Parkview’s parcels and nothing on Lekki’s',
    (who) =>
      withRollback(async (tx) => {
        const { org, parkview, lekki, actor } = await landActor(tx, who)
        const own = await landWorld(tx, org, actor, parkview.id)
        for (const c of own.cases) {
          expect({ procedure: c.name, result: await outcome(() => c.call(own.client)) }).toEqual({
            procedure: c.name,
            result: 'allowed',
          })
        }
        const other = await landWorld(tx, org, actor, lekki.id)
        const listing = new Set([
          'land.parcels.list',
          'land.parcels.nameTaken',
          'land.home',
          'land.blockers',
          'land.mapSetup',
          'land.parcels.map',
        ])
        for (const c of other.cases.filter((x) => !listing.has(x.name))) {
          await expect(c.call(other.client), c.name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
        expect(await other.client.land.parcels.list({ entityId: lekki.id })).toMatchObject({
          total: 0,
        })
        // Their own Parkview blocks only: Lekki's claimed plot is never listed.
        expect((await other.client.land.blockers({})).items.map((b) => b.parcelName)).toEqual([
          'Claimed plot',
        ])
        expect(await other.client.land.blockers({ entityId: lekki.id })).toEqual({
          items: [],
          total: 0,
        })
      }),
  )
})

/**
 * A project per changing call under `entityId` (so one call never spoils the next) and the cases
 * every Projects procedure takes. Linking also needs Land & title view, which every role with
 * Projects edit has.
 */
async function projectsMatrix(
  tx: DbOrTx,
  org: TestOrg,
  actor: TestUser,
  entityId: string,
  prefix = 'Estate',
) {
  const { client } = clientAs(tx, actor)
  let n = 0
  const projectIds: string[] = []
  const project = async (options: Parameters<typeof createProject>[2] = {}) => {
    n += 1
    const made = await createProject(tx, org, {
      entityId,
      name: `${prefix} ${entityId.slice(-6)} ${n}`,
      ...options,
    })
    projectIds.push(made.id)
    return made
  }
  const viewed = await project({ status: 'in_construction' })
  const done = await createMilestone(tx, org, viewed, {
    name: 'Site cleared',
    doneOn: '2026-02-01',
  })
  const file = await createReadyFile(tx, org, {
    uploadedBy: org.owner,
    purpose: 'milestone_evidence',
    attached: true,
  })
  await tx.insert(milestoneEvidence).values({
    organizationId: org.id,
    milestoneId: done.id,
    fileId: file.id,
    addedByUserId: org.owner.id,
  })
  const [edited, moved, phased, planned] = [
    await project(),
    await project(),
    await project(),
    await project(),
  ]
  const updatedM = await createMilestone(tx, org, planned)
  const planning = await project()
  const removing = await project()
  const removedM = await createMilestone(tx, org, removing)
  const marking = await project({ status: 'in_construction' })
  const markedM = await createMilestone(tx, org, marking)
  const reopening = await project({ status: 'in_construction' })
  const reopenedM = await createMilestone(tx, org, reopening, { doneOn: '2026-02-01' })
  const [progressed, undone] = [await project(), await project()]
  const plot = await createParcel(tx, org, { entityId, name: 'Linked plot' })
  const linking = await project()
  const unlinkPlot = await createParcel(tx, org, { entityId, name: 'Unlinked plot' })
  const unlinking = await project({ parcelIds: [unlinkPlot.id] })
  const [archiving, restoring] = [await project(), await project({ archived: true })]
  const plan = { expectedPlanVersion: 1 }
  const cases: LandCase[] = [
    { name: 'projects.list', action: 'view', call: (x) => x.projects.list({}) },
    { name: 'projects.options', action: 'view', call: (x) => x.projects.options({}) },
    { name: 'projects.get', action: 'view', call: (x) => x.projects.get({ id: viewed.id }) },
    {
      name: 'projects.nameTaken',
      action: 'view',
      call: (x) => x.projects.nameTaken({ name: viewed.name }),
    },
    {
      name: 'projects.activity',
      action: 'view',
      call: (x) => x.projects.activity({ id: viewed.id }),
    },
    { name: 'projects.home', action: 'view', call: (x) => x.projects.home({ view: 'pm' }) },
    {
      name: 'projects.evidence.link',
      action: 'view',
      call: (x) =>
        x.projects.evidence.link({ milestoneId: done.id, fileId: file.id, disposition: 'inline' }),
    },
    {
      name: 'projects.create',
      action: 'create',
      call: (x) =>
        x.projects.create({
          name: 'New estate',
          entityId,
          type: 'apartments',
          state: 'Lagos',
          lga: 'Epe',
        }),
    },
    {
      name: 'projects.update',
      action: 'edit',
      call: (x) => x.projects.update({ id: edited.id, expectedVersion: 1, plannedUnits: 60 }),
    },
    {
      name: 'projects.setStatus',
      action: 'edit',
      call: (x) => x.projects.setStatus({ id: moved.id, expectedVersion: 1, status: 'approved' }),
    },
    {
      name: 'projects.managerOptions',
      action: 'edit',
      call: (x) => x.projects.managerOptions({ entityId }),
    },
    {
      name: 'projects.phases.set',
      action: 'edit',
      call: (x) =>
        x.projects.phases.set({ projectId: phased.id, ...plan, phases: [{ phase: 'site_prep' }] }),
    },
    {
      name: 'projects.milestones.create',
      action: 'edit',
      call: (x) =>
        x.projects.milestones.create({
          projectId: planning.id,
          ...plan,
          phaseId: planning.phaseOf('roofing').id,
          name: 'Roof slab',
          plannedOn: '2026-06-01',
        }),
    },
    {
      name: 'projects.milestones.update',
      action: 'edit',
      call: (x) =>
        x.projects.milestones.update({ id: updatedM.id, ...plan, forecastOn: '2026-07-01' }),
    },
    {
      name: 'projects.milestones.remove',
      action: 'edit',
      call: (x) => x.projects.milestones.remove({ id: removedM.id, ...plan }),
    },
    {
      name: 'projects.milestones.markDone',
      action: 'edit',
      call: (x) =>
        x.projects.milestones.markDone({
          id: markedM.id,
          ...plan,
          doneOn: '2026-06-01',
          evidenceFileIds: [],
        }),
    },
    {
      name: 'projects.milestones.reopen',
      action: 'edit',
      call: (x) =>
        x.projects.milestones.reopen({ id: reopenedM.id, ...plan, reason: 'Failed inspection' }),
    },
    {
      name: 'projects.progress.update',
      action: 'edit',
      call: (x) =>
        x.projects.progress.update({
          projectId: progressed.id,
          ...plan,
          phases: [{ phaseId: progressed.phaseOf('site_prep').id, percent: 10 }],
        }),
    },
    {
      name: 'projects.progress.undo',
      action: 'edit',
      call: async (x) => {
        const saved = await x.projects.progress.update({
          projectId: undone.id,
          ...plan,
          phases: [{ phaseId: undone.phaseOf('site_prep').id, percent: 10 }],
        })
        return x.projects.progress.undo({ projectId: undone.id, saveId: saved.undo?.saveId ?? '' })
      },
    },
    {
      name: 'projects.parcels.candidates',
      action: 'edit',
      call: (x) => x.projects.parcels.candidates({ projectId: linking.id }),
    },
    {
      name: 'projects.parcels.link',
      action: 'edit',
      call: (x) => x.projects.parcels.link({ projectId: linking.id, parcelId: plot.id }),
    },
    {
      name: 'projects.parcels.unlink',
      action: 'edit',
      call: (x) => x.projects.parcels.unlink({ projectId: unlinking.id, parcelId: unlinkPlot.id }),
    },
    {
      name: 'projects.archive',
      action: 'delete',
      call: (x) => x.projects.archive({ id: archiving.id }),
    },
    {
      name: 'projects.restore',
      action: 'delete',
      call: (x) => x.projects.restore({ id: restoring.id }),
    },
  ]
  return { client, cases, projectIds }
}

async function projectsActor(tx: DbOrTx, role: SystemRoleKey | 'funmi') {
  const org = await createOrganization(tx)
  const parkview = await createEntity(tx, org)
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const actor =
    role === 'owner'
      ? org.owner
      : role === 'funmi'
        ? (
            await createMember(tx, org, {
              role: 'admin',
              name: 'Funmi Akande',
              entityIds: [parkview.id],
            })
          ).user
        : (await createMember(tx, org, { role })).user
  return { org, parkview, victoria, actor }
}

describe('permissions matrix: Projects', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, parkview, actor } = await projectsActor(tx, role)
      const { client, cases } = await projectsMatrix(tx, org, actor, parkview.id)
      for (const c of cases) {
        const allows = [c.action].flat().some((a) => defaultRoleAllows(role, 'projects', a))
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Funmi (an admin limited to Parkview) do everything there and nothing on Victoria Gardens', () =>
    withRollback(async (tx) => {
      const { org, parkview, victoria, actor } = await projectsActor(tx, 'funmi')
      const own = await projectsMatrix(tx, org, actor, parkview.id)
      for (const c of own.cases) {
        expect({ procedure: c.name, result: await outcome(() => c.call(own.client)) }).toEqual({
          procedure: c.name,
          result: 'allowed',
        })
      }
      const other = await projectsMatrix(tx, org, actor, victoria.id)
      const listing = new Set([
        'projects.list',
        'projects.options',
        'projects.nameTaken',
        'projects.home',
      ])
      for (const c of other.cases.filter((x) => !listing.has(x.name))) {
        await expect(c.call(other.client), c.name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await other.client.projects.list({ entityId: victoria.id })).total).toBe(0)
    }))
})

/**
 * Limits Halima to these projects, archived ones included: a limit keeps a project archived
 * after it was given (0031 refuses only giving an archived one), so the archived one is
 * restored for the insert and archived again.
 */
async function limitTo(tx: DbOrTx, org: TestOrg, memberId: string, projectIds: string[]) {
  const archived = await tx
    .select({ id: projects.id, archivedAt: projects.archivedAt })
    .from(projects)
    .where(and(inArray(projects.id, projectIds), isNotNull(projects.archivedAt)))
  for (const p of archived) {
    await tx
      .update(projects)
      .set({ archivedAt: null, archivedByUserId: null })
      .where(eq(projects.id, p.id))
  }
  await tx
    .insert(memberProjectLimits)
    .values(projectIds.map((projectId) => ({ organizationId: org.id, memberId, projectId })))
  for (const p of archived) {
    await tx
      .update(projects)
      .set({ archivedAt: p.archivedAt, archivedByUserId: org.owner.id })
      .where(eq(projects.id, p.id))
  }
}

describe(
  'permissions matrix: Projects, for a member limited to projects (decision 0030)',
  MATRIX,
  () => {
    it('lets Halima do everything on her projects except add one, and nothing on the rest of her company', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
        const halima = await createMember(tx, org, {
          role: 'project_manager',
          name: 'Halima Yusuf',
        })
        const own = await projectsMatrix(tx, org, halima.user, victoria.id, 'Hers')
        await limitTo(tx, org, halima.member.id, own.projectIds)
        for (const c of own.cases) {
          const expected = c.name === 'projects.create' ? 'project_limit_create' : 'allowed'
          expect({ procedure: c.name, result: await reasonOf(() => c.call(own.client)) }).toEqual({
            procedure: c.name,
            result: expected,
          })
        }
        const other = await projectsMatrix(tx, org, halima.user, victoria.id, 'Not hers')
        // Lists answer with her projects only; the manager picker for a new project is the company's.
        const listing = new Set([
          'projects.list',
          'projects.options',
          'projects.nameTaken',
          'projects.home',
          'projects.managerOptions',
          'projects.create',
        ])
        for (const c of other.cases.filter((x) => !listing.has(x.name))) {
          await expect(c.call(other.client), c.name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
        const listed = await other.client.projects.list({ entityId: victoria.id, pageSize: 100 })
        expect(listed.items.every((p) => own.projectIds.includes(p.id))).toBe(true)
      }))
  },
)

/**
 * The site diary's cases (plan §6) on a project under `entityId`: an entry per changing call,
 * written by the actor (the author may change their own within 24 hours), and an issue per move.
 */
async function diaryMatrix(tx: DbOrTx, org: TestOrg, actor: TestUser, projectId: string) {
  const { client } = clientAs(tx, actor)
  const project = { id: projectId }
  const own = (options: Parameters<typeof createDiaryEntry>[3] = {}) =>
    createDiaryEntry(tx, org, project, { author: actor, ...options })
  const [viewed, edited, archived, restored] = [
    await own({ photos: 1 }),
    await own(),
    await own(),
    await own({ archived: true }),
  ]
  const hiding = await own({ photos: 1 })
  const unhiding = await own({ photos: 1 })
  await tx.execute(
    sql`update diary_photos set hidden_at = now(), hidden_by_user_id = ${actor.id}, hidden_reason = 'Face visible' where entry_id = ${unhiding.id}`,
  )
  const resolving = await createIssue(tx, org, await own())
  const reopening = await createIssue(tx, org, await own(), { resolvedBy: actor })
  const photoOf = (e: { photos: { id: string }[] }) => e.photos[0]?.id ?? ''
  const cases: LandCase[] = [
    { name: 'projects.diary.list', action: 'view', call: (x) => x.projects.diary.list({}) },
    {
      name: 'projects.diary.get',
      action: 'view',
      call: (x) => x.projects.diary.get({ id: viewed.id }),
    },
    {
      name: 'projects.diary.photoLink',
      action: 'view',
      call: (x) => x.projects.diary.photoLink({ photoId: photoOf(viewed), disposition: 'inline' }),
    },
    { name: 'projects.issues.list', action: 'view', call: (x) => x.projects.issues.list({}) },
    {
      name: 'projects.issues.get',
      action: 'view',
      call: (x) => x.projects.issues.get({ id: resolving.id }),
    },
    { name: 'projects.diary.setup', action: 'create', call: (x) => x.projects.diary.setup({}) },
    {
      name: 'projects.diary.create',
      action: 'create',
      call: (x) =>
        x.projects.diary.create({
          clientId: crypto.randomUUID(),
          expectedUserId: actor.id,
          projectId,
          areaId: null,
          entryOn: lagosTodayIso(),
          workDone: 'Blockwork',
          workers: 12,
          delay: null,
          location: null,
          savedOnDeviceAt: new Date().toISOString(),
          queued: false,
        }),
    },
    {
      name: 'projects.diary.update',
      action: 'create',
      call: (x) => x.projects.diary.update({ id: edited.id, expectedVersion: 1, workers: 9 }),
    },
    {
      name: 'projects.diary.archive',
      action: 'create',
      call: (x) => x.projects.diary.archive({ id: archived.id }),
    },
    {
      name: 'projects.diary.restore',
      action: 'create',
      call: (x) => x.projects.diary.restore({ id: restored.id }),
    },
    {
      name: 'projects.diary.hidePhoto',
      action: 'create',
      call: (x) =>
        x.projects.diary.hidePhoto({ photoId: photoOf(hiding), reason: 'A face is visible' }),
    },
    {
      name: 'projects.diary.restorePhoto',
      action: 'create',
      call: (x) => x.projects.diary.restorePhoto({ photoId: photoOf(unhiding) }),
    },
    {
      name: 'projects.issues.resolve',
      action: 'edit',
      call: (x) => x.projects.issues.resolve({ id: resolving.id }),
    },
    {
      name: 'projects.issues.reopen',
      action: 'edit',
      call: (x) => x.projects.issues.reopen({ id: reopening.id }),
    },
  ]
  return { client, cases }
}

describe('permissions matrix: site diary', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, parkview, actor } = await projectsActor(tx, role)
      const project = await createProject(tx, org, {
        entityId: parkview.id,
        status: 'in_construction',
      })
      const { client, cases } = await diaryMatrix(tx, org, actor, project.id)
      for (const c of cases) {
        const allows = [c.action].flat().some((a) => defaultRoleAllows(role, 'projects', a))
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Funmi (Parkview only) and Halima (her project only) do everything there', () =>
    withRollback(async (tx) => {
      const { org, parkview, victoria, actor } = await projectsActor(tx, 'funmi')
      const theirs = await createProject(tx, org, {
        entityId: parkview.id,
        name: 'Parkview Residences',
        status: 'in_construction',
      })
      const funmi = await diaryMatrix(tx, org, actor, theirs.id)
      const mine = await createProject(tx, org, {
        entityId: victoria.id,
        name: 'Victoria Gardens Phase 2',
        status: 'in_construction',
      })
      const halima = await createMember(tx, org, {
        role: 'project_manager',
        name: 'Halima Yusuf',
        projectIds: [mine.id],
      })
      const hers = await diaryMatrix(tx, org, halima.user, mine.id)
      for (const { client, cases } of [funmi, hers]) {
        for (const c of cases) {
          expect({ procedure: c.name, result: await reasonOf(() => c.call(client)) }).toEqual({
            procedure: c.name,
            result: 'allowed',
          })
        }
      }
    }))
})

/**
 * BoQ, material rates and budget cases (plan §6) on a project under `entityId`: a material, rate,
 * item or project per changing call, so one never spoils the next. Materials are named with the
 * prefix: they are organization-wide, and names are unique.
 */
async function costsMatrix(
  tx: DbOrTx,
  org: TestOrg,
  actor: TestUser,
  entityId: string,
  prefix = 'Costs',
) {
  const { client } = clientAs(tx, actor)
  const tag = `${prefix} ${entityId.slice(-6)}`
  let n = 0
  const projectIds: string[] = []
  const project = async () => {
    n += 1
    const made = await createProject(tx, org, {
      entityId,
      name: `${tag} estate ${n}`,
      status: 'in_construction',
    })
    projectIds.push(made.id)
    return made
  }
  const material = (name: string, archived = false) =>
    createMaterial(tx, org, { name: `${tag} ${name}`, archived })
  const viewed = await project()
  const cement = await material('cement')
  await createRate(tx, org, cement)
  const [edited, removed] = [
    await createBoqItem(tx, org, viewed, { description: 'Edited item' }),
    await createBoqItem(tx, org, viewed, { description: 'Removed item', sortOrder: 2 }),
  ]
  const baselined = await project()
  await createBoqItem(tx, org, baselined, { quantity: '1', rate: '100' })
  // Kept already, for Supersede original budget (decision 0038).
  const superseding = await project()
  await createBoqItem(tx, org, superseding, { quantity: '1', rate: '100' })
  await keepOriginalBudgetOf(tx, org, superseding)
  // A revision since, so there's something to supersede (review 9).
  await createBoqItem(tx, org, superseding, { quantity: '1', rate: '100', sortOrder: 2 })
  const supersedingSplit = await phaseSplitOf(tx, superseding)
  const [renamed, archiving, restoring] = [
    await material('renamed'),
    await material('archiving'),
    await material('restoring', true),
  ]
  const [withdrawing, unwithdrawing] = [
    await createRate(tx, org, cement),
    await createRate(tx, org, cement, { withdrawnReason: 'Typed wrong' }),
  ]
  // Import BoQ (PR 2): a staged job of the actor's own per changing call, an imported one to undo.
  const own = (rows?: Record<string, string>[], rowCount?: number) =>
    createImportJob(tx, org, viewed, { by: actor, rows, rowCount })
  // Four staged jobs, not seven: a person may keep 3 waiting (security H1), and Start runs last,
  // after Import and Cancel have moved two on. Check, rows and both fixes share one.
  const [adding, previewing, committing, discarding] = [
    await own(undefined, 3),
    await own(),
    await own(),
    await own(),
  ]
  const [checking, reading, fixing, sectioning] = [previewing, previewing, previewing, previewing]
  const undoing = await createImportJob(tx, org, viewed, { status: 'imported' })
  const importCases: LandCase[] = [
    {
      name: 'projects.boqImport.list',
      action: 'view',
      call: (x) => x.projects.boqImport.list({ projectId: viewed.id }),
    },
    {
      name: 'projects.boqImport.waiting',
      action: 'view',
      call: (x) => x.projects.boqImport.waiting({}),
    },
    {
      name: 'projects.boqImport.addRows',
      action: 'create',
      call: (x) =>
        x.projects.boqImport.addRows({
          jobId: adding.id,
          rows: [
            {
              rowNumber: 9,
              cells: { description: 'Blinding', unit: 'm²', quantity: '1', rate: '1' },
            },
          ],
        }),
    },
    {
      name: 'projects.boqImport.check',
      action: 'create',
      call: (x) => x.projects.boqImport.check({ jobId: checking.id }),
    },
    {
      name: 'projects.boqImport.rows',
      action: 'create',
      call: (x) => x.projects.boqImport.rows({ jobId: reading.id }),
    },
    {
      name: 'projects.boqImport.fixRow',
      action: 'create',
      call: (x) =>
        x.projects.boqImport.fixRow({
          jobId: fixing.id,
          rowNumber: 8,
          expectedVersion: 1,
          set: { phase: 'substructure' },
        }),
    },
    {
      name: 'projects.boqImport.fixSection',
      action: 'create',
      call: (x) =>
        x.projects.boqImport.fixSection({
          jobId: sectioning.id,
          section: 'Bill No. 2: Substructure',
          phase: 'substructure',
        }),
    },
    {
      name: 'projects.boqImport.commit',
      action: 'create',
      call: (x) => x.projects.boqImport.commit({ jobId: committing.id }),
    },
    {
      name: 'projects.boqImport.discard',
      action: 'create',
      call: (x) => x.projects.boqImport.discard({ jobId: discarding.id }),
    },
    {
      name: 'projects.boqImport.undo',
      action: 'edit',
      call: (x) => x.projects.boqImport.undo({ jobId: undoing.id }),
    },
    {
      name: 'projects.boqImport.start',
      action: 'create',
      call: (x) =>
        x.projects.boqImport.start({
          projectId: baselined.id,
          fileName: 'VG2.xlsx',
          fileBytes: 1,
          fileSha256: 'a'.repeat(64),
          headerRow: 1,
          mapping: { description: 'A', amount: 'B' },
          rowCount: 1,
        }),
    },
  ]
  const cases: LandCase[] = [
    ...importCases,
    { name: 'projects.materials.list', action: 'view', call: (x) => x.projects.materials.list({}) },
    {
      name: 'projects.materials.get',
      action: 'view',
      call: (x) => x.projects.materials.get({ id: cement.id }),
    },
    {
      name: 'projects.materials.options',
      action: 'view',
      call: (x) => x.projects.materials.options({}),
    },
    {
      name: 'projects.rates.list',
      action: 'view',
      call: (x) => x.projects.rates.list({ materialId: cement.id }),
    },
    {
      name: 'projects.boq.list',
      action: 'view',
      call: (x) => x.projects.boq.list({ projectId: viewed.id }),
    },
    {
      name: 'projects.boq.getItem',
      action: 'view',
      call: (x) => x.projects.boq.getItem({ id: edited.id }),
    },
    {
      name: 'projects.budget.get',
      action: 'view',
      call: (x) => x.projects.budget.get({ projectId: viewed.id }),
    },
    {
      name: 'projects.materials.create',
      action: 'create',
      call: (x) =>
        x.projects.materials.create({ name: `${tag} diesel`, unit: 'litre', group: 'fuel' }),
    },
    {
      name: 'projects.rates.add',
      action: 'create',
      call: (x) =>
        x.projects.rates.add({ materialId: cement.id, rate: '9900', rateOn: lagosTodayIso() }),
    },
    {
      name: 'projects.boq.addItem',
      action: 'create',
      call: (x) =>
        x.projects.boq.addItem({
          projectId: viewed.id,
          phaseId: viewed.phaseOf('roofing').id,
          description: 'Roofing sheet',
          unit: 'm²',
          quantity: '10',
          rate: '1000',
        }),
    },
    {
      name: 'projects.materials.update',
      action: 'edit',
      call: (x) =>
        x.projects.materials.update({
          id: renamed.id,
          expectedVersion: 1,
          name: `${tag} renamed again`,
        }),
    },
    {
      name: 'projects.rates.withdraw',
      action: 'edit',
      call: (x) => x.projects.rates.withdraw({ id: withdrawing.id, reason: 'Typed wrong' }),
    },
    {
      name: 'projects.rates.restore',
      action: 'edit',
      call: (x) => x.projects.rates.restore({ id: unwithdrawing.id }),
    },
    {
      name: 'projects.boq.updateItem',
      action: 'edit',
      call: (x) => x.projects.boq.updateItem({ id: edited.id, expectedVersion: 1, quantity: '2' }),
    },
    {
      name: 'projects.boq.removeItem',
      action: 'edit',
      call: (x) => x.projects.boq.removeItem({ id: removed.id, expectedVersion: 1 }),
    },
    {
      name: 'projects.budget.baseline',
      action: 'edit',
      call: (x) => x.projects.budget.baseline({ projectId: baselined.id, expectedTotal: '100.00' }),
    },
    {
      name: SUPERSEDES,
      action: 'edit',
      call: (x) =>
        x.projects.budget.supersede({
          projectId: superseding.id,
          expectedTotal: '200.00',
          expectedPhases: supersedingSplit,
          reason: 'The bank signed the revised BoQ',
        }),
    },
    {
      name: 'projects.materials.archive',
      action: 'delete',
      call: (x) => x.projects.materials.archive({ id: archiving.id }),
    },
    {
      name: 'projects.materials.restore',
      action: 'delete',
      call: (x) => x.projects.materials.restore({ id: restoring.id }),
    },
  ]
  return { client, cases, projectIds }
}

/** Reading and adding to the library: organization-wide, a limit doesn't narrow them (plan §6). */
const LIBRARY_OPEN = new Set([
  'projects.materials.list',
  'projects.materials.get',
  'projects.materials.options',
  'projects.materials.create',
  'projects.rates.list',
  'projects.rates.add',
  // Not about any one project: your own waiting imports, filtered to your scope inside.
  'projects.boqImport.waiting',
])

/** Changing or withdrawing what's in the library needs every company and project (owner, B). */
const LIBRARY_WHOLE = new Set([
  'projects.materials.update',
  'projects.materials.archive',
  'projects.materials.restore',
  'projects.rates.withdraw',
  'projects.rates.restore',
])

/** Keep as original budget: Projects edit and Settings edit, an Owner or Admin act (0035). */
const KEEPS_ORIGINAL = 'projects.budget.baseline'
/** Supersede original budget: Projects edit and an owner (decision 0038). */
const SUPERSEDES = 'projects.budget.supersede'

describe('permissions matrix: BoQ, material rates and budget', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, parkview, actor } = await projectsActor(tx, role)
      const { client, cases } = await costsMatrix(tx, org, actor, parkview.id)
      for (const c of cases) {
        const allows =
          [c.action].flat().some((a) => defaultRoleAllows(role, 'projects', a)) &&
          (c.name !== KEEPS_ORIGINAL || defaultRoleAllows(role, 'settings', 'edit'))
        if (c.name === SUPERSEDES) {
          // Edit first (permission), then the owner check (owner_only).
          const expected = !allows ? 'permission' : role === 'owner' ? 'allowed' : 'owner_only'
          expect({ procedure: c.name, result: await reasonOf(() => c.call(client)) }).toEqual({
            procedure: c.name,
            result: expected,
          })
          continue
        }
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Funmi (Parkview only) and Halima (her project only) work on their BoQs and add to the library, but not change it', () =>
    withRollback(async (tx) => {
      const { org, parkview, victoria, actor } = await projectsActor(tx, 'funmi')
      const halima = await createMember(tx, org, { role: 'project_manager', name: 'Halima Yusuf' })
      // Each matrix built and run in turn: a person may keep only 3 imports waiting.
      const matrices = [
        async () => costsMatrix(tx, org, actor, parkview.id, 'Funmi own'),
        async () => costsMatrix(tx, org, actor, victoria.id, 'Funmi other'),
        async () => {
          const hers = await costsMatrix(tx, org, halima.user, victoria.id, 'Hers')
          await limitTo(tx, org, halima.member.id, hers.projectIds)
          return hers
        },
        async () => costsMatrix(tx, org, halima.user, victoria.id, 'Not hers'),
      ]
      // Funmi is an admin (Settings edit); Halima a project manager (no Settings).
      const expected = (name: string, own: boolean, admin: boolean) => {
        if (LIBRARY_WHOLE.has(name)) return 'all_entities_required'
        if (name === KEEPS_ORIGINAL && !admin) return 'permission'
        // Neither Funmi (admin) nor Halima (project manager) is an owner.
        if (name === SUPERSEDES) return 'owner_only'
        if (own || LIBRARY_OPEN.has(name)) return 'allowed'
        return 'NOT_FOUND'
      }
      const result = async (call: () => Promise<unknown>) => {
        try {
          return await reasonOf(call)
        } catch (e) {
          if ((e as { code?: string }).code === 'NOT_FOUND') return 'NOT_FOUND'
          throw e
        }
      }
      for (const [build, own, admin] of [
        [matrices[0], true, true],
        [matrices[1], false, true],
        [matrices[2], true, false],
        [matrices[3], false, false],
      ] as const) {
        if (!build) continue
        const { client, cases } = await build()
        for (const c of cases) {
          expect({ procedure: c.name, result: await result(() => c.call(client)) }).toEqual({
            procedure: c.name,
            result: expected(c.name, own, admin),
          })
        }
      }
    }))
})

/**
 * The vendors' cases (slice 4 PR 2, plan §6): a vendor per changing call, so one never spoils the
 * next, named with the prefix (vendor names are unique per organization). The certificate is the
 * actor's own upload, as attaching requires. Vendors are organization-wide: `entityId` is unused.
 */
async function vendorsMatrix(tx: DbOrTx, org: TestOrg, actor: TestUser, prefix = 'Vendors') {
  const { client, storage } = clientAs(tx, actor)
  const vendor = (name: string, archived = false) =>
    createVendor(tx, org, { name: `${prefix} ${name} Ltd`, archived })
  const viewed = await vendor('viewed')
  const registered = await createRegistration(tx, org, viewed)
  const [edited, archiving, restoring, registering, unregistering] = [
    await vendor('edited'),
    await vendor('archiving'),
    await vendor('restoring', true),
    await vendor('registering'),
    await vendor('unregistering'),
  ]
  const removable = await createRegistration(tx, org, unregistering)
  const certificate = await createReadyFile(tx, org, {
    uploadedBy: actor,
    purpose: 'vendor_certificate',
    storage,
  })
  const cement = await createMaterial(tx, org, { name: `${prefix} cement` })
  const cases: (LandCase & { allEntities?: boolean })[] = [
    { name: 'projects.vendors.list', action: 'view', call: (x) => x.projects.vendors.list({}) },
    {
      name: 'projects.vendors.get',
      action: 'view',
      call: (x) => x.projects.vendors.get({ id: viewed.id }),
    },
    {
      name: 'projects.vendors.options',
      action: 'view',
      call: (x) => x.projects.vendors.options({ materialIds: [cement.id] }),
    },
    {
      name: 'projects.vendors.certificateLink',
      action: 'view',
      call: (x) =>
        x.projects.vendors.certificateLink({
          registrationId: registered.id,
          disposition: 'attachment',
        }),
    },
    {
      name: 'projects.vendors.create',
      action: 'create',
      call: (x) =>
        x.projects.vendors.create({
          kind: 'company',
          name: `${prefix} new Ltd`,
          roles: ['vendor'],
          trades: ['steel'],
        }),
    },
    {
      name: 'projects.rates.add (vendor)',
      action: 'create',
      call: (x) =>
        x.projects.rates.add({
          materialId: cement.id,
          rate: '9800',
          rateOn: lagosTodayIso(),
          vendorId: viewed.id,
        }),
    },
    {
      name: 'projects.vendors.update',
      action: 'edit',
      allEntities: true,
      call: (x) =>
        x.projects.vendors.update({
          id: edited.id,
          expectedVersion: 1,
          paymentTerms: 'On delivery',
        }),
    },
    {
      name: 'projects.vendors.addRegistration',
      action: 'edit',
      allEntities: true,
      call: (x) =>
        x.projects.vendors.addRegistration({
          vendorId: registering.id,
          body: 'corbon',
          number: 'CB-0001',
          expiresOn: '2027-12-31',
          certificateFileId: certificate.id,
        }),
    },
    {
      name: 'projects.vendors.removeRegistration',
      action: 'edit',
      allEntities: true,
      call: (x) =>
        x.projects.vendors.removeRegistration({ id: removable.id, reason: 'Wrong certificate' }),
    },
    {
      name: 'projects.vendors.archive',
      action: 'delete',
      allEntities: true,
      call: (x) => x.projects.vendors.archive({ id: archiving.id }),
    },
    {
      name: 'projects.vendors.restore',
      action: 'delete',
      allEntities: true,
      call: (x) => x.projects.vendors.restore({ id: restoring.id }),
    },
  ]
  return { client, cases }
}

describe('permissions matrix: vendors and contractors', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, actor } = await projectsActor(tx, role)
      const { client, cases } = await vendorsMatrix(tx, org, actor)
      for (const c of cases) {
        const allows = [c.action].flat().some((a) => defaultRoleAllows(role, 'projects', a))
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Funmi (an admin limited to Parkview) and Halima (a PM limited to her project) see and add vendors, but not change them', () =>
    withRollback(async (tx) => {
      const { org, parkview, actor: funmi } = await projectsActor(tx, 'funmi')
      const vg = await createProject(tx, org, { entityId: parkview.id, name: 'Hers' })
      const halima = await createMember(tx, org, {
        role: 'project_manager',
        name: 'Halima Yusuf',
        projectIds: [vg.id],
      })
      for (const [who, prefix] of [
        [funmi, 'Funmi'],
        [halima.user, 'Halima'],
      ] as const) {
        const { client, cases } = await vendorsMatrix(tx, org, who, prefix)
        for (const c of cases) {
          expect({ procedure: c.name, result: await reasonOf(() => c.call(client)) }).toEqual({
            procedure: c.name,
            result: c.allEntities ? 'all_entities_required' : 'allowed',
          })
        }
      }
    }))

  it('lets Aisha (Finance) see vendors and certificates, and nothing more', () =>
    withRollback(async (tx) => {
      const { org } = await projectsActor(tx, 'owner')
      const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
      const { client, cases } = await vendorsMatrix(tx, org, aisha.user, 'Aisha')
      for (const c of cases) {
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: c.action === 'view' ? 'allowed' : 'denied',
        })
      }
    }))
})

/**
 * Requests and purchase orders (slice 4 PR 4, plan §6): a record per changing call, so one never
 * spoils the next. Requests are the owner's, so cancelling one is someone else's (edit). No PO
 * rule exists, so Send issues at once.
 */
async function purchasingMatrix(
  tx: DbOrTx,
  org: TestOrg,
  actor: TestUser,
  entityId: string,
  prefix = 'Buying',
) {
  const { client } = clientAs(tx, actor)
  const project = await createProject(tx, org, {
    entityId,
    name: `${prefix} Estate`,
    status: 'in_construction',
  })
  const vendor = await createVendor(tx, org, { name: `${prefix} Supplies Ltd` })
  const request = await createMaterialRequest(tx, org, project)
  const cancellable = await createMaterialRequest(tx, org, project)
  const draft = await createPurchaseOrder(tx, org, project, vendor)
  const sendable = await createPurchaseOrder(tx, org, project, vendor)
  const cancelling = await createPurchaseOrder(tx, org, project, vendor)
  const issued = await createPurchaseOrder(tx, org, project, vendor, { status: 'approved' })
  const closing = await createPurchaseOrder(tx, org, project, vendor, { status: 'approved' })
  const phaseId = project.phaseOf('substructure').id
  const deliverBy = addDays(lagosTodayIso(), 5)
  const line = {
    phaseId,
    description: 'Sharp sand',
    unit: 'tonne',
    quantity: '10',
    rate: '18000',
  }
  const cases: (Case & { action: PermissionAction })[] = [
    { name: 'projects.requests.list', action: 'view', call: (x) => x.projects.requests.list({}) },
    {
      name: 'projects.requests.get',
      action: 'view',
      call: (x) => x.projects.requests.get({ id: request.id }),
    },
    {
      name: 'projects.requests.create',
      action: 'create',
      call: (x) =>
        x.projects.requests.create({
          projectId: project.id,
          neededBy: deliverBy,
          lines: [{ description: 'Binding wire', unit: 'roll', quantity: '20' }],
        }),
    },
    {
      name: 'projects.requests.cancel (someone else’s)',
      action: 'edit',
      call: (x) => x.projects.requests.cancel({ id: cancellable.id, reason: 'Not needed now' }),
    },
    { name: 'projects.po.list', action: 'view', call: (x) => x.projects.po.list({}) },
    { name: 'projects.po.get', action: 'view', call: (x) => x.projects.po.get({ id: issued.id }) },
    {
      name: 'projects.po.suggest',
      action: 'view',
      call: (x) =>
        x.projects.po
          .suggest({ projectId: project.id, lines: [{ materialId: vendor.id }] })
          .catch((e: { code?: string }) => {
            // A vendor's id isn't a material: the read itself was allowed.
            if (e.code === 'NOT_FOUND') return null
            throw e
          }),
    },
    {
      name: 'projects.po.pdfLink',
      action: 'view',
      call: (x) => x.projects.po.pdfLink({ id: issued.id }),
    },
    {
      name: 'projects.po.create',
      action: 'create',
      call: (x) =>
        x.projects.po.create({
          projectId: project.id,
          vendorId: vendor.id,
          deliverBy,
          lines: [line],
        }),
    },
    {
      name: 'projects.po.update',
      action: 'create',
      call: (x) =>
        x.projects.po.update({ id: draft.id, expectedVersion: 1, paymentTerms: '30 days' }),
    },
    {
      name: 'projects.po.send',
      action: 'edit',
      call: (x) => x.projects.po.send({ id: sendable.id, expectedVersion: 1 }),
    },
    {
      name: 'projects.po.close',
      action: 'edit',
      call: (x) => x.projects.po.close({ id: closing.id, reason: 'Enough delivered' }),
    },
    {
      name: 'projects.po.cancel',
      action: 'edit',
      call: (x) => x.projects.po.cancel({ id: cancelling.id, reason: 'Vendor out of stock' }),
    },
  ]
  return { client, cases }
}

describe('permissions matrix: requests and purchase orders', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, victoria, actor } = await projectsActor(tx, role)
      const { client, cases } = await purchasingMatrix(tx, org, actor, victoria.id)
      for (const c of cases) {
        const allows = defaultRoleAllows(role, 'projects', c.action)
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Aisha (Finance) see purchases and approve them, but not draft or send one', () =>
    withRollback(async (tx) => {
      const { org, victoria } = await projectsActor(tx, 'owner')
      const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
      const { client, cases } = await purchasingMatrix(tx, org, aisha.user, victoria.id, 'Aisha')
      for (const c of cases) {
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: c.action === 'view' ? 'allowed' : 'denied',
        })
      }
      expect(defaultRoleAllows('finance', 'projects', 'approve')).toBe(true)
    }))

  it('lets Halima (a PM limited to her project) do everything on it', () =>
    withRollback(async (tx) => {
      const { org, parkview } = await projectsActor(tx, 'owner')
      const hers = await createProject(tx, org, { entityId: parkview.id, name: 'Hers' })
      const halima = await createMember(tx, org, {
        role: 'project_manager',
        name: 'Halima Yusuf',
        projectIds: [hers.id],
      })
      // Her limit names one project: the matrix's own project must be it.
      const { client, cases } = await purchasingMatrix(tx, org, halima.user, parkview.id, 'Hers')
      const allowed = []
      for (const c of cases.filter((x) => x.action === 'view' && x.name.endsWith('.list'))) {
        allowed.push(await outcome(() => c.call(client)))
      }
      expect(allowed).toEqual(['allowed', 'allowed'])
    }))
})

/**
 * Goods received (slice 4 PR 6, plan §6): setup and receive need Create, list, get and photoLinks View,
 * reverse Delete. A fresh receipt or PO for each changing call, so one never spoils the next.
 */
async function goodsMatrix(
  tx: DbOrTx,
  org: TestOrg,
  actor: TestUser,
  entityId: string,
  prefix = 'Receiving',
) {
  const storage = createMemoryStorage()
  const { client } = clientAs(tx, actor, { storage })
  const project = await createProject(tx, org, {
    entityId,
    name: `${prefix} Estate`,
    status: 'in_construction',
  })
  const vendor = await createVendor(tx, org, { name: `${prefix} Supplies Ltd` })
  const open = await createPurchaseOrder(tx, org, project, vendor, { status: 'approved' })
  const viewed = await createGoodsReceipt(tx, org, open, { lines: [{ accepted: '100' }] })
  const reversing = await createGoodsReceipt(tx, org, open, { lines: [{ accepted: '100' }] })
  const now = new Date()
  const cases: (Case & { action: PermissionAction })[] = [
    { name: 'projects.goods.setup', action: 'create', call: (x) => x.projects.goods.setup({}) },
    {
      name: 'projects.goods.receive',
      action: 'create',
      call: async (x) =>
        x.projects.goods.receive({
          clientId: crypto.randomUUID(),
          expectedUserId: actor.id,
          purchaseOrderId: open.id,
          receivedOn: lagosTodayIso(now),
          savedOnDeviceAt: now.toISOString(),
          queued: false,
          signedForBy: 'Site storekeeper',
          lines: [{ poLineId: open.lines[0]?.id ?? '', accepted: '10' }],
          photos: [
            await createPhotoFiles(tx, org, {
              uploadedBy: actor,
              storage,
              purpose: 'delivery_note',
            }),
          ],
        }),
    },
    { name: 'projects.goods.list', action: 'view', call: (x) => x.projects.goods.list({}) },
    {
      name: 'projects.goods.get',
      action: 'view',
      call: (x) => x.projects.goods.get({ id: viewed.id }),
    },
    {
      name: 'projects.goods.photoLinks',
      action: 'view',
      call: (x) => x.projects.goods.photoLinks({ receiptId: viewed.id }),
    },
    {
      name: 'projects.goods.reverse',
      action: 'delete',
      call: (x) =>
        x.projects.goods.reverse({ id: reversing.id, reason: 'Entered on the wrong PO' }),
    },
  ]
  return { client, cases }
}

describe('permissions matrix: goods received', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, victoria, actor } = await projectsActor(tx, role)
      const { client, cases } = await goodsMatrix(tx, org, actor, victoria.id)
      for (const c of cases) {
        const allows = defaultRoleAllows(role, 'projects', c.action)
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Aisha (Finance) see deliveries but neither record nor reverse one', () =>
    withRollback(async (tx) => {
      const { org, victoria } = await projectsActor(tx, 'owner')
      const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
      const { client, cases } = await goodsMatrix(tx, org, aisha.user, victoria.id, 'Aisha')
      for (const c of cases) {
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: c.action === 'view' ? 'allowed' : 'denied',
        })
      }
    }))
})

/**
 * Sales (slice 1, plan §5): view reads, create adds types and units, edit changes units, types
 * and price lists, delete archives units; the settings need Settings edit. A fresh record for each
 * changing call, so one never spoils the next.
 */
async function salesMatrix(
  tx: DbOrTx,
  org: TestOrg,
  actor: TestUser,
  entityId: string,
  prefix = 'Sales',
) {
  const { client } = clientAs(tx, actor)
  const project = await createProject(tx, org, {
    entityId,
    name: `${prefix} Gardens`,
    status: 'in_construction',
  })
  const type = await createUnitType(tx, org, project)
  const spare = await createUnitType(tx, org, project, { name: 'Spare type' })
  const { units: list } = await createUnits(tx, org, project, {
    type,
    numbers: ['A-01', 'A-02', 'A-03', 'A-04', 'A-05'],
  })
  const [viewed, edited, released, archived, restored] = list.map((u) => u.id)
  await tx
    .update(units)
    .set({ archivedAt: new Date(), archivedByUserId: org.owner.id })
    .where(eq(units.id, restored ?? ''))
  const other = await createProject(tx, org, {
    entityId,
    name: `${prefix} Lists`,
    status: 'in_construction',
  })
  const otherType = await createUnitType(tx, org, other)
  const draft = await createPriceList(tx, org, project, {
    name: 'Phase 3 prices',
    effectiveFrom: '2099-01-01',
    prices: [{ typeId: type.id, price: '1000' }],
  })
  const sendable = await createPriceList(tx, org, other, {
    name: 'Phase 2 prices',
    effectiveFrom: '2099-01-01',
    prices: [{ typeId: otherType.id, price: '1000' }],
  })
  const third = await createProject(tx, org, { entityId, name: `${prefix} Third` })
  const removable = await createProject(tx, org, { entityId, name: `${prefix} Fourth` })
  const removing = await createPriceList(tx, org, removable, {
    name: 'Old draft',
    effectiveFrom: '2099-01-01',
  })
  const fields = { name: 'Phase 3 prices', effectiveFrom: '2099-02-01' }
  // The price sheet (slice 3): current lists, a live link to turn off and one to restore.
  for (const [p, t] of [
    [project, type],
    [other, otherType],
    [third, null],
  ] as const) {
    await createPriceList(tx, org, p, {
      name: 'Current prices',
      status: 'approved',
      prices: t ? [{ typeId: t.id, price: '85000000.00' }] : [],
    })
  }
  // With Land on, a project sells (and so prints a sheet) only on a linked parcel.
  const land = await createParcel(tx, org, { entityId, name: `${prefix} land` })
  await tx.insert(projectParcels).values(
    [project, other].map((p) => ({
      organizationId: org.id,
      projectId: p.id,
      parcelId: land.id,
      linkedByUserId: org.owner.id,
    })),
  )
  const ownerCtx = await contextFor(tx, org.owner, org)
  await createLink(ownerCtx, project.id)
  const restorable = (await createLink(ownerCtx, other.id)).link
  await turnOffLink(ownerCtx, other.id)
  type SalesCase = Case & { action: PermissionAction; module?: 'sales' | 'settings' }
  const cases: SalesCase[] = [
    {
      name: 'sales.unitTypes.list',
      action: 'view',
      call: (x) => x.sales.unitTypes.list({ projectId: project.id }),
    },
    {
      name: 'sales.unitTypes.create',
      action: 'create',
      call: (x) =>
        x.sales.unitTypes.create({
          projectId: project.id,
          name: 'Shop',
          kind: 'shop',
          sizeSqm: '40',
        }),
    },
    {
      name: 'sales.unitTypes.update',
      action: 'edit',
      call: (x) => x.sales.unitTypes.update({ id: type.id, sizeSqm: '181' }),
    },
    {
      name: 'sales.unitTypes.remove',
      action: 'edit',
      call: (x) => x.sales.unitTypes.remove({ id: spare.id }),
    },
    {
      name: 'sales.units.preview',
      action: 'create',
      call: (x) =>
        x.sales.units.preview({ projectId: project.id, rows: [{ from: 'B-01', typeId: type.id }] }),
    },
    {
      name: 'sales.units.bulkCreate',
      action: 'create',
      call: (x) =>
        x.sales.units.bulkCreate({
          projectId: project.id,
          rows: [{ from: 'B-01', typeId: type.id }],
        }),
    },
    {
      name: 'sales.units.grid',
      action: 'view',
      call: (x) => x.sales.units.grid({ projectId: project.id }),
    },
    { name: 'sales.units.list', action: 'view', call: (x) => x.sales.units.list({}) },
    {
      name: 'sales.units.get',
      action: 'view',
      call: (x) => x.sales.units.get({ id: viewed ?? '' }),
    },
    {
      name: 'sales.units.update',
      action: 'edit',
      call: (x) =>
        x.sales.units.update({ id: edited ?? '', expectedVersion: 1, notes: 'Corner piece' }),
    },
    {
      name: 'sales.units.setReleased',
      action: 'edit',
      call: (x) => x.sales.units.setReleased({ ids: [released ?? ''], released: false }),
    },
    {
      name: 'sales.units.archive',
      action: 'delete',
      call: (x) => x.sales.units.archive({ id: archived ?? '' }),
    },
    {
      name: 'sales.units.restore',
      action: 'delete',
      call: (x) => x.sales.units.restore({ id: restored ?? '' }),
    },
    {
      name: 'sales.units.activity',
      action: 'view',
      call: (x) => x.sales.units.activity({ id: viewed ?? '' }),
    },
    {
      name: 'sales.priceLists.list',
      action: 'view',
      call: (x) => x.sales.priceLists.list({ projectId: project.id }),
    },
    {
      name: 'sales.priceLists.overview',
      action: 'view',
      call: (x) => x.sales.priceLists.overview({ projectId: project.id }),
    },
    {
      name: 'sales.priceLists.get',
      action: 'view',
      call: (x) => x.sales.priceLists.get({ id: draft.id }),
    },
    {
      name: 'sales.priceLists.create',
      action: 'edit',
      call: (x) => x.sales.priceLists.create({ projectId: third.id, ...fields }),
    },
    {
      name: 'sales.priceLists.update',
      action: 'edit',
      call: (x) => x.sales.priceLists.update({ id: draft.id, expectedVersion: 1, ...fields }),
    },
    {
      name: 'sales.priceLists.remove',
      action: 'edit',
      call: (x) => x.sales.priceLists.remove({ id: removing.id }),
    },
    {
      name: 'sales.priceLists.send',
      action: 'edit',
      call: (x) => x.sales.priceLists.send({ id: sendable.id, expectedVersion: 1 }),
    },
    { name: 'sales.settings.get', action: 'view', call: (x) => x.sales.settings.get({}) },
    {
      name: 'sales.settings.update',
      action: 'edit',
      module: 'settings',
      allEntities: true,
      call: (x) => x.sales.settings.update({ expectedVersion: 0, discountLimitPercent: '6' }),
    },
    { name: 'sales.home', action: 'view', call: (x) => x.sales.home({}) },
    {
      name: 'sales.priceSheet.get',
      action: 'view',
      call: (x) => x.sales.priceSheet.get({ projectId: project.id }),
    },
    {
      name: 'sales.priceSheet.html',
      action: 'view',
      call: (x) => x.sales.priceSheet.html({ projectId: project.id }),
    },
    {
      name: 'sales.priceSheet.pdf',
      action: 'view',
      call: (x) => x.sales.priceSheet.pdf({ projectId: project.id }),
    },
    {
      name: 'sales.priceSheet.combined',
      action: 'view',
      call: (x) => x.sales.priceSheet.combined({ entityId, projectIds: 'all' }),
    },
    {
      name: 'sales.priceSheet.combinedPdf',
      action: 'view',
      call: (x) => x.sales.priceSheet.combinedPdf({ entityId, projectIds: 'all' }),
    },
    {
      name: 'sales.priceSheet.createLink',
      action: 'edit',
      call: (x) => x.sales.priceSheet.createLink({ projectId: third.id }),
    },
    {
      name: 'sales.priceSheet.turnOffLink',
      action: 'edit',
      call: (x) => x.sales.priceSheet.turnOffLink({ projectId: project.id }),
    },
    {
      name: 'sales.priceSheet.restoreLink',
      action: 'edit',
      call: (x) => x.sales.priceSheet.restoreLink({ linkId: restorable.id }),
    },
  ]
  return { client, cases, projectIds: [project.id, other.id, third.id, removable.id] }
}

describe('permissions matrix: Sales', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, victoria, actor } = await projectsActor(tx, role)
      const { client, cases } = await salesMatrix(tx, org, actor, victoria.id)
      for (const c of cases) {
        const allows = defaultRoleAllows(role, c.module ?? 'sales', c.action)
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Funmi (an admin limited to Parkview) do all but the settings there, nothing on Victoria Gardens', () =>
    withRollback(async (tx) => {
      const { org, parkview, victoria, actor } = await projectsActor(tx, 'funmi')
      const own = await salesMatrix(tx, org, actor, parkview.id)
      for (const c of own.cases) {
        expect({ procedure: c.name, result: await reasonOf(() => c.call(own.client)) }).toEqual({
          procedure: c.name,
          result: c.allEntities ? 'all_entities_required' : 'allowed',
        })
      }
      const other = await salesMatrix(tx, org, actor, victoria.id, 'Not hers')
      const listing = new Set([
        'sales.units.list',
        'sales.home',
        'sales.settings.get',
        'sales.settings.update',
      ])
      for (const c of other.cases.filter((x) => !listing.has(x.name))) {
        await expect(c.call(other.client), c.name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await other.client.sales.units.list({ entityId: victoria.id })).total).toBe(0)
    }))

  it('lets Halima (limited to her projects) read Sales there only', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const halima = await createMember(tx, org, { role: 'project_manager', name: 'Halima Yusuf' })
      const own = await salesMatrix(tx, org, halima.user, victoria.id, 'Hers')
      await limitTo(tx, org, halima.member.id, own.projectIds)
      for (const c of own.cases) {
        const allows = defaultRoleAllows('project_manager', c.module ?? 'sales', c.action)
        const expected = !allows
          ? 'permission'
          : c.allEntities
            ? 'all_entities_required'
            : 'allowed'
        expect({ procedure: c.name, result: await reasonOf(() => c.call(own.client)) }).toEqual({
          procedure: c.name,
          result: expected,
        })
      }
      const other = await salesMatrix(tx, org, halima.user, victoria.id, 'Not hers')
      for (const c of other.cases.filter(
        (x) =>
          x.action === 'view' &&
          x.name !== 'sales.units.list' &&
          x.name !== 'sales.home' &&
          x.name !== 'sales.settings.get' &&
          // Her company: the combined sheet lists only her projects, none of these.
          !x.name.startsWith('sales.priceSheet.combined'),
      )) {
        await expect(c.call(other.client), c.name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('lets Aisha (Finance) see units and prices and approve lists, but change nothing', () =>
    withRollback(async (tx) => {
      const { org, victoria } = await projectsActor(tx, 'owner')
      const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
      const { client, cases } = await salesMatrix(tx, org, aisha.user, victoria.id, 'Aisha')
      for (const c of cases) {
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: c.action === 'view' ? 'allowed' : 'denied',
        })
      }
      expect(defaultRoleAllows('finance', 'sales', 'approve')).toBe(true)
    }))
})

/**
 * Buyers and KYC (Sales slice 2, plan §5): Sales view reads contacts and buyers, create adds,
 * edit changes, delete archives; KYC needs Sales view and Compliance (view reads it, edit records,
 * verifies, flags and opens scans). Details are saved by another sales member, so whoever acts is
 * never the maker. A fresh record for each changing call.
 */
async function buyersMatrix(tx: DbOrTx, org: TestOrg, actor: TestUser) {
  const { client, storage } = clientAs(tx, actor)
  const maker = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
  let n = 0
  const buyer = async (options: { archived?: boolean; kyc?: boolean } = {}) => {
    n += 1
    const b = await createBuyer(tx, org, {
      name: `Buyer ${n}`,
      phone: `+4477009${String(n).padStart(5, '0')}`,
      archived: options.archived,
    })
    const kyc = options.kyc
      ? await createKyc(tx, org, b, {
          savedBy: maker.user,
          number: `A${String(n).padStart(8, '0')}`,
        })
      : null
    return { ...b, scanId: kyc?.scan.id ?? '' }
  }
  const viewed = await buyer({ kyc: true })
  const edited = await buyer()
  const archived = await buyer()
  const restored = await buyer({ archived: true })
  const saved = await buyer()
  const verified = await buyer({ kyc: true })
  const flagged = await buyer({ kyc: true })
  const scan = await createKycFile(tx, org, { uploadedBy: actor, storage })
  type Need = [PermissionModule, PermissionAction]
  type BuyerCase = { name: string; needs: Need[]; call: (c: Client) => Promise<unknown> }
  const view: Need = ['sales', 'view']
  const cases: BuyerCase[] = [
    { name: 'sales.contacts.list', needs: [view], call: (x) => x.sales.contacts.list({}) },
    {
      name: 'sales.contacts.get',
      needs: [view],
      call: (x) => x.sales.contacts.get({ id: viewed.id }),
    },
    {
      name: 'sales.contacts.activity',
      needs: [view],
      call: (x) => x.sales.contacts.activity({ id: viewed.id }),
    },
    {
      name: 'sales.contacts.match',
      needs: [['sales', 'create']],
      call: (x) => x.sales.contacts.match({ phone: '+447700911111' }),
    },
    { name: 'sales.buyers.list', needs: [view], call: (x) => x.sales.buyers.list({}) },
    {
      name: 'sales.buyers.create',
      needs: [['sales', 'create']],
      call: (x) =>
        x.sales.buyers.create({
          kind: 'individual',
          name: 'Ifeoma Nnaji',
          phone: '+447700922222',
          country: 'GB',
        }),
    },
    {
      name: 'sales.buyers.update',
      needs: [['sales', 'edit']],
      call: (x) => x.sales.buyers.update({ id: edited.id, expectedVersion: 1, city: 'Leeds' }),
    },
    {
      name: 'sales.buyers.archive',
      needs: [['sales', 'delete']],
      call: (x) => x.sales.buyers.archive({ id: archived.id }),
    },
    {
      name: 'sales.buyers.restore',
      needs: [['sales', 'delete']],
      call: (x) => x.sales.buyers.restore({ id: restored.id }),
    },
    {
      name: 'sales.kyc.get',
      needs: [view, ['compliance', 'view']],
      call: (x) => x.sales.kyc.get({ contactId: viewed.id }),
    },
    {
      name: 'sales.kyc.save',
      needs: [view, ['compliance', 'edit']],
      call: (x) =>
        x.sales.kyc.save({
          contactId: saved.id,
          expectedVersion: 1,
          occupation: 'Banker',
          idScanFileId: scan.id,
        }),
    },
    {
      name: 'sales.kyc.verify',
      needs: [view, ['compliance', 'edit']],
      call: (x) => x.sales.kyc.verify({ contactId: verified.id, expectedVersion: 1 }),
    },
    {
      name: 'sales.kyc.flag',
      needs: [view, ['compliance', 'edit']],
      call: (x) =>
        x.sales.kyc.flag({ contactId: flagged.id, expectedVersion: 1, note: 'Photo blurred' }),
    },
    {
      name: 'sales.kyc.fileLink',
      needs: [view, ['compliance', 'edit']],
      call: (x) => x.sales.kyc.fileLink({ contactId: viewed.id, fileId: viewed.scanId }),
    },
  ]
  return { client, cases }
}

describe('permissions matrix: buyers and KYC', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, actor } = await projectsActor(tx, role)
      const { client, cases } = await buyersMatrix(tx, org, actor)
      for (const c of cases) {
        const allows = c.needs.every(([module, action]) => defaultRoleAllows(role, module, action))
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Funmi (an admin limited to Parkview) do everything: buyers are organization-wide', () =>
    withRollback(async (tx) => {
      const { org, actor } = await projectsActor(tx, 'funmi')
      const { client, cases } = await buyersMatrix(tx, org, actor)
      for (const c of cases) {
        expect({ procedure: c.name, result: await reasonOf(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: 'allowed',
        })
      }
    }))

  it('lets Halima (limited to her projects) read buyers and KYC, and change nothing', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const project = await createProject(tx, org, { entityId: victoria.id })
      const halima = await createMember(tx, org, {
        role: 'project_manager',
        name: 'Halima Yusuf',
        projectIds: [project.id],
      })
      const { client, cases } = await buyersMatrix(tx, org, halima.user)
      for (const c of cases) {
        const allows = c.needs.every(([module, action]) =>
          defaultRoleAllows('project_manager', module, action),
        )
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }))
})

/**
 * Payment plans (payments slice 1, plan §6): Sales view reads the templates, the offered ones on
 * a project and the schedule preview; Settings edit with every company changes them. A fresh
 * template for each changing call, so one never spoils the next.
 */
async function plansMatrix(tx: DbOrTx, org: TestOrg, actor: TestUser, entityId: string) {
  const { client } = clientAs(tx, actor)
  const project = await createProject(tx, org, { entityId, name: 'Plans Gardens' })
  await createPlanTemplate(tx, org, { name: '12 months', isDefault: true })
  const make = (name: string, retired = false) => createPlanTemplate(tx, org, { name, retired })
  const [edited, retired, restored, removed, defaulted] = [
    await make('Edited'),
    await make('Retired'),
    await make('Restored', true),
    await make('Removed'),
    await make('Defaulted'),
  ]
  const preview = {
    contractPrice: '85000000',
    currency: 'NGN' as const,
    depositMinPercent: '30',
    maxMonths: 24,
    deposit: { by: 'percent' as const, percent: '30' },
    months: 24,
    depositDueOn: '2026-12-14',
  }
  type PlanCase = Case & { module: 'sales' | 'settings'; action: PermissionAction }
  const write = (name: string, call: Case['call']): PlanCase => ({
    name,
    module: 'settings',
    action: 'edit',
    allEntities: true,
    call,
  })
  const cases: PlanCase[] = [
    {
      name: 'planTemplates.list',
      module: 'sales',
      action: 'view',
      call: (x) => x.sales.planTemplates.list({}),
    },
    {
      name: 'planTemplates.forProject',
      module: 'sales',
      action: 'view',
      call: (x) => x.sales.planTemplates.forProject({ projectId: project.id }),
    },
    {
      name: 'schedules.preview',
      module: 'sales',
      action: 'view',
      call: (x) => x.sales.schedules.preview(preview),
    },
    write('planTemplates.create', (x) =>
      x.sales.planTemplates.create({ name: '36 months', depositMinPercent: '25', maxMonths: 36 }),
    ),
    write('planTemplates.update', (x) =>
      x.sales.planTemplates.update({
        id: edited.id,
        expectedVersion: 1,
        name: 'Edited',
        depositMinPercent: '35',
        maxMonths: 24,
      }),
    ),
    write('planTemplates.retire', (x) => x.sales.planTemplates.retire({ id: retired.id })),
    write('planTemplates.restore', (x) => x.sales.planTemplates.restore({ id: restored.id })),
    write('planTemplates.remove', (x) => x.sales.planTemplates.remove({ id: removed.id })),
    write('planTemplates.setDefault', (x) =>
      x.sales.planTemplates.setDefault({ id: defaulted.id }),
    ),
  ]
  return { client, cases, project }
}

describe('permissions matrix: payment plans', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, parkview, actor } = await projectsActor(tx, role)
      const { client, cases } = await plansMatrix(tx, org, actor, parkview.id)
      for (const c of cases) {
        const allows = defaultRoleAllows(role, c.module, c.action)
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Funmi (an admin limited to Parkview) read plans there but not change them', () =>
    withRollback(async (tx) => {
      const { org, parkview, victoria, actor } = await projectsActor(tx, 'funmi')
      const { client, cases } = await plansMatrix(tx, org, actor, parkview.id)
      for (const c of cases) {
        expect({ procedure: c.name, result: await reasonOf(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: c.allEntities ? 'all_entities_required' : 'allowed',
        })
      }
      const theirs = await createProject(tx, org, { entityId: victoria.id })
      await expect(
        client.sales.planTemplates.forProject({ projectId: theirs.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('lets Halima (limited to her projects) read the plans offered there only', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const halima = await createMember(tx, org, { role: 'project_manager', name: 'Halima Yusuf' })
      const { client, cases, project } = await plansMatrix(tx, org, halima.user, victoria.id)
      await limitTo(tx, org, halima.member.id, [project.id])
      for (const c of cases) {
        const allows = defaultRoleAllows('project_manager', c.module, c.action)
        const expected = !allows
          ? 'permission'
          : c.allEntities
            ? 'all_entities_required'
            : 'allowed'
        expect({ procedure: c.name, result: await reasonOf(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: expected,
        })
      }
      const elsewhere = await createProject(tx, org, { entityId: victoria.id, name: 'Elsewhere' })
      await expect(
        client.sales.planTemplates.forProject({ projectId: elsewhere.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

/**
 * Branding (Sales slice 3, plan §6): Settings view reads, Settings edit saves; the organization's
 * brand needs every company, a company's own needs that company.
 */
type BrandingClient = ReturnType<typeof clientAs>['client']

describe('permissions matrix: branding', MATRIX, () => {
  const draft = {
    logoFileId: null,
    primary: '#14532D',
    accent: null,
    phone: null,
    email: null,
    address: null,
    website: null,
    tagline: null,
    whatsapp: null,
    instagram: null,
    facebook: null,
    xHandle: null,
    tiktok: null,
  }
  const cases = (entityId: string) =>
    [
      { name: 'branding.get', action: 'view', call: (x: BrandingClient) => x.branding.get({}) },
      {
        name: 'branding.save',
        action: 'edit',
        allEntities: true,
        call: (x: BrandingClient) => x.branding.save({ expectedVersion: 0, ...draft }),
      },
      {
        name: 'branding.saveCompany',
        action: 'edit',
        call: (x: BrandingClient) => x.branding.saveCompany({ entityId, mode: 'same' }),
      },
      {
        name: 'branding.preview',
        action: 'edit',
        call: (x: BrandingClient) => x.branding.preview(draft),
      },
    ] as const

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { victoria, actor } = await projectsActor(tx, role)
      const { client } = clientAs(tx, actor)
      for (const c of cases(victoria.id)) {
        const allows = defaultRoleAllows(role, 'settings', c.action)
        expect({ procedure: c.name, result: await outcome(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets Funmi brand Parkview but not the organization, and not see Victoria Gardens', () =>
    withRollback(async (tx) => {
      const { parkview, victoria, actor } = await projectsActor(tx, 'funmi')
      const { client } = clientAs(tx, actor)
      for (const c of cases(parkview.id)) {
        expect({ procedure: c.name, result: await reasonOf(() => c.call(client)) }).toEqual({
          procedure: c.name,
          result: 'allEntities' in c ? 'all_entities_required' : 'allowed',
        })
      }
      await expect(
        client.branding.saveCompany({ entityId: victoria.id, mode: 'same' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('permissions matrix: receipts, bank accounts and held cash', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const paid = await w.record(w.tunde.user, sub, '1000000.00')
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = w.client(actor)
      const cases: [string, PermissionModule, PermissionAction, () => Promise<unknown>][] = [
        ['accounts.list', 'finance', 'view', () => client.finance.collectionAccounts.list({})],
        [
          'accounts.create',
          'finance',
          'edit',
          () =>
            client.finance.collectionAccounts.create({
              entityId: w.victoria.id,
              bankCode: '058',
              bankName: 'Guaranty Trust Bank',
              accountName: 'Collections',
              accountNumber: '3333333333',
              currency: 'NGN',
              // Hidden: showing it waits for the Owner (B7), which isn't what this checks.
              showOnLetters: false,
            }),
        ],
        ['receipts.list', 'finance', 'view', () => client.finance.receipts.list({})],
        [
          'receipts.get',
          'finance',
          'view',
          () => client.finance.receipts.get({ id: paid.receipt.id }),
        ],
        [
          'receipts.pdfLink',
          'finance',
          'view',
          () => client.finance.receipts.pdfLink({ id: paid.receipt.id }),
        ],
        [
          'receipts.draft',
          'finance',
          'create',
          () => client.finance.receipts.draft({ subscriptionId: sub }),
        ],
        [
          'receipts.record',
          'finance',
          'create',
          async () =>
            client.finance.receipts.record(
              await w.input(sub, '1000.00', { reference: `matrix-${role}`, email: false }),
            ),
        ],
        [
          'receipts.reverse',
          'finance',
          'edit',
          () =>
            client.finance.receipts.reverse({
              id: paid.receipt.id,
              reason: 'wrong_amount',
              note: 'Typed the wrong amount',
            }),
        ],
        ['heldCash.list', 'compliance', 'edit', () => client.finance.heldCash.list({})],
        [
          'sales receipts',
          'sales',
          'view',
          () => client.sales.subscriptions.receipts({ subscriptionId: sub }),
        ],
      ]
      for (const [name, module, action, call] of cases) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: defaultRoleAllows(role, module, action) ? 'allowed' : 'denied',
        })
      }
      // The statement of account (Sales slice 7 plan §6): download with Sales view or Finance
      // view; email the buyer with Sales create or Finance edit (as emailing a letter).
      const either = (
        a: [PermissionModule, PermissionAction],
        b: [PermissionModule, PermissionAction],
      ) => defaultRoleAllows(role, ...a) || defaultRoleAllows(role, ...b)
      const statements: [string, boolean, () => Promise<unknown>][] = [
        [
          'statements.pdf',
          either(['sales', 'view'], ['finance', 'view']),
          () => client.finance.statements.pdf({ subscriptionId: sub }),
        ],
        [
          'statements.email',
          either(['sales', 'create'], ['finance', 'edit']),
          () => client.finance.statements.email({ subscriptionId: sub }),
        ],
      ]
      for (const [name, allowed, call] of statements) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'denied',
        })
      }
    }),
  )
})

/**
 * The application form (Sales slice 4, plan §6): Sales create sends and prints, Sales view reads
 * (the saved form's preview and PDF too), Sales edit declines; changing the form's options, or
 * previewing a draft of them, needs Sales view and Documents edit with the whole company.
 */
describe('permissions matrix: application forms', MATRIX, () => {
  type AppCase = {
    name: string
    module: 'sales' | 'documents'
    action: PermissionAction
    /** A second permission the procedure needs as well. */
    also?: ['sales', PermissionAction]
  }
  const draft = {
    questions: {
      nextOfKin: true,
      employer: false,
      preferredContact: false,
      heardFrom: false,
      jointApplicant: false,
    },
    intro: null,
    declaration: 'I confirm the details in this application are true.',
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = clientAs(tx, actor)
      const sent = await w.send()
      const toResend = await w.send()
      const waiting = await w.send({ name: 'Emeka Obi' })
      await submitForTest(tx, {
        id: waiting.application.id,
        organizationId: w.org.id,
        projectId: w.vg.id,
      })
      const cases: (AppCase & { call: () => Promise<unknown> })[] = [
        {
          name: 'applications.send',
          module: 'sales',
          action: 'create',
          call: () => client.sales.applications.send({ projectId: w.vg.id }),
        },
        {
          name: 'applications.resend',
          module: 'sales',
          action: 'create',
          call: () => client.sales.applications.resend({ id: toResend.application.id }),
        },
        {
          name: 'applications.withdraw',
          module: 'sales',
          action: 'create',
          call: () => client.sales.applications.withdraw({ id: sent.application.id }),
        },
        {
          name: 'applications.blankPdf',
          module: 'sales',
          action: 'create',
          call: () => client.sales.applications.blankPdf({ projectId: w.vg.id }),
        },
        {
          name: 'applications.list',
          module: 'sales',
          action: 'view',
          call: () => client.sales.applications.list({}),
        },
        {
          name: 'applications.toReviewCount',
          module: 'sales',
          action: 'view',
          call: () => client.sales.applications.toReviewCount({ projectId: w.vg.id }),
        },
        {
          name: 'applications.get',
          module: 'sales',
          action: 'view',
          call: () => client.sales.applications.get({ id: waiting.application.id }),
        },
        {
          name: 'applications.decline',
          module: 'sales',
          action: 'edit',
          call: () =>
            client.sales.applications.decline({
              id: waiting.application.id,
              expectedVersion: 2,
              reason: 'incomplete',
            }),
        },
        {
          name: 'applicationForm.get',
          module: 'sales',
          action: 'view',
          call: () => client.sales.applicationForm.get({ entityId: w.victoria.id }),
        },
        {
          name: 'applicationForm.save',
          module: 'documents',
          action: 'edit',
          also: ['sales', 'view'],
          call: () =>
            client.sales.applicationForm.save({
              entityId: w.victoria.id,
              expectedVersion: 0,
              ...draft,
            }),
        },
        // The saved form is a read; a draft needs Documents edit as well.
        {
          name: 'applicationForm.preview (saved)',
          module: 'sales',
          action: 'view',
          call: () => client.sales.applicationForm.preview({ entityId: w.victoria.id }),
        },
        {
          name: 'applicationForm.preview (draft)',
          module: 'documents',
          action: 'edit',
          also: ['sales', 'view'],
          call: () => client.sales.applicationForm.preview({ entityId: w.victoria.id, draft }),
        },
        {
          name: 'applicationForm.pdf (saved)',
          module: 'sales',
          action: 'view',
          call: () => client.sales.applicationForm.pdf({ entityId: w.victoria.id }),
        },
        {
          name: 'applicationForm.pdf (draft)',
          module: 'documents',
          action: 'edit',
          also: ['sales', 'view'],
          call: () => client.sales.applicationForm.pdf({ entityId: w.victoria.id, draft }),
        },
      ]
      for (const c of cases) {
        const allows =
          defaultRoleAllows(role, c.module, c.action) &&
          (!c.also || defaultRoleAllows(role, c.also[0], c.also[1]))
        expect({ procedure: c.name, result: await outcome(c.call) }).toEqual({
          procedure: c.name,
          result: allows ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('keeps Funmi (Parkview only) and Halima (her project only) to their scope', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const sent = await w.send()
      const funmi = clientAs(tx, w.funmi.user).client
      await expect(funmi.sales.applications.get({ id: sent.application.id })).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      )
      expect((await funmi.sales.applications.list({})).total).toBe(0)
      await expect(
        funmi.sales.applicationForm.get({ entityId: w.victoria.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await funmi.sales.applicationForm.get({ entityId: w.parkview.id })).can.edit).toBe(
        true,
      )
      const halima = clientAs(tx, w.halima.user).client
      expect((await halima.sales.applications.get({ id: sent.application.id })).id).toBe(
        sent.application.id,
      )
      expect((await halima.sales.applicationForm.get({ entityId: w.victoria.id })).can.edit).toBe(
        false,
      )
      // She reads the saved form's preview, but can't render a draft of it.
      expect(
        (await halima.sales.applicationForm.preview({ entityId: w.victoria.id })).html,
      ).toContain('<html')
      await expect(
        halima.sales.applicationForm.preview({
          entityId: w.victoria.id,
          draft: {
            questions: {
              nextOfKin: true,
              employer: false,
              preferredContact: false,
              heardFrom: false,
              jointApplicant: false,
            },
            intro: null,
            declaration: 'I confirm the details in this application are true.',
          },
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        funmi.sales.applicationForm.preview({ entityId: w.victoria.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await funmi.sales.applications.toReviewCount({ projectId: w.vg.id })).toEqual({
        count: 0,
      })
    }))
})

/**
 * Review and Accept (Sales slice 4 PR 3, plan §6): scans need Sales view and Compliance edit;
 * Accept needs Sales create and Compliance edit (the second is the service's, FORBIDDEN
 * `compliance_needed`); the buyer page's card needs Sales view.
 */
describe('permissions matrix: reviewing applications', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      expect((await w.post()).status).toBe(303)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = clientAs(tx, actor, { storage: w.storage })
      const buyer = await createBuyer(tx, w.org, { name: 'Chidi Eze', phone: '+2348030000001' })
      const [row] = await tx
        .select({ version: salesApplications.version })
        .from(salesApplications)
        .where(eq(salesApplications.id, w.sent.application.id))
      const id = w.sent.application.id
      const both = (
        a: [PermissionModule, PermissionAction],
        b: [PermissionModule, PermissionAction],
      ) => defaultRoleAllows(role, a[0], a[1]) && defaultRoleAllows(role, b[0], b[1])
      const cases: { name: string; allows: boolean; call: () => Promise<unknown> }[] = [
        {
          name: 'applications.scanLink',
          allows: both(['sales', 'view'], ['compliance', 'edit']),
          call: () => client.sales.applications.scanLink({ id, kind: 'id_scan' }),
        },
        {
          name: 'applications.forBuyer',
          allows: defaultRoleAllows(role, 'sales', 'view'),
          call: () => client.sales.applications.forBuyer({ contactId: buyer.id }),
        },
        // Last: it decides the application.
        {
          name: 'applications.accept',
          allows: both(['sales', 'create'], ['compliance', 'edit']),
          call: () =>
            client.sales.applications.accept({
              id,
              expectedVersion: row?.version ?? 0,
              as: { mode: 'new' },
            }),
        },
      ]
      for (const c of cases) {
        const reason = await reasonOf(c.call)
        expect({ procedure: c.name, result: reason }).toEqual({
          procedure: c.name,
          result: c.allows ? 'allowed' : expect.stringMatching(/^(permission|compliance_needed)$/),
        })
      }
    }),
  )
})

/**
 * Importing existing sales (Sales slice 5; owner decision 14 Dec 2026): every step of an import
 * and its Undo need an Owner or Admin role on top of Sales create (Undo: Sales edit), checked in
 * middleware; the history is open to Sales view. Only the gate is checked here: past it, a call
 * may still be refused for its own reasons (a job that isn't the caller's, rows not arrived).
 */
async function gateOf(call: () => Promise<unknown>): Promise<string> {
  try {
    await call()
    return 'allowed'
  } catch (error) {
    const e = error as { code?: string; data?: { reason?: string } }
    if (e.code === 'FORBIDDEN') return e.data?.reason ?? 'forbidden'
    return 'allowed'
  }
}

describe('permissions matrix: importing existing sales', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { org, parkview, actor } = await projectsActor(tx, role)
      const project = await createProject(tx, org, { entityId: parkview.id })
      const job = await createSalesRegisterJob(tx, org, project, { by: actor })
      const r = clientAs(tx, actor).client.sales.registerImport
      const jobId = job.id
      const cases: {
        name: string
        action: 'view' | 'create' | 'edit'
        call: () => Promise<unknown>
      }[] = [
        {
          name: 'list',
          action: 'view',
          call: () => r.list({ projectId: project.id, page: 1, pageSize: 10 }),
        },
        {
          name: 'start',
          action: 'create',
          call: () =>
            r.start({
              projectId: project.id,
              fileName: 'register.xlsx',
              fileBytes: 1,
              fileSha256: 'a'.repeat(64),
              headerRow: 1,
              mapping: { unitNumber: 'A', unitType: 'B' },
              rowCount: 1,
            }),
        },
        {
          name: 'addRows',
          action: 'create',
          call: () => r.addRows({ jobId, rows: [{ rowNumber: 2, cells: {} }] }),
        },
        { name: 'check', action: 'create', call: () => r.check({ jobId }) },
        { name: 'rows', action: 'create', call: () => r.rows({ jobId, page: 1, pageSize: 10 }) },
        {
          name: 'fixRow',
          action: 'create',
          call: () => r.fixRow({ jobId, rowNumber: 2, version: 1, fix: { kind: 'skip' } }),
        },
        {
          name: 'fixGroup',
          action: 'create',
          call: () => r.fixGroup({ jobId, kind: 'block', key: 'Block Z', fix: { areaId: null } }),
        },
        { name: 'commit', action: 'create', call: () => r.commit({ jobId }) },
        { name: 'undo', action: 'edit', call: () => r.undo({ jobId }) },
        { name: 'discard', action: 'create', call: () => r.discard({ jobId }) },
      ]
      const ownerOrAdmin = role === 'owner' || role === 'admin'
      for (const c of cases) {
        const expected = !defaultRoleAllows(role, 'sales', c.action)
          ? 'permission'
          : c.action === 'view' || ownerOrAdmin
            ? 'allowed'
            : 'owner_or_admin_only'
        expect({ procedure: c.name, result: await gateOf(c.call) }).toEqual({
          procedure: c.name,
          result: expected,
        })
      }
    }),
  )
})

/**
 * Allocation (Sales slice 6, plan §5): issuing and reissuing the allocation letter need Sales
 * edit; reading its link needs Sales view, emailing it Sales create, as the letter of offer.
 */
describe('permissions matrix: allocation', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = clientAs(tx, actor)
      const subs = client.sales.subscriptions
      const allocated = await outcome(async () =>
        subs.allocate({ id: w.sub, expectedVersion: await w.version(), emailLetter: false }),
      )
      expect({ procedure: 'allocate', result: allocated }).toEqual({
        procedure: 'allocate',
        result: defaultRoleAllows(role, 'sales', 'edit') ? 'allowed' : 'denied',
      })
      if (allocated === 'denied') await w.allocate({ user: w.org.owner, emailLetter: false })
      const cases: [string, PermissionAction, () => Promise<unknown>][] = [
        ['letterLink', 'view', () => subs.letterLink({ id: w.sub, kind: 'allocation_letter' })],
        ['emailLetter', 'create', () => subs.emailLetter({ id: w.sub, kind: 'allocation_letter' })],
        [
          'reissueAllocation',
          'edit',
          async () =>
            subs.reissueAllocation({
              id: w.sub,
              expectedVersion: await w.version(),
              reason: 'Address corrected',
              emailLetter: false,
            }),
        ],
      ]
      for (const [name, action, call] of cases) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: defaultRoleAllows(role, 'sales', action) ? 'allowed' : 'denied',
        })
      }
    }),
  )
})

/**
 * Signed contracts (Sales slice 6, question 8): uploading needs Sales edit; listing and opening
 * need Sales view (FORBIDDEN without it) and Compliance view (NOT_FOUND without it, so Facility
 * reaches neither); removing needs Sales delete (Owner, Admin).
 */
describe('permissions matrix: signed contracts', MATRIX, () => {
  it("lets only Owner and Admin remove a signed contract (the owner's question 8)", () => {
    expect(SYSTEM_ROLE_KEYS.filter((r) => defaultRoleAllows(r, 'sales', 'delete'))).toEqual([
      'owner',
      'admin',
    ])
  })

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { contractsWorld } = await import('@/modules/sales/contracts/contracts.test-world')
      const w = await contractsWorld(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const contracts = w.client(actor).client.sales.contracts
      const fileId = await w.upload(actor)
      expect({
        procedure: 'add',
        result: await outcome(() => contracts.add({ subscriptionId: w.sub, fileId })),
      }).toEqual({
        procedure: 'add',
        result: defaultRoleAllows(role, 'sales', 'edit') ? 'allowed' : 'denied',
      })
      const v = await w.add({ user: w.org.owner })
      const sees = defaultRoleAllows(role, 'sales', 'view')
      const reads = !sees
        ? 'denied'
        : defaultRoleAllows(role, 'compliance', 'view')
          ? 'allowed'
          : 'hidden'
      const cases: [string, string, () => Promise<unknown>][] = [
        ['list', reads, () => contracts.list({ subscriptionId: w.sub })],
        ['link', reads, () => contracts.link({ id: v.id })],
        [
          'remove',
          defaultRoleAllows(role, 'sales', 'delete') ? 'allowed' : 'denied',
          () => contracts.remove({ id: v.id, reason: 'Wrong buyer' }),
        ],
      ]
      for (const [name, expected, call] of cases) {
        expect({ procedure: name, result: await visibility(call) }).toEqual({
          procedure: name,
          result: expected,
        })
      }
    }),
  )
})

/** outcome(), with NOT_FOUND read as 'hidden' (a second permission checked in the service). */
async function visibility(call: () => Promise<unknown>): Promise<'allowed' | 'denied' | 'hidden'> {
  try {
    return await outcome(call)
  } catch (error) {
    if ((error as { code?: string }).code === 'NOT_FOUND') return 'hidden'
    throw error
  }
}

/**
 * Overdue buyers and calls (Sales slice 7 plan §6): the list and a sale's calls with Sales view;
 * logging a call with Sales create (Facility sees the list but can't log; Viewer reads only).
 */
describe('permissions matrix: overdue buyers and calls', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { overdueWorld } = await import('@/modules/sales/overdue/overdue.test-world')
      const w = await overdueWorld(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = w.client(actor)
      const sub = w.sales.adaVg
      const cases: [string, PermissionAction, () => Promise<unknown>][] = [
        ['overdue.list', 'view', () => client.sales.overdue.list({})],
        ['calls.history', 'view', () => client.sales.calls.history({ subscriptionId: sub })],
        [
          'calls.log',
          'create',
          () => client.sales.calls.log({ subscriptionId: sub, outcome: 'reached' }),
        ],
      ]
      for (const [name, action, call] of cases) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: defaultRoleAllows(role, 'sales', action) ? 'allowed' : 'denied',
        })
      }
      // Removing a note (NDPA): Sales edit or Compliance edit.
      const logged = await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: sub,
        outcome: 'reached',
        note: 'Asked to call back after the holidays',
      })
      const removes =
        defaultRoleAllows(role, 'sales', 'edit') || defaultRoleAllows(role, 'compliance', 'edit')
      expect({
        procedure: 'calls.removeNote',
        result: await outcome(() => client.sales.calls.removeNote({ callId: logged.id })),
      }).toEqual({ procedure: 'calls.removeNote', result: removes ? 'allowed' : 'denied' })
    }),
  )
})

/**
 * Reminders (Sales slice 7 plan §6): Send reminder with Sales edit; the switch read with Finance
 * view and changed with Finance edit (every company: built-in roles have no limits here).
 */
describe('permissions matrix: reminders', MATRIX, () => {
  // Send reminder refuses from 20:00 to 08:00 Lagos: the app's clock is a Lagos morning here.
  inLagosAt()
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { randomUUID } = await import('node:crypto')
      const w = await remindersWorld(tx)
      const sub = (await w.activeSale('A-02', { dueOn: w.day(-10) })).id
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = w.client(actor)
      const cases: [string, PermissionModule, PermissionAction, () => Promise<unknown>][] = [
        [
          'reminders.preview',
          'sales',
          'edit',
          () => client.sales.reminders.preview({ subscriptionIds: [sub] }),
        ],
        [
          'reminders.send',
          'sales',
          'edit',
          () => client.sales.reminders.send({ subscriptionIds: [sub], requestKey: randomUUID() }),
        ],
        ['settings.get', 'finance', 'view', () => client.finance.settings.get({})],
        [
          'settings.setReminders',
          'finance',
          'edit',
          () => client.finance.settings.setReminders({ on: true }),
        ],
      ]
      for (const [name, module, action, call] of cases) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: defaultRoleAllows(role, module, action) ? 'allowed' : 'denied',
        })
      }
    }),
  )
})

/**
 * Refunds and Finance home (Sales slice 7 plan §6): a refund is read with Sales view or Finance
 * view; a refund payment recorded with Finance create; Finance home read with Finance view.
 */
describe('permissions matrix: refunds and Finance home', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { refundsWorld } = await import('@/modules/payments/refunds/refunds.test-world')
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = w.client(actor)
      const either =
        defaultRoleAllows(role, 'sales', 'view') || defaultRoleAllows(role, 'finance', 'view')
      const cases: [string, boolean, () => Promise<unknown>][] = [
        ['refunds.get', either, () => client.finance.refunds.get({ subscriptionId: sub })],
        [
          'refunds.recordPayment',
          defaultRoleAllows(role, 'finance', 'create'),
          () => client.finance.refunds.recordPayment(w.payInput(refundId, '1.00')),
        ],
        ['home', defaultRoleAllows(role, 'finance', 'view'), () => client.finance.home({})],
      ]
      for (const [name, allowed, call] of cases) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'denied',
        })
      }
    }),
  )
})

/**
 * Finance overview and Buyers who owe (Finance slice 1 plan §5): both read with Finance view; Send
 * reminder from Finance's page with Finance create (owner, Q1).
 */
describe('permissions matrix: Finance overview and Buyers who owe', MATRIX, () => {
  // Send reminder refuses from 20:00 to 08:00 Lagos: the app's clock is a Lagos morning here.
  inLagosAt()
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { randomUUID } = await import('node:crypto')
      const w = await remindersWorld(tx)
      const sub = (await w.activeSale('A-02', { dueOn: w.day(-10) })).id
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = w.client(actor)
      const cases: [string, PermissionAction, () => Promise<unknown>][] = [
        ['overview', 'view', () => client.finance.overview({})],
        ['owed.list', 'view', () => client.finance.owed.list({})],
        [
          'reminders.preview',
          'create',
          () => client.finance.reminders.preview({ subscriptionIds: [sub] }),
        ],
        [
          'reminders.send',
          'create',
          () => client.finance.reminders.send({ subscriptionIds: [sub], requestKey: randomUUID() }),
        ],
      ]
      for (const [name, action, call] of cases) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: defaultRoleAllows(role, 'finance', action) ? 'allowed' : 'denied',
        })
      }
    }),
  )
})

/**
 * Ending a sale (Sales slice 7 plan §8): the quote is read with Sales view; ending (at once, or
 * asking for approval) needs Sales edit.
 */
describe('permissions matrix: ending a sale', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { endingWorld } = await import('@/modules/sales/ending/ending.test-world')
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      const sent = await w.input(sub, 'cancelled')
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = w.client(actor)
      const cases: [string, 'sales', 'view' | 'edit', () => Promise<unknown>][] = [
        [
          'subscriptions.endQuote',
          'sales',
          'view',
          () => client.sales.subscriptions.endQuote({ subscriptionId: sub, kind: 'cancelled' }),
        ],
        ['subscriptions.end', 'sales', 'edit', () => client.sales.subscriptions.end(sent)],
      ]
      for (const [name, module, action, call] of cases) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: defaultRoleAllows(role, module, action) ? 'allowed' : 'denied',
        })
      }
    }),
  )
})

/**
 * Rescheduling a payment plan (Sales slice 8 plan §5, §8): the sheet and the request need Sales
 * edit (with Finance switched on); earlier schedules and a request's rows need Sales view or
 * Finance view; the sale's Activity needs Sales view.
 */
describe('permissions matrix: rescheduling a plan', MATRIX, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { salesRescheduleWorld } = await import(
        '@/modules/sales/reschedule/reschedule.test-world'
      )
      const { INSTALMENT } = await import('@/modules/payments/reschedule/reschedule.test-world')
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const next = addDays(lagosTodayIso(), 30)
      const waiting = await w.ask(sub, { months: 12, nextDueOn: next })
      // A second sale to ask about, so a role's own request isn't refused as already waiting.
      const { sub: other } = await w.partPaid('A-03', [INSTALMENT])
      const sent = await w.askInput(other, { months: 12, nextDueOn: next })
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const { client } = w.client(actor)
      const edit = defaultRoleAllows(role, 'sales', 'edit')
      const either =
        defaultRoleAllows(role, 'sales', 'view') || defaultRoleAllows(role, 'finance', 'view')
      const cases: [string, boolean, () => Promise<unknown>][] = [
        ['reschedules.start', edit, () => client.sales.reschedules.start({ subscriptionId: sub })],
        ['reschedules.request', edit, () => client.sales.reschedules.request(sent)],
        [
          'reschedules.history',
          either,
          () => client.sales.reschedules.history({ subscriptionId: sub }),
        ],
        [
          'reschedules.requestView',
          either,
          () => client.sales.reschedules.requestView({ requestId: waiting.requestId }),
        ],
        [
          'subscriptions.activity',
          defaultRoleAllows(role, 'sales', 'view'),
          () => client.sales.subscriptions.activity({ id: sub, page: 1, pageSize: 10 }),
        ],
      ]
      for (const [name, allowed, call] of cases) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'denied',
        })
      }
    }),
  )
})

/**
 * Accounting: the chart of accounts (Finance slice 2 plan §6, owner Q2). The list needs Accounting
 * view; every change needs Accounting edit. Adding, renaming, archiving and restoring also need
 * every company; switching on or off needs only that company. Members limited to projects get an
 * empty list and no writes; without `finance.ledger` the whole area is NOT_FOUND.
 */
describe('permissions matrix: the chart of accounts', MATRIX, () => {
  async function chartCases(tx: DbOrTx) {
    const { chartWorld } = await import('@/modules/ledger/chart.test-world')
    const w = await chartWorld(tx)
    const marketing = await w.accountId('6100')
    const prep = await w.accountId('1240')
    const fees = await w.accountId('6200')
    const rent = await w.accountId('6300')
    return { w, marketing, prep, fees, rent }
  }
  const calls = (
    c: ReturnType<typeof clientAs>['client'],
    ids: { marketing: string; prep: string; fees: string; rent: string; parkview: string },
  ): [string, 'view' | 'edit', () => Promise<unknown>][] => [
    ['chart.list', 'view', () => c.accounting.chart.list({})],
    [
      'chart.create',
      'edit',
      () =>
        c.accounting.chart.create({
          code: '6150',
          name: 'Site insurance',
          class: 'expense',
          subtype: 'operating_expense',
        }),
    ],
    [
      'chart.rename',
      'edit',
      () => c.accounting.chart.rename({ id: ids.marketing, name: 'Adverts', version: 1 }),
    ],
    ['chart.archive', 'edit', () => c.accounting.chart.archive({ id: ids.prep, version: 1 })],
    ['chart.restore', 'edit', () => c.accounting.chart.restore({ id: ids.fees, version: 1 })],
    [
      'chart.switch',
      'edit',
      () => c.accounting.chart.switch({ id: ids.rent, entityId: ids.parkview, on: false }),
    ],
  ]

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { w, ...ids } = await chartCases(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      for (const [name, action, call] of calls(clientAs(tx, actor).client, {
        ...ids,
        parkview: w.parkview.id,
      })) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: defaultRoleAllows(role, 'accounting', action) ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('lets a company-limited finance member list and switch, but not change the chart', () =>
    withRollback(async (tx) => {
      const { w, ...ids } = await chartCases(tx)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const results: Record<string, string> = {}
      for (const [name, , call] of calls(clientAs(tx, kemi.user).client, {
        ...ids,
        parkview: w.parkview.id,
      })) {
        results[name] = await reasonOf(call)
      }
      expect(results).toEqual({
        'chart.list': 'allowed',
        'chart.create': 'all_entities_required',
        'chart.rename': 'all_entities_required',
        'chart.archive': 'all_entities_required',
        'chart.restore': 'all_entities_required',
        'chart.switch': 'allowed',
      })
    }))

  it('gives a project-limited finance member an empty list and no writes', () =>
    withRollback(async (tx) => {
      const { w, ...ids } = await chartCases(tx)
      const halima = await createMember(tx, w.org, {
        role: 'finance',
        projectIds: [w.project.id],
      })
      const c = clientAs(tx, halima.user).client
      expect(await c.accounting.chart.list({})).toMatchObject({ items: [], total: 0 })
      for (const [name, , call] of calls(c, { ...ids, parkview: w.parkview.id }).slice(1)) {
        await expect(call(), name).rejects.toMatchObject({
          code: 'FORBIDDEN',
          message:
            "Accounting is kept per company, so it isn't available to people limited to projects.",
          data: { reason: 'company_level_required' },
        })
      }
    }))

  it('answers not found before any permission when Accounting is off', () =>
    withRollback(async (tx) => {
      const { w, ...ids } = await chartCases(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      for (const user of [w.org.owner, viewer.user]) {
        for (const [name, , call] of calls(clientAs(tx, user).client, {
          ...ids,
          parkview: w.parkview.id,
        })) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
    }))
})

/**
 * Accounting: books settings and opening balances (Finance slice 3 plan §8). Reading needs
 * Accounting view; every change, Send and Try again need Accounting edit at company level. The
 * list of companies' books is the one call open to members limited to projects (it comes back
 * empty). Approving is the approvals inbox's, not these procedures'.
 */
describe('permissions matrix: books settings and opening balances', MATRIX, () => {
  /** 'allowed' when the call got past the gate (a business refusal after it counts as passing). */
  async function gate(call: () => Promise<unknown>): Promise<string> {
    try {
      await call()
      return 'allowed'
    } catch (error) {
      const e = error as { code?: string; data?: { reason?: string } }
      if (e.code === 'FORBIDDEN' && e.data?.reason) return e.data.reason
      if (e.code === 'CONFLICT' || e.code === 'BAD_REQUEST') return 'allowed'
      throw error
    }
  }
  async function booksCases(tx: DbOrTx) {
    const { booksWorld, S } = await import('@/modules/ledger/openings/books-start.test-world')
    const w = await booksWorld(tx)
    await w.setStart(w.victoria.id, S)
    const round = await w.addLines(w.victoria.id, [
      { accountId: await w.wemaChild(), side: 'debit', amount: '1000.00' },
    ])
    const lineId = round.typed[0]?.id ?? ''
    return { w, lineId, prepaid: await w.code('1240') }
  }
  const calls = (
    c: ReturnType<typeof clientAs>['client'],
    ids: { entityId: string; lineId: string; prepaid: string },
  ): [string, 'view' | 'edit', () => Promise<unknown>][] => {
    const { entityId } = ids
    return [
      ['books.list', 'view', () => c.accounting.books.list({})],
      ['books.get', 'view', () => c.accounting.books.get({ entityId })],
      ['openings.get', 'view', () => c.accounting.openings.get({ entityId })],
      [
        'openings.workedOutLines',
        'view',
        () => c.accounting.openings.workedOutLines({ entityId, kind: 'buyer_money_held' }),
      ],
      [
        'books.update',
        'edit',
        () => c.accounting.books.update({ entityId, version: 99, vatOnCosts: 'claim_back' }),
      ],
      ['books.resumeCatchUp', 'edit', () => c.accounting.books.resumeCatchUp({ entityId })],
      [
        'openings.setLine',
        'edit',
        () =>
          c.accounting.openings.setLine({
            entityId,
            version: 99,
            line: { accountId: ids.prepaid, side: 'debit', amount: '1' },
          }),
      ],
      [
        'openings.removeLine',
        'edit',
        () => c.accounting.openings.removeLine({ entityId, version: 99, lineId: ids.lineId }),
      ],
      [
        'openings.importLines',
        'edit',
        () =>
          c.accounting.openings.importLines({
            entityId,
            version: 99,
            rows: [{ row: 2, code: '1240', debit: '1' }],
          }),
      ],
      [
        'openings.balanceWithEquity',
        'edit',
        () => c.accounting.openings.balanceWithEquity({ entityId, version: 99 }),
      ],
      ['openings.send', 'edit', () => c.accounting.openings.send({ entityId, version: 99 })],
      ['openings.adjust', 'edit', () => c.accounting.openings.adjust({ entityId })],
    ]
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { w, ...ids } = await booksCases(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      for (const [name, action, call] of calls(clientAs(tx, actor).client, {
        ...ids,
        entityId: w.victoria.id,
      })) {
        const allowed = defaultRoleAllows(role, 'accounting', action)
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'permission',
        })
      }
    }),
  )

  it('gives a project-limited finance member an empty list and nothing else', () =>
    withRollback(async (tx) => {
      const { w, ...ids } = await booksCases(tx)
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.pv.id] })
      const c = clientAs(tx, halima.user).client
      expect(await c.accounting.books.list({})).toMatchObject({ items: [], total: 0 })
      for (const [name, , call] of calls(c, { ...ids, entityId: w.victoria.id }).slice(1)) {
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: 'company_level_required',
        })
      }
    }))

  it('answers not found before any permission when Accounting is off', () =>
    withRollback(async (tx) => {
      const { w, ...ids } = await booksCases(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      for (const user of [w.org.owner, viewer.user]) {
        for (const [name, , call] of calls(clientAs(tx, user).client, {
          ...ids,
          entityId: w.victoria.id,
        })) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
    }))
})

/**
 * Accounting: manual journals (Finance slice 5 plan §6, §9). Drafts and Between companies need
 * Accounting view; saving, sending, discarding and reversing need Accounting create; all at
 * company level (a project-limited member gets FORBIDDEN `company_level_required`), and
 * `finance.ledger` off answers NOT_FOUND before any permission. Past the gate, a made-up id is
 * NOT_FOUND and a refused draft a CONFLICT or BAD_REQUEST: both count as passing it.
 */
describe('permissions matrix: manual journals', MATRIX, () => {
  async function gate(call: () => Promise<unknown>): Promise<string> {
    try {
      await call()
      return 'allowed'
    } catch (error) {
      const e = error as { code?: string; data?: { reason?: string } }
      if (e.code === 'FORBIDDEN' && e.data?.reason) return e.data.reason
      if (['CONFLICT', 'BAD_REQUEST', 'NOT_FOUND'].includes(e.code ?? '')) return 'allowed'
      throw error
    }
  }
  async function journalCases(tx: DbOrTx) {
    const { manualWorld, draftInput } = await import('@/modules/ledger/manual/manual.test-world')
    const w = await manualWorld(tx)
    return { w, input: draftInput(w) }
  }
  type Cases = Awaited<ReturnType<typeof journalCases>>
  const calls = (
    c: ReturnType<typeof clientAs>['client'],
    { w, input }: Cases,
  ): [string, 'view' | 'create', () => Promise<unknown>][] => {
    const entityId = w.victoria.id
    const missing = '019b5a00-0000-7000-8000-0000000000ff'
    const j = c.accounting.journals
    return [
      ['journals.drafts.list', 'view', () => j.drafts.list({ entityId })],
      ['journals.drafts.get', 'view', () => j.drafts.get({ id: missing })],
      [
        'betweenCompanies.get',
        'view',
        () => c.accounting.betweenCompanies.get({ asAt: '2026-12-15', entityId }),
      ],
      ['journals.drafts.save', 'create', () => j.drafts.save(input)],
      ['journals.drafts.send', 'create', () => j.drafts.send({ ...input, note: 'Paid ahead' })],
      ['journals.drafts.discard', 'create', () => j.drafts.discard({ id: missing, version: 1 })],
      [
        'journals.reverse',
        'create',
        () => j.reverse({ entryId: missing, on: '2026-12-15', reason: 'Posted twice' }),
      ],
    ]
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const cases = await journalCases(tx)
      const { w } = cases
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      for (const [name, action, call] of calls(clientAs(tx, actor).client, cases)) {
        const allowed = defaultRoleAllows(role, 'accounting', action)
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'permission',
        })
      }
    }),
  )

  it('refuses a project-limited finance member at company level', () =>
    withRollback(async (tx) => {
      const cases = await journalCases(tx)
      const { w } = cases
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      for (const [name, , call] of calls(clientAs(tx, halima.user).client, cases)) {
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: 'company_level_required',
        })
      }
    }))

  it('answers not found before any permission when Accounting is off', () =>
    withRollback(async (tx) => {
      const cases = await journalCases(tx)
      const { w } = cases
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      for (const user of [w.org.owner, viewer.user]) {
        for (const [name, , call] of calls(clientAs(tx, user).client, cases)) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
    }))
})

/**
 * Accounting: month locking (Finance slice 6 plan §6, §9). The page and the checklist need
 * Accounting view; lock, lock many and reopen need Accounting edit; all at company level (a
 * project-limited member gets FORBIDDEN `company_level_required`), and `finance.close` off answers
 * NOT_FOUND before any permission. Past the gate a refusal (CONFLICT, BAD_REQUEST) or PR 2's
 * not-yet-built procedures (NOT_FOUND) count as passing it.
 */
describe('permissions matrix: month locking', MATRIX, () => {
  async function gate(call: () => Promise<unknown>): Promise<string> {
    try {
      await call()
      return 'allowed'
    } catch (error) {
      const e = error as { code?: string; data?: { reason?: string } }
      if (e.code === 'FORBIDDEN' && e.data?.reason) return e.data.reason
      if (['CONFLICT', 'BAD_REQUEST', 'NOT_FOUND'].includes(e.code ?? '')) return 'allowed'
      throw error
    }
  }
  async function closeCases(tx: DbOrTx) {
    const { closeWorld } = await import('@/modules/ledger/close/close.test-world')
    return closeWorld(tx)
  }
  type Cases = Awaited<ReturnType<typeof closeCases>>
  const calls = (
    c: ReturnType<typeof clientAs>['client'],
    w: Cases,
  ): [string, 'view' | 'edit', () => Promise<unknown>][] => {
    const entityId = w.victoria.id
    const close = c.accounting.close
    // November 2027 hasn't ended: a lock past the gate is refused, never written.
    const through = '2027-11-30'
    return [
      ['close.overview', 'view', () => close.overview({})],
      ['close.company', 'view', () => close.company({ entityId })],
      ['close.checklist', 'view', () => close.checklist({ entityId, through })],
      [
        'close.lock',
        'edit',
        () => close.lock({ entityId, through, seenLockedThrough: null, seenOpen: 0 }),
      ],
      [
        'close.lockMany',
        'edit',
        () =>
          close.lockMany({
            through,
            companies: [{ entityId, seenLockedThrough: null, seenOpen: 0 }],
          }),
      ],
      [
        'close.reopen',
        'edit',
        () =>
          close.reopen({
            entityId,
            from: '2026-12-01',
            seenLockedThrough: '2026-12-31',
            reason: 'Missed bank charges',
          }),
      ],
    ]
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const w = await closeCases(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      for (const [name, action, call] of calls(clientAs(tx, actor).client, w)) {
        const allowed = defaultRoleAllows(role, 'accounting', action)
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'permission',
        })
      }
    }),
  )

  it('refuses a project-limited finance member at company level', () =>
    withRollback(async (tx) => {
      const w = await closeCases(tx)
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      for (const [name, , call] of calls(clientAs(tx, halima.user).client, w)) {
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: 'company_level_required',
        })
      }
    }))

  it('answers not found before any permission when month locking is off', () =>
    withRollback(async (tx) => {
      const w = await closeCases(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.close', enabled: false })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      for (const user of [w.org.owner, viewer.user]) {
        for (const [name, , call] of calls(clientAs(tx, user).client, w)) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
    }))
})

/**
 * Accounting: FX rates and revaluation (Finance slice 7 plan §6, §9). Rates and revaluation read
 * with Accounting view; adding a rate (and posting a revaluation) needs Accounting create;
 * correcting, removing and withdrawing a rate need Accounting edit with every company (owner Q7:
 * rates are the whole organization's), so a member limited to companies gets FORBIDDEN
 * `all_entities_required`. All at company level; `finance.ledger` off answers NOT_FOUND before
 * any permission. Past the gate a refusal (a revaluation with no foreign balances, an unknown
 * run) counts as passing it.
 */
describe('permissions matrix: FX rates and revaluation', MATRIX, () => {
  async function gate(call: () => Promise<unknown>): Promise<string> {
    try {
      await call()
      return 'allowed'
    } catch (error) {
      const e = error as { code?: string; data?: { reason?: string } }
      if (e.code === 'FORBIDDEN' && e.data?.reason) return e.data.reason
      if (['CONFLICT', 'BAD_REQUEST', 'NOT_FOUND'].includes(e.code ?? '')) return 'allowed'
      throw error
    }
  }
  const world = async (tx: DbOrTx) => {
    const { ledgerWorld } = await import('@/modules/ledger/ledger.test-world')
    const { addRateRow } = await import('@/modules/ledger/fx/fx.test-world')
    const w = await ledgerWorld(tx)
    const rateId = await addRateRow(tx, w.org, { date: '2026-12-01', rate: '1960' })
    return { w, rateId }
  }
  type Action = 'view' | 'create' | 'edit'
  const calls = (
    c: ReturnType<typeof clientAs>['client'],
    ids: { entityId: string; rateId: string },
  ): [string, Action, () => Promise<unknown>][] => {
    const rates = c.accounting.fx.rates
    const reval = c.accounting.fx.revaluation
    const on = { entityId: ids.entityId, on: '2026-12-31' }
    const id = ids.rateId
    return [
      ['rates.list', 'view', () => rates.list({ page: 1, pageSize: 25 })],
      ['rates.latest', 'view', () => rates.latest({})],
      [
        'rates.add',
        'create',
        // Dated before the seeded rate's day: a jump refusal past the gate, never written.
        () => rates.add({ currency: 'GBP', date: '2026-11-30', rate: '5000', source: 'bank' }),
      ],
      ['rates.correct', 'edit', () => rates.correct({ id, version: 9, rate: '1961' })],
      ['rates.remove', 'edit', () => rates.remove({ id, version: 9 })],
      ['rates.withdraw', 'edit', () => rates.withdraw({ id, version: 9, reason: 'Wrong day' })],
      ['revaluation.company', 'view', () => reval.company({ entityId: ids.entityId })],
      ['revaluation.preview', 'view', () => reval.preview(on)],
      ['revaluation.post', 'create', () => reval.post({ ...on, digest: '1:abc' })],
      ['revaluation.run', 'view', () => reval.run({ id })],
    ]
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { w, rateId } = await world(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const ids = { entityId: w.victoria.id, rateId }
      for (const [name, action, call] of calls(clientAs(tx, actor).client, ids)) {
        const allowed = defaultRoleAllows(role, 'accounting', action)
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'permission',
        })
      }
    }),
  )

  it('refuses a project-limited finance member at company level', () =>
    withRollback(async (tx) => {
      const { w, rateId } = await world(tx)
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      const ids = { entityId: w.victoria.id, rateId }
      for (const [name, , call] of calls(clientAs(tx, halima.user).client, ids)) {
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: 'company_level_required',
        })
      }
    }))

  it('lets a member limited to companies read and add rates, never change one', () =>
    withRollback(async (tx) => {
      const { w, rateId } = await world(tx)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const ids = { entityId: w.victoria.id, rateId }
      for (const [name, action, call] of calls(clientAs(tx, kemi.user).client, ids)) {
        const changesRate = action === 'edit'
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: changesRate ? 'all_entities_required' : 'allowed',
        })
      }
    }))

  it('answers not found before any permission when Accounting is off', () =>
    withRollback(async (tx) => {
      const { w, rateId } = await world(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const ids = { entityId: w.victoria.id, rateId }
      for (const user of [w.org.owner, viewer.user]) {
        for (const [name, , call] of calls(clientAs(tx, user).client, ids)) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
    }))
})

/**
 * Vendor bills and vendor tax details (Finance slice 8 plan §6). Reads, and the invoice download
 * link, need Finance view; create, update and send need Finance create; void and the vendor tax
 * update need Finance edit. The probes name an unknown bill, so past the gate they answer
 * NOT_FOUND and write nothing. `finance.vendor_bills` off answers NOT_FOUND before any permission.
 * Past the gate a refusal counts as passing it.
 */
describe('permissions matrix: vendor bills', MATRIX, () => {
  async function gate(call: () => Promise<unknown>): Promise<string> {
    try {
      await call()
      return 'allowed'
    } catch (error) {
      const e = error as { code?: string; data?: { reason?: string } }
      if (e.code === 'FORBIDDEN' && e.data?.reason) return e.data.reason
      if (['CONFLICT', 'BAD_REQUEST', 'NOT_FOUND'].includes(e.code ?? '')) return 'allowed'
      throw error
    }
  }
  type Action = 'view' | 'create' | 'edit'
  const calls = (
    c: ReturnType<typeof clientAs>['client'],
    w: { entityId: string; vendorId: string; poId: string },
  ): [string, Action, () => Promise<unknown>][] => {
    const bills = c.finance.bills
    const tax = c.finance.vendorTax
    // An unknown bill: refused past the gate (NOT_FOUND), never written.
    const id = '01936f1e-8b2a-7c3d-9e4f-000000000001'
    const head = {
      vendorId: w.vendorId,
      purchaseOrderId: null,
      invoiceNumber: 'M-1',
      invoiceDate: '2026-12-10',
      billDate: '2026-12-10',
      dueDate: '2027-01-09',
      invoiceTotal: '1.00',
      invoiceFileId: null,
      lines: [
        {
          kind: 'old_books' as const,
          description: 'Matrix probe',
          amount: '2.00',
          whtCategory: 'other_services' as const,
        },
      ],
    }
    return [
      ['bills.list', 'view', () => bills.list({})],
      ['bills.get', 'view', () => bills.get({ id })],
      ['bills.draft', 'view', () => bills.draft({ entityId: w.entityId })],
      ['bills.unbilled', 'view', () => bills.unbilled({ purchaseOrderId: w.poId })],
      ['bills.invoiceLink', 'view', () => bills.invoiceLink({ id })],
      // The invoice total differs from the line: CONFLICT past the gate, nothing written.
      ['bills.create', 'create', () => bills.create({ ...head, entityId: w.entityId })],
      ['bills.update', 'create', () => bills.update({ ...head, id, version: 1 })],
      ['bills.send', 'create', () => bills.send({ id, version: 1 })],
      ['bills.void', 'edit', () => bills.void({ id, version: 1, reason: 'Entered twice' })],
      // Finance slice 9: paying is create, like recording the bill; an unknown bill is NOT_FOUND.
      ['bills.payStart', 'create', () => bills.payStart({ billId: id })],
      [
        'bills.payPreview',
        'create',
        () => bills.payPreview({ billId: id, version: 1, settle: '1.00', paidOn: '2026-12-20' }),
      ],
      [
        'bills.pay',
        'create',
        () =>
          bills.pay({
            billId: id,
            version: 1,
            requestKey: '0190a000-0000-7000-8000-0000000b1111',
            settle: '1.00',
            paidOn: '2026-12-20',
            collectionAccountId: id,
          }),
      ],
      // Decision 0084: reversing a payment is edit, through approval; an unknown one is NOT_FOUND.
      [
        'bills.reversePayment',
        'edit',
        () => bills.reversePayment({ paymentId: id, billVersion: 1, reason: 'Entered twice' }),
      ],
      ['vendorTax.get', 'view', () => tax.get({ vendorId: w.vendorId })],
      [
        'vendorTax.update',
        'edit',
        () =>
          tax.update({
            vendorId: w.vendorId,
            version: 99,
            resident: true,
            state: null,
            smallBusiness: false,
            taxId: { action: 'keep' },
          }),
      ],
    ]
  }
  const world = async (tx: DbOrTx) => {
    const { billsWorld } = await import('@/modules/finance/bills/bills.test-world')
    const w = await billsWorld(tx)
    return { w, ids: { entityId: w.victoria.id, vendorId: w.bua.id, poId: w.po.id } }
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { w, ids } = await world(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      for (const [name, action, call] of calls(clientAs(tx, actor).client, ids)) {
        const allowed = defaultRoleAllows(role, 'finance', action)
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'permission',
        })
      }
      const written = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from vendor_bills where organization_id = ${w.org.id}`)
      expect(written.rows[0]?.n).toBe(0)
    }),
  )

  it('answers not found before any permission when Vendor bills is off', () =>
    withRollback(async (tx) => {
      const { w, ids } = await world(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.vendor_bills', enabled: false })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      for (const user of [w.org.owner, viewer.user]) {
        for (const [name, , call] of calls(clientAs(tx, user).client, ids)) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
    }))
})

/**
 * Taxes (Finance slice 10 plan §6): the month, a period's payments need Finance view; the remit
 * sheet and recording a remittance need Finance create (no approval: it records what the bank
 * paid). The probes name a company with nothing to remit, so past the gate they answer CONFLICT
 * and write nothing. `finance.tax` off answers NOT_FOUND before any permission.
 */
describe('permissions matrix: taxes', MATRIX, () => {
  /** No such remittance or note: past the permission check it is NOT_FOUND. */
  const PROBE_ID = '0190b000-0000-7000-8000-0000000c3333'
  async function gate(call: () => Promise<unknown>): Promise<string> {
    try {
      await call()
      return 'allowed'
    } catch (error) {
      const e = error as { code?: string; data?: { reason?: string } }
      if (e.code === 'FORBIDDEN' && e.data?.reason) return e.data.reason
      if (['CONFLICT', 'BAD_REQUEST', 'NOT_FOUND'].includes(e.code ?? '')) return 'allowed'
      throw error
    }
  }
  const calls = (
    c: ReturnType<typeof clientAs>['client'],
    ids: { entityId: string; accountId: string },
  ): [string, 'view' | 'create' | 'edit' | 'export', () => Promise<unknown>][] => {
    const taxes = c.finance.taxes
    const key = { entityId: ids.entityId, month: '2026-12', authority: 'nrs' as const, state: null }
    return [
      ['taxes.month', 'view', () => taxes.month({})],
      ['taxes.payments', 'view', () => taxes.payments({ ...key, page: 1, pageSize: 25 })],
      ['taxes.remitStart', 'create', () => taxes.remitStart(key)],
      [
        'taxes.remit',
        'create',
        () =>
          taxes.remit({
            ...key,
            requestKey: '0190b000-0000-7000-8000-0000000b2222',
            paidOn: '2026-12-20',
            collectionAccountId: ids.accountId,
            reference: 'NRS-PROBE',
            expectedAmount: '1.00',
            expectedCount: 1,
          }),
      ],
      [
        'taxes.creditNotes',
        'view',
        () => taxes.creditNotes({ remittanceId: PROBE_ID, page: 1, pageSize: 25 }),
      ],
      ['taxes.creditNoteDownload', 'view', () => taxes.creditNoteDownload({ id: PROBE_ID })],
      [
        'taxes.emailCreditNotes',
        'create',
        () => taxes.emailCreditNotes({ remittanceId: PROBE_ID }),
      ],
      ['taxes.exportSchedule', 'export', () => taxes.exportSchedule(key)],
      [
        'taxes.reverseRemittance',
        'edit',
        () => taxes.reverseRemittance({ remittanceId: PROBE_ID, reason: 'Wrong account.' }),
      ],
    ]
  }
  const world = async (tx: DbOrTx) => {
    const { billsWorld } = await import('@/modules/finance/bills/bills.test-world')
    const w = await billsWorld(tx)
    return { w, ids: { entityId: w.victoria.id, accountId: w.wema } }
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { w, ids } = await world(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      for (const [name, action, call] of calls(clientAs(tx, actor).client, ids)) {
        const allowed = defaultRoleAllows(role, 'finance', action)
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'permission',
        })
      }
      const written = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from wht_remittances where organization_id = ${w.org.id}`)
      expect(written.rows[0]?.n).toBe(0)
    }),
  )

  it('answers not found before any permission when Taxes is off', () =>
    withRollback(async (tx) => {
      const { w, ids } = await world(tx)
      await setStage(tx, 'finance.tax', 'off')
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      for (const user of [w.org.owner, viewer.user]) {
        for (const [name, , call] of calls(clientAs(tx, user).client, ids)) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
    }))
})

/**
 * Accounting: the ledger views (Finance slice 4 plan §6, §9). Journals, an entry and its lines
 * need Accounting view at company level: a member limited to projects gets FORBIDDEN
 * `company_level_required`; `finance.ledger` off answers NOT_FOUND before any permission.
 */
describe('permissions matrix: ledger views', MATRIX, () => {
  async function gate(call: () => Promise<unknown>): Promise<string> {
    try {
      await call()
      return 'allowed'
    } catch (error) {
      const e = error as { code?: string; data?: { reason?: string } }
      if (e.code === 'FORBIDDEN' && e.data?.reason) return e.data.reason
      throw error
    }
  }
  const calls = (
    c: ReturnType<typeof clientAs>['client'],
    ids: { entityId: string; entryId: string; accountId: string },
  ): [string, 'view' | 'export', () => Promise<unknown>][] => {
    const period = { entityId: ids.entityId, accountId: ids.accountId, from: '2026-12-01' }
    const asAt = { entityId: ids.entityId, asAt: '2026-12-31' }
    return [
      ['journals.list', 'view', () => c.accounting.journals.list({ entityId: ids.entityId })],
      ['journals.get', 'view', () => c.accounting.journals.get({ id: ids.entryId })],
      ['journals.lines', 'view', () => c.accounting.journals.lines({ id: ids.entryId })],
      [
        'ledger.accountLines',
        'view',
        () => c.accounting.ledger.accountLines({ ...period, to: '2026-12-31' }),
      ],
      [
        'ledger.export',
        'export',
        () => c.accounting.ledger.export({ ...period, to: '2026-12-31' }),
      ],
      ['trialBalance.get', 'view', () => c.accounting.trialBalance.get(asAt)],
      ['trialBalance.export', 'export', () => c.accounting.trialBalance.export(asAt)],
    ]
  }
  const world = async (tx: DbOrTx) => {
    const { journalWalkWorld } = await import('@/modules/ledger/views/views.test-world')
    const w = await journalWalkWorld(tx)
    const accountId = await w.accountId('1240')
    return { w, ids: { entityId: w.victoria.id, entryId: w.entryId, accountId } }
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const { w, ids } = await world(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      for (const [name, action, call] of calls(clientAs(tx, actor).client, ids)) {
        const allowed = defaultRoleAllows(role, 'accounting', action)
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: allowed ? 'allowed' : 'permission',
        })
      }
    }),
  )

  it('refuses a viewer in the Accounting words', () =>
    withRollback(async (tx) => {
      const { w, ids } = await world(tx)
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      await expect(
        clientAs(tx, viewer.user).client.accounting.journals.list({ entityId: ids.entityId }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringContaining('see the ledger'),
      })
    }))

  it('refuses a project-limited finance member as company level only', () =>
    withRollback(async (tx) => {
      const { w, ids } = await world(tx)
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      for (const [name, , call] of calls(clientAs(tx, halima.user).client, ids)) {
        expect({ procedure: name, result: await gate(call) }).toEqual({
          procedure: name,
          result: 'company_level_required',
        })
      }
    }))

  it('answers not found before any permission when Accounting is off', () =>
    withRollback(async (tx) => {
      const { w, ids } = await world(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      for (const user of [w.org.owner, viewer.user]) {
        for (const [name, , call] of calls(clientAs(tx, user).client, ids)) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
    }))
})

/**
 * Bank balances and Cash (Finance slice 4 decision 0073): Finance view, Viewer included, never a
 * member limited to projects (empty balances, no Cash); `finance.ledger` off answers NOT_FOUND.
 */
describe('permissions matrix: bank balances and Cash', MATRIX, () => {
  const world = async (tx: DbOrTx) => {
    const { journalWalkWorld } = await import('@/modules/ledger/views/views.test-world')
    return journalWalkWorld(tx)
  }

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const actor = role === 'owner' ? w.org.owner : (await createMember(tx, w.org, { role })).user
      const c = clientAs(tx, actor).client
      const balances = await c.finance.collectionAccounts.balances({ ids: [w.wema] }).then(
        (out) => (out.items.length === 1 ? 'allowed' : 'empty'),
        (e: { code?: string; data?: { reason?: string } }) =>
          e.code === 'FORBIDDEN' ? (e.data?.reason ?? 'forbidden') : String(e.code),
      )
      const allowed = defaultRoleAllows(role, 'finance', 'view')
      expect({ role, balances }).toEqual({ role, balances: allowed ? 'allowed' : 'permission' })
      if (allowed) expect(await c.finance.overview({})).toHaveProperty('cash')
    }),
  )

  it('gives a member limited to projects no balances and no Cash', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      const c = clientAs(tx, halima.user).client
      expect(await c.finance.collectionAccounts.balances({ ids: [w.wema] })).toEqual({
        items: [],
        notStarted: [],
        companies: [],
        unfinished: [],
      })
      expect(await c.finance.overview({})).not.toHaveProperty('cash')
    }))

  it('answers not found when Accounting is off, and leaves Cash out', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      const c = clientAs(tx, w.org.owner).client
      await expect(c.finance.collectionAccounts.balances({ ids: [w.wema] })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(await c.finance.overview({})).not.toHaveProperty('cash')
    }))
})

/**
 * Ask (plan ask-brick-1 §5, decision 0070): both procedures need AI view, which only Owner, Admin,
 * Project manager and Finance have by default. Without it, FORBIDDEN; without `ai.ask`, NOT_FOUND
 * (ai/ask/ask.test.ts).
 */
describe('permissions matrix: Ask', MATRIX, () => {
  const page = { key: 'home' as const }
  const calls = (c: Client): [string, () => Promise<unknown>][] => [
    ['ask.ask', () => c.ask.ask({ question: 'How much is overdue?', page })],
    ['ask.conversation', () => c.ask.conversation({})],
  ]

  it.each(SYSTEM_ROLE_KEYS)('%s', (role) =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const actor = role === 'owner' ? org.owner : (await createMember(tx, org, { role })).user
      for (const [name, call] of calls(clientAs(tx, actor).client)) {
        expect({ procedure: name, result: await outcome(call) }).toEqual({
          procedure: name,
          result: defaultRoleAllows(role, 'ai', 'view') ? 'allowed' : 'denied',
        })
      }
    }),
  )

  it('refuses a custom role with everything but AI', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const role = await createCustomRole(tx, org, {
        name: 'Managers without Ask',
        permissions: { land: ['view'], projects: ['view'], sales: ['view'], finance: ['view'] },
      })
      const manager = await createMember(tx, org, { role: 'viewer', roleId: role.id })
      for (const [name, call] of calls(clientAs(tx, manager.user).client)) {
        expect(await reasonOf(call), name).toBe('permission')
      }
    }))
})
