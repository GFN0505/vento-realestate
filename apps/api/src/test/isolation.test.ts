import {
  APPROVAL_ACTION_KEYS,
  APPROVAL_ACTIONS,
  emptyPermissionSet,
  lagosTodayIso,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  applicationFormOptions,
  approvalDecisions,
  approvalRequests,
  approvalRules,
  auditEvents,
  boqItems,
  brandings,
  budgetBaselines,
  buyerKyc,
  buyerKycDocuments,
  buyerKycReviews,
  buyerProfiles,
  collectionAccounts,
  contacts,
  diaryEntries,
  diaryPhotos,
  encumbrances,
  entities,
  files,
  goodsReceiptLines,
  goodsReceiptPhotos,
  goodsReceipts,
  importJobRows,
  importJobs,
  invitations,
  materialRates,
  materialRequestLines,
  materialRequests,
  materials,
  members,
  milestoneEvidence,
  organizations,
  parcelBoundaries,
  parcels,
  passkeys,
  paymentPlanTemplateProjects,
  paymentPlanTemplates,
  priceListPrices,
  priceLists,
  priceSheetLinks,
  projectAreas,
  projectIssues,
  projectMilestones,
  projectParcels,
  projectPhases,
  projects,
  purchaseOrderLines,
  purchaseOrders,
  receipts,
  roles,
  salesApplications,
  sessions,
  subscriptions,
  titleDocuments,
  titleDocumentVersions,
  titleStages,
  units,
  unitTypes,
  users,
  vendorProfiles,
  vendorRegistrations,
} from '@/db/schema'
import { lagosIsoDate } from '@/lib/format'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { recordAudit } from '@/modules/audit/audit.service'
import { attachFile, signDownload } from '@/modules/files/files.records'
import { recordDelivery } from '@/modules/invitations/delivery'
import { boundaryOf, PLOT22_CENTRE, squareBeacons } from '@/modules/land/boundary.test-world'
import { landWorld } from '@/modules/land/land.test-world'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { costsCalls, costsFixture } from '@/modules/projects/costs.test-world'
import { diaryCalls, diaryFixture } from '@/modules/projects/diary.test-world'
import { projectCalls, projectFixture } from '@/modules/projects/projects.test-world'
import { vendorCalls } from '@/modules/projects/vendors.test-world'
import {
  applicationsWorld,
  submitForTest,
} from '@/modules/sales/applications/applications.test-world'
import { priceSheetWorld } from '@/modules/sales/price-sheet.test-world'
import { createLink } from '@/modules/sales/price-sheet-links'
import { createMemoryStorage } from '@/storage/memory-driver'
import { uniqueSuffix, withRollback } from './db'
import {
  addAddOnRow,
  archiveEntityRow,
  contextFor,
  createAskConversation,
  createBoqItem,
  createBoundary,
  createBuyer,
  createCoordinateSystem,
  createCustomRole,
  createEncumbrance,
  createEntity,
  createGoodsReceipt,
  createInvitation,
  createKyc,
  createKycFile,
  createMaterial,
  createMaterialRequest,
  createMember,
  createOrganization,
  createParcel,
  createPhotoFiles,
  createPlanTemplate,
  createPriceList,
  createProject,
  createPurchaseOrder,
  createReadyFile,
  createRegistration,
  createSession,
  createSuperAdmin,
  createTitleDocument,
  createUnits,
  createUnitType,
  createUser,
  createVendor,
  setOverride,
  setStage,
} from './factories'
import { clientAs, consoleClientAs } from './router-client'

describe('organization isolation', () => {
  it('answers not found for every id from another organization and changes nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      await createEntity(tx, mine)
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const theirOther = await createEntity(tx, theirs, { name: 'Their Second SPV Ltd' })
      const theirMember = await createMember(tx, theirs, { role: 'sales' })
      const theirInvitation = await createInvitation(tx, theirs, { role: 'viewer' })
      const theirSession = await createSession(tx, theirMember.user)
      const [theirPasskey] = await tx
        .insert(passkeys)
        .values({
          userId: theirMember.user.id,
          name: 'Their iPhone',
          publicKey: 'x',
          credentialID: `cred-${theirMember.user.id}`,
          counter: 0,
          deviceType: 'multiDevice',
          backedUp: true,
        })
        .returning()
      const myViewerRole = mine.roleIds.get('viewer') ?? ''
      const theirViewerRole = theirs.roleIds.get('viewer') ?? ''
      const myMember = await createMember(tx, mine, { role: 'sales' })
      const theirProject = await createProject(tx, theirs, { entityId: theirEntity.id })
      const { client } = clientAs(tx, mine.owner)

      const attempts: [string, () => Promise<unknown>][] = [
        ['entities.get', () => client.entities.get({ id: theirEntity.id })],
        [
          'entities.update',
          () => client.entities.update({ id: theirEntity.id, name: 'Hacked Ltd' }),
        ],
        ['entities.archivePreview', () => client.entities.archivePreview({ id: theirEntity.id })],
        ['entities.archive', () => client.entities.archive({ id: theirOther.id })],
        [
          'members.updateAccess (their member)',
          () =>
            client.members.updateAccess({
              memberId: theirMember.member.id,
              roleId: myViewerRole,
              entityIds: null,
            }),
        ],
        [
          'members.updateAccess (their role)',
          () =>
            client.members.updateAccess({
              memberId: myMember.member.id,
              roleId: theirViewerRole,
              entityIds: null,
            }),
        ],
        [
          'members.updateAccess (their entity)',
          () =>
            client.members.updateAccess({
              memberId: myMember.member.id,
              roleId: myViewerRole,
              entityIds: [theirEntity.id],
            }),
        ],
        [
          'members.updateAccess (their project)',
          () =>
            client.members.updateAccess({
              memberId: myMember.member.id,
              roleId: myViewerRole,
              entityIds: null,
              projectIds: [theirProject.id],
            }),
        ],
        ['members.remove', () => client.members.remove({ memberId: theirMember.member.id })],
        [
          'members.resetTwoStep',
          () => client.members.resetTwoStep({ memberId: theirMember.member.id }),
        ],
        [
          'invitations.create (their role)',
          () =>
            client.invitations.create({
              items: [{ email: 'x@test.vento.ng', roleId: theirViewerRole }],
              entityIds: null,
            }),
        ],
        [
          'invitations.create (their entity)',
          () =>
            client.invitations.create({
              items: [{ email: 'x@test.vento.ng', roleId: myViewerRole }],
              entityIds: [theirEntity.id],
            }),
        ],
        [
          'invitations.create (their project)',
          () =>
            client.invitations.create({
              items: [{ email: 'x@test.vento.ng', roleId: myViewerRole }],
              entityIds: null,
              projectIds: [theirProject.id],
            }),
        ],
        [
          'invitations.resend',
          () => client.invitations.resend({ id: theirInvitation.invitation.id }),
        ],
        [
          'invitations.withdraw',
          () => client.invitations.withdraw({ id: theirInvitation.invitation.id }),
        ],
        ['account.sessions.revoke', () => client.account.sessions.revoke({ id: theirSession.id })],
        [
          'account.passkeys.rename',
          () => client.account.passkeys.rename({ id: theirPasskey?.id ?? '', name: 'Mine now' }),
        ],
        [
          'account.passkeys.remove',
          () => client.account.passkeys.remove({ id: theirPasskey?.id ?? '' }),
        ],
      ]
      // A role id that isn't this organization's live role answers role_unavailable, the same as
      // one deleted a moment ago: one generic answer that says nothing about other organizations.
      for (const [name, attempt] of attempts) {
        const expected = /\(their (custom )?role\)/.test(name)
          ? { code: 'CONFLICT', data: { reason: 'role_unavailable' } }
          : { code: 'NOT_FOUND' }
        await expect(attempt(), name).rejects.toMatchObject(expected)
      }

      const [entity] = await tx.select().from(entities).where(eq(entities.id, theirEntity.id))
      expect(entity?.name).toBe('Their SPV Ltd')
      expect(
        (await tx.select().from(entities).where(eq(entities.id, theirOther.id)))[0]?.status,
      ).toBe('active')
      expect(
        (await tx.select().from(members).where(eq(members.id, theirMember.member.id)))[0]?.status,
      ).toBe('active')
      expect(
        (
          await tx
            .select()
            .from(invitations)
            .where(eq(invitations.id, theirInvitation.invitation.id))
        )[0]?.status,
      ).toBe('pending')
      expect(await tx.select().from(sessions).where(eq(sessions.id, theirSession.id))).toHaveLength(
        1,
      )
      expect(
        (
          await tx
            .select()
            .from(passkeys)
            .where(eq(passkeys.id, theirPasskey?.id ?? ''))
        )[0]?.name,
      ).toBe('Their iPhone')
      expect(
        (await tx.select().from(users).where(eq(users.id, theirMember.user.id)))[0]
          ?.twoStepSetupRequired,
      ).toBe(false)
    }))

  it("lists only this organization's rows", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      await createEntity(tx, mine, { name: 'Mine Ltd' })
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await createEntity(tx, theirs, { name: 'Theirs Ltd' })
      await createInvitation(tx, theirs, { role: 'viewer' })
      const { client } = clientAs(tx, mine.owner)
      expect((await client.entities.list({})).items.map((e) => e.name)).toEqual(['Mine Ltd'])
      const team = await client.team.list({})
      expect(team.total).toBe(1)
      expect(team.counts).toEqual({ members: 1, invited: 0, removed: 0 })
      expect((await client.team.list({ show: 'invited' })).total).toBe(0)
      expect((await client.roles.list()).total).toBe(9)
    }))

  it('lists no team rows for a role from another organization, and never their people', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await createMember(tx, theirs, { role: 'sales', name: 'Their Sales Person' })
      await createInvitation(tx, theirs, { role: 'sales' })
      const { client } = clientAs(tx, mine.owner)
      const foreignRole = await client.team.list({ roleId: theirs.roleIds.get('sales') ?? '' })
      expect(foreignRole.items).toEqual([])
      const all = await client.team.list({})
      expect(all.items.map((r) => r.id)).toEqual([mine.ownerMemberId])
      expect(JSON.stringify(all)).not.toContain('Their Sales Person')
    }))

  it("ticks the checklist only from this organization's people and entities", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await createEntity(tx, theirs)
      await createMember(tx, theirs, { role: 'sales' })
      await createInvitation(tx, theirs, { role: 'sales' })
      const { client } = clientAs(tx, mine.owner)
      const { items } = await client.checklist.get()
      expect(items.filter((i) => !i.done).map((i) => i.key)).toEqual([
        'first_entity',
        'other_companies',
        'invite_team',
        'first_project',
      ])
    }))

  it("records no delivery on another organization's invitation", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const { invitation } = await createInvitation(tx, theirs, {
        role: 'sales',
        delivery: 'queued',
      })
      const recorded = await recordDelivery(tx, {
        organizationId: mine.id,
        invitationId: invitation.id,
        sentAt: invitation.lastSentAt,
        result: { status: 'failed', kind: 'rejected' },
      })
      expect(recorded).toBeNull()
      const [row] = await tx.select().from(invitations).where(eq(invitations.id, invitation.id))
      expect(row?.delivery).toBe('queued')
    }))

  it('refuses to switch to another organization and leaves the session where it was', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const session = await createSession(tx, mine.owner, { activeOrganizationId: mine.id })
      const { client } = clientAs(tx, mine.owner, {
        sessionId: session.id,
        activeOrganizationId: mine.id,
      })
      await expect(
        client.account.switchOrganization({ organizationId: theirs.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const [row] = await tx.select().from(sessions).where(eq(sessions.id, session.id))
      expect(row?.activeOrganizationId).toBe(mine.id)
      expect(
        (await tx.select().from(users).where(eq(users.id, mine.owner.id)))[0]
          ?.lastActiveOrganizationId,
      ).toBeNull()
    }))

  it('names only people from this organization as access contacts', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const grace = await createMember(tx, mine, { role: 'sales', name: 'Grace Umeh' })
      const theirOwner = await createUser(tx, { name: 'Their Owner', twoFactorEnabled: true })
      const theirs = await createOrganization(tx, {
        name: 'Other Developer Ltd',
        owner: theirOwner,
      })
      await createMember(tx, theirs, { role: 'admin', name: 'Their Admin' })
      const { client } = clientAs(tx, grace.user, { activeOrganizationId: mine.id })
      const result = await client.access.whoCanChangeAccess({ module: 'settings' })
      expect(result.contacts).toEqual([{ name: 'Olumide Bankole', roleName: 'Owner' }])
      expect(JSON.stringify(result)).not.toMatch(/Their (Owner|Admin)/)
    }))

  it('never reads the organization from input', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const { client } = clientAs(tx, mine.owner)
      const sneaky = {
        name: 'Sneaky Ltd',
        type: 'spv',
        organizationId: theirs.id,
      } as unknown as Parameters<typeof client.entities.create>[0]
      await expect(client.entities.create(sneaky)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('organization isolation: roles and companies (brick 3c)', () => {
  it('answers not found for their roles and companies, changing and auditing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      await createEntity(tx, mine)
      const myMember = await createMember(tx, mine, { role: 'sales' })
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await createEntity(tx, theirs, { name: 'Their Holding Ltd' })
      const theirOld = await archiveEntityRow(
        tx,
        await createEntity(tx, theirs, { name: 'Their Old SPV Ltd' }),
      )
      const theirRole = await createCustomRole(tx, theirs, {
        name: 'Their engineer',
        permissions: { projects: ['view'] },
      })
      const { client } = clientAs(tx, mine.owner)
      const attempts: [string, () => Promise<unknown>][] = [
        ['roles.get', () => client.roles.get({ id: theirRole.id })],
        [
          'roles.update',
          () => client.roles.update({ id: theirRole.id, version: 1, name: 'Mine now' }),
        ],
        ['roles.delete', () => client.roles.delete({ id: theirRole.id })],
        [
          'roles.create (their source)',
          () => client.roles.create({ name: 'Copy', sourceRoleId: theirRole.id }),
        ],
        ['entities.restore', () => client.entities.restore({ id: theirOld.id })],
        ['entities.update (archived)', () => client.entities.update({ id: theirOld.id, tin: '1' })],
        ['entities.archivePreview', () => client.entities.archivePreview({ id: theirOld.id })],
        [
          'members.updateAccess (their custom role)',
          () =>
            client.members.updateAccess({
              memberId: myMember.member.id,
              roleId: theirRole.id,
              entityIds: null,
            }),
        ],
        [
          'invitations.create (their custom role)',
          () =>
            client.invitations.create({
              items: [{ email: 'x@test.vento.ng', roleId: theirRole.id }],
              entityIds: null,
            }),
        ],
      ]
      // A role id that isn't this organization's live role answers role_unavailable, the same as
      // one deleted a moment ago: one generic answer that says nothing about other organizations.
      for (const [name, attempt] of attempts) {
        const expected = /\(their (custom )?role\)/.test(name)
          ? { code: 'CONFLICT', data: { reason: 'role_unavailable' } }
          : { code: 'NOT_FOUND' }
        await expect(attempt(), name).rejects.toMatchObject(expected)
      }
      const [role] = await tx.select().from(roles).where(eq(roles.id, theirRole.id))
      expect(role).toMatchObject({ name: 'Their engineer', version: 1, archivedAt: null })
      const [old] = await tx.select().from(entities).where(eq(entities.id, theirOld.id))
      expect(old?.status).toBe('archived')
      expect(
        await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, theirs.id)),
      ).toEqual([])
      const mineAudit = await tx
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, mine.id))
      expect(mineAudit).toEqual([])
    }))

  it("never lists or counts another organization's roles, holders or companies", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      await createEntity(tx, mine, { name: 'Mine Ltd' })
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await createEntity(tx, theirs, { name: 'Parkview Theirs Ltd', rcNumber: 'RC 999' })
      await createCustomRole(tx, theirs, { permissions: { projects: ['view'] } })
      await createMember(tx, theirs, { role: 'viewer' })
      const { client } = clientAs(tx, mine.owner)
      const list = await client.roles.list()
      expect(list.total).toBe(9)
      expect(list.items.find((r) => r.key === 'viewer')?.memberCount).toBe(0)
      expect(list.items.find((r) => r.key === 'owner')?.memberCount).toBe(1)
      const search = await client.entities.list({ q: 'Theirs' })
      expect(search).toMatchObject({ items: [], total: 0 })
      expect((await client.entities.list({ q: 'RC 999' })).items).toEqual([])
    }))

  it('records the one-company answer on this organization only', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await clientAs(tx, mine.owner).client.checklist.answerSingleCompany({ singleCompany: true })
      const answered = async (id: string) =>
        (await tx.select().from(organizations).where(eq(organizations.id, id)))[0]
          ?.singleCompanyConfirmedAt ?? null
      expect(await answered(mine.id)).not.toBeNull()
      expect(await answered(theirs.id)).toBeNull()
    }))
})

describe('feature and plan isolation', () => {
  it("never lets one organization's overrides, add-ons or deals reach another", () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx, { name: 'Org A Ltd', planKey: 'starter' })
      const b = await createOrganization(tx, { name: 'Org B Ltd', planKey: 'starter' })
      await setStage(tx, 'land', 'on')
      await setOverride(tx, a, { kind: 'release', key: 'sales.commissions', enabled: true })
      await setOverride(tx, a, { kind: 'feature', key: 'facility', enabled: true })
      await setOverride(tx, a, { kind: 'release', key: 'facility', enabled: true })
      await setOverride(tx, a, { kind: 'limit', key: 'entities', limitValue: null })
      await addAddOnRow(tx, a)
      await createEntity(tx, b, { name: 'B Holding Ltd', type: 'holding' })
      await createEntity(tx, b, { name: 'B SPV Ltd' })

      const { client } = clientAs(tx, b.owner, { activeOrganizationId: b.id })
      const me = await client.account.me()
      expect(me.features).toEqual([{ key: 'land', earlyAccess: false }])
      expect(me.plan).toMatchObject({ aiBudget: null, upgradeHints: [] })
      await expect(
        client.entities.create({ name: 'B Third Ltd', type: 'spv' }),
      ).rejects.toMatchObject({ data: { reason: 'plan_limit' } })
    }))

  it("gives a person B's features, not internal A's, after switching to B", () =>
    withRollback(async (tx) => {
      const person = await createUser(tx, { name: 'Bisi Lawal', twoFactorEnabled: true })
      const a = await createOrganization(tx, { name: 'Vento Demo Ltd', owner: person })
      const b = await createOrganization(tx, {
        name: 'Lekki Partners Ltd',
        owner: person,
        planKey: 'starter',
      })
      const session = await createSession(tx, person, { activeOrganizationId: a.id })
      const inA = clientAs(tx, person, { sessionId: session.id, activeOrganizationId: a.id })
      expect((await inA.client.account.me()).features.length).toBeGreaterThan(10)
      await inA.client.account.switchOrganization({ organizationId: b.id })
      const inB = clientAs(tx, person, { sessionId: session.id, activeOrganizationId: b.id })
      const me = await inB.client.account.me()
      expect(me.organization).toMatchObject({ id: b.id, internal: false })
      expect(me.features).toEqual([])
    }))
})

describe('Vento Real Estate console isolation', () => {
  it("changes organization A without touching B's features, limits or trail", () =>
    withRollback(async (tx) => {
      const admin = await createSuperAdmin(tx)
      const a = await createOrganization(tx, { name: 'Console A Ltd', planKey: 'starter' })
      const b = await createOrganization(tx, { name: 'Console B Ltd', planKey: 'starter' })
      const meB = async () =>
        await clientAs(tx, b.owner, { activeOrganizationId: b.id }).client.account.me()
      const before = await meB()
      const { client } = consoleClientAs(tx, admin)
      const fields = {
        organizationId: a.id,
        kind: 'limit' as const,
        key: 'members' as const,
        value: 99,
      }
      const preview = await client.console.organizations.setOverride.preview(fields)
      await client.console.organizations.setOverride.apply({
        ...fields,
        expected: preview.expected,
        reason: 'Deal for A',
        idempotencyKey: '6f1f0c52-4c8e-4c1a-9a51-0f0e7b0b8f0a',
      })
      const after = await meB()
      expect(after.features).toEqual(before.features)
      expect(after.plan?.limits).toEqual(before.plan?.limits)
      const trailB = await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, b.id))
      expect(trailB.filter((e) => e.action.startsWith('plan.'))).toEqual([])
    }))

  it("shows one organization's account activity without a row of another's", () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx, { name: 'Alpha Homes Ltd' })
      const b = await createOrganization(tx, { name: 'Beta Homes Ltd' })
      for (const org of [a, b]) {
        await recordAudit(tx, {
          organizationId: org.id,
          action: 'invitation.accepted',
          actor: { userId: null, name: 'x' },
          target: { type: 'member' },
        })
      }
      const admin = await createSuperAdmin(tx)
      const { client } = consoleClientAs(tx, admin)
      const card = await client.console.organizations.accountActivity({ id: a.id })
      expect(card.feed.length).toBeGreaterThan(0)
      expect(JSON.stringify(card)).not.toContain(b.id)
      expect(JSON.stringify(card)).not.toContain('Beta Homes Ltd')
    }))

  it("reads one organization's detail without another's people or records", () =>
    withRollback(async (tx) => {
      const admin = await createSuperAdmin(tx)
      const a = await createOrganization(tx, { name: 'Console A Ltd' })
      const b = await createOrganization(tx, { name: 'Console B Ltd' })
      await createMember(tx, b, { role: 'sales', name: 'Only-In-B Person' })
      await createEntity(tx, b, { name: 'Only-In-B SPV Ltd' })
      const { client } = consoleClientAs(tx, admin)
      const json = JSON.stringify([
        await client.console.organizations.get({ id: a.id }),
        await client.console.organizations.features({ id: a.id }),
        await client.console.organizations.endedOverrides({ id: a.id }),
      ])
      expect(json).not.toContain('Only-In-B')
      expect(json).not.toContain(b.owner.email)
    }))
})

describe('organization isolation: approvals and audit (brick 4)', () => {
  it('answers not found for their requests, rules and audit entries, changing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      await seedDefaultRules(tx, mine.id, mine.ownerMemberId)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      await seedDefaultRules(tx, theirs.id, theirs.ownerMemberId)
      await createMember(tx, theirs, { role: 'owner', name: 'Their Second Owner' })
      const theirMaker = await createMember(tx, theirs, { role: 'admin', name: 'Their Admin' })
      const theirRole = await createCustomRole(tx, theirs, { permissions: { projects: ['view'] } })
      await createMember(tx, theirs, { role: 'viewer', roleId: theirRole.id })
      const asked = await clientAs(tx, theirMaker.user).client.roles.update({
        id: theirRole.id,
        version: 1,
        permissions: { ...emptyPermissionSet(), projects: ['view', 'create'] },
        reason: 'Theirs',
      })
      if (asked.outcome?.ran !== false) throw new Error('expected a request')
      const theirRequest = asked.outcome.requestId
      const [theirRule] = await tx
        .select()
        .from(approvalRules)
        .where(eq(approvalRules.organizationId, theirs.id))
      const [theirEvent] = await tx
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, theirs.id))
      const { client } = clientAs(tx, mine.owner)
      const attempts: [string, () => Promise<unknown>][] = [
        ['approvals.get', () => client.approvals.get({ id: theirRequest })],
        [
          'approvals.decide',
          () => client.approvals.decide({ requestId: theirRequest, decision: 'approve' }),
        ],
        ['approvals.cancel', () => client.approvals.cancel({ id: theirRequest })],
        [
          'approvalRules.delete',
          () => client.approvalRules.delete({ id: theirRule?.id ?? '', version: 1 }),
        ],
        [
          'approvalRules.update',
          () =>
            client.approvalRules.update({
              id: theirRule?.id ?? '',
              version: 1,
              actionKey: 'access.role.update',
              when: { kind: 'any' },
              steps: [[mine.roleIds.get('owner') ?? '']],
              entityIds: 'all',
            }),
        ],
        ['audit.get', () => client.audit.get({ id: theirEvent?.id ?? '' })],
      ]
      for (const [name, attempt] of attempts) {
        await expect(attempt(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const [request] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, theirRequest))
      expect(request?.status).toBe('pending')
      expect(
        await tx
          .select()
          .from(approvalDecisions)
          .where(eq(approvalDecisions.requestId, theirRequest)),
      ).toEqual([])
      expect(
        await tx.select().from(approvalRules).where(eq(approvalRules.organizationId, theirs.id)),
      ).toHaveLength(
        APPROVAL_ACTION_KEYS.reduce((n, k) => n + APPROVAL_ACTIONS[k].defaults.length, 0),
      )
    }))

  it("never lists, counts or previews another organization's approvals or audit", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      await seedDefaultRules(tx, theirs.id, theirs.ownerMemberId)
      const theirRole = await createCustomRole(tx, theirs, { permissions: { projects: ['view'] } })
      await recordAudit(tx, {
        organizationId: theirs.id,
        action: 'role.updated',
        actor: { userId: theirs.owner.id, name: 'Their Owner Person' },
        target: { type: 'role', id: theirRole.id, label: 'Their engineer' },
      })
      const { client } = clientAs(tx, mine.owner)
      const me = await client.account.me()
      expect(me).toMatchObject({ approvalsWaiting: 0 })
      expect((await client.approvalRules.list()).items.flatMap((g) => g.rules)).toEqual([])
      const audit = await client.audit.list({ from: '2026-01-01', to: lagosIsoDate(new Date()) })
      expect(JSON.stringify(audit)).not.toContain('Their Owner Person')
      expect(
        await client.approvals.preview({
          actionKey: 'access.role.update',
          subject: { type: 'role', id: theirRole.id },
        }),
      ).toEqual({ needed: false })
    }))
})

describe('organization isolation: files (decision 0025)', () => {
  it('answers not found for their uploads and files, changing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client: theirClient, storage } = clientAs(tx, theirs.owner)
      const started = await theirClient.files.startUpload({
        purpose: 'title_document',
        name: 'Their survey plan.pdf',
        size: 100,
        type: 'application/pdf',
      })
      const theirReady = await createReadyFile(tx, theirs, { uploadedBy: theirs.owner, storage })
      const { client } = clientAs(tx, mine.owner, { storage })
      const parts = [{ partNumber: 1, etag: '"x"' }]
      const attempts: [string, () => Promise<unknown>][] = [
        [
          'files.signParts',
          () => client.files.signParts({ fileId: started.fileId, partNumbers: [1] }),
        ],
        [
          'files.completeUpload',
          () => client.files.completeUpload({ fileId: started.fileId, parts }),
        ],
        ['files.abortUpload', () => client.files.abortUpload({ fileId: started.fileId })],
        ['files.abortUpload (ready)', () => client.files.abortUpload({ fileId: theirReady.id })],
      ]
      for (const [name, attempt] of attempts) {
        await expect(attempt(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const ctx = await contextFor(tx, mine.owner, mine, storage)
      await expect(
        signDownload(ctx, theirReady.id, {
          purpose: 'title_document',
          disposition: 'attachment',
          filename: 'x',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(attachFile(tx, ctx, theirReady.id, 'title_document')).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'file_unavailable' },
      })
      const rows = await tx.select().from(files).where(eq(files.organizationId, theirs.id))
      expect(rows.map((r) => [r.status, r.attachedAt])).toEqual(
        expect.arrayContaining([
          ['uploading', null],
          ['ready', null],
        ]),
      )
      expect(rows).toHaveLength(2)
      expect(storage.hasObject(theirReady.objectKey)).toBe(true)
    }))
})

describe('organization isolation: land & title (slice 1)', () => {
  it('answers not found for their parcels, stages, documents, versions and companies, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const myEntity = await createEntity(tx, mine, { name: 'Lekki Pearl Estates Ltd' })
      const myParcel = await createParcel(tx, mine, { entityId: myEntity.id })
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const parcel = await createParcel(tx, theirs, {
        entityId: theirEntity.id,
        stages: [{ type: 'c_of_o', status: 'granted', statusOn: '2025-01-10' }, 'survey_plan'],
      })
      const { client, storage } = clientAs(tx, mine.owner)
      const doc = await createTitleDocument(tx, theirs, parcel, { type: 'c_of_o', storage })
      const extra = await createTitleDocument(tx, theirs, parcel, { type: 'c_of_o', storage })
      const removed = await createTitleDocument(tx, theirs, parcel, {
        type: 'survey_plan',
        removedReason: 'Wrong parcel',
      })
      const stage = parcel.stageOf('survey_plan')
      const myFile = await createReadyFile(tx, mine, { uploadedBy: mine.owner, storage })
      const before = await landRowsOf(tx, theirs.id)
      const attempts: [string, () => Promise<unknown>][] = [
        ['land.parcels.get', () => client.land.parcels.get({ id: parcel.id })],
        [
          'land.parcels.update',
          () => client.land.parcels.update({ id: parcel.id, expectedVersion: 1, name: 'Taken' }),
        ],
        [
          'land.parcels.update (their company)',
          () =>
            client.land.parcels.update({
              id: myParcel.id,
              expectedVersion: 1,
              entityId: theirEntity.id,
            }),
        ],
        ['land.parcels.archive', () => client.land.parcels.archive({ id: parcel.id })],
        ['land.parcels.restore', () => client.land.parcels.restore({ id: parcel.id })],
        ['land.parcels.activity', () => client.land.parcels.activity({ id: parcel.id })],
        [
          'land.parcels.create (their company)',
          () =>
            client.land.parcels.create({
              name: 'Taken',
              state: 'Lagos',
              lga: 'Epe',
              size: { value: '1', unit: 'ha' },
              entityId: theirEntity.id,
              documents: [{ fileId: myFile.id, type: 'c_of_o' }],
            }),
        ],
        [
          'land.stages.update',
          () =>
            client.land.stages.update({
              id: stage.id,
              expectedVersion: 1,
              status: 'submitted',
              on: '2026-11-02',
              attachments: [{ fileId: myFile.id, type: 'survey_plan' }],
            }),
        ],
        ['land.stages.undo', () => client.land.stages.undo({ id: stage.id, expectedVersion: 1 })],
        [
          'land.stages.set',
          () =>
            client.land.stages.set({ parcelId: parcel.id, expectedVersion: 1, types: ['c_of_o'] }),
        ],
        [
          'land.documents.upload',
          () =>
            client.land.documents.upload({
              parcelId: parcel.id,
              type: 'c_of_o',
              fileId: myFile.id,
            }),
        ],
        [
          'land.documents.versions',
          () => client.land.documents.versions({ documentId: doc.document.id }),
        ],
        [
          'land.documents.removeVersion',
          () =>
            client.land.documents.removeVersion({ versionId: extra.version.id, reason: 'Taken' }),
        ],
        [
          'land.documents.restoreVersion',
          () => client.land.documents.restoreVersion({ versionId: removed.version.id }),
        ],
        [
          'land.documents.link',
          () =>
            client.land.documents.link({ versionId: doc.version.id, disposition: 'attachment' }),
        ],
      ]
      for (const [name, attempt] of attempts) {
        await expect(attempt(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await landRowsOf(tx, theirs.id)).toEqual(before)
      const [file] = await tx.select().from(files).where(eq(files.id, myFile.id))
      expect(file?.attachedAt).toBeNull()
    }))

  it('refuses their files and never lists, counts or names their parcels', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const myEntity = await createEntity(tx, mine, { name: 'Lekki Pearl Estates Ltd' })
      const myParcel = await createParcel(tx, mine, { entityId: myEntity.id })
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      await createParcel(tx, theirs, {
        entityId: theirEntity.id,
        name: 'Their secret plot',
        stages: [{ type: 'c_of_o', status: 'queried', statusOn: '2026-11-01', note: 'x' }],
      })
      const { client, storage } = clientAs(tx, mine.owner)
      const theirFile = await createReadyFile(tx, theirs, { uploadedBy: theirs.owner, storage })
      await expect(
        client.land.documents.upload({
          parcelId: myParcel.id,
          type: 'c_of_o',
          fileId: theirFile.id,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
      const list = await client.land.parcels.list({ entityId: theirEntity.id })
      expect(list).toMatchObject({ items: [], total: 0, summary: { count: 0 } })
      expect(await client.land.parcels.nameTaken({ name: 'Their secret plot' })).toBeNull()
      const home = await client.land.home({ entityId: theirEntity.id })
      expect(home).toMatchObject({ hasParcels: false, queue: [], titledCount: 0 })
      expect(JSON.stringify(await client.land.home({}))).not.toContain('Their secret plot')
    }))
})

describe('organization isolation: land & title encumbrances (slice 2)', () => {
  it('answers not found for their parcels, encumbrances and companies, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      await seedDefaultRules(tx, mine.id, mine.ownerMemberId)
      const myEntity = await createEntity(tx, mine, { name: 'Lekki Pearl Estates Ltd' })
      await createMember(tx, mine, { role: 'finance' })
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const parcel = await createParcel(tx, theirs, { entityId: theirEntity.id })
      const theirs1 = await createEncumbrance(tx, theirs, parcel, { nextOn: '2026-12-01' })
      const { client, storage } = clientAs(tx, mine.owner)
      const file = async () =>
        (await createReadyFile(tx, mine, { uploadedBy: mine.owner, storage })).id
      const before = {
        ...(await landRowsOf(tx, theirs.id)),
        encumbrances: await encumbrancesOf(tx, theirs.id),
      }
      const attempts: [string, () => Promise<unknown>][] = [
        [
          'land.encumbrances.record',
          async () =>
            client.land.encumbrances.record({
              parcelId: parcel.id,
              type: 'caveat',
              blocksSales: true,
              claimant: 'Taken',
              servedOn: '2026-11-04',
              evidence: { fileId: await file() },
            }),
        ],
        [
          'land.encumbrances.update',
          () => client.land.encumbrances.update({ id: theirs1.id, expectedVersion: 1, notes: 'x' }),
        ],
        [
          'land.encumbrances.requestClear',
          async () =>
            client.land.encumbrances.requestClear({
              id: theirs1.id,
              expectedVersion: 1,
              clearedOn: '2026-11-20',
              evidence: { fileId: await file() },
              reason: 'Taken',
            }),
        ],
        [
          'approvals.preview (their encumbrance)',
          () =>
            client.approvals.preview({
              actionKey: 'land.encumbrance.clear',
              subject: { type: 'encumbrance', id: theirs1.id },
              entityId: myEntity.id,
            }),
        ],
      ]
      for (const [name, attempt] of attempts) {
        await expect(attempt(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect({
        ...(await landRowsOf(tx, theirs.id)),
        encumbrances: await encumbrancesOf(tx, theirs.id),
      }).toEqual(before)
      expect(await client.land.blockers({ entityId: theirEntity.id })).toEqual({
        items: [],
        total: 0,
      })
      expect(await client.land.blockers({})).toEqual({ items: [], total: 0 })
      const home = await client.land.home({})
      expect(home.encumbrances).toMatchObject({ blockedParcels: 0, activeCount: 0 })
      expect(home.queue).toEqual([])
    }))
})

describe('organization isolation: land & title boundaries (slice 3)', () => {
  it('answers not found for their parcels’ boundaries, writing nothing, and never lists their map', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      await createEntity(tx, mine, { name: 'Lekki Pearl Estates Ltd' })
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const system = await createCoordinateSystem(tx)
      const square = squareBeacons(system, PLOT22_CENTRE, 100)
      const parcel = await createParcel(tx, theirs, {
        entityId: theirEntity.id,
        name: 'Their secret plot',
      })
      await createBoundary(tx, theirs, parcel, { system, beacons: square })
      const bare = await createParcel(tx, theirs, { entityId: theirEntity.id })
      const { client } = clientAs(tx, mine.owner)
      const boundary = boundaryOf(system, square)
      const before = {
        ...(await landRowsOf(tx, theirs.id)),
        boundaries: await boundariesOf(tx, theirs.id),
      }
      const attempts: [string, () => Promise<unknown>][] = [
        ['land.boundaries.get', () => client.land.boundaries.get({ parcelId: parcel.id })],
        [
          'land.boundaries.check',
          () => client.land.boundaries.check({ parcelId: parcel.id, boundary }),
        ],
        [
          'land.boundaries.set',
          () => client.land.boundaries.set({ parcelId: bare.id, expectedVersion: 0, boundary }),
        ],
        [
          'land.boundaries.set (replace)',
          () => client.land.boundaries.set({ parcelId: parcel.id, expectedVersion: 1, boundary }),
        ],
        [
          'land.boundaries.remove',
          () => client.land.boundaries.remove({ parcelId: parcel.id, expectedVersion: 1 }),
        ],
      ]
      for (const [name, attempt] of attempts) {
        await expect(attempt(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect({
        ...(await landRowsOf(tx, theirs.id)),
        boundaries: await boundariesOf(tx, theirs.id),
      }).toEqual(before)
      expect(await client.land.parcels.map({ entityId: theirEntity.id })).toEqual({
        items: [],
        page: 1,
        pageSize: 200,
        total: 0,
        extent: null,
        withoutBoundary: 0,
      })
      // Their parcel sits exactly under these beacons: it is never an overlap of ours.
      const checked = await client.land.boundaries.check({ boundary })
      expect(checked.overlaps).toEqual([])
      expect(JSON.stringify(await client.land.parcels.map({}))).not.toContain('Their secret plot')
    }))
})

async function boundariesOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return tx
    .select()
    .from(parcelBoundaries)
    .where(eq(parcelBoundaries.organizationId, organizationId))
}

async function encumbrancesOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return tx.select().from(encumbrances).where(eq(encumbrances.organizationId, organizationId))
}

describe('organization isolation: projects (slice 1)', () => {
  it('answers not found for their projects, phases, milestones, links and evidence, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const myEntity = await createEntity(tx, mine, { name: 'Lekki Pearl Estates Ltd' })
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const ids = await projectFixture(tx, theirs, theirEntity.id)
      const before = await projectRowsOf(tx, theirs.id)
      const { client } = clientAs(tx, mine.owner)
      for (const [name, call] of projectCalls(ids)) {
        await expect(call(client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      await expect(
        client.projects.create({
          name: 'Taken',
          entityId: theirEntity.id,
          type: 'apartments',
          state: 'Lagos',
          lga: 'Epe',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // Their parcel can't go on my project either.
      const { createProject: createProjectRow } = await import('./factories')
      const myProject = await createProjectRow(tx, mine, { entityId: myEntity.id })
      await expect(
        client.projects.parcels.link({ projectId: myProject.id, parcelId: ids.parcel }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await projectRowsOf(tx, theirs.id)).toEqual(before)
    }))

  it("never lists, counts, names or totals another organization's projects", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const ids = await projectFixture(tx, theirs, theirEntity.id)
      const { client } = clientAs(tx, mine.owner)
      expect(await client.projects.list({ entityId: theirEntity.id })).toMatchObject({
        items: [],
        total: 0,
        counts: { active: 0 },
      })
      expect(await client.projects.options({})).toMatchObject({ items: [], total: 0 })
      expect(await client.projects.nameTaken({ name: 'Victoria Gardens Phase 2' })).toBeNull()
      for (const view of ['pm', 'executive'] as const) {
        const home = await client.projects.home({ view, projectId: ids.project })
        expect(home.hasProjects).toBe(false)
        const all = await client.projects.home({ view, entityId: theirEntity.id })
        expect(JSON.stringify(all)).not.toContain('Victoria Gardens')
      }
    }))
})

/** Every projects row of an organization, to prove an attempt wrote nothing. */
async function projectRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    projects: await tx.select().from(projects).where(eq(projects.organizationId, organizationId)),
    parcels: await tx
      .select()
      .from(projectParcels)
      .where(eq(projectParcels.organizationId, organizationId)),
    areas: await tx
      .select()
      .from(projectAreas)
      .where(eq(projectAreas.organizationId, organizationId)),
    phases: await tx
      .select()
      .from(projectPhases)
      .where(eq(projectPhases.organizationId, organizationId)),
    milestones: await tx
      .select()
      .from(projectMilestones)
      .where(eq(projectMilestones.organizationId, organizationId)),
    evidence: await tx
      .select()
      .from(milestoneEvidence)
      .where(eq(milestoneEvidence.organizationId, organizationId)),
    audit: await tx
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.organizationId, organizationId)),
  }
}

/** Every land row of an organization, to prove an attempt wrote nothing. */
async function landRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    parcels: await tx.select().from(parcels).where(eq(parcels.organizationId, organizationId)),
    stages: await tx
      .select()
      .from(titleStages)
      .where(eq(titleStages.organizationId, organizationId)),
    documents: await tx
      .select()
      .from(titleDocuments)
      .where(eq(titleDocuments.organizationId, organizationId)),
    versions: await tx
      .select()
      .from(titleDocumentVersions)
      .where(eq(titleDocumentVersions.organizationId, organizationId)),
    audit: await tx
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.organizationId, organizationId)),
  }
}

describe('isolation: a member limited to projects (decision 0030)', () => {
  it('sees land, companies and approvals of her project’s company only', () =>
    withRollback(async (tx) => {
      const w = await landWorld(tx)
      await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
      // An approver for every company, so Parkview's request can be made at all.
      await createMember(tx, w.org, { role: 'admin', name: 'Ope Martins' })
      const project = await createProject(tx, w.org, {
        entityId: w.lekki.id,
        name: 'Lekki Pearl Phase 1',
      })
      const aisha = await createMember(tx, w.org, {
        role: 'finance',
        name: 'Aisha Bello',
        projectIds: [project.id],
      })
      const ask = async (entityId: string, name: string) => {
        const parcel = await createParcel(tx, w.org, { entityId, name, status: 'acquired' })
        const enc = await createEncumbrance(tx, w.org, parcel, { recordedBy: w.ngozi.user })
        const sent = await w.client.land.encumbrances.requestClear({
          id: enc.id,
          expectedVersion: 1,
          clearedOn: '2026-11-20',
          evidence: { fileId: await w.file() },
          reason: 'Family withdrew the caveat',
        })
        return { parcel, requestId: sent.pendingRequestId ?? '' }
      }
      const lekki = await ask(w.lekki.id, 'Lekki plot')
      const parkview = await ask(w.parkview.id, 'Parkview plot')
      const client = w.as(aisha.user)
      expect((await client.entities.list({})).items.map((e) => e.name)).toEqual([
        'Lekki Pearl Estates Ltd',
      ])
      expect((await client.land.parcels.list({})).items.map((p) => p.name)).toEqual(['Lekki plot'])
      const waiting = await client.approvals.list({ tab: 'waiting' })
      expect(waiting.items.map((r) => r.id)).toEqual([lekki.requestId])
      const attempts: [string, () => Promise<unknown>][] = [
        ['entities.get', () => client.entities.get({ id: w.parkview.id })],
        ['land.parcels.get', () => client.land.parcels.get({ id: parkview.parcel.id })],
        ['approvals.get', () => client.approvals.get({ id: parkview.requestId })],
        [
          'approvals.decide',
          () => client.approvals.decide({ requestId: parkview.requestId, decision: 'approve' }),
        ],
      ]
      for (const [name, attempt] of attempts) {
        await expect(attempt(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const [request] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, parkview.requestId))
      expect(request?.status).toBe('pending')
    }))
})

describe('organization isolation: site diary (slice 2)', () => {
  it('answers not found for their entries, photos and issues, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const myEntity = await createEntity(tx, mine, { name: 'Lekki Pearl Estates Ltd' })
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const theirProject = await createProject(tx, theirs, {
        entityId: theirEntity.id,
        status: 'in_construction',
      })
      const ids = await diaryFixture(tx, theirs, theirProject.id)
      const before = await diaryRowsOf(tx, theirs.id)
      const { client } = clientAs(tx, mine.owner)
      for (const [name, call] of diaryCalls({ ...ids, user: mine.owner.id })) {
        await expect(call(client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // Their photo files can't go on my entry either.
      const myProject = await createProject(tx, mine, {
        entityId: myEntity.id,
        status: 'in_construction',
      })
      const [photo] = await tx
        .select({ fileId: diaryPhotos.fileId, thumbFileId: diaryPhotos.thumbFileId })
        .from(diaryPhotos)
        .where(eq(diaryPhotos.id, ids.photo))
      await expect(
        client.projects.diary.create({
          clientId: crypto.randomUUID(),
          expectedUserId: mine.owner.id,
          projectId: myProject.id,
          areaId: null,
          entryOn: lagosIsoDate(new Date()),
          workDone: 'Blockwork',
          workers: 3,
          delay: null,
          location: null,
          savedOnDeviceAt: new Date().toISOString(),
          queued: false,
          photos: [
            {
              position: 0,
              fileId: photo?.fileId ?? '',
              thumbFileId: photo?.thumbFileId ?? '',
              takenAt: null,
              timeSource: null,
              location: null,
              locationSource: 'none',
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
      expect(await diaryRowsOf(tx, theirs.id)).toEqual(before)
    }))

  it("never lists, counts or names another organization's diary or issues", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const theirProject = await createProject(tx, theirs, {
        entityId: theirEntity.id,
        status: 'in_construction',
      })
      await diaryFixture(tx, theirs, theirProject.id)
      const { client } = clientAs(tx, mine.owner)
      expect(await client.projects.diary.list({ projectId: theirProject.id })).toMatchObject({
        items: [],
        total: 0,
      })
      expect(await client.projects.issues.list({ entityId: theirEntity.id })).toMatchObject({
        total: 0,
        counts: { open: 0 },
      })
      expect((await client.projects.diary.setup({})).projects).toEqual([])
      const home = await client.projects.home({ view: 'pm', projectId: theirProject.id })
      expect(home.pm?.issues?.open).toBe(0)
      expect(home.pm?.onSite?.workersToday).toBe(0)
    }))
})

/** Every site diary row of an organization, to prove an attempt wrote nothing. */
async function diaryRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    entries: await tx
      .select()
      .from(diaryEntries)
      .where(eq(diaryEntries.organizationId, organizationId)),
    photos: await tx
      .select()
      .from(diaryPhotos)
      .where(eq(diaryPhotos.organizationId, organizationId)),
    issues: await tx
      .select()
      .from(projectIssues)
      .where(eq(projectIssues.organizationId, organizationId)),
    audit: await tx
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.organizationId, organizationId)),
  }
}

describe('organization isolation: BoQ, materials and rates (slice 3)', () => {
  it('answers not found for their materials, rates, items, BoQ and budget, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const myEntity = await createEntity(tx, mine, { name: 'Lekki Pearl Estates Ltd' })
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const ids = await costsFixture(tx, theirs, theirEntity.id)
      const before = await costsRowsOf(tx, theirs.id)
      const { client } = clientAs(tx, mine.owner)
      for (const [name, call] of costsCalls(ids)) {
        await expect(call(client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // Their material can't be linked from my project, nor their phase used.
      const { createProject: createProjectRow } = await import('./factories')
      const myProject = await createProjectRow(tx, mine, {
        entityId: myEntity.id,
        status: 'in_construction',
      })
      const mine1 = {
        projectId: myProject.id,
        phaseId: myProject.phaseOf('superstructure').id,
        description: 'Cement',
        unit: 'bag',
        quantity: '1',
        rate: '1',
      }
      await expect(
        client.projects.boq.addItem({ ...mine1, materialId: ids.material }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        client.projects.boq.addItem({ ...mine1, phaseId: ids.phase }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await costsRowsOf(tx, theirs.id)).toEqual(before)
    }))

  it("never lists or totals another organization's materials or budgets", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirEntity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      const ids = await costsFixture(tx, theirs, theirEntity.id)
      const { client } = clientAs(tx, mine.owner)
      expect(await client.projects.materials.list({})).toMatchObject({ items: [], total: 0 })
      expect(await client.projects.materials.options({})).toMatchObject({ items: [], total: 0 })
      // Their name is free here.
      await client.projects.materials.create({
        name: 'Cement for Victoria Gardens Phase 2',
        unit: 'bag',
        group: 'other',
      })
      const home = await client.projects.home({ view: 'executive', projectId: ids.project })
      expect(home.executive?.budget).toMatchObject({ items: [], total: 0 })
      expect(home.executive?.completion.percent).toBeNull()
    }))
})

/** Every BoQ and library row of an organization, to prove an attempt wrote nothing. */
async function costsRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    materials: await tx
      .select()
      .from(materials)
      .where(eq(materials.organizationId, organizationId)),
    rates: await tx
      .select()
      .from(materialRates)
      .where(eq(materialRates.organizationId, organizationId)),
    items: await tx.select().from(boqItems).where(eq(boqItems.organizationId, organizationId)),
    imports: await tx
      .select()
      .from(importJobs)
      .where(eq(importJobs.organizationId, organizationId)),
    importRows: await tx
      .select()
      .from(importJobRows)
      .where(eq(importJobRows.organizationId, organizationId)),
    phases: await tx
      .select()
      .from(projectPhases)
      .where(eq(projectPhases.organizationId, organizationId)),
    baselines: await tx
      .select()
      .from(budgetBaselines)
      .where(eq(budgetBaselines.organizationId, organizationId)),
    requests: await tx
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.organizationId, organizationId)),
    audit: await tx
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.organizationId, organizationId)),
  }
}

describe('organization isolation: vendors (slice 4 PR 2)', () => {
  it('answers not found for their vendors and registrations, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const vendor = await createVendor(tx, theirs, { rcNumber: 'RC 7000001' })
      const registration = await createRegistration(tx, theirs, vendor)
      const myCement = await createMaterial(tx, mine)
      const { client, storage } = clientAs(tx, mine.owner)
      // My own certificate upload: only their vendor stands between me and attaching it.
      const file = await createReadyFile(tx, mine, {
        uploadedBy: mine.owner,
        purpose: 'vendor_certificate',
        storage,
      })
      const before = await vendorRowsOf(tx, theirs.id)
      const calls = vendorCalls({
        vendor: vendor.id,
        registration: registration.id,
        material: myCement.id,
        file: file.id,
      })
      for (const [name, call] of calls) {
        await expect(call(client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await vendorRowsOf(tx, theirs.id)).toEqual(before)
      // My upload was never attached to anything.
      const [still] = await tx.select().from(files).where(eq(files.id, file.id))
      expect(still?.attachedAt).toBeNull()
    }))

  it("never lists another organization's vendors, and their names and RC numbers are free here", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      await createVendor(tx, theirs, { rcNumber: 'RC 7000002' })
      const { client } = clientAs(tx, mine.owner)
      expect(await client.projects.vendors.list({})).toMatchObject({ items: [], total: 0 })
      expect(await client.projects.vendors.options({})).toMatchObject({ items: [], total: 0 })
      await expect(
        client.projects.vendors.create({
          kind: 'company',
          name: 'BUA Distributors Ltd',
          roles: ['vendor'],
          trades: ['cement_blocks'],
          rcNumber: 'RC 7000002',
        }),
      ).resolves.toMatchObject({ name: 'BUA Distributors Ltd', rcNumber: 'RC 7000002' })
    }))
})

describe('organization isolation: requests and purchase orders (slice 4 PR 4)', () => {
  it('answers not found for their requests, request lines, POs and PO lines, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const project = await createProject(tx, theirs, { status: 'in_construction' })
      const item = await createBoqItem(tx, theirs, project, { phase: 'substructure' })
      const vendor = await createVendor(tx, theirs)
      const request = await createMaterialRequest(tx, theirs, project, {
        lines: [{ boqItemId: item.id }],
      })
      const draft = await createPurchaseOrder(tx, theirs, project, vendor)
      const issued = await createPurchaseOrder(tx, theirs, project, vendor, { status: 'approved' })
      // My own project, vendor and material: only their ids stand in the way.
      const myProject = await createProject(tx, mine, { status: 'in_construction' })
      const myVendor = await createVendor(tx, mine)
      const { client } = clientAs(tx, mine.owner)
      const before = await purchasingRowsOf(tx, theirs.id)
      const phaseId = myProject.phaseOf('substructure').id
      const line = { phaseId, description: 'Sand', unit: 'tonne', quantity: '1', rate: '1000' }
      const calls: [string, () => Promise<unknown>][] = [
        ['requests.get', () => client.projects.requests.get({ id: request.id })],
        [
          'requests.cancel',
          () => client.projects.requests.cancel({ id: request.id, reason: 'Mine' }),
        ],
        [
          'requests.create (their item)',
          () =>
            client.projects.requests.create({
              projectId: myProject.id,
              neededBy: '2099-01-01',
              lines: [{ boqItemId: item.id, quantity: '1' }],
            }),
        ],
        ['po.get', () => client.projects.po.get({ id: issued.id })],
        [
          'po.update',
          () =>
            client.projects.po.update({ id: draft.id, expectedVersion: 1, paymentTerms: 'Cash' }),
        ],
        ['po.send', () => client.projects.po.send({ id: draft.id, expectedVersion: 1 })],
        ['po.close', () => client.projects.po.close({ id: issued.id, reason: 'Mine now' })],
        ['po.cancel', () => client.projects.po.cancel({ id: draft.id, reason: 'Mine now' })],
        ['po.pdfLink', () => client.projects.po.pdfLink({ id: issued.id })],
        [
          'po.suggest (their project)',
          () =>
            client.projects.po.suggest({ projectId: project.id, lines: [{ boqItemId: item.id }] }),
        ],
        [
          'po.create (their vendor)',
          () =>
            client.projects.po.create({
              projectId: myProject.id,
              vendorId: vendor.id,
              deliverBy: '2099-01-01',
              lines: [line],
            }),
        ],
        [
          'po.create (their request line)',
          () =>
            client.projects.po.create({
              projectId: myProject.id,
              vendorId: myVendor.id,
              deliverBy: '2099-01-01',
              lines: [{ ...line, requestLineId: request.lines[0]?.id }],
            }),
        ],
        [
          'po.create (their BoQ item)',
          () =>
            client.projects.po.create({
              projectId: myProject.id,
              vendorId: myVendor.id,
              deliverBy: '2099-01-01',
              lines: [{ ...line, boqItemId: item.id }],
            }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await purchasingRowsOf(tx, theirs.id)).toEqual(before)
      expect((await client.projects.po.list({})).total).toBe(0)
      expect((await client.projects.requests.list({})).total).toBe(0)
      expect((await client.projects.po.list({ vendorId: vendor.id })).total).toBe(0)
    }))
})

describe('organization isolation: goods received (slice 4 PR 6)', () => {
  it('answers not found for their receipts, lines, photos and PO lines, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirProject = await createProject(tx, theirs, { status: 'in_construction' })
      const theirVendor = await createVendor(tx, theirs)
      const theirPo = await createPurchaseOrder(tx, theirs, theirProject, theirVendor, {
        status: 'approved',
      })
      const receipt = await createGoodsReceipt(tx, theirs, theirPo, {
        lines: [{ accepted: '500' }],
      })
      const myProject = await createProject(tx, mine, { status: 'in_construction' })
      const myVendor = await createVendor(tx, mine)
      const myPo = await createPurchaseOrder(tx, mine, myProject, myVendor, { status: 'approved' })
      const storage = createMemoryStorage()
      const { client } = clientAs(tx, mine.owner, { storage })
      const before = await goodsRowsOf(tx, theirs.id)
      const myPhotos = () =>
        createPhotoFiles(tx, mine, { uploadedBy: mine.owner, storage, purpose: 'delivery_note' })
      const receive = async (purchaseOrderId: string, poLineId: string) =>
        client.projects.goods.receive({
          clientId: crypto.randomUUID(),
          expectedUserId: mine.owner.id,
          purchaseOrderId,
          receivedOn: lagosTodayIso(),
          savedOnDeviceAt: new Date().toISOString(),
          queued: false,
          signedForBy: 'Site storekeeper',
          lines: [{ poLineId, accepted: '10' }],
          photos: [await myPhotos()],
        })
      const calls: [string, () => Promise<unknown>][] = [
        ['goods.get', () => client.projects.goods.get({ id: receipt.id })],
        ['goods.photoLinks', () => client.projects.goods.photoLinks({ receiptId: receipt.id })],
        [
          'goods.get (their line id)',
          () => client.projects.goods.get({ id: receipt.lines[0]?.id ?? '' }),
        ],
        [
          'goods.get (their photo id)',
          () => client.projects.goods.get({ id: receipt.photos[0]?.id ?? '' }),
        ],
        [
          'goods.reverse',
          () =>
            client.projects.goods.reverse({ id: receipt.id, reason: 'Entered on the wrong PO' }),
        ],
        ['goods.receive (their PO)', () => receive(theirPo.id, theirPo.lines[0]?.id ?? '')],
        [
          'goods.receive (their PO line on my PO)',
          () => receive(myPo.id, theirPo.lines[0]?.id ?? ''),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await goodsRowsOf(tx, theirs.id)).toEqual(before)
      expect(await goodsRowsOf(tx, mine.id)).toEqual({ receipts: [], lines: [], photos: [] })
      expect(await client.projects.goods.list({})).toMatchObject({ items: [], total: 0 })
      expect(await client.projects.goods.list({ purchaseOrderId: theirPo.id })).toMatchObject({
        items: [],
        total: 0,
      })
      const setup = await client.projects.goods.setup({})
      expect(setup.openPos.map((p) => p.id)).toEqual([myPo.id])
    }))

  it('treats their delivery-note photos as unavailable, never attaching them', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirProject = await createProject(tx, theirs, { status: 'in_construction' })
      const theirVendor = await createVendor(tx, theirs)
      const theirPo = await createPurchaseOrder(tx, theirs, theirProject, theirVendor, {
        status: 'approved',
      })
      const theirs1 = await createGoodsReceipt(tx, theirs, theirPo, {
        lines: [{ accepted: '500' }],
      })
      const myProject = await createProject(tx, mine, { status: 'in_construction' })
      const myVendor = await createVendor(tx, mine)
      const myPo = await createPurchaseOrder(tx, mine, myProject, myVendor, { status: 'approved' })
      const { client } = clientAs(tx, mine.owner, { storage: createMemoryStorage() })
      const stolen = theirs1.photos[0]
      await expect(
        client.projects.goods.receive({
          clientId: crypto.randomUUID(),
          expectedUserId: mine.owner.id,
          purchaseOrderId: myPo.id,
          receivedOn: lagosTodayIso(),
          savedOnDeviceAt: new Date().toISOString(),
          queued: false,
          signedForBy: 'Site storekeeper',
          lines: [{ poLineId: myPo.lines[0]?.id ?? '', accepted: '10' }],
          photos: [{ fileId: stolen?.fileId ?? '', thumbFileId: stolen?.thumbFileId ?? '' }],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
      expect((await goodsRowsOf(tx, mine.id)).receipts).toEqual([])
    }))
})

/** Every goods-received row of an organization, to prove an attempt wrote nothing. */
async function goodsRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    receipts: await tx
      .select()
      .from(goodsReceipts)
      .where(eq(goodsReceipts.organizationId, organizationId)),
    lines: await tx
      .select()
      .from(goodsReceiptLines)
      .where(eq(goodsReceiptLines.organizationId, organizationId)),
    photos: await tx
      .select()
      .from(goodsReceiptPhotos)
      .where(eq(goodsReceiptPhotos.organizationId, organizationId)),
  }
}

/** Every request and PO row of an organization, to prove an attempt wrote nothing. */
async function purchasingRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    requests: await tx
      .select()
      .from(materialRequests)
      .where(eq(materialRequests.organizationId, organizationId)),
    requestLines: await tx
      .select()
      .from(materialRequestLines)
      .where(eq(materialRequestLines.organizationId, organizationId)),
    pos: await tx
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.organizationId, organizationId)),
    poLines: await tx
      .select()
      .from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.organizationId, organizationId)),
  }
}

/** Every vendor row of an organization, to prove an attempt wrote nothing. */
async function vendorRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    contacts: await tx.select().from(contacts).where(eq(contacts.organizationId, organizationId)),
    profiles: await tx
      .select()
      .from(vendorProfiles)
      .where(eq(vendorProfiles.organizationId, organizationId)),
    registrations: await tx
      .select()
      .from(vendorRegistrations)
      .where(eq(vendorRegistrations.organizationId, organizationId)),
    rates: await tx
      .select()
      .from(materialRates)
      .where(eq(materialRates.organizationId, organizationId)),
    audit: await tx
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.organizationId, organizationId)),
  }
}

describe('organization isolation: Sales units and price lists (slice 1)', () => {
  it('answers not found for their projects, types, units and lists, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirProject = await createProject(tx, theirs, { status: 'in_construction' })
      const theirType = await createUnitType(tx, theirs, theirProject)
      const {
        units: [theirUnit],
      } = await createUnits(tx, theirs, theirProject, { type: theirType })
      const theirDraft = await createPriceList(tx, theirs, theirProject, {
        effectiveFrom: '2099-01-01',
        prices: [{ typeId: theirType.id, price: '1000' }],
      })
      const myProject = await createProject(tx, mine, { status: 'in_construction' })
      const myType = await createUnitType(tx, mine, myProject)
      const { client } = clientAs(tx, mine.owner)
      const before = await salesRowsOf(tx, theirs.id)
      const unitId = theirUnit?.id ?? ''
      const listFields = { name: 'Mine now', effectiveFrom: '2099-01-01' }
      const calls: [string, () => Promise<unknown>][] = [
        ['unitTypes.list', () => client.sales.unitTypes.list({ projectId: theirProject.id })],
        [
          'unitTypes.create',
          () =>
            client.sales.unitTypes.create({
              projectId: theirProject.id,
              name: 'Mine',
              kind: 'plot',
              sizeSqm: '600',
            }),
        ],
        [
          'unitTypes.update',
          () => client.sales.unitTypes.update({ id: theirType.id, name: 'Mine' }),
        ],
        ['unitTypes.remove', () => client.sales.unitTypes.remove({ id: theirType.id })],
        [
          'units.preview',
          () =>
            client.sales.units.preview({
              projectId: theirProject.id,
              rows: [{ from: 'Z-01', typeId: theirType.id }],
            }),
        ],
        [
          'units.bulkCreate (their project)',
          () =>
            client.sales.units.bulkCreate({
              projectId: theirProject.id,
              rows: [{ from: 'Z-01', typeId: theirType.id }],
            }),
        ],
        [
          'units.bulkCreate (their type)',
          () =>
            client.sales.units.bulkCreate({
              projectId: myProject.id,
              rows: [{ from: 'Z-01', typeId: theirType.id }],
            }),
        ],
        ['units.grid', () => client.sales.units.grid({ projectId: theirProject.id })],
        ['units.get', () => client.sales.units.get({ id: unitId })],
        [
          'units.update',
          () => client.sales.units.update({ id: unitId, expectedVersion: 1, notes: 'x' }),
        ],
        [
          'units.setReleased',
          () => client.sales.units.setReleased({ ids: [unitId], released: false }),
        ],
        ['units.archive', () => client.sales.units.archive({ id: unitId })],
        ['units.restore', () => client.sales.units.restore({ id: unitId })],
        ['units.activity', () => client.sales.units.activity({ id: unitId })],
        ['priceLists.list', () => client.sales.priceLists.list({ projectId: theirProject.id })],
        [
          'priceLists.overview',
          () => client.sales.priceLists.overview({ projectId: theirProject.id }),
        ],
        ['priceLists.get', () => client.sales.priceLists.get({ id: theirDraft.id })],
        [
          'priceLists.create (their project)',
          () => client.sales.priceLists.create({ projectId: theirProject.id, ...listFields }),
        ],
        [
          'priceLists.create (their type)',
          () =>
            client.sales.priceLists.create({
              projectId: myProject.id,
              ...listFields,
              prices: [{ typeId: theirType.id, price: '1000' }],
            }),
        ],
        [
          'priceLists.create (their unit)',
          () =>
            client.sales.priceLists.create({
              projectId: myProject.id,
              ...listFields,
              prices: [{ typeId: myType.id, price: '1000' }],
              unitPrices: [{ unitId, price: '1000' }],
            }),
        ],
        [
          'priceLists.update',
          () =>
            client.sales.priceLists.update({
              id: theirDraft.id,
              expectedVersion: 1,
              ...listFields,
            }),
        ],
        ['priceLists.remove', () => client.sales.priceLists.remove({ id: theirDraft.id })],
        [
          'priceLists.send',
          () => client.sales.priceLists.send({ id: theirDraft.id, expectedVersion: 1 }),
        ],
        [
          'approvals.preview (their list)',
          () =>
            client.approvals.preview({
              actionKey: 'sales.price_list.approve',
              subject: { type: 'price_list', id: theirDraft.id },
            }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await salesRowsOf(tx, theirs.id)).toEqual(before)
      expect((await client.sales.units.list({})).total).toBe(0)
      expect((await client.sales.units.list({ projectId: theirProject.id })).total).toBe(0)
      const home = await client.sales.home({ projectId: theirProject.id })
      expect(home).toMatchObject({ availability: [], unitsAvailable: { count: 0 } })
      expect((await client.sales.home({ entityId: theirProject.entityId })).availability).toEqual(
        [],
      )
    }))
})

describe('organization isolation: price sheet and branding (Sales slice 3)', () => {
  it('answers not found for their projects, links and companies, writing nothing', () =>
    withRollback(async (tx) => {
      const theirs = await priceSheetWorld(tx)
      const { link } = await createLink(await theirs.ctxOf(theirs.grace.user), theirs.vg.id)
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client } = clientAs(tx, mine.owner)
      const rows = async () => ({
        links: await tx
          .select()
          .from(priceSheetLinks)
          .where(eq(priceSheetLinks.organizationId, theirs.org.id)),
        brands: await tx
          .select()
          .from(brandings)
          .where(eq(brandings.organizationId, theirs.org.id)),
      })
      const before = await rows()
      const projectId = theirs.vg.id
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
      const calls: [string, () => Promise<unknown>][] = [
        ['priceSheet.get', () => client.sales.priceSheet.get({ projectId })],
        ['priceSheet.html', () => client.sales.priceSheet.html({ projectId })],
        ['priceSheet.pdf', () => client.sales.priceSheet.pdf({ projectId })],
        ['priceSheet.createLink', () => client.sales.priceSheet.createLink({ projectId })],
        ['priceSheet.turnOffLink', () => client.sales.priceSheet.turnOffLink({ projectId })],
        ['priceSheet.restoreLink', () => client.sales.priceSheet.restoreLink({ linkId: link.id })],
        [
          'priceSheet.combined',
          () =>
            client.sales.priceSheet.combined({ entityId: theirs.victoria.id, projectIds: 'all' }),
        ],
        [
          'priceSheet.combinedPdf',
          () =>
            client.sales.priceSheet.combinedPdf({
              entityId: theirs.victoria.id,
              projectIds: 'all',
            }),
        ],
        [
          'branding.get (their company)',
          () => client.branding.get({ entityId: theirs.victoria.id }),
        ],
        [
          'branding.saveCompany',
          () => client.branding.saveCompany({ entityId: theirs.victoria.id, mode: 'same' }),
        ],
        [
          'branding.preview (their company)',
          () => client.branding.preview({ ...draft, entityId: theirs.victoria.id }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await rows()).toEqual(before)
    }))
})

describe('organization isolation: application forms (Sales slice 4)', () => {
  it('answers not found for their applications, projects, units and companies, writing nothing', () =>
    withRollback(async (tx) => {
      const theirs = await applicationsWorld(tx)
      const sent = await theirs.send()
      const waiting = await theirs.send({ name: 'Emeka Obi' })
      await submitForTest(tx, {
        id: waiting.application.id,
        organizationId: theirs.org.id,
        projectId: theirs.vg.id,
      })
      const theirUnit = await theirs.unitId('A-01')
      const theirPlan = await createPlanTemplate(tx, theirs.org, { name: '24 months' })
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const myCompany = await createEntity(tx, mine, { name: 'My Homes Ltd' })
      const myProject = await createProject(tx, mine, { entityId: myCompany.id, name: 'My Estate' })
      const { client } = clientAs(tx, mine.owner)
      const theirBuyer = await createBuyer(tx, theirs.org, { name: 'Chidi Eze' })
      // A second developer with an application of its own waiting, for Accept's contact.
      const myWorld = await applicationsWorld(tx)
      const myWaiting = await myWorld.send({ name: 'Ada Mine' })
      await submitForTest(tx, {
        id: myWaiting.application.id,
        organizationId: myWorld.org.id,
        projectId: myWorld.vg.id,
      })
      const mineClient = clientAs(tx, myWorld.olumide.user).client
      const rows = async () => ({
        applications: await tx
          .select()
          .from(salesApplications)
          .where(eq(salesApplications.organizationId, theirs.org.id)),
        buyers: await tx
          .select()
          .from(buyerProfiles)
          .where(eq(buyerProfiles.organizationId, theirs.org.id)),
        options: await tx
          .select()
          .from(applicationFormOptions)
          .where(eq(applicationFormOptions.organizationId, theirs.org.id)),
      })
      const before = await rows()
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
      const calls: [string, () => Promise<unknown>][] = [
        ['applications.send', () => client.sales.applications.send({ projectId: theirs.vg.id })],
        [
          'applications.send (their unit on my project)',
          () =>
            client.sales.applications.send({
              projectId: myProject.id,
              interest: { unitId: theirUnit },
            }),
        ],
        [
          'applications.send (their plan on my project)',
          () =>
            client.sales.applications.send({
              projectId: myProject.id,
              planTemplateId: theirPlan.id,
            }),
        ],
        [
          'applications.resend',
          () => client.sales.applications.resend({ id: sent.application.id }),
        ],
        [
          'applications.withdraw',
          () => client.sales.applications.withdraw({ id: sent.application.id }),
        ],
        ['applications.get', () => client.sales.applications.get({ id: waiting.application.id })],
        [
          'applications.decline',
          () =>
            client.sales.applications.decline({
              id: waiting.application.id,
              expectedVersion: 2,
              reason: 'incomplete',
            }),
        ],
        [
          'applications.accept',
          () =>
            client.sales.applications.accept({
              id: waiting.application.id,
              expectedVersion: 2,
              as: { mode: 'new' },
            }),
        ],
        [
          'applications.accept (their contact for my application)',
          () =>
            mineClient.sales.applications.accept({
              id: myWaiting.application.id,
              expectedVersion: 2,
              as: { mode: 'existing', contactId: theirBuyer.id },
            }),
        ],
        [
          'applications.scanLink',
          () => client.sales.applications.scanLink({ id: waiting.application.id, kind: 'id_scan' }),
        ],
        [
          'applications.forBuyer',
          () => client.sales.applications.forBuyer({ contactId: theirBuyer.id }),
        ],
        [
          'applications.blankPdf',
          () => client.sales.applications.blankPdf({ projectId: theirs.vg.id }),
        ],
        [
          'applicationForm.get',
          () => client.sales.applicationForm.get({ entityId: theirs.victoria.id }),
        ],
        [
          'applicationForm.save',
          () =>
            client.sales.applicationForm.save({
              entityId: theirs.victoria.id,
              expectedVersion: 0,
              ...draft,
            }),
        ],
        [
          'applicationForm.preview',
          () => client.sales.applicationForm.preview({ entityId: theirs.victoria.id, draft }),
        ],
        [
          'applicationForm.preview (their saved form)',
          () => client.sales.applicationForm.preview({ entityId: theirs.victoria.id }),
        ],
        [
          'applicationForm.pdf',
          () => client.sales.applicationForm.pdf({ entityId: theirs.victoria.id }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const listed = await client.sales.applications.list({ q: 'Emeka' })
      expect(listed).toMatchObject({ total: 0, toReview: 0, items: [] })
      // The badge: their project or company counts nothing of theirs.
      for (const input of [{}, { projectId: theirs.vg.id }, { entityId: theirs.victoria.id }]) {
        expect(await client.sales.applications.toReviewCount(input)).toEqual({ count: 0 })
      }
      expect((await client.sales.home({})).queue.applications).toEqual([])
      expect(await rows()).toEqual(before)
    }))
})

/** Every Sales row of an organization, to prove an attempt wrote nothing. */
async function salesRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    types: await tx.select().from(unitTypes).where(eq(unitTypes.organizationId, organizationId)),
    units: await tx.select().from(units).where(eq(units.organizationId, organizationId)),
    lists: await tx.select().from(priceLists).where(eq(priceLists.organizationId, organizationId)),
    prices: await tx
      .select()
      .from(priceListPrices)
      .where(eq(priceListPrices.organizationId, organizationId)),
  }
}

describe('organization isolation: buyers and KYC (Sales slice 2)', () => {
  it('answers not found for their contacts, buyers and KYC, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const chidi = await createBuyer(tx, theirs)
      const { scan } = await createKyc(tx, theirs, chidi, { savedBy: theirs.owner })
      const { client, storage } = clientAs(tx, mine.owner)
      const myBuyer = await createBuyer(tx, mine, { name: 'Ada Obi', phone: '+2348030000003' })
      const myScan = await createKycFile(tx, mine, { uploadedBy: mine.owner, storage })
      const before = await buyerRowsOf(tx, theirs.id)
      const kycAt = { contactId: chidi.id, expectedVersion: 2 }
      const calls: [string, () => Promise<unknown>][] = [
        ['contacts.get', () => client.sales.contacts.get({ id: chidi.id })],
        ['contacts.activity', () => client.sales.contacts.activity({ id: chidi.id })],
        [
          'buyers.create (their contact)',
          () => client.sales.buyers.create({ contactId: chidi.id, country: 'NG' }),
        ],
        [
          'buyers.update',
          () => client.sales.buyers.update({ id: chidi.id, expectedVersion: 1, city: 'Leeds' }),
        ],
        ['buyers.archive', () => client.sales.buyers.archive({ id: chidi.id })],
        ['buyers.restore', () => client.sales.buyers.restore({ id: chidi.id })],
        ['kyc.get', () => client.sales.kyc.get({ contactId: chidi.id })],
        [
          'kyc.save',
          () =>
            client.sales.kyc.save({ ...kycAt, occupation: 'Mine now', idScanFileId: myScan.id }),
        ],
        ['kyc.verify', () => client.sales.kyc.verify(kycAt)],
        ['kyc.flag', () => client.sales.kyc.flag({ ...kycAt, note: 'Not ours' })],
        ['kyc.fileLink', () => client.sales.kyc.fileLink({ contactId: chidi.id, fileId: scan.id })],
        [
          'kyc.fileLink (their file, my buyer)',
          () => client.sales.kyc.fileLink({ contactId: myBuyer.id, fileId: scan.id }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // Their file on my buyer: the same answer as any file I can't use.
      await expect(
        client.sales.kyc.save({ contactId: myBuyer.id, expectedVersion: 1, idScanFileId: scan.id }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
      expect(await buyerRowsOf(tx, theirs.id)).toEqual(before)
      const [still] = await tx.select().from(files).where(eq(files.id, myScan.id))
      expect(still?.attachedAt).toBeNull()
    }))

  it("never lists or matches another organization's contacts", () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      await createBuyer(tx, theirs, { email: 'chidi.eze@gmail.com' })
      await createVendor(tx, theirs, { phone: '0803 000 4101', rcNumber: 'RC 7000003' })
      const { client } = clientAs(tx, mine.owner)
      expect(await client.sales.contacts.list({})).toMatchObject({ items: [], total: 0 })
      expect(await client.sales.buyers.list({})).toMatchObject({ items: [], total: 0 })
      for (const keys of [
        { phone: '+447911123456' },
        { email: 'chidi.eze@gmail.com' },
        { phone: '+2348030004101' },
        { rcNumber: 'RC 7000003' },
      ]) {
        expect(await client.sales.contacts.match(keys)).toEqual({ matches: [] })
      }
      await expect(
        client.sales.buyers.create({
          kind: 'individual',
          name: 'Chidi Eze',
          phone: '+447911123456',
          country: 'GB',
        }),
      ).resolves.toMatchObject({ name: 'Chidi Eze' })
    }))
})

/** Every buyer and KYC row of an organization, to prove an attempt wrote nothing. */
async function buyerRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    contacts: await tx.select().from(contacts).where(eq(contacts.organizationId, organizationId)),
    profiles: await tx
      .select()
      .from(buyerProfiles)
      .where(eq(buyerProfiles.organizationId, organizationId)),
    kyc: await tx.select().from(buyerKyc).where(eq(buyerKyc.organizationId, organizationId)),
    documents: await tx
      .select()
      .from(buyerKycDocuments)
      .where(eq(buyerKycDocuments.organizationId, organizationId)),
    reviews: await tx
      .select()
      .from(buyerKycReviews)
      .where(eq(buyerKycReviews.organizationId, organizationId)),
    audit: await tx
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.organizationId, organizationId)),
  }
}

describe('organization isolation: payment plan templates (payments slice 1)', () => {
  it('answers not found for their templates and projects, writing nothing', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const theirProject = await createProject(tx, theirs)
      const theirDefault = await createPlanTemplate(tx, theirs, {
        name: '12 months',
        isDefault: true,
      })
      const theirs24 = await createPlanTemplate(tx, theirs, {
        name: '24 months',
        projectIds: [theirProject.id],
      })
      const theirRetired = await createPlanTemplate(tx, theirs, { name: 'Old', retired: true })
      await createPlanTemplate(tx, mine, { name: 'Mine', isDefault: true })
      const { client } = clientAs(tx, mine.owner)
      const before = await planRowsOf(tx, theirs.id)
      const fields = { name: '24 months', depositMinPercent: '30', maxMonths: 24 }
      const calls: [string, () => Promise<unknown>][] = [
        ['forProject', () => client.sales.planTemplates.forProject({ projectId: theirProject.id })],
        [
          'update',
          () =>
            client.sales.planTemplates.update({ id: theirs24.id, expectedVersion: 1, ...fields }),
        ],
        ['retire', () => client.sales.planTemplates.retire({ id: theirs24.id })],
        ['restore', () => client.sales.planTemplates.restore({ id: theirRetired.id })],
        ['remove', () => client.sales.planTemplates.remove({ id: theirs24.id })],
        ['setDefault', () => client.sales.planTemplates.setDefault({ id: theirs24.id })],
        [
          'remove (their default)',
          () => client.sales.planTemplates.remove({ id: theirDefault.id }),
        ],
        [
          'create on their project',
          () =>
            client.sales.planTemplates.create({
              ...fields,
              name: 'Mine too',
              projectIds: [theirProject.id],
            }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await planRowsOf(tx, theirs.id)).toEqual(before)
      const listed = await client.sales.planTemplates.list({})
      expect(listed.items.map((t) => t.name)).toEqual(['Mine'])
      expect((await client.sales.planTemplates.list({ status: 'retired' })).total).toBe(0)
    }))
})

/** Every payment plan row of an organization, to prove an attempt wrote nothing. */
async function planRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    templates: await tx
      .select()
      .from(paymentPlanTemplates)
      .where(eq(paymentPlanTemplates.organizationId, organizationId)),
    projects: await tx
      .select()
      .from(paymentPlanTemplateProjects)
      .where(eq(paymentPlanTemplateProjects.organizationId, organizationId)),
  }
}

describe('isolation: receipts, bank accounts and held cash (payments slice 2)', () => {
  it('answers NOT_FOUND for every receipt, account and held cash of another organization, and writes nothing', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const paid = await w.record(w.tunde.user, sub, '1000000.00')
      const held = await w.record(w.tunde.user, sub, '6000000.00', { method: 'cash' })
      const mine = await createOrganization(tx)
      const myEntity = await createEntity(tx, mine, { name: 'Mine Ltd' })
      const { client, mailer } = clientAs(tx, mine.owner)
      const before = await receiptRowsOf(tx, w.org.id)
      const fields = {
        entityId: w.victoria.id,
        bankCode: '035',
        bankName: 'Wema Bank',
        accountName: 'Mine',
        accountNumber: '2222222222',
        currency: 'NGN' as const,
        showOnLetters: true,
      }
      const calls: [string, () => Promise<unknown>][] = [
        ['draft', () => client.finance.receipts.draft({ subscriptionId: sub })],
        ['record', async () => client.finance.receipts.record(await w.input(sub, '5.00'))],
        ['get', () => client.finance.receipts.get({ id: paid.receipt.id })],
        ['pdfLink', () => client.finance.receipts.pdfLink({ id: paid.receipt.id })],
        ['email', () => client.finance.receipts.email({ id: paid.receipt.id })],
        [
          'reverse',
          () =>
            client.finance.receipts.reverse({
              id: paid.receipt.id,
              reason: 'other',
              note: 'Not ours at all',
            }),
        ],
        ['heldCash.get', () => client.finance.heldCash.get({ id: held.receipt.id })],
        [
          'heldCash.clear',
          () => client.finance.heldCash.clear({ id: held.receipt.id, note: 'Not ours at all' }),
        ],
        ['account create on their company', () => client.finance.collectionAccounts.create(fields)],
        [
          'account update',
          () =>
            client.finance.collectionAccounts.update({
              ...fields,
              entityId: myEntity.id,
              id: w.wema,
              expectedVersion: 1,
            }),
        ],
        ['account archive', () => client.finance.collectionAccounts.archive({ id: w.access })],
        ['account restore', () => client.finance.collectionAccounts.restore({ id: w.access })],
        // B7: whether a change to their account would need their Owner, by account or company.
        [
          'bank account approval preview',
          () =>
            client.approvals.preview({
              actionKey: 'finance.bank_account.show',
              subject: { type: 'collection_account', id: w.wema },
            }),
        ],
        [
          'new bank account approval preview',
          () =>
            client.approvals.preview({
              actionKey: 'finance.bank_account.show',
              subject: { type: 'collection_account_company', id: w.victoria.id },
            }),
        ],
        ['sales receipts', () => client.sales.subscriptions.receipts({ subscriptionId: sub })],
        ['statement pdf', () => client.finance.statements.pdf({ subscriptionId: sub })],
        ['statement email', () => client.finance.statements.email({ subscriptionId: sub })],
        [
          'sales receiptLink',
          () =>
            client.sales.subscriptions.receiptLink({
              subscriptionId: sub,
              receiptId: paid.receipt.id,
            }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await receiptRowsOf(tx, w.org.id)).toEqual(before)
      expect(mailer.messages).toEqual([])
      expect((await client.finance.receipts.list({})).total).toBe(0)
      expect((await client.finance.heldCash.list({})).items).toEqual([])
      expect((await client.finance.collectionAccounts.list({})).total).toBe(0)
      expect((await client.finance.receipts.subscriptions({ q: 'Adaeze' })).items).toEqual([])
    }))
})

/** Every receipt-side row of an organization, to prove an attempt wrote nothing. */
async function receiptRowsOf(tx: Parameters<typeof createParcel>[0], organizationId: string) {
  return {
    receipts: await tx.select().from(receipts).where(eq(receipts.organizationId, organizationId)),
    accounts: await tx
      .select()
      .from(collectionAccounts)
      .where(eq(collectionAccounts.organizationId, organizationId)),
  }
}

describe('organization isolation: sales register imports (Sales slice 5)', () => {
  it("answers not found for another organization's register jobs, writing nothing", () =>
    withRollback(async (tx) => {
      const { registerWorld, soldRow, stage } = await import(
        '@/modules/sales/register-import/register-import.test-world'
      )
      const w = await registerWorld(tx)
      const staged = await stage(w.client(), w.vg.id, [soldRow(1)])
      await w.client().sales.registerImport.check({ jobId: staged })
      const done = await stage(w.client(), w.vg.id, [soldRow(2)], { sha: 'd'.repeat(64) })
      await w.client().sales.registerImport.check({ jobId: done })
      await w.client().sales.registerImport.commit({ jobId: done })
      const before = {
        jobs: await tx.select().from(importJobs).where(eq(importJobs.organizationId, w.org.id)),
        rows: await tx
          .select()
          .from(importJobRows)
          .where(eq(importJobRows.organizationId, w.org.id)),
        subscriptions: await tx
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.organizationId, w.org.id)),
      }
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client } = clientAs(tx, mine.owner)
      const r = client.sales.registerImport
      const calls: [string, () => Promise<unknown>][] = [
        [
          'start',
          () =>
            r.start({
              projectId: w.vg.id,
              fileName: 'x.xlsx',
              fileBytes: 1,
              fileSha256: 'a'.repeat(64),
              headerRow: 1,
              mapping: { unitNumber: 'A', unitType: 'B' },
              rowCount: 1,
            }),
        ],
        ['addRows', () => r.addRows({ jobId: staged, rows: [{ rowNumber: 2, cells: {} }] })],
        ['check', () => r.check({ jobId: staged })],
        ['rows', () => r.rows({ jobId: staged, page: 1, pageSize: 10 })],
        [
          'fixRow',
          () => r.fixRow({ jobId: staged, rowNumber: 2, version: 1, fix: { kind: 'skip' } }),
        ],
        [
          'fixGroup',
          () =>
            r.fixGroup({
              jobId: staged,
              kind: 'asAt',
              key: 'missing',
              fix: { date: lagosTodayIso() },
            }),
        ],
        ['commit', () => r.commit({ jobId: staged })],
        ['discard', () => r.discard({ jobId: staged })],
        ['list', () => r.list({ projectId: w.vg.id, page: 1, pageSize: 10 })],
        ['undo', () => r.undo({ jobId: done })],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect({
        jobs: await tx.select().from(importJobs).where(eq(importJobs.organizationId, w.org.id)),
        rows: await tx
          .select()
          .from(importJobRows)
          .where(eq(importJobRows.organizationId, w.org.id)),
        subscriptions: await tx
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.organizationId, w.org.id)),
      }).toEqual(before)
    }))

  it('hides a project outside an admin’s companies', () =>
    withRollback(async (tx) => {
      const { registerWorld, soldRow, stage } = await import(
        '@/modules/sales/register-import/register-import.test-world'
      )
      const w = await registerWorld(tx)
      // Funmi is an admin of Parkview only: Victoria Gardens is not hers to import into.
      await expect(stage(w.client(w.funmi.user), w.vg.id, [soldRow(1)])).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const jobId = await stage(w.client(), w.vg.id, [soldRow(1)])
      await w.client().sales.registerImport.check({ jobId })
      await w.client().sales.registerImport.commit({ jobId })
      await expect(
        w.client(w.funmi.user).sales.registerImport.undo({ jobId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        w
          .client(w.funmi.user)
          .sales.registerImport.list({ projectId: w.vg.id, page: 1, pageSize: 10 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('organization isolation: allocation (Sales slice 6)', () => {
  it("answers not found for another organization's allocation and its letters, writing nothing", () =>
    withRollback(async (tx) => {
      const { allocationWorld, TO_FIFTY } = await import(
        '@/modules/sales/allocation/allocation.test-world'
      )
      const { unitAllocations } = await import('@/db/schema')
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await w.allocate({ emailLetter: false })
      const before = await tx
        .select()
        .from(unitAllocations)
        .where(eq(unitAllocations.organizationId, w.org.id))
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const subs = clientAs(tx, mine.owner).client.sales.subscriptions
      const version = await w.version()
      const calls: [string, () => Promise<unknown>][] = [
        [
          'allocate',
          () => subs.allocate({ id: w.sub, expectedVersion: version, emailLetter: false }),
        ],
        [
          'reissueAllocation',
          () =>
            subs.reissueAllocation({
              id: w.sub,
              expectedVersion: version,
              reason: 'Not ours',
              emailLetter: false,
            }),
        ],
        ['letterLink', () => subs.letterLink({ id: w.sub, kind: 'allocation_letter' })],
        ['emailLetter', () => subs.emailLetter({ id: w.sub, kind: 'allocation_letter' })],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(
        await tx.select().from(unitAllocations).where(eq(unitAllocations.organizationId, w.org.id)),
      ).toEqual(before)
      expect((await subs.list({ chip: 'ready_to_allocate' })).total).toBe(0)
    }))
})

describe('organization isolation: signed contracts (Sales slice 6)', () => {
  it("answers not found for another organization's sale and contract versions, writing nothing", () =>
    withRollback(async (tx) => {
      const { contractsWorld } = await import('@/modules/sales/contracts/contracts.test-world')
      const { salesContractVersions } = await import('@/db/schema')
      const w = await contractsWorld(tx)
      const v = await w.add()
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const contracts = clientAs(tx, mine.owner, { storage: w.storage }).client.sales.contracts
      const theirFile = await createReadyFile(tx, mine, {
        uploadedBy: mine.owner,
        storage: w.storage,
        purpose: 'sales_contract',
      })
      const calls: [string, () => Promise<unknown>][] = [
        ['list', () => contracts.list({ subscriptionId: w.sub })],
        ['add', () => contracts.add({ subscriptionId: w.sub, fileId: theirFile.id })],
        ['link', () => contracts.link({ id: v.id })],
        ['remove', () => contracts.remove({ id: v.id, reason: 'Not ours' })],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // Another organization's file id on our own sale is only ever "unavailable".
      await expect(
        w.contracts().add({ subscriptionId: w.sub, fileId: theirFile.id }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
      const kept = await tx
        .select({ id: salesContractVersions.id })
        .from(salesContractVersions)
        .where(eq(salesContractVersions.organizationId, w.org.id))
      expect(kept).toEqual([{ id: v.id }])
    }))
})

describe('organization isolation: overdue buyers and calls (Sales slice 7)', {
  timeout: 30_000,
}, () => {
  it("answers not found for another organization's sale, lists none of it, and writes nothing", () =>
    withRollback(async (tx) => {
      const { overdueWorld } = await import('@/modules/sales/overdue/overdue.test-world')
      const { salesCalls } = await import('@/db/schema')
      const w = await overdueWorld(tx)
      const theirCall = await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'reached',
        note: 'Call back on Monday',
      })
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client } = clientAs(tx, mine.owner)
      const calls: [string, () => Promise<unknown>][] = [
        [
          'calls.log',
          () => client.sales.calls.log({ subscriptionId: w.sales.adaVg, outcome: 'reached' }),
        ],
        ['calls.history', () => client.sales.calls.history({ subscriptionId: w.sales.adaVg })],
        ['calls.removeNote', () => client.sales.calls.removeNote({ callId: theirCall.id })],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // Their company or project named in the filters: empty, never an error.
      for (const input of [
        {},
        { entityId: w.victoria.id },
        { projectId: w.vg.id },
        { q: 'Adaeze' },
      ]) {
        expect(await client.sales.overdue.list(input)).toMatchObject({ items: [], total: 0 })
      }
      const home = await client.sales.home({ entityId: w.victoria.id })
      expect(home.overdue).toMatchObject({ sales: 0, buyers: 0 })
      expect(home.overduePanel).toEqual([])
      expect(home.queue.promises).toEqual([])
      const kept = await tx
        .select({ id: salesCalls.id, note: salesCalls.note })
        .from(salesCalls)
        .where(eq(salesCalls.organizationId, w.org.id))
      expect(kept).toEqual([{ id: theirCall.id, note: 'Call back on Monday' }])
    }))
})

describe('organization isolation: reminders (Sales slice 7 PR 3)', { timeout: 30_000 }, () => {
  it("answers not found for another organization's sale, sends nothing, and keeps the switch apart", () =>
    withRollback(async (tx) => {
      const { remindersWorld } = await import('@/modules/payments/reminders/reminders.test-world')
      const { paymentReminders } = await import('@/db/schema')
      const { randomUUID } = await import('node:crypto')
      const w = await remindersWorld(tx)
      const theirs = await w.activeSale('A-02', { dueOn: w.day(-10) })
      await w.turnOn()
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client, mailer } = clientAs(tx, mine.owner)
      const calls: [string, () => Promise<unknown>][] = [
        [
          'reminders.preview',
          () => client.sales.reminders.preview({ subscriptionIds: [theirs.id] }),
        ],
        [
          'reminders.send',
          () =>
            client.sales.reminders.send({ subscriptionIds: [theirs.id], requestKey: randomUUID() }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(mailer.messages).toEqual([])
      expect(
        await tx
          .select({ id: paymentReminders.id })
          .from(paymentReminders)
          .where(eq(paymentReminders.organizationId, w.org.id)),
      ).toEqual([])
      // Their switch is on; mine reads off and counts none of their buyers.
      expect(await client.finance.settings.get({})).toMatchObject({
        remindersOn: false,
        buyersWithoutEmail: 0,
      })
      await client.finance.settings.setReminders({ on: true })
      expect((await w.client(w.aisha.user).client.finance.settings.get({})).changedByName).toBe(
        'Aisha Bello',
      )
    }))
})

describe('organization isolation: refunds and Finance home (Sales slice 7 PR 4)', {
  timeout: 30_000,
}, () => {
  it("answers not found for another organization's refund, records nothing, and keeps Home apart", () =>
    withRollback(async (tx) => {
      const { refundsWorld } = await import('@/modules/payments/refunds/refunds.test-world')
      const { refundPayments } = await import('@/db/schema')
      const w = await refundsWorld(tx)
      const theirs = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(theirs, 'cancelled')
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client } = clientAs(tx, mine.owner)
      const calls: [string, () => Promise<unknown>][] = [
        ['refunds.get', () => client.finance.refunds.get({ subscriptionId: theirs })],
        [
          'refunds.recordPayment',
          () => client.finance.refunds.recordPayment(w.payInput(refundId, '1000.00')),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(
        await tx
          .select({ id: refundPayments.id })
          .from(refundPayments)
          .where(eq(refundPayments.organizationId, w.org.id)),
      ).toEqual([])
      expect(await client.finance.home({})).toMatchObject({
        overdue: { sales: 0, buyers: 0 },
        collected: { amountNgn: '0.00', count: 0, dueThisMonthNgn: '0.00' },
        refundsDue: [],
        refundsDueMore: 0,
      })
      // Their own Home still sees it.
      expect((await w.client(w.tunde.user).client.finance.home({})).refundsDue).toHaveLength(1)
    }))
})

describe('organization isolation: Finance overview and Buyers who owe (Finance slice 1)', {
  timeout: 60_000,
}, () => {
  it("answers not found for another organization's sale and counts none of their money", () =>
    withRollback(async (tx) => {
      const { owedScenario } = await import('@/modules/finance/owed.test-world')
      const { paymentReminders } = await import('@/db/schema')
      const { randomUUID } = await import('node:crypto')
      const w = await owedScenario(tx)
      const theirs = w.sales.late
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client, mailer } = clientAs(tx, mine.owner)
      const calls: [string, () => Promise<unknown>][] = [
        [
          'reminders.preview',
          () => client.finance.reminders.preview({ subscriptionIds: [theirs] }),
        ],
        [
          'reminders.send',
          () =>
            client.finance.reminders.send({ subscriptionIds: [theirs], requestKey: randomUUID() }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(mailer.messages).toEqual([])
      expect(
        await tx
          .select({ id: paymentReminders.id })
          .from(paymentReminders)
          .where(eq(paymentReminders.organizationId, w.org.id)),
      ).toEqual([])
      // Their company and project ids as filters: empty figures, never their money or an error.
      for (const input of [{}, { entityId: w.victoria.id }]) {
        expect(await client.finance.overview(input)).toMatchObject({
          collected: { thisMonth: { amountNgn: '0.00', count: 0 }, byEntity: [] },
          owed: { amountNgnApprox: '0.00', buyersLate: 0, byEntity: [] },
        })
      }
      for (const input of [{}, { entityId: w.victoria.id }, { projectId: w.vg.id }]) {
        expect(await client.finance.owed.list(input)).toMatchObject({
          items: [],
          total: 0,
          counts: { all: 0, overdue: 0, dueSoon: 0 },
        })
      }
      // Their own page still sees it.
      expect((await w.client(w.aisha.user).client.finance.owed.list({})).total).toBe(4)
    }))
})

describe('organization isolation: ending a sale (Sales slice 7 PR 5)', { timeout: 30_000 }, () => {
  it("answers not found for another organization's sale and ends nothing", () =>
    withRollback(async (tx) => {
      const { endingWorld } = await import('@/modules/sales/ending/ending.test-world')
      const w = await endingWorld(tx)
      const theirs = await w.offer('A-03', w.adaeze.id)
      const sent = await w.input(theirs, 'cancelled')
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client } = clientAs(tx, mine.owner)
      const calls: [string, () => Promise<unknown>][] = [
        [
          'subscriptions.endQuote',
          () => client.sales.subscriptions.endQuote({ subscriptionId: theirs, kind: 'cancelled' }),
        ],
        ['subscriptions.end', () => client.sales.subscriptions.end(sent)],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await w.status(theirs)).toBe('offered')
      expect(await w.endingRow(theirs)).toBeNull()
    }))
})

describe('organization isolation: rescheduling a plan (Sales slice 8 PR 3)', {
  timeout: 30_000,
}, () => {
  it("answers not found for another organization's sale and request, and changes nothing", () =>
    withRollback(async (tx) => {
      const { addDays } = await import('@vento/shared')
      const { salesRescheduleWorld } = await import(
        '@/modules/sales/reschedule/reschedule.test-world'
      )
      const { INSTALMENT } = await import('@/modules/payments/reschedule/reschedule.test-world')
      const { TODAY } = await import('@/modules/sales/sales.test-world')
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub: theirs } = await w.partPaid('A-02', [INSTALMENT])
      const sent = await w.askInput(theirs, { months: 12, nextDueOn: addDays(TODAY, 30) })
      const asked = await w.ask(theirs, { months: 12, nextDueOn: addDays(TODAY, 30) })
      const rows = await w.rows(theirs)
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client } = clientAs(tx, mine.owner)
      const calls: [string, () => Promise<unknown>][] = [
        ['reschedules.start', () => client.sales.reschedules.start({ subscriptionId: theirs })],
        [
          'reschedules.start again',
          () => client.sales.reschedules.start({ subscriptionId: theirs, again: asked.requestId }),
        ],
        ['reschedules.request', () => client.sales.reschedules.request(sent)],
        ['reschedules.history', () => client.sales.reschedules.history({ subscriptionId: theirs })],
        [
          'reschedules.requestView',
          () => client.sales.reschedules.requestView({ requestId: asked.requestId }),
        ],
        [
          'subscriptions.activity',
          () => client.sales.subscriptions.activity({ id: theirs, page: 1, pageSize: 10 }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await w.rows(theirs)).toEqual(rows)
      expect(await w.records(theirs)).toEqual([])
    }))

  it('answers not found outside a member’s company, and without finance', () =>
    withRollback(async (tx) => {
      const { addDays } = await import('@vento/shared')
      const { salesRescheduleWorld } = await import(
        '@/modules/sales/reschedule/reschedule.test-world'
      )
      const { INSTALMENT } = await import('@/modules/payments/reschedule/reschedule.test-world')
      const { TODAY } = await import('@/modules/sales/sales.test-world')
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      // A reschedule approved and one cancelled before Finance goes: a count and a request link.
      await w.approved((await w.ask(sub, { months: 18, nextDueOn: addDays(TODAY, 30) })).requestId)
      const cancelled = await w.ask(sub, { months: 6, nextDueOn: addDays(TODAY, 30) })
      await w.client(w.grace.user).client.approvals.cancel({ id: cancelled.requestId })
      const before = await w.client(w.grace.user).client.sales.subscriptions.activity({
        id: sub,
        page: 1,
        pageSize: 50,
      })
      expect(before.items.filter((i) => i.approval !== null).length).toBeGreaterThan(0)
      const asked = await w.ask(sub, { months: 12, nextDueOn: addDays(TODAY, 30) })
      // Sales for Parkview only: Victoria Gardens' sale isn't theirs.
      const kemi = await createMember(tx, w.org, { role: 'sales', entityIds: [w.parkview.id] })
      const limited = w.client(kemi.user).client
      await expect(limited.sales.reschedules.start({ subscriptionId: sub })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        limited.sales.reschedules.requestView({ requestId: asked.requestId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        limited.sales.subscriptions.activity({ id: sub, page: 1, pageSize: 10 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await setOverride(tx, w.org, { kind: 'release', key: 'finance', enabled: false })
      const grace = w.client(w.grace.user).client
      for (const call of [
        () => grace.sales.reschedules.start({ subscriptionId: sub }),
        () => grace.sales.reschedules.history({ subscriptionId: sub }),
        () => grace.sales.reschedules.requestView({ requestId: asked.requestId }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const waiting = await w.client(w.aisha.user).client.approvals.list({ tab: 'waiting' })
      expect(waiting.items.map((i) => i.id)).not.toContain(asked.requestId)
      // The sale itself shows nothing of reschedules, and Activity links no request (L2).
      const detail = await grace.sales.subscriptions.get({ id: sub })
      expect(detail).toMatchObject({
        pendingReschedule: null,
        rescheduled: null,
        can: { reschedule: false },
      })
      const activity = await grace.sales.subscriptions.activity({ id: sub, page: 1, pageSize: 50 })
      expect(activity.items.filter((i) => i.approval !== null)).toEqual([])
    }))
})

describe('organization isolation: the chart of accounts (Finance slice 2)', {
  timeout: 60_000,
}, () => {
  it("answers not found for another organization's accounts and companies, and changes nothing", () =>
    withRollback(async (tx) => {
      const { chartWorld } = await import('@/modules/ledger/chart.test-world')
      const { ledgerAccounts } = await import('@/db/schema')
      const w = await chartWorld(tx)
      const theirs = await w.row('6100')
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const myCompany = (await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })).id
      const { client } = clientAs(tx, mine.owner)
      const chart = client.accounting.chart
      const calls: [string, () => Promise<unknown>][] = [
        ['rename', () => chart.rename({ id: theirs.id, name: 'Adverts', version: 1 })],
        ['archive', () => chart.archive({ id: theirs.id, version: 1 })],
        ['restore', () => chart.restore({ id: theirs.id, version: 1 })],
        ['switch', () => chart.switch({ id: theirs.id, entityId: w.parkview.id, on: false })],
        ['list with their company', () => chart.list({ entityId: w.victoria.id })],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // Their account id with my own company: still not found.
      await expect(
        chart.switch({ id: theirs.id, entityId: myCompany, on: false }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // My list never shows their accounts or banks; theirs is unchanged.
      const listed = await chart.list({ show: 'all', pageSize: 100 })
      expect(listed.total).toBeGreaterThan(0)
      expect(listed.items.map((a) => a.id)).not.toContain(theirs.id)
      expect(listed.items.some((a) => a.bankAccount !== null)).toBe(false)
      expect(await w.row('6100')).toEqual(theirs)
      const [stored] = await tx
        .select({ name: ledgerAccounts.name })
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.id, theirs.id))
      expect(stored?.name).toBe('Marketing')
    }))
})

describe('organization isolation: books settings and opening balances (Finance slice 3)', {
  timeout: 90_000,
}, () => {
  it("answers not found for another organization's or another company's books, and changes nothing", () =>
    withRollback(async (tx) => {
      const { booksWorld, S } = await import('@/modules/ledger/openings/books-start.test-world')
      const { openingBalanceLines, openingBalances } = await import('@/db/schema')
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id, S)
      const round = await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '1000.00' },
      ])
      const theirLine = round.typed[0]?.id ?? ''
      const theirPrepaid = await w.code('1240')
      const victoria = w.victoria.id
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const myCompany = (await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })).id
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const outsiders = [clientAs(tx, mine.owner).client, clientAs(tx, kemi.user).client]
      for (const c of outsiders) {
        const calls: [string, () => Promise<unknown>][] = [
          ['books.get', () => c.accounting.books.get({ entityId: victoria })],
          [
            'books.update',
            () => c.accounting.books.update({ entityId: victoria, version: 1, ledgerStartOn: S }),
          ],
          ['books.resumeCatchUp', () => c.accounting.books.resumeCatchUp({ entityId: victoria })],
          ['openings.get', () => c.accounting.openings.get({ entityId: victoria })],
          [
            'openings.workedOutLines',
            () =>
              c.accounting.openings.workedOutLines({
                entityId: victoria,
                kind: 'buyer_money_held',
              }),
          ],
          [
            'openings.setLine',
            () =>
              c.accounting.openings.setLine({
                entityId: victoria,
                version: round.version,
                line: { accountId: theirPrepaid, side: 'debit', amount: '1' },
              }),
          ],
          [
            'openings.removeLine',
            () =>
              c.accounting.openings.removeLine({
                entityId: victoria,
                version: round.version,
                lineId: theirLine,
              }),
          ],
          [
            'openings.importLines',
            () =>
              c.accounting.openings.importLines({
                entityId: victoria,
                version: round.version,
                rows: [{ row: 2, code: '1240', debit: '1' }],
              }),
          ],
          [
            'openings.balanceWithEquity',
            () =>
              c.accounting.openings.balanceWithEquity({
                entityId: victoria,
                version: round.version,
              }),
          ],
          [
            'openings.send',
            () => c.accounting.openings.send({ entityId: victoria, version: round.version }),
          ],
          ['openings.adjust', () => c.accounting.openings.adjust({ entityId: victoria })],
        ]
        for (const [name, call] of calls) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
        const listed = await c.accounting.books.list({})
        expect(listed.items.map((b) => b.entityId)).not.toContain(victoria)
      }
      // My own company with their ids: their account and their line are not found either.
      const me = clientAs(tx, mine.owner).client
      const mineRound = await me.accounting.openings.get({ entityId: myCompany })
      await expect(
        me.accounting.openings.setLine({
          entityId: myCompany,
          version: mineRound.version,
          line: { accountId: theirPrepaid, side: 'debit', amount: '1' },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        me.accounting.openings.removeLine({
          entityId: myCompany,
          version: mineRound.version,
          lineId: theirLine,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // Theirs is unchanged.
      const [stored] = await tx
        .select({ version: openingBalances.version })
        .from(openingBalances)
        .where(eq(openingBalances.id, round.id))
      expect(stored?.version).toBe(round.version)
      const lines = await tx
        .select({ id: openingBalanceLines.id })
        .from(openingBalanceLines)
        .where(eq(openingBalanceLines.openingId, round.id))
      expect(lines.map((l) => l.id)).toEqual([theirLine])
    }))
})

describe('organization isolation: manual journals (Finance slice 5)', { timeout: 90_000 }, () => {
  it("answers not found for another organization's or an out-of-scope company's drafts, and changes nothing", () =>
    withRollback(async (tx) => {
      const { manualWorld, draftInput, sentJournal, postedJournal, reverseInput } = await import(
        '@/modules/ledger/manual/manual.test-world'
      )
      const { saveDraft } = await import('@/modules/ledger/manual/draft')
      const { journalDrafts } = await import('@/db/schema')
      const w = await manualWorld(tx)
      const theirs = await saveDraft(w.ctx.aisha, draftInput(w))
      const { draft: sent } = await sentJournal(w)
      const posted = await postedJournal(w, { description: 'Posted prepayment' })
      const victoria = w.victoria.id
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const myCompany = (await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })).id
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const outsiders = [clientAs(tx, mine.owner).client, clientAs(tx, kemi.user).client]
      for (const c of outsiders) {
        const j = c.accounting.journals
        const calls: [string, () => Promise<unknown>][] = [
          ['drafts.list', () => j.drafts.list({ entityId: victoria })],
          ['drafts.get', () => j.drafts.get({ id: theirs.id })],
          ['drafts.get sent', () => j.drafts.get({ id: sent.id })],
          [
            'drafts.save theirs',
            () => j.drafts.save({ ...draftInput(w), id: theirs.id, version: theirs.version }),
          ],
          ['drafts.save new in their company', () => j.drafts.save(draftInput(w))],
          [
            'drafts.send',
            () =>
              j.drafts.send({
                ...draftInput(w),
                id: theirs.id,
                version: theirs.version,
                note: 'Paid ahead',
              }),
          ],
          ['drafts.discard', () => j.drafts.discard({ id: theirs.id, version: theirs.version })],
          ['reverse', () => j.reverse(reverseInput(posted.entryId))],
          [
            'betweenCompanies.get theirs',
            () => c.accounting.betweenCompanies.get({ asAt: '2026-12-15', entityId: victoria }),
          ],
        ]
        for (const [name, call] of calls) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
      // My own company, started, with their accounts: not found either.
      const { startBooks } = await import('@/test/factories')
      await startBooks(tx, mine, myCompany, { startOn: '2026-11-30' })
      const me = clientAs(tx, mine.owner).client
      await expect(
        me.accounting.journals.drafts.save({ ...draftInput(w), entityId: myCompany }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // Theirs is unchanged; nothing was made in their organization or mine.
      const rows = await tx
        .select({
          id: journalDrafts.id,
          status: journalDrafts.status,
          version: journalDrafts.version,
        })
        .from(journalDrafts)
        .where(eq(journalDrafts.organizationId, w.org.id))
      expect(rows).toHaveLength(3)
      // No reversal was asked for or posted, and Between companies shows mine nothing of theirs.
      const { approvalRequests, journalEntries } = await import('@/db/schema')
      const asked = await tx
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(eq(approvalRequests.subjectId, posted.entryId))
      expect(asked).toEqual([])
      const reversed = await tx
        .select({ id: journalEntries.id })
        .from(journalEntries)
        .where(eq(journalEntries.reversesEntryId, posted.entryId))
      expect(reversed).toEqual([])
      expect(await me.accounting.betweenCompanies.get({ asAt: '2026-12-15' })).toMatchObject({
        pairs: [],
        untagged: [],
        hiddenPairs: 0,
      })
      expect(rows.find((r) => r.id === theirs.id)).toMatchObject({
        status: 'draft',
        version: theirs.version,
      })
      const made = await tx
        .select({ id: journalDrafts.id })
        .from(journalDrafts)
        .where(eq(journalDrafts.organizationId, mine.id))
      expect(made).toEqual([])
    }))
})

describe('organization isolation: month locking (Finance slice 6)', { timeout: 90_000 }, () => {
  it("answers not found for another organization's or an out-of-scope company's months, and changes nothing", () =>
    withRollback(async (tx) => {
      const { closeWorld, lockAs, lockEvents, lockedThrough, DEC } = await import(
        '@/modules/ledger/close/close.test-world'
      )
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC)
      const victoria = w.victoria.id
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const outsiders = [clientAs(tx, mine.owner).client, clientAs(tx, kemi.user).client]
      for (const c of outsiders) {
        const close = c.accounting.close
        const calls: [string, () => Promise<unknown>][] = [
          ['close.company', () => close.company({ entityId: victoria })],
          ['close.checklist', () => close.checklist({ entityId: victoria, through: DEC })],
          [
            'close.lock',
            () =>
              close.lock({
                entityId: victoria,
                through: '2027-01-31',
                seenLockedThrough: DEC,
                seenOpen: 0,
              }),
          ],
          [
            'close.reopen',
            () =>
              close.reopen({
                entityId: victoria,
                from: '2026-12-01',
                seenLockedThrough: DEC,
                reason: 'Missed bank charges',
              }),
          ],
        ]
        for (const [name, call] of calls) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
        // Lock many answers per company: theirs is skipped, never named.
        const many = await close.lockMany({
          through: '2027-01-31',
          companies: [{ entityId: victoria, seenLockedThrough: DEC, seenOpen: 0 }],
        })
        expect(many.results).toEqual([
          {
            entityId: victoria,
            companyName: 'A company',
            outcome: 'skipped',
            message: "You can't lock this company.",
          },
        ])
        // The overview lists none of theirs.
        const overview = await close.overview({})
        expect(overview.rows.map((r) => r.entityId)).not.toContain(victoria)
      }
      // Theirs is as it was: one lock event, December locked, no reopen asked for.
      expect(await lockEvents(tx, w)).toHaveLength(1)
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
      const { approvalRequests } = await import('@/db/schema')
      const asked = await tx
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(eq(approvalRequests.subjectId, victoria))
      expect(asked).toEqual([])
    }))
})

describe('organization isolation: FX rates (Finance slice 7)', { timeout: 90_000 }, () => {
  it("answers not found for another organization's rates, lists none of them, and changes nothing", () =>
    withRollback(async (tx) => {
      const { addRateRow, rateRow, rateAudits } = await import('@/modules/ledger/fx/fx.test-world')
      const { lagosTodayIso } = await import('@vento/shared')
      const today = lagosTodayIso()
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const id = await addRateRow(tx, theirs, { date: today, rate: '1960' })
      const mine = await createOrganization(tx, { name: `My Developer ${uniqueSuffix()}` })
      const rates = clientAs(tx, mine.owner).client.accounting.fx.rates
      const calls: [string, () => Promise<unknown>][] = [
        ['rates.correct', () => rates.correct({ id, version: 1, rate: '1' })],
        ['rates.remove', () => rates.remove({ id, version: 1 })],
        ['rates.withdraw', () => rates.withdraw({ id, version: 1, reason: 'Not ours' })],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await rates.list({ page: 1, pageSize: 25, withdrawn: true })).total).toBe(0)
      const latest = await rates.latest({})
      expect(latest.currencies.every((c) => c.offered === null)).toBe(true)
      // Adding the same day's rate in mine is its own row, and doesn't collide with theirs.
      await rates.add({ currency: 'GBP', date: today, rate: '1500', source: 'cbn_official' })
      expect(await rateRow(tx, theirs.id, id)).toMatchObject({ rate: '1960.000000', version: 1 })
      expect(await rateAudits(tx, theirs.id, id)).toEqual([])
    }))

  it('offers Record receipt no rate from another organization', () =>
    withRollback(async (tx) => {
      const { addRateRow } = await import('@/modules/ledger/fx/fx.test-world')
      const { receiptsWorld } = await import('@/modules/payments/receipts.test-world')
      const { TODAY } = await import('@/modules/sales/sales.test-world')
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const theirs = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      await addRateRow(tx, theirs, { date: TODAY, rate: '1960' })
      const receipts = w.client(w.tunde.user).client.finance.receipts
      expect((await receipts.draft({ subscriptionId: sub })).cbnRate).toBeNull()
      expect((await receipts.rate({ subscriptionId: sub, on: TODAY })).cbn).toBeNull()
    }))
})

describe('organization isolation: revaluation (Finance slice 7)', { timeout: 120_000 }, () => {
  it("answers not found for another organization's or an out-of-scope company's revaluations, and posts nothing", () =>
    withRollback(async (tx) => {
      const { revaluationWorld, ON } = await import('@/modules/ledger/fx/revaluation.test-world')
      const w = await revaluationWorld(tx)
      const sale = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      await w.record(w.tunde.user, sale, '12600.00', w.gbp('1960'))
      await w.rate('1975')
      const posted = await w.revalue()
      await w.rate('1990', { source: 'bank' })
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const outsiders = [clientAs(tx, mine.owner).client, clientAs(tx, kemi.user).client]
      const on = { entityId: w.victoria.id, on: ON, rates: [] }
      for (const c of outsiders) {
        const reval = c.accounting.fx.revaluation
        const calls: [string, () => Promise<unknown>][] = [
          ['revaluation.company', () => reval.company({ entityId: w.victoria.id })],
          ['revaluation.preview', () => reval.preview(on)],
          ['revaluation.post', () => reval.post({ ...on, digest: '1:abc' })],
          ['revaluation.run', () => reval.run({ id: posted.run.id })],
        ]
        for (const [name, call] of calls) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
      const runs = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from fx_revaluations where organization_id = ${w.org.id}`)
      expect(runs.rows[0]?.n).toBe(1)
    }))
})

describe('organization isolation: vendor bills (Finance slice 8)', { timeout: 120_000 }, () => {
  it("answers not found for another organization's or an out-of-scope company's bills, POs and vendors", () =>
    withRollback(async (tx) => {
      const { billsWorld } = await import('@/modules/finance/bills/bills.test-world')
      const w = await billsWorld(tx)
      const made = await w
        .client()
        .finance.bills.create(w.poBill({ invoiceTotal: '10535000.00' }, { quantity: '1000' }))
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const myCompany = (await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })).id
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const halima = await createMember(tx, w.org, {
        role: 'finance',
        projectIds: [w.project.id],
      })
      const { entityId: _company, ...fields } = w.poBill()
      const outsiders = [
        clientAs(tx, mine.owner).client,
        clientAs(tx, kemi.user).client,
        clientAs(tx, halima.user).client,
      ]
      for (const c of outsiders) {
        const bills = c.finance.bills
        const calls: [string, () => Promise<unknown>][] = [
          ['bills.get', () => bills.get({ id: made.id })],
          ['bills.update', () => bills.update({ ...fields, id: made.id, version: 1 })],
          ['bills.unbilled', () => bills.unbilled({ purchaseOrderId: w.po.id })],
          ['bills.draft', () => bills.draft({ purchaseOrderId: w.po.id })],
          ['bills.create', () => bills.create({ ...w.poBill(), invoiceNumber: 'THEIRS-1' })],
          ['bills.send', () => bills.send({ id: made.id, version: 1, reason: 'Probe' })],
          ['bills.void', () => bills.void({ id: made.id, version: 1, reason: 'Probe' })],
          ['bills.invoiceLink', () => bills.invoiceLink({ id: made.id })],
          // Finance slice 9: paying a bill.
          ['bills.payStart', () => bills.payStart({ billId: made.id })],
          [
            'bills.payPreview',
            () =>
              bills.payPreview({
                billId: made.id,
                version: 1,
                settle: '100.00',
                paidOn: '2026-12-20',
              }),
          ],
          [
            'bills.pay',
            () =>
              bills.pay({
                billId: made.id,
                version: 1,
                requestKey: '0190a000-0000-7000-8000-0000000b1110',
                settle: '100.00',
                paidOn: '2026-12-20',
                collectionAccountId: w.wema,
              }),
          ],
        ]
        for (const [name, call] of calls) {
          // Halima (limited to a project) meets Accounting's company-level refusal on a write
          // that names the company; everything else is simply not there.
          const refusal = await call().then(
            () => 'allowed',
            (e: { code?: string; data?: { reason?: string } }) =>
              e.code === 'FORBIDDEN' ? (e.data?.reason ?? 'forbidden') : e.code,
          )
          expect({ name, refusal }).toEqual({
            name,
            refusal:
              c === outsiders[2] && refusal === 'company_level_required'
                ? 'company_level_required'
                : 'NOT_FOUND',
          })
        }
        expect((await bills.list({ chip: 'all' })).total).toBe(0)
      }
      // Another organization's vendor: its tax details aren't there.
      const tax = clientAs(tx, mine.owner).client.finance.vendorTax
      await expect(tax.get({ vendorId: w.bua.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // Their PO on my company's bill is no PO at all.
      await expect(
        clientAs(tx, mine.owner).client.finance.bills.create({
          ...w.poBill(),
          entityId: myCompany,
        }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/NOT_FOUND|CONFLICT|BAD_REQUEST/) })
      const rows = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from vendor_bills where organization_id in (${w.org.id}, ${mine.id})`)
      expect(rows.rows[0]?.n).toBe(1)
      expect((await w.billRow(made.id)).version).toBe(1)
      const paid = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from bill_payments where organization_id in (${w.org.id}, ${mine.id})`)
      expect(paid.rows[0]?.n).toBe(0)
    }))

  it("counts none of another organization's or an out-of-scope company's bill payments on Spent and Home (slice 9)", () =>
    withRollback(async (tx) => {
      const { payAs, payInput, payWorld } = await import(
        '@/modules/finance/bills/bills.pay.test-world'
      )
      const w = await payWorld(tx)
      const paid = await payAs(tx, w, await payInput(w, w.billId, '10535000.00'))
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const myCompany = (await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })).id
      const { startBooks } = await import('@/test/factories')
      await startBooks(tx, mine, myCompany, { startOn: '2026-11-30' })
      // Parkview started too, so Kemi's tile is there and must read nothing of Victoria's.
      await startBooks(tx, w.org, w.parkview.id, { startOn: '2026-11-30' })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const { financeHome } = await import('@/modules/finance/home.service')
      const { financeOverview } = await import('@/modules/finance/overview.service')
      // Fixed days: the payment is 20 Dec; BILL-0001 is due 9 Jan, so on Home from 2 Jan.
      const [dec, jan] = ['2026-12-28', '2027-01-05']
      const outsiders = [await contextFor(tx, mine.owner, mine), await w.ctx(kemi.user)]
      for (const ctx of outsiders) {
        // Their own companies: the tile is there and reads nothing of ours.
        expect((await financeOverview(ctx, {}, dec)).spent).toMatchObject({
          amountNgn: '0.00',
          count: 0,
          whtNgn: '0.00',
          perCompany: [],
        })
        // Victoria Gardens by name is outside them: no company started there for them, no tile.
        expect((await financeOverview(ctx, { entityId: w.victoria.id }, dec)).spent).toBeUndefined()
        for (const entityId of [undefined, w.victoria.id]) {
          expect((await financeHome(ctx, { entityId }, jan)).billsDue).toEqual([])
        }
      }
      // Decision 0084: neither reaches the payment to reverse it.
      for (const user of [mine.owner, kemi.user]) {
        await expect(
          clientAs(tx, user).client.finance.bills.reversePayment({
            paymentId: paid.paymentId,
            billVersion: 1,
            reason: 'Probe',
          }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // Ours sees both.
      const ours = await w.ctx()
      expect((await financeHome(ours, {}, jan)).billsDue).toHaveLength(1)
      expect((await financeOverview(ours, {}, dec)).spent?.amountNgn).toBe('10339000.00')
    }))
})

describe('organization isolation: taxes (Finance slice 10)', { timeout: 120_000 }, () => {
  it("answers not found for another organization's, an out-of-scope company's and a project-limited member's WHT", () =>
    withRollback(async (tx) => {
      const { nrsKey, remitAs, remitIn, taxesWorld } = await import(
        '@/modules/finance/taxes/taxes.test-world'
      )
      const w = await taxesWorld(tx)
      const done = await remitAs(tx, w, remitIn(w))
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      const key = nrsKey(w)
      const note = await tx.execute<{ id: string }>(sql`select id from wht_credit_notes
        where organization_id = ${w.org.id} and remittance_id = ${done.remittanceId} limit 1`)
      const noteId = note.rows[0]?.id ?? ''
      const remittanceId = done.remittanceId
      for (const user of [mine.owner, kemi.user, site.user]) {
        const taxes = clientAs(tx, user).client.finance.taxes
        const probes: [string, () => Promise<unknown>][] = [
          ['taxes.month', () => taxes.month({ entityId: w.victoria.id })],
          ['taxes.payments', () => taxes.payments({ ...key, page: 1, pageSize: 25 })],
          ['taxes.remitStart', () => taxes.remitStart(key)],
          [
            'taxes.remit',
            () => taxes.remit({ ...remitIn(w), expectedAmount: '392000.00', expectedCount: 1 }),
          ],
          ['taxes.creditNotes', () => taxes.creditNotes({ remittanceId, page: 1, pageSize: 25 })],
          ['taxes.creditNoteDownload', () => taxes.creditNoteDownload({ id: noteId })],
          ['taxes.emailCreditNotes', () => taxes.emailCreditNotes({ remittanceId })],
          [
            'taxes.emailCreditNotes (ids)',
            () => taxes.emailCreditNotes({ remittanceId, ids: [noteId] }),
          ],
          ['taxes.exportSchedule', () => taxes.exportSchedule(key)],
          [
            'taxes.reverseRemittance',
            () => taxes.reverseRemittance({ remittanceId, reason: 'Wrong account.' }),
          ],
        ]
        for (const [name, call] of probes) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
      // Without a company named, theirs read nothing of Victoria Gardens'.
      for (const user of [mine.owner, kemi.user]) {
        const month = await clientAs(tx, user).client.finance.taxes.month({ month: '2026-12' })
        expect(month.companies.map((c) => c.entityId)).not.toContain(w.victoria.id)
        expect(month.companies.flatMap((c) => c.periods)).toEqual([])
      }
      await expect(clientAs(tx, site.user).client.finance.taxes.month({})).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const rows = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from wht_remittances where organization_id = ${w.org.id}`)
      expect(rows.rows[0]?.n).toBe(1)
      expect(done.creditNotes).toBe(2)
      // No reversal was asked for theirs.
      const asked = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from approval_requests where organization_id = ${w.org.id}
          and action_key = 'finance.wht_remittance.reverse'`)
      expect(asked.rows[0]?.n).toBe(0)
      // Nothing of theirs was queued, drawn or opened.
      const notes = await tx.execute<{ status: string; pdf: string | null }>(sql`
        select email_status::text as status, pdf_file_id as pdf from wht_credit_notes
        where organization_id = ${w.org.id}`)
      expect(notes.rows).toEqual([
        { status: 'not_sent', pdf: null },
        { status: 'not_sent', pdf: null },
      ])
    }))
})

describe('organization isolation: ledger views (Finance slice 4)', { timeout: 90_000 }, () => {
  it("answers not found for another organization's or an out-of-scope company's journals, ledgers and balances", () =>
    withRollback(async (tx) => {
      const { journalWalkWorld } = await import('@/modules/ledger/views/views.test-world')
      const w = await journalWalkWorld(tx)
      const victoria = w.victoria.id
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const myCompany = (await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })).id
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const outsiders = [clientAs(tx, mine.owner).client, clientAs(tx, kemi.user).client]
      const theirLedger = {
        entityId: victoria,
        accountId: await w.accountId('1100-01'),
        from: '2026-12-01',
        to: '2026-12-31',
      }
      const theirTb = { entityId: victoria, asAt: '2026-12-31' }
      for (const c of outsiders) {
        const calls: [string, () => Promise<unknown>][] = [
          ['journals.list', () => c.accounting.journals.list({ entityId: victoria })],
          ['journals.get', () => c.accounting.journals.get({ id: w.entryId })],
          ['journals.lines', () => c.accounting.journals.lines({ id: w.entryId })],
          ['ledger.accountLines', () => c.accounting.ledger.accountLines(theirLedger)],
          ['ledger.export', () => c.accounting.ledger.export(theirLedger)],
          ['trialBalance.get', () => c.accounting.trialBalance.get(theirTb)],
          ['trialBalance.export', () => c.accounting.trialBalance.export(theirTb)],
        ]
        for (const [name, call] of calls) {
          await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
        // Bank balances leave other organizations' and companies' accounts out.
        expect(await c.finance.collectionAccounts.balances({ ids: [w.wema] })).toMatchObject({
          items: [],
        })
      }
      // Their account named from my own company is not found either.
      await expect(
        clientAs(tx, mine.owner).client.accounting.ledger.accountLines({
          ...theirLedger,
          entityId: myCompany,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // And their Cash never reaches my overview.
      expect(await clientAs(tx, mine.owner).client.finance.overview({})).not.toHaveProperty('cash')
      // My own company lists none of theirs, and their JE number finds nothing here.
      const me = clientAs(tx, mine.owner).client.accounting.journals
      expect(await me.list({ entityId: myCompany })).toMatchObject({ items: [], total: 0 })
      expect(await me.list({ entityId: myCompany, q: 'JE-0001' })).toMatchObject({ total: 0 })
      // Kemi sees her own company's (empty) journal.
      const kemiList = await clientAs(tx, kemi.user).client.accounting.journals.list({
        entityId: w.parkview.id,
      })
      expect(kemiList).toMatchObject({ items: [], total: 0, books: { state: 'not_started' } })
    }))
})

describe('organization isolation: Ask conversations (Ask brick 1)', () => {
  it("answers not found for another organization's conversation, and adds nothing to it", () =>
    withRollback(async (tx) => {
      const { askConversations, askQuestions } = await import('@/db/schema')
      const theirs = await createOrganization(tx, { name: `Their Developer ${uniqueSuffix()}` })
      const conversation = await createAskConversation(tx, theirs, theirs.ownerMemberId, [
        { question: 'How much is overdue in Parkview?' },
      ])
      const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
      const { client } = clientAs(tx, mine.owner)
      const page = { key: 'home' as const }
      await expect(
        client.ask.ask({ question: 'And Lekki?', conversationId: conversation.id, page }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        client.ask.conversation({ conversationId: conversation.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // My panel opens empty: their conversation is never my latest.
      expect((await client.ask.conversation({})).conversation).toBeNull()
      const [stored] = await tx
        .select({ questionCount: askConversations.questionCount })
        .from(askConversations)
        .where(eq(askConversations.id, conversation.id))
      expect(stored?.questionCount).toBe(1)
      const questions = await tx
        .select({ id: askQuestions.id })
        .from(askQuestions)
        .where(eq(askQuestions.conversationId, conversation.id))
      expect(questions).toHaveLength(1)
    }))

  it(
    "ignores another organization's record on the page: brick 1's examples only (brick 2)",
    {
      timeout: 30_000,
    },
    () =>
      withRollback(async (tx) => {
        const { salesRescheduleWorld } = await import(
          '@/modules/sales/reschedule/reschedule.test-world'
        )
        const w = await salesRescheduleWorld(tx)
        const theirSale = await w.offer('A-02')
        const theirUnit = await w.unitId('A-03')
        const mine = await createOrganization(tx, { name: `Other Developer ${uniqueSuffix()}` })
        const { client } = clientAs(tx, mine.owner)
        const plain = await client.ask.conversation({})
        for (const page of [
          { key: 'subscription' as const, recordId: theirSale },
          { key: 'unit' as const, recordId: theirUnit },
        ]) {
          const out = await client.ask.conversation({ page })
          expect(out, page.key).toEqual(plain)
          expect(JSON.stringify(out), page.key).not.toMatch(/SUB-\d|A-0\d/)
        }
      }),
  )
})
