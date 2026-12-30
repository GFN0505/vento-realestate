import { createHash } from 'node:crypto'
import type {
  ApprovalActionKey,
  Beacon,
  ContactKind,
  ContactRole,
  DiaryDelayReason,
  EncumbranceType,
  FilePurpose,
  IssueType,
  KycIdType,
  KycStatus,
  MaterialGroup,
  NigerianState,
  ParcelStatus,
  PermissionSet,
  ProjectPhase,
  ProjectStatus,
  RegistrationBody,
  SystemRoleKey,
  TitleDocumentType,
  TitleStageStatus,
  TitleStageType,
  UnitKind,
  UnitStatus,
  VendorTrade,
} from '@vento/shared'
import {
  addDays,
  boundaryAreaSqm,
  customRolePluralName,
  DEFAULT_ROLES,
  defaultPermissions,
  defaultStagesFor,
  gatewayAccountName,
  grnReference,
  lagosTodayIso,
  lineAmount,
  normalisePermissions,
  PERMISSION_MODULES,
  PROJECT_PHASES,
  poReference,
  poTotals,
  projectPercent,
  requestReference,
  suggestPhaseDates,
} from '@vento/shared'
import { hashPassword } from 'better-auth/crypto'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { syncSystemRoles } from '@/access/system-roles'
import { RAN_AT_ONCE } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { sampleJpeg, sampleLogoPng } from '@/db/sample-files'
import {
  accounts,
  approvalRuleEntities,
  approvalRuleStepRoles,
  approvalRuleSteps,
  approvalRules,
  askConversations,
  askQuestions,
  booksSettings,
  boqItems,
  buyerKyc,
  buyerKycDocuments,
  buyerProfiles,
  collectionAccounts,
  contacts,
  coordinateSystemDefaults,
  coordinateSystems,
  diaryEntries,
  diaryPhotos,
  encumbrances,
  entities,
  featureReleases,
  files,
  goodsReceiptLines,
  goodsReceiptPhotos,
  goodsReceipts,
  importJobRows,
  importJobs,
  invitationEntityLimits,
  invitationProjectLimits,
  invitations,
  materialRates,
  materialRequestLines,
  materialRequests,
  materials,
  memberEntityLimits,
  memberProjectLimits,
  members,
  organizationAddOns,
  organizationOverrides,
  organizationPlans,
  organizations,
  parcelBoundaries,
  parcels,
  passwordHistories,
  paymentPlanTemplateProjects,
  paymentPlanTemplates,
  platformAdmins,
  priceListCharges,
  priceListPrices,
  priceLists,
  projectAreas,
  projectIssues,
  projectMilestones,
  projectParcels,
  projectPhases,
  projects,
  purchaseOrderLines,
  purchaseOrders,
  rolePermissions,
  roles,
  sessions,
  staffInvitations,
  titleDocuments,
  titleDocumentVersions,
  titleStages,
  units,
  unitTypes,
  users,
  vendorProfiles,
  vendorRegistrations,
} from '@/db/schema'
import { nextNumber } from '@/lib/counters'
import { newInvitationToken } from '@/modules/invitations/invitation-token'
import { toStoredBeacons } from '@/modules/land/boundary-read'
import { placeBeacons } from '@/modules/land/geo/reproject'
import { ensureLedgerReady } from '@/modules/ledger/chart-setup'
import { writeCoveredLinks } from '@/modules/ledger/openings/cover'
import { countedGrnIds } from '@/modules/ledger/openings/worked-out'
import { baselineBudget, refreshBudgets, refreshProgress } from '@/modules/projects/budget-writes'
import { applyPoApproval } from '@/modules/projects/po-approve'
import { sealIdNumber } from '@/pii/id-numbers'
import type { OverrideKind } from '@/platform/availability'
import { findPlanVersion } from '@/platform/operations/common'
import { seedPlans } from '@/platform/seed-plans'
import { availabilityForOrganization } from '@/platform/snapshot'
import { ruleOn } from '@/platform/statutory'
import { incomingKey, keptKey, type Storage } from '@/storage'
import { createMemoryStorage } from '@/storage/memory-driver'
import { SEEDED_COORDINATE_SYSTEMS, type SeededSystemCode, systemRow } from './coordinate-systems'
import { uniqueEmail, uniqueSuffix } from './db'
import { setLockForTest } from './lock-books'

// Meets every password rule; apps/web/e2e signs up with the same literal.
export const TEST_PASSWORD = 'Parkview-gate-2026'

export type TestUser = typeof users.$inferSelect

export async function createUser(
  db: DbOrTx,
  overrides: Partial<typeof users.$inferInsert> & { password?: string } = {},
): Promise<TestUser> {
  const { password, ...fields } = overrides
  const [user] = await db
    .insert(users)
    .values({ name: 'Aisha Bello', email: uniqueEmail('aisha'), emailVerified: true, ...fields })
    .returning()
  if (!user) throw new Error('user insert failed')
  if (password) {
    const hash = await hashPassword(password)
    await db
      .insert(accounts)
      .values({ accountId: user.id, providerId: 'credential', userId: user.id, password: hash })
    await db.insert(passwordHistories).values({ userId: user.id, passwordHash: hash })
  }
  return user
}

export type TestOrg = {
  id: string
  name: string
  roleIds: Map<string, string>
  owner: TestUser
  ownerMemberId: string
}

/**
 * An organization with the nine roles and an owner (two-step on, so member procedures work).
 * It's `internal` (everything, no limits) unless a release group or plan is given, so tests
 * about other things never trip over availability.
 */
export async function createOrganization(
  db: DbOrTx,
  overrides: {
    name?: string
    owner?: TestUser
    releaseGroup?: 'standard' | 'pilot' | 'internal'
    /** `starter`, `growth` or `enterprise` (published if missing). */
    planKey?: string
  } = {},
): Promise<TestOrg> {
  const [org] = await db
    .insert(organizations)
    .values({ name: overrides.name ?? 'Vento Homes Ltd', headOfficeState: 'Lagos' })
    .returning()
  if (!org) throw new Error('org insert failed')
  let planVersionId: string | null = null
  if (overrides.planKey) {
    await seedPlans(db)
    planVersionId = (await findPlanVersion(db, overrides.planKey)).versionId
  }
  await db.insert(organizationPlans).values({
    organizationId: org.id,
    releaseGroup: overrides.releaseGroup ?? (overrides.planKey ? 'standard' : 'internal'),
    planVersionId,
    planAssignedAt: planVersionId ? new Date() : null,
  })
  const roleIds = await syncSystemRoles(db, org.id)
  const owner =
    overrides.owner ??
    (await createUser(db, {
      name: 'Olumide Bankole',
      email: uniqueEmail('olumide'),
      twoFactorEnabled: true,
    }))
  const [member] = await db
    .insert(members)
    .values({
      organizationId: org.id,
      userId: owner.id,
      roleId: roleIds.get('owner') ?? '',
      // Active now, so the hourly activity write doesn't show up in query counts.
      lastActiveAt: new Date(),
    })
    .returning()
  if (!member) throw new Error('member insert failed')
  return { id: org.id, name: org.name, roleIds, owner, ownerMemberId: member.id }
}

export async function createEntity(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  overrides: Partial<typeof entities.$inferInsert> = {},
) {
  const [row] = await db
    .insert(entities)
    .values({
      name: 'Parkview Residences SPV Ltd',
      type: 'spv',
      ...overrides,
      organizationId: org.id,
    })
    .returning()
  if (!row) throw new Error('entity insert failed')
  return row
}

const twoStepRoles = new Set(DEFAULT_ROLES.filter((r) => r.requiresTwoStep).map((r) => r.key))

/** A member with a built-in role, or a custom one by id. Roles that require two-step get it on. */
export async function createMember(
  db: DbOrTx,
  org: TestOrg,
  options: {
    role: SystemRoleKey
    /** A custom role's id; `role` then only names the person and their two-step. */
    roleId?: string
    entityIds?: string[]
    /** A project limit (decision 0030): Halima, limited to Victoria Gardens Phase 2. */
    projectIds?: string[]
    user?: TestUser
    name?: string
    /** Defaults to now; null for someone who never came back after joining. */
    lastActiveAt?: Date | null
  },
) {
  const user =
    options.user ??
    (await createUser(db, {
      name: options.name ?? `${options.role} person`,
      email: uniqueEmail(options.role),
      twoFactorEnabled: twoStepRoles.has(options.role),
    }))
  const [member] = await db
    .insert(members)
    .values({
      organizationId: org.id,
      userId: user.id,
      roleId: options.roleId ?? org.roleIds.get(options.role) ?? '',
      lastActiveAt: options.lastActiveAt === undefined ? new Date() : options.lastActiveAt,
    })
    .returning()
  if (!member) throw new Error('member insert failed')
  if (options.entityIds?.length) {
    await db.insert(memberEntityLimits).values(
      options.entityIds.map((entityId) => ({
        organizationId: org.id,
        memberId: member.id,
        entityId,
      })),
    )
  }
  if (options.projectIds?.length) {
    await db.insert(memberProjectLimits).values(
      options.projectIds.map((projectId) => ({
        organizationId: org.id,
        memberId: member.id,
        projectId,
      })),
    )
  }
  return { user, member }
}

export async function createInvitation(
  db: DbOrTx,
  org: TestOrg,
  options: {
    role: SystemRoleKey
    /** A custom role's id instead of the built-in one. */
    roleId?: string
    email?: string
    status?: (typeof invitations.$inferInsert)['status']
    expiresAt?: Date
    entityIds?: string[]
    projectIds?: string[]
    /** Defaults to 5 minutes ago, so a resend isn't caught by the once-a-minute rule. */
    lastSentAt?: Date
    delivery?: (typeof invitations.$inferInsert)['delivery']
    invitedBy?: TestUser
  },
) {
  const { token, tokenHash } = newInvitationToken()
  const [invitation] = await db
    .insert(invitations)
    .values({
      organizationId: org.id,
      email: options.email ?? uniqueEmail('invitee'),
      roleId: options.roleId ?? org.roleIds.get(options.role) ?? '',
      invitedByUserId: (options.invitedBy ?? org.owner).id,
      status: options.status ?? 'pending',
      tokenHash,
      expiresAt: options.expiresAt ?? new Date(Date.now() + 7 * 24 * 3600_000),
      lastSentAt: options.lastSentAt ?? new Date(Date.now() - 5 * 60_000),
      delivery: options.delivery ?? 'sent',
    })
    .returning()
  if (!invitation) throw new Error('invitation insert failed')
  if (options.entityIds?.length) {
    await db.insert(invitationEntityLimits).values(
      options.entityIds.map((entityId) => ({
        organizationId: org.id,
        invitationId: invitation.id,
        entityId,
      })),
    )
  }
  if (options.projectIds?.length) {
    await db.insert(invitationProjectLimits).values(
      options.projectIds.map((projectId) => ({
        organizationId: org.id,
        invitationId: invitation.id,
        projectId,
      })),
    )
  }
  return { invitation, token }
}

export async function createSession(
  db: DbOrTx,
  user: TestUser,
  overrides: Partial<typeof sessions.$inferInsert> = {},
) {
  const [row] = await db
    .insert(sessions)
    .values({
      userId: user.id,
      token: `t-${Math.random().toString(36).slice(2)}${Date.now()}`,
      expiresAt: new Date(Date.now() + 12 * 3600_000),
      ...overrides,
    })
    .returning()
  if (!row) throw new Error('session insert failed')
  return row
}

/** The service context a signed-in member gets, loaded the same way the middleware does. */
export async function contextFor(
  db: DbOrTx,
  user: TestUser,
  org: Pick<TestOrg, 'id'>,
  storage: Storage = createMemoryStorage(),
): Promise<ServiceContext> {
  const membership = await loadMembership(db, user.id, org.id)
  if (!membership || membership.organizationId !== org.id) throw new Error('not a member')
  return {
    db,
    organizationId: membership.organizationId,
    organizationName: membership.organizationName,
    user: { id: user.id, name: user.name, email: user.email },
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(db, membership.organizationId),
    storage,
  }
}

/** Sets a flag's release stage for everyone (inside the test's transaction only). */
export async function setStage(
  db: DbOrTx,
  key: string,
  stage: 'off' | 'internal' | 'pilot' | 'on',
): Promise<void> {
  await db
    .insert(featureReleases)
    .values({ featureKey: key, stage, reason: 'test' })
    .onConflictDoUpdate({ target: featureReleases.featureKey, set: { stage } })
}

/** A live override for one organization, without going through the commands. */
export async function setOverride(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  input: {
    kind: OverrideKind
    key: string
    enabled?: boolean
    limitValue?: string | null
    expiresAt?: Date | null
  },
): Promise<void> {
  await db.insert(organizationOverrides).values({
    organizationId: org.id,
    kind: input.kind,
    key: input.key,
    enabled: input.kind === 'limit' ? null : (input.enabled ?? true),
    limitValue: input.kind === 'limit' ? (input.limitValue ?? null) : null,
    expiresAt: input.expiresAt ?? null,
    reason: 'test',
  })
}

export async function addAddOnRow(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  input: { addOnKey?: string; budget?: string } = {},
): Promise<void> {
  await db.insert(organizationAddOns).values({
    organizationId: org.id,
    addOnKey: input.addOnKey ?? 'ai',
    limitIncreases: { ai_budget: input.budget ?? '150000.00' },
    reason: 'test',
  })
}

export async function reloadUser(db: DbOrTx, id: string) {
  const [row] = await db.select().from(users).where(eq(users.id, id))
  return row
}

/**
 * A Vento Real Estate super-admin: an active staff account (two-step on unless overridden).
 * `revoked` leaves only a revoked row. Staff are never members (decision 0023).
 */
export async function createSuperAdmin(
  db: DbOrTx,
  overrides: Partial<typeof users.$inferInsert> & { password?: string } = {},
  options: { revoked?: boolean } = {},
): Promise<TestUser> {
  const user = await createUser(db, {
    name: 'Ada Okafor',
    email: uniqueEmail('ada'),
    twoFactorEnabled: true,
    ...overrides,
    accountKind: 'staff',
  })
  await db.insert(platformAdmins).values({
    userId: user.id,
    reason: 'test',
    ...(options.revoked && { revokedAt: new Date() }),
  })
  return user
}

export type StaffInvitationState = 'pending' | 'expired' | 'withdrawn' | 'accepted'

/**
 * A staff invitation (and its token). `started` links a joining staff account with a password, as
 * `join.start` leaves it; `accepted` makes that account an active super-admin.
 */
export async function createStaffInvitation(
  db: DbOrTx,
  options: {
    status?: StaffInvitationState
    started?: boolean
    invitedBy?: TestUser | null
    email?: string
    name?: string
    lastSentAt?: Date
  } = {},
): Promise<{ id: string; token: string; email: string; name: string; user: TestUser | null }> {
  const status = options.status ?? 'pending'
  const email = options.email ?? uniqueEmail('tunde')
  const name = options.name ?? 'Tunde Bello'
  const now = Date.now()
  const { token, tokenHash } = newInvitationToken()
  const started = options.started || status === 'accepted'
  const user = started
    ? await createUser(db, {
        name,
        email,
        accountKind: 'staff',
        password: TEST_PASSWORD,
        twoFactorEnabled: status === 'accepted',
      })
    : null
  const [row] = await db
    .insert(staffInvitations)
    .values({
      email,
      name,
      reason: 'Joins the release rota',
      invitedByUserId: options.invitedBy?.id ?? null,
      // No inviter means the bootstrap invitation, as in real data.
      bootstrap: !options.invitedBy,
      status: status === 'expired' ? 'pending' : status,
      tokenHash,
      expiresAt: new Date(status === 'expired' ? now - 60_000 : now + 48 * 60 * 60_000),
      lastSentAt: options.lastSentAt ?? new Date(now - 2 * 60_000),
      userId: user?.id ?? null,
      startedAt: user ? new Date(now - 60_000) : null,
      respondedAt: status === 'accepted' || status === 'withdrawn' ? new Date(now) : null,
    })
    .returning({ id: staffInvitations.id })
  if (!row) throw new Error('staff invitation insert failed')
  if (status === 'accepted' && user) {
    await db.insert(platformAdmins).values({ userId: user.id, reason: 'Joins the release rota' })
  }
  return { id: row.id, token, email, name, user }
}

/**
 * A staff account in a given state: `active` (a super-admin), `joining` (a started, pending
 * invitation) or `closed` (a removed super-admin: revoked row, no password, no two-step).
 */
export async function createStaffAccount(
  db: DbOrTx,
  options: {
    state?: 'active' | 'joining' | 'closed'
    twoFactorEnabled?: boolean
    name?: string
  } = {},
): Promise<TestUser> {
  const state = options.state ?? 'active'
  if (state === 'joining') {
    const { user } = await createStaffInvitation(db, { started: true, name: options.name })
    if (!user) throw new Error('joining account missing')
    return user
  }
  if (state === 'closed') {
    return createSuperAdmin(
      db,
      { twoFactorEnabled: false, ...(options.name && { name: options.name }) },
      { revoked: true },
    )
  }
  return createSuperAdmin(db, {
    twoFactorEnabled: options.twoFactorEnabled ?? true,
    password: TEST_PASSWORD,
    ...(options.name && { name: options.name }),
  })
}

/**
 * A custom role, straight into the tables (the roles service is what's under test elsewhere).
 * Permissions are normalised (any action adds view).
 */
export async function createCustomRole(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  options: {
    name?: string
    permissions: Partial<PermissionSet>
    requiresTwoStep?: boolean
    archivedAt?: Date
  },
) {
  const name = options.name ?? 'Site engineer'
  const [role] = await db
    .insert(roles)
    .values({
      organizationId: org.id,
      key: null,
      isSystem: false,
      name,
      pluralName: customRolePluralName(name),
      description: 'Based on Project manager',
      requiresTwoStep: options.requiresTwoStep ?? false,
      archivedAt: options.archivedAt ?? null,
    })
    .returning()
  if (!role) throw new Error('role insert failed')
  const set = normalisePermissions(options.permissions)
  const rows = PERMISSION_MODULES.flatMap((module) =>
    set[module].map((action) => ({ organizationId: org.id, roleId: role.id, module, action })),
  )
  if (rows.length) await db.insert(rolePermissions).values(rows)
  return role
}

/** Archives an entity the way the service does, by someone. */
export async function archiveEntityRow(
  db: DbOrTx,
  entity: { id: string },
  by: Pick<TestUser, 'id'> | null = null,
) {
  const [row] = await db
    .update(entities)
    .set({ status: 'archived', archivedAt: new Date(), archivedByUserId: by?.id ?? null })
    .where(eq(entities.id, entity.id))
    .returning()
  if (!row) throw new Error('entity archive failed')
  return row
}

/**
 * The ceiling's standard case: a custom "Office manager" with Settings create, edit and delete
 * plus everything Sales has, and no Finance or HR (two-step on, as the role requires it).
 */
export async function createOfficeManager(db: DbOrTx, org: TestOrg, user?: TestUser) {
  const permissions = defaultPermissionsFor('sales')
  permissions.settings = ['view', 'create', 'edit', 'delete']
  const role = await createCustomRole(db, org, {
    name: 'Office manager',
    permissions,
    requiresTwoStep: true,
  })
  const holder = await createMember(db, org, {
    role: 'admin',
    roleId: role.id,
    name: 'Ngozi Eze',
    ...(user && { user }),
  })
  return { role, ...holder }
}

function defaultPermissionsFor(key: SystemRoleKey): PermissionSet {
  const role = DEFAULT_ROLES.find((r) => r.key === key)
  if (!role) throw new Error(`Unknown role ${key}`)
  return defaultPermissions(role)
}

/**
 * An approval rule straight into the tables. Steps name built-in role keys or role ids; `entities`
 * defaults to all companies. Returns the rule's id.
 */
export async function createApprovalRule(
  db: DbOrTx,
  org: TestOrg,
  options: {
    actionKey?: ApprovalActionKey
    steps: string[][]
    entityIds?: string[] | 'all'
    minAmount?: string | null
    createdByMemberId?: string
  },
): Promise<string> {
  const entityIds = options.entityIds ?? 'all'
  const [rule] = await db
    .insert(approvalRules)
    .values({
      organizationId: org.id,
      actionKey: options.actionKey ?? 'access.role.update',
      minAmount: options.minAmount ?? null,
      appliesToAll: entityIds === 'all',
      createdByMemberId: options.createdByMemberId ?? org.ownerMemberId,
    })
    .returning({ id: approvalRules.id })
  if (!rule) throw new Error('approval rule insert failed')
  for (const [i, step] of options.steps.entries()) {
    const [row] = await db
      .insert(approvalRuleSteps)
      .values({ organizationId: org.id, ruleId: rule.id, position: i + 1 })
      .returning({ id: approvalRuleSteps.id })
    if (!row) throw new Error('approval rule step insert failed')
    await db.insert(approvalRuleStepRoles).values(
      step.map((role) => ({
        organizationId: org.id,
        stepId: row.id,
        roleId: org.roleIds.get(role) ?? role,
      })),
    )
  }
  if (entityIds !== 'all') {
    await db
      .insert(approvalRuleEntities)
      .values(entityIds.map((entityId) => ({ organizationId: org.id, ruleId: rule.id, entityId })))
  }
  return rule.id
}

/** A small real PDF's first bytes, enough for the content check. */
export const SAMPLE_PDF = new TextEncoder().encode('%PDF-1.7\n% Fictional sample\n%%EOF\n')

/**
 * A finished, checked upload (status ready, not attached), as `files.completeUpload` leaves it.
 * Pass `storage` to put the bytes in the bucket too; `attached` marks it held by a record;
 * `createdAt` back-dates it for the sweep.
 */
export async function createReadyFile(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  options: {
    uploadedBy: Pick<TestUser, 'id'>
    storage?: Storage
    bytes?: Uint8Array
    attached?: boolean
    createdAt?: Date
    /** Defaults to `createdAt`. */
    completedAt?: Date
    originalName?: string
    /** Defaults to title_document. */
    purpose?: FilePurpose
    /** A KYC document as a PDF (a CAC certificate); KYC documents are JPEG photos otherwise. */
    pdf?: boolean
  },
) {
  const photo =
    options.purpose === 'site_photo' ||
    options.purpose === 'delivery_note' ||
    (options.purpose === 'kyc_document' && !options.pdf)
  const logo = options.purpose === 'brand_logo'
  const bytes = options.bytes ?? (logo ? SAMPLE_LOGO : photo ? SAMPLE_JPEG : SAMPLE_PDF)
  const contentType = logo ? 'image/png' : photo ? 'image/jpeg' : 'application/pdf'
  const [idRow] = (await db.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
  if (!idRow) throw new Error('uuidv7() returned nothing')
  // An attached file lives under kept/ (as attachFile leaves it); a free one under incoming/.
  const key = options.attached ? keptKey(org.id, idRow.id) : incomingKey(org.id, idRow.id)
  const [row] = await db
    .insert(files)
    .values({
      id: idRow.id,
      organizationId: org.id,
      purpose: options.purpose ?? 'title_document',
      status: 'ready',
      objectKey: key,
      originalName:
        options.originalName ?? (logo ? 'Logo.png' : photo ? 'Site photo.jpg' : 'Survey plan.pdf'),
      declaredType: contentType,
      contentType,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      // As completeUpload measures a logo (the default one is 480 × 160).
      ...(logo && { imageWidth: 480, imageHeight: 160 }),
      uploadedByUserId: options.uploadedBy.id,
      completedAt: options.completedAt ?? options.createdAt ?? new Date(),
      attachedAt: options.attached ? new Date() : null,
      ...(options.createdAt ? { createdAt: options.createdAt } : {}),
    })
    .returning()
  if (!row) throw new Error('file insert failed')
  if (options.storage) await options.storage.putObject(key, bytes, contentType)
  return row
}

/** A 480×160 specimen logo (Settings → Branding asks for at least 400 px wide). */
export const SAMPLE_LOGO = sampleLogoPng([0x14, 0x53, 0x2d])

/** A canvas-like JPEG (JFIF, no camera metadata), as the phone uploads site photos. */
export const SAMPLE_JPEG = sampleJpeg([150, 150, 150], 16, 16)

/**
 * A finished photo pair (full and thumbnail) by `uploadedBy`, ready to attach: a site photo, or
 * a delivery note's (`purpose: 'delivery_note'`).
 */
export async function createPhotoFiles(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  options: {
    uploadedBy: Pick<TestUser, 'id'>
    storage?: Storage
    attached?: boolean
    purpose?: 'site_photo' | 'delivery_note'
  },
): Promise<{ fileId: string; thumbFileId: string }> {
  const { purpose = 'site_photo', ...rest } = options
  const make = () => createReadyFile(db, org, { ...rest, purpose })
  return { fileId: (await make()).id, thumbFileId: (await make()).id }
}

/**
 * A diary entry written straight to the tables (no audit): today in Lagos, Site-wide, 30
 * workers, by the owner, received now. `photos` attaches that many site-photo pairs.
 */
export async function createDiaryEntry(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string },
  options: {
    author?: Pick<TestUser, 'id'>
    areaId?: string | null
    entryOn?: string
    workers?: number
    workDone?: string
    delay?: { reason: DiaryDelayReason; minutesLost: number; note?: string } | null
    receivedAt?: Date
    savedOnDeviceAt?: Date
    queued?: boolean
    archived?: boolean
    photos?: number
    clientId?: string
  } = {},
) {
  const receivedAt = options.receivedAt ?? new Date()
  const savedOnDeviceAt = options.savedOnDeviceAt ?? receivedAt
  const author = options.author ?? org.owner
  const [row] = await db
    .insert(diaryEntries)
    .values({
      organizationId: org.id,
      projectId: project.id,
      areaId: options.areaId ?? null,
      clientId: options.clientId ?? crypto.randomUUID(),
      authorUserId: author.id,
      entryOn: options.entryOn ?? lagosTodayIso(savedOnDeviceAt),
      workDone: options.workDone ?? 'Blockwork on the ground floor',
      workers: options.workers ?? 30,
      delayReason: options.delay?.reason ?? null,
      minutesLost: options.delay?.minutesLost ?? null,
      delayNote: options.delay?.note ?? null,
      savedOnDeviceAt,
      receivedAt,
      queued: options.queued ?? false,
      archivedAt: options.archived ? receivedAt : null,
      archivedByUserId: options.archived ? author.id : null,
    })
    .returning()
  if (!row) throw new Error('diary entry insert failed')
  const photos = []
  for (let position = 0; position < (options.photos ?? 0); position++) {
    const files = await createPhotoFiles(db, org, { uploadedBy: author, attached: true })
    const [photo] = await db
      .insert(diaryPhotos)
      .values({
        organizationId: org.id,
        entryId: row.id,
        position,
        ...files,
        locationSource: 'none',
      })
      .returning()
    if (photo) photos.push(photo)
  }
  return { ...row, photos }
}

/** An open issue on an entry (raised by its author unless given), written straight to the table. */
export async function createIssue(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  entry: { id: string; projectId: string; authorUserId: string },
  options: {
    type?: IssueType
    description?: string
    photoId?: string | null
    raisedAt?: Date
    resolvedBy?: Pick<TestUser, 'id'>
  } = {},
) {
  const [row] = await db
    .insert(projectIssues)
    .values({
      organizationId: org.id,
      projectId: entry.projectId,
      entryId: entry.id,
      photoId: options.photoId ?? null,
      type: options.type ?? 'safety',
      description: options.description ?? 'Scaffold on Block B missing toe boards',
      raisedByUserId: entry.authorUserId,
      raisedAt: options.raisedAt ?? new Date(),
      ...(options.resolvedBy && {
        status: 'resolved' as const,
        resolvedAt: new Date(),
        resolvedByUserId: options.resolvedBy.id,
      }),
    })
    .returning()
  if (!row) throw new Error('issue insert failed')
  return row
}

type StageSeed =
  | TitleStageType
  | {
      type: TitleStageType
      status?: TitleStageStatus
      statusOn?: string | null
      note?: string | null
      followUpOn?: string | null
      reference?: string | null
      issuedBy?: string | null
      updatedBy?: Pick<TestUser, 'id'>
    }

/**
 * A parcel with its stages, written straight to the tables (no audit), with the next reference.
 * Defaults: Plot 22, Folu Ayo in Ibeju-Lekki, Lagos, 4.20 ha, under acquisition, under a new
 * company, the state's default stages not started. Statuses are taken as given (no titled check).
 */
export async function createParcel(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  options: {
    entityId?: string
    name?: string
    state?: NigerianState
    lga?: string
    area?: string | null
    sizeSqm?: string
    status?: ParcelStatus
    acquiredOn?: string | null
    acquisitionCost?: string | null
    seller?: string | null
    stages?: StageSeed[]
    archived?: boolean
  } = {},
) {
  const entityId = options.entityId ?? (await createEntity(db, org)).id
  const state = options.state ?? 'Lagos'
  const sizeSqm = options.sizeSqm ?? '42000.00'
  const [parcel] = await db
    .insert(parcels)
    .values({
      organizationId: org.id,
      entityId,
      referenceNumber: await nextNumber(db, org.id, 'parcel'),
      name: options.name ?? 'Plot 22, Folu Ayo',
      state,
      lga: options.lga ?? (state === 'FCT' ? 'Abuja Municipal' : 'Ibeju-Lekki'),
      area: options.area === undefined ? 'Ibeju-Lekki' : options.area,
      sizeSqm,
      sizeUnit: 'sqm',
      sizeEntered: sizeSqm,
      status: options.status ?? 'under_acquisition',
      acquiredOn: options.acquiredOn ?? null,
      acquisitionCost: options.acquisitionCost ?? null,
      seller: options.seller ?? null,
      archivedAt: options.archived ? new Date() : null,
      archivedByUserId: options.archived ? org.owner.id : null,
    })
    .returning()
  if (!parcel) throw new Error('parcel insert failed')
  const seeds = (options.stages ?? defaultStagesFor(state)).map((s) =>
    typeof s === 'string' ? { type: s } : s,
  )
  const stages = await db
    .insert(titleStages)
    .values(
      seeds.map((s) => ({
        organizationId: org.id,
        parcelId: parcel.id,
        type: s.type,
        status: s.status ?? 'not_started',
        statusOn: s.statusOn ?? null,
        note: s.note ?? null,
        followUpOn: s.followUpOn ?? null,
        reference: s.reference ?? null,
        issuedBy: s.issuedBy ?? null,
        updatedByUserId: (s.updatedBy ?? org.owner).id,
      })),
    )
    .returning()
  const stageOf = (type: TitleStageType) => {
    const found = stages.find((s) => s.type === type)
    if (!found) throw new Error(`parcel has no ${type} stage`)
    return found
  }
  return { ...parcel, stages, stageOf }
}

/**
 * A document version in a parcel's vault, on an attached file (bytes in `storage` when given).
 * A second call with the same type (and name) adds the next version, as an upload does.
 */
export async function createTitleDocument(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  parcel: { id: string },
  options: {
    type: TitleDocumentType
    name?: string | null
    uploadedBy?: Pick<TestUser, 'id'>
    storage?: Storage
    issuedOn?: string | null
    /** Removed with this reason (hidden from the vault). */
    removedReason?: string
  },
) {
  const uploadedBy = options.uploadedBy ?? org.owner
  const name = options.name ?? (options.type === 'other' ? 'Query letter' : null)
  const file = await createReadyFile(db, org, {
    uploadedBy,
    attached: true,
    ...(options.storage && { storage: options.storage }),
  })
  const [existing] = await db
    .select()
    .from(titleDocuments)
    .where(
      and(
        eq(titleDocuments.parcelId, parcel.id),
        eq(titleDocuments.type, options.type),
        sql`lower(coalesce(${titleDocuments.name}, '')) = lower(${name ?? ''})`,
      ),
    )
  const document =
    existing ??
    (
      await db
        .insert(titleDocuments)
        .values({
          organizationId: org.id,
          parcelId: parcel.id,
          type: options.type,
          name,
          createdByUserId: uploadedBy.id,
        })
        .returning()
    )[0]
  if (!document) throw new Error('title document insert failed')
  const [last] = await db
    .select({ n: sql<number>`coalesce(max(${titleDocumentVersions.versionNo}), 0)::int` })
    .from(titleDocumentVersions)
    .where(eq(titleDocumentVersions.documentId, document.id))
  const [version] = await db
    .insert(titleDocumentVersions)
    .values({
      organizationId: org.id,
      documentId: document.id,
      versionNo: (last?.n ?? 0) + 1,
      fileId: file.id,
      issuedOn: options.issuedOn ?? null,
      uploadedByUserId: uploadedBy.id,
      ...(options.removedReason && {
        removedAt: new Date(),
        removedByUserId: uploadedBy.id,
        removedReason: options.removedReason,
      }),
    })
    .returning()
  if (!version) throw new Error('title document version insert failed')
  return { document, version, file }
}

let encumbranceCount = 0

/**
 * An encumbrance straight into the tables (no audit, no email), with its evidence filed as a
 * named `encumbrance_evidence` document. Defaults: an active caveat by the Ogunleye family,
 * served 4 Nov 2026, blocking sales. `cleared` files a clearance document and clears it.
 */
export async function createEncumbrance(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  parcel: { id: string },
  options: {
    type?: EncumbranceType
    blocksSales?: boolean
    claimant?: string
    servedOn?: string
    reference?: string | null
    nextOn?: string | null
    recordedBy?: Pick<TestUser, 'id'>
    storage?: Storage
    cleared?: { on: string; note?: string | null; by?: Pick<TestUser, 'id'> }
  } = {},
) {
  encumbranceCount += 1
  const type = options.type ?? 'caveat'
  const by = options.recordedBy ?? org.owner
  const named = async (name: string) =>
    createTitleDocument(db, org, parcel, {
      type: 'encumbrance_evidence',
      name,
      uploadedBy: by,
      ...(options.storage && { storage: options.storage }),
    })
  const evidence = await named(`Evidence ${encumbranceCount}`)
  const clearance = options.cleared ? await named(`Clearance ${encumbranceCount}`) : null
  const [row] = await db
    .insert(encumbrances)
    .values({
      organizationId: org.id,
      parcelId: parcel.id,
      type,
      blocksSales: options.blocksSales ?? type !== 'mortgage',
      claimant: options.claimant ?? 'Ogunleye family',
      servedOn: options.servedOn ?? '2026-11-04',
      reference: options.reference === undefined ? 'CV/LAG/2026/114' : options.reference,
      nextOn: options.nextOn ?? null,
      evidenceDocumentId: evidence.document.id,
      evidenceVersionId: evidence.version.id,
      recordedByUserId: by.id,
    })
    .returning()
  if (!row) throw new Error('encumbrance insert failed')
  if (!options.cleared || !clearance) return { ...row, evidence, clearance }
  const cleared = await clearEncumbranceRow(db, row, {
    ...options.cleared,
    by: options.cleared.by ?? by,
    clearance: { documentId: clearance.document.id, versionId: clearance.version.id },
  })
  return { ...cleared, evidence, clearance }
}

/**
 * Sets an encumbrance `cleared` straight in the table. Clearing needs an approved request (0023's
 * encumbrances_cleared_by_approval); a factory skips the engine, so triggers are off for this one
 * write, inside the test's transaction (the table's checks still hold).
 */
export async function clearEncumbranceRow(
  db: DbOrTx,
  row: { id: string; version: number },
  options: {
    on: string
    note?: string | null
    by: Pick<TestUser, 'id'>
    clearance: { documentId: string; versionId: string }
  },
) {
  await db.execute(sql`set local session_replication_role = replica`)
  const [cleared] = await db
    .update(encumbrances)
    .set({
      status: 'cleared',
      clearedOn: options.on,
      clearanceDocumentId: options.clearance.documentId,
      clearanceVersionId: options.clearance.versionId,
      clearanceNote: options.note ?? null,
      clearedAt: new Date(),
      clearedByUserId: options.by.id,
      version: row.version + 1,
    })
    .where(eq(encumbrances.id, row.id))
    .returning()
  await db.execute(sql`set local session_replication_role = origin`)
  if (!cleared) throw new Error('encumbrance clear failed')
  return cleared
}

/**
 * A coordinate system with a seeded system's parameters (test/coordinate-systems.ts), unverified
 * and offered. 0027's own rows are in the test database too; this code is unique per call unless
 * given, so it never collides with them or with parallel test files' (code, version). Pass
 * `code` for versions of one system.
 */
export async function createCoordinateSystem(
  db: DbOrTx,
  options: {
    from?: SeededSystemCode
    code?: string
    version?: number
    offered?: boolean
    label?: string
  } = {},
) {
  const seeded = SEEDED_COORDINATE_SYSTEMS[options.from ?? 'minna_utm_31n']
  const [row] = await db
    .insert(coordinateSystems)
    .values({
      ...systemRow(seeded),
      code:
        options.code ??
        `${seeded.code}_t${uniqueSuffix()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')}`,
      version: options.version ?? 1,
      offered: options.offered ?? true,
      ...(options.label && { label: options.label }),
    })
    .returning()
  if (!row) throw new Error('coordinate system insert failed')
  return row
}

/**
 * A state's default from `effectiveFrom`. Defaults are platform rows with one open row per state,
 * so this takes a transaction-scoped lock (tests touching defaults run one at a time) and closes
 * any open default for the state first, inside the test's transaction. The state's defaults from
 * migrations (0027's Lagos and FCT) are set aside first, in the same rolled-back transaction, so
 * the test sees only its own; the guards that keep defaults are off just for that statement.
 */
export async function createCoordinateSystemDefault(
  db: DbOrTx,
  options: { state: NigerianState; code: string; effectiveFrom?: string; effectiveTo?: string },
) {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext('coordinate_system_defaults'))`)
  await db.execute(sql`set local session_replication_role = replica`)
  await db
    .delete(coordinateSystemDefaults)
    .where(
      and(
        eq(coordinateSystemDefaults.state, options.state),
        sql`${coordinateSystemDefaults.source} <> 'test'`,
      ),
    )
  await db.execute(sql`set local session_replication_role = origin`)
  const effectiveFrom = options.effectiveFrom ?? '2026-01-01'
  await db
    .update(coordinateSystemDefaults)
    .set({ effectiveTo: effectiveFrom })
    .where(
      and(
        eq(coordinateSystemDefaults.state, options.state),
        sql`${coordinateSystemDefaults.effectiveTo} is null`,
        sql`${coordinateSystemDefaults.effectiveFrom} < ${effectiveFrom}`,
      ),
    )
  const [row] = await db
    .insert(coordinateSystemDefaults)
    .values({
      state: options.state,
      coordinateSystemCode: options.code,
      effectiveFrom,
      effectiveTo: options.effectiveTo ?? null,
      source: 'test',
    })
    .returning()
  if (!row) throw new Error('coordinate system default insert failed')
  return row
}

/**
 * A boundary straight into the table (no audit), with the derived columns worked out as the
 * service does. The beacons must be in Nigeria in the system.
 */
export async function createBoundary(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  parcel: { id: string },
  options: {
    system: {
      id: string
      proj4: string
      label: string
      useMinLng: string
      useMinLat: string
      useMaxLng: string
      useMaxLat: string
    }
    beacons: Beacon[]
    surveyPlanAreaSqm?: string | null
    setBy?: Pick<TestUser, 'id'>
  },
) {
  const placement = placeBeacons(options.system, options.beacons)
  const [west, south, east, north] = placement.bbox
  const [row] = await db
    .insert(parcelBoundaries)
    .values({
      organizationId: org.id,
      parcelId: parcel.id,
      coordinateSystemId: options.system.id,
      beacons: toStoredBeacons(options.beacons),
      areaSqm: boundaryAreaSqm(options.beacons),
      surveyPlanAreaSqm: options.surveyPlanAreaSqm ?? null,
      ringWgs84: placement.ring,
      minLng: String(west),
      minLat: String(south),
      maxLng: String(east),
      maxLat: String(north),
      centroidLng: String(placement.centroid[0]),
      centroidLat: String(placement.centroid[1]),
      setByUserId: (options.setBy ?? org.owner).id,
    })
    .returning()
  if (!row) throw new Error('boundary insert failed')
  // As setBoundary does: the parcel's boundary version moves with every set.
  const [moved] = await db
    .update(parcels)
    .set({ boundaryVersion: sql`${parcels.boundaryVersion} + 1` })
    .where(eq(parcels.id, parcel.id))
    .returning({ boundaryVersion: parcels.boundaryVersion })
  return { ...row, version: moved?.boundaryVersion ?? 1 }
}

type PhaseSeed =
  | ProjectPhase
  | {
      phase: ProjectPhase
      percentComplete?: number
      plannedStartOn?: string | null
      plannedEndOn?: string | null
      actualStartOn?: string | null
      actualEndOn?: string | null
    }

/**
 * A project with its phases (and parcel links), written straight to the tables (no audit), the
 * project % stored as the services store it. Defaults: Victoria Gardens Phase 2, residential, in
 * Eti-Osa, Lagos, planning, 1 Jan 2026 → 31 Dec 2027, all eight phases at 0% with suggested
 * dates, under a new company, created and managed by the owner.
 */
export async function createProject(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner' | 'ownerMemberId'>,
  options: {
    entityId?: string
    name?: string
    status?: ProjectStatus
    plannedStartOn?: string | null
    plannedHandoverOn?: string | null
    phases?: PhaseSeed[]
    parcelIds?: string[]
    archived?: boolean
    managerMemberId?: string | null
    createdBy?: Pick<TestUser, 'id'>
  } = {},
) {
  const entityId = options.entityId ?? (await createEntity(db, org)).id
  const start = options.plannedStartOn === undefined ? '2026-01-01' : options.plannedStartOn
  const end = options.plannedHandoverOn === undefined ? '2027-12-31' : options.plannedHandoverOn
  const suggested = start && end ? suggestPhaseDates(start, end, [...PROJECT_PHASES]) : []
  const seeds = (options.phases ?? [...PROJECT_PHASES]).map((s) => {
    const seed = typeof s === 'string' ? { phase: s } : s
    const dates = suggested.find((d) => d.phase === seed.phase)
    return {
      phase: seed.phase,
      percentComplete: seed.percentComplete ?? 0,
      plannedStartOn:
        seed.plannedStartOn === undefined ? (dates?.plannedStartOn ?? null) : seed.plannedStartOn,
      plannedEndOn:
        seed.plannedEndOn === undefined ? (dates?.plannedEndOn ?? null) : seed.plannedEndOn,
      actualStartOn: seed.actualStartOn ?? null,
      actualEndOn: seed.actualEndOn ?? null,
    }
  })
  const [project] = await db
    .insert(projects)
    .values({
      organizationId: org.id,
      entityId,
      name: options.name ?? 'Victoria Gardens Phase 2',
      type: 'residential_estate',
      status: options.status ?? 'planning',
      state: 'Lagos',
      lga: 'Eti-Osa',
      area: 'Ajah',
      plannedStartOn: start,
      plannedHandoverOn: end,
      managerMemberId:
        options.managerMemberId === undefined ? org.ownerMemberId : options.managerMemberId,
      // A new project has no BoQ, so the default weights.
      progressPercent: projectPercent(seeds.map((s) => ({ ...s, budget: '0.00' }))),
      createdByUserId: (options.createdBy ?? org.owner).id,
    })
    .returning()
  if (!project) throw new Error('project insert failed')
  // An archived project's children are frozen (0028): write them before archiving.
  const phases = await db
    .insert(projectPhases)
    .values(seeds.map((s) => ({ organizationId: org.id, projectId: project.id, ...s })))
    .returning()
  if (options.parcelIds?.length) {
    await db.insert(projectParcels).values(
      options.parcelIds.map((parcelId) => ({
        organizationId: org.id,
        projectId: project.id,
        parcelId,
        linkedByUserId: org.owner.id,
      })),
    )
  }
  const phaseOf = (phase: ProjectPhase) => {
    const found = phases.find((p) => p.phase === phase)
    if (!found) throw new Error(`project has no ${phase} phase`)
    return found
  }
  if (options.archived) {
    const archivedAt = new Date()
    await db
      .update(projects)
      .set({ archivedAt, archivedByUserId: org.owner.id })
      .where(eq(projects.id, project.id))
    return { ...project, archivedAt, archivedByUserId: org.owner.id, phases, phaseOf }
  }
  return { ...project, phases, phaseOf }
}

/** A milestone in one of the project's phases (planned 1 Jun 2026 unless given). */
export async function createMilestone(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string; phaseOf: (phase: ProjectPhase) => { id: string } },
  options: {
    phase?: ProjectPhase
    name?: string
    plannedOn?: string
    forecastOn?: string
    doneOn?: string | null
    doneBy?: Pick<TestUser, 'id'>
  } = {},
) {
  const plannedOn = options.plannedOn ?? '2026-06-01'
  const doneOn = options.doneOn ?? null
  const [row] = await db
    .insert(projectMilestones)
    .values({
      organizationId: org.id,
      projectId: project.id,
      phaseId: project.phaseOf(options.phase ?? 'roofing').id,
      name: options.name ?? 'Roof slab · Block C',
      plannedOn,
      forecastOn: options.forecastOn ?? plannedOn,
      doneOn,
      doneByUserId: doneOn ? (options.doneBy ?? org.owner).id : null,
      doneRecordedAt: doneOn ? new Date() : null,
      createdByUserId: org.owner.id,
    })
    .returning()
  if (!row) throw new Error('milestone insert failed')
  return row
}

/** A material in the library (Cement 42.5R, per bag, unless given), straight to the table. */
export async function createMaterial(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  options: { name?: string; unit?: string; group?: MaterialGroup; archived?: boolean } = {},
) {
  const [row] = await db
    .insert(materials)
    .values({
      organizationId: org.id,
      name: options.name ?? 'Cement 42.5R',
      unit: options.unit ?? 'bag',
      group: options.group ?? 'cement_concrete',
      createdByUserId: org.owner.id,
      ...(options.archived && { archivedAt: new Date(), archivedByUserId: org.owner.id }),
    })
    .returning()
  if (!row) throw new Error('material insert failed')
  return row
}

/** A rate on a material (₦9,800 entered today unless given; a quote when a supplier is given). */
export async function createRate(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  material: { id: string },
  options: {
    rate?: string
    rateOn?: string
    supplierName?: string | null
    withdrawnReason?: string
    createdAt?: Date
  } = {},
) {
  const supplierName = options.supplierName ?? null
  const [row] = await db
    .insert(materialRates)
    .values({
      organizationId: org.id,
      materialId: material.id,
      rate: options.rate ?? '9800.00',
      rateOn: options.rateOn ?? lagosTodayIso(),
      source: supplierName ? 'quote' : 'manual',
      supplierName,
      enteredByUserId: org.owner.id,
      ...(options.createdAt && { createdAt: options.createdAt }),
      ...(options.withdrawnReason && {
        withdrawnAt: new Date(),
        withdrawnByUserId: org.owner.id,
        withdrawnReason: options.withdrawnReason,
      }),
    })
    .returning()
  if (!row) throw new Error('rate insert failed')
  return row
}

/**
 * A BoQ item in one of the project's phases (100 bags at ₦8,600 in superstructure unless given),
 * written straight to the table with its phase budget and the project % refreshed, as the
 * services leave them (the deferred budget check holds).
 */
export async function createBoqItem(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string; phaseOf: (phase: ProjectPhase) => { id: string } },
  options: {
    phase?: ProjectPhase
    description?: string
    unit?: string
    quantity?: string
    rate?: string
    materialId?: string | null
    areaId?: string | null
    sortOrder?: number
  } = {},
) {
  const phaseId = project.phaseOf(options.phase ?? 'superstructure').id
  const quantity = options.quantity ?? '100'
  const rate = options.rate ?? '8600'
  const [row] = await db
    .insert(boqItems)
    .values({
      organizationId: org.id,
      projectId: project.id,
      phaseId,
      materialId: options.materialId ?? null,
      areaId: options.areaId ?? null,
      description: options.description ?? 'Cement 42.5R for blockwork',
      unit: options.unit ?? 'bag',
      quantity,
      rate,
      amount: lineAmount(quantity, rate),
      sortOrder: options.sortOrder ?? 1,
      createdByUserId: org.owner.id,
    })
    .returning()
  if (!row) throw new Error('BoQ item insert failed')
  const ctx = { organizationId: org.id }
  await refreshBudgets(db, ctx, project.id, [phaseId])
  await refreshProgress(db, ctx, project.id)
  return row
}

/**
 * Keeps the project's BoQ as its original budget (v1, decision 0038), as the owner's *Keep as
 * original budget* does. Add the items first.
 */
export async function keepOriginalBudgetOf(
  db: DbOrTx,
  org: TestOrg,
  project: { id: string; name: string; entityId: string },
  trigger: 'construction_started' | 'kept_by_person' = 'kept_by_person',
): Promise<string> {
  return baselineBudget(db, await contextFor(db, org.owner, org), project, trigger)
}

/**
 * Each phase's budget as *Supersede original budget* shows it (its `expectedPhases`), read now,
 * in a fixed order.
 */
export async function phaseSplitOf(
  db: DbOrTx,
  project: { id: string },
): Promise<{ phaseId: string; budget: string }[]> {
  return db
    .select({ phaseId: projectPhases.id, budget: projectPhases.budget })
    .from(projectPhases)
    .where(eq(projectPhases.projectId, project.id))
    .orderBy(projectPhases.id)
}

/**
 * A BoQ import on the project, its rows staged as the browser sends them (a heading and one item
 * by default), by `by` (the owner unless given). `imported` moves it on as Import would, without
 * writing items (tests of Undo's bookkeeping add their own).
 */
export async function createImportJob(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string },
  options: {
    by?: Pick<TestUser, 'id'>
    status?: 'staged' | 'imported'
    rows?: Record<string, string>[]
    rowCount?: number
  } = {},
) {
  const rows = options.rows ?? [
    { description: 'Bill No. 2: Substructure' },
    { description: 'Excavation to reduced level', unit: 'm³', quantity: '400', rate: '3500' },
  ]
  const by = options.by ?? org.owner
  const [job] = await db
    .insert(importJobs)
    .values({
      organizationId: org.id,
      kind: 'boq',
      projectId: project.id,
      fileName: 'VG2-BoQ-rev3.xlsx',
      fileBytes: 48_213,
      fileSha256: 'f'.repeat(64),
      sheetName: 'Bill of quantities',
      headerRow: 6,
      mapping: { description: 'B', unit: 'C', quantity: 'D', rate: 'E' },
      rowCount: options.rowCount ?? rows.length,
      createdByUserId: by.id,
    })
    .returning()
  if (!job) throw new Error('import job insert failed')
  if (rows.length > 0) {
    await db.insert(importJobRows).values(
      rows.map((cells, i) => ({
        organizationId: org.id,
        jobId: job.id,
        rowNumber: i + 7,
        cells,
      })),
    )
  }
  if (options.status === 'imported') {
    const importedAt = new Date()
    await db
      .update(importJobs)
      .set({
        status: 'imported',
        importedAt,
        importedByUserId: by.id,
        // Exactly 168 hours on (the import_jobs_undo_until check).
        undoUntil: new Date(importedAt.getTime() + 7 * 86_400_000),
        summary: { items: 0 },
      })
      .where(eq(importJobs.id, job.id))
  }
  return job
}

/**
 * A staged sales register import on `project` (Sales slice 5), its rows left out: what an
 * import's records are stamped with while it is being imported.
 */
export async function createSalesRegisterJob(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string },
  options: { by?: Pick<TestUser, 'id'> } = {},
) {
  const [job] = await db
    .insert(importJobs)
    .values({
      organizationId: org.id,
      kind: 'sales_register',
      projectId: project.id,
      fileName: 'parkview-register.xlsx',
      fileBytes: 21_400,
      fileSha256: 'e'.repeat(64),
      sheetName: 'Register',
      headerRow: 1,
      mapping: { unitNumber: 'A', unitType: 'B' },
      rowCount: 2,
      createdByUserId: (options.by ?? org.owner).id,
    })
    .returning()
  if (!job) throw new Error('sales register job insert failed')
  return job
}

/**
 * A vendor (decision 0036): a contact with the vendor role and its profile, written straight to
 * the tables (no audit). BUA Distributors Ltd, VAT registered, cement and blocks, unless given.
 */
export async function createVendor(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  options: {
    name?: string
    kind?: ContactKind
    roles?: ContactRole[]
    trades?: VendorTrade[]
    rcNumber?: string | null
    tin?: string | null
    vatRegistered?: boolean
    paymentTerms?: string | null
    archived?: boolean
    /** As typed on the vendor sheet ("0803 000 4101"). */
    phone?: string | null
  } = {},
) {
  const [contact] = await db
    .insert(contacts)
    .values({
      organizationId: org.id,
      kind: options.kind ?? 'company',
      name: options.name ?? 'BUA Distributors Ltd',
      phone: options.phone ?? null,
      rcNumber: options.rcNumber ?? null,
      tin: options.tin ?? null,
      vatRegistered: options.vatRegistered ?? true,
      roles: options.roles ?? ['vendor'],
      createdByUserId: org.owner.id,
    })
    .returning()
  if (!contact) throw new Error('contact insert failed')
  const [profile] = await db
    .insert(vendorProfiles)
    .values({
      organizationId: org.id,
      contactId: contact.id,
      trades: options.trades ?? ['cement_blocks'],
      paymentTerms: options.paymentTerms ?? null,
      ...(options.archived && { archivedAt: new Date(), archivedByUserId: org.owner.id }),
    })
    .returning()
  if (!profile) throw new Error('vendor profile insert failed')
  return { ...contact, profile }
}

/**
 * A registration with an attached certificate (a PDF `vendor_certificate` by the owner): COREN
 * R.12345, expiring a year from today in Lagos unless given. `removedReason` removes it.
 */
export async function createRegistration(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  vendor: { id: string },
  options: {
    body?: RegistrationBody
    bodyOther?: string | null
    number?: string
    expiresOn?: string
    removedReason?: string
    storage?: Storage
  } = {},
) {
  const file = await createReadyFile(db, org, {
    uploadedBy: org.owner,
    purpose: 'vendor_certificate',
    attached: true,
    originalName: 'COREN certificate.pdf',
    ...(options.storage && { storage: options.storage }),
  })
  const body = options.body ?? 'coren'
  const [row] = await db
    .insert(vendorRegistrations)
    .values({
      organizationId: org.id,
      contactId: vendor.id,
      body,
      bodyOther: body === 'other' ? (options.bodyOther ?? 'NIOB') : null,
      number: options.number ?? 'R.12345',
      expiresOn: options.expiresOn ?? addDays(lagosTodayIso(), 365),
      certificateFileId: file.id,
      addedByUserId: org.owner.id,
      ...(options.removedReason && {
        removedAt: new Date(),
        removedByUserId: org.owner.id,
        removedReason: options.removedReason,
      }),
    })
    .returning()
  if (!row) throw new Error('registration insert failed')
  return row
}

/** A material request straight to the tables (MR-000n), open, needed in 3 days unless given. */
export async function createMaterialRequest(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string },
  options: {
    lines?: { boqItemId?: string | null; description?: string; unit?: string; quantity?: string }[]
    neededBy?: string
    requestedBy?: Pick<TestUser, 'id'>
  } = {},
) {
  const [row] = await db
    .insert(materialRequests)
    .values({
      organizationId: org.id,
      projectId: project.id,
      reference: requestReference(await nextNumber(db, org.id, 'material_request')),
      neededBy: options.neededBy ?? addDays(lagosTodayIso(), 3),
      requestedByUserId: (options.requestedBy ?? org.owner).id,
    })
    .returning()
  if (!row) throw new Error('request insert failed')
  const lines = await db
    .insert(materialRequestLines)
    .values(
      (options.lines ?? [{}]).map((l, i) => ({
        organizationId: org.id,
        projectId: project.id,
        requestId: row.id,
        position: i + 1,
        boqItemId: l.boqItemId ?? null,
        description: l.description ?? 'Cement 42.5R',
        unit: l.unit ?? 'bag',
        quantity: l.quantity ?? '2000',
      })),
    )
    .returning()
  return { ...row, lines }
}

type PoLineSeed = {
  phase?: ProjectPhase
  /** A phase by id (an imported item's), over `phase`. */
  phaseId?: string
  kind?: 'goods' | 'work'
  description?: string
  unit?: string
  quantity?: string
  rate?: string
  materialId?: string | null
  boqItemId?: string | null
  boqRate?: string | null
}

/**
 * A purchase order (PO-000n) straight to the tables: a draft of 2,000 bags at ₦9,800 in
 * substructure unless given, priced with VAT from the rule on its date when the vendor is VAT
 * registered. `approved` (and `closed`, `cancelled` after it) runs the real approval with no rule,
 * as the owner, so the organization must have no PO rule that covers it.
 */
export async function createPurchaseOrder(
  db: DbOrTx,
  org: TestOrg,
  project: { id: string; entityId: string; phaseOf: (phase: ProjectPhase) => { id: string } },
  vendor: { id: string; vatRegistered: boolean },
  options: {
    lines?: PoLineSeed[]
    status?: 'draft' | 'approved' | 'closed' | 'cancelled'
    poDate?: string
    deliverBy?: string
    createdBy?: TestUser
  } = {},
) {
  const poDate = options.poDate ?? lagosTodayIso()
  const seeds = (options.lines ?? [{}]).map((l) => ({
    phaseId: l.phaseId ?? project.phaseOf(l.phase ?? 'substructure').id,
    kind: l.kind ?? 'goods',
    description: l.description ?? 'Cement 42.5R',
    unit: l.unit ?? 'bag',
    quantity: l.quantity ?? '2000',
    rate: l.rate ?? '9800',
    materialId: l.materialId ?? null,
    boqItemId: l.boqItemId ?? null,
    boqRate: l.boqRate ?? null,
  }))
  const rule = vendor.vatRegistered ? await ruleOn(db, 'vat.standard_rate', poDate) : null
  const money = poTotals(seeds, rule?.value ?? null)
  const createdBy = options.createdBy ?? org.owner
  const [po] = await db
    .insert(purchaseOrders)
    .values({
      organizationId: org.id,
      entityId: project.entityId,
      projectId: project.id,
      reference: poReference(await nextNumber(db, org.id, 'purchase_order')),
      vendorId: vendor.id,
      poDate,
      deliverBy: options.deliverBy ?? addDays(poDate, 3),
      ...money,
      vatRuleId: rule?.id ?? null,
      vatRate: rule?.value ?? null,
      createdByUserId: createdBy.id,
    })
    .returning()
  if (!po) throw new Error('PO insert failed')
  const lines = await db
    .insert(purchaseOrderLines)
    .values(
      seeds.map((l, i) => ({
        organizationId: org.id,
        projectId: project.id,
        purchaseOrderId: po.id,
        position: i + 1,
        ...l,
        amount: lineAmount(l.quantity, l.rate),
      })),
    )
    .returning()
  const status = options.status ?? 'draft'
  if (status === 'draft') return { ...po, lines }
  if (status !== 'cancelled') {
    const ctx = await contextFor(db, createdBy, org)
    await applyPoApproval(
      db,
      ctx,
      { poId: po.id, projectId: project.id, version: po.version, total: po.total },
      RAN_AT_ONCE,
    )
  }
  if (status === 'closed' || status === 'cancelled') {
    const at = new Date()
    await db
      .update(purchaseOrders)
      .set(
        status === 'closed'
          ? { status, closedAt: at, closedByUserId: createdBy.id, closedReason: 'Closed in a test' }
          : {
              status,
              cancelledAt: at,
              cancelledByUserId: createdBy.id,
              cancelledReason: 'Cancelled in a test',
            },
      )
      .where(eq(purchaseOrders.id, po.id))
  }
  const [after] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
  if (!after) throw new Error('PO missing after approval')
  return { ...after, lines }
}

type ReceiptLineSeed = {
  /** Default: the PO's first line. */
  poLineId?: string
  accepted: string
  rejected?: string
  rejectReason?: 'damaged' | 'wrong_item' | 'short' | 'other'
  rejectNote?: string
}

/**
 * Goods received on an approved PO, written straight to the three tables (no audit, no PO status
 * change, no cost refresh): the whole first line unless `lines` says otherwise, at each PO line's
 * own rate, one delivery-note photo pair by `recordedBy` (default the owner), received at
 * `receivedAt` (default now) on its Lagos day. `reversed` writes the reversal too.
 */
export async function createGoodsReceipt(
  db: DbOrTx,
  org: TestOrg,
  po: {
    id: string
    entityId: string
    projectId: string
    vendorId: string
    lines: readonly { id: string; quantity: string; rate: string }[]
  },
  options: {
    lines?: ReceiptLineSeed[]
    recordedBy?: Pick<TestUser, 'id'>
    receivedAt?: Date
    receivedOn?: string
    clientId?: string
    queued?: boolean
    photos?: number
    reversed?: { by?: Pick<TestUser, 'id'>; reason?: string }
  } = {},
) {
  const recordedBy = options.recordedBy ?? org.owner
  const receivedAt = options.receivedAt ?? new Date()
  const seeds = options.lines ?? [{ accepted: po.lines[0]?.quantity ?? '1' }]
  const [receipt] = await db
    .insert(goodsReceipts)
    .values({
      organizationId: org.id,
      entityId: po.entityId,
      projectId: po.projectId,
      purchaseOrderId: po.id,
      vendorId: po.vendorId,
      reference: grnReference(await nextNumber(db, org.id, 'goods_receipt')),
      clientId: options.clientId ?? crypto.randomUUID(),
      receivedOn: options.receivedOn ?? lagosTodayIso(receivedAt),
      signedForBy: 'Site storekeeper',
      recordedByUserId: recordedBy.id,
      savedOnDeviceAt: receivedAt,
      receivedAt,
      queued: options.queued ?? false,
    })
    .returning()
  if (!receipt) throw new Error('goods receipt insert failed')
  const lines = await db
    .insert(goodsReceiptLines)
    .values(
      seeds.map((s) => {
        const poLine = po.lines.find((l) => l.id === (s.poLineId ?? po.lines[0]?.id))
        if (!poLine) throw new Error('the receipt names a line the PO does not have')
        return {
          organizationId: org.id,
          receiptId: receipt.id,
          purchaseOrderId: po.id,
          purchaseOrderLineId: poLine.id,
          quantityAccepted: s.accepted,
          quantityRejected: s.rejected ?? '0',
          rejectReason: s.rejectReason ?? null,
          rejectNote: s.rejectNote ?? null,
          rate: poLine.rate,
          value: lineAmount(s.accepted, poLine.rate),
        }
      }),
    )
    .returning()
  const photos = []
  for (let position = 0; position < (options.photos ?? 1); position++) {
    const pair = await createPhotoFiles(db, org, {
      uploadedBy: recordedBy,
      purpose: 'delivery_note',
      attached: true,
    })
    photos.push(
      ...(await db
        .insert(goodsReceiptPhotos)
        .values({ organizationId: org.id, receiptId: receipt.id, position, ...pair })
        .returning()),
    )
  }
  if (!options.reversed) return { ...receipt, lines, photos }
  const [reversed] = await db
    .update(goodsReceipts)
    .set({
      reversedAt: receivedAt,
      reversedByUserId: (options.reversed.by ?? recordedBy).id,
      reversedReason: options.reversed.reason ?? 'Wrong delivery note',
    })
    .where(eq(goodsReceipts.id, receipt.id))
    .returning()
  return { ...(reversed ?? receipt), lines, photos }
}

// Sales (slice 1) -------------------------------------------------------------------------------

/** A unit type straight into the table: "3-bed terrace", a house of 180 m² unless given. */
export async function createUnitType(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string },
  options: { name?: string; kind?: UnitKind; bedrooms?: number | null; sizeSqm?: string } = {},
) {
  const [row] = await db
    .insert(unitTypes)
    .values({
      organizationId: org.id,
      projectId: project.id,
      name: options.name ?? '3-bed terrace',
      kind: options.kind ?? 'house',
      bedrooms: options.bedrooms === undefined ? 3 : options.bedrooms,
      sizeSqm: options.sizeSqm ?? '180.00',
      createdByUserId: org.owner.id,
    })
    .returning()
  if (!row) throw new Error('unit type insert failed')
  return row
}

/** A project area ("Block A") straight into the table. */
export async function createArea(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  project: { id: string },
  name = 'Block A',
) {
  const [row] = await db
    .insert(projectAreas)
    .values({ organizationId: org.id, projectId: project.id, name })
    .returning()
  if (!row) throw new Error('area insert failed')
  return row
}

/**
 * Units straight into the table, of `type` (one is made when absent), numbered as given or
 * A-01 … A-{count}. A status other than available (a reservation or sale from slice 3) is set
 * directly: nothing in slice 1 moves a unit there.
 */
export async function createUnits(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string },
  options: {
    type?: { id: string; sizeSqm: string }
    numbers?: string[]
    count?: number
    status?: UnitStatus
    areaId?: string | null
    archived?: boolean
    /** Units a sales register import created. */
    importJobId?: string
  } = {},
) {
  const type = options.type ?? (await createUnitType(db, org, project))
  const numbers =
    options.numbers ??
    Array.from({ length: options.count ?? 1 }, (_, i) => `A-${String(i + 1).padStart(2, '0')}`)
  // 0077 refuses a unit born reserved, allocated or handed over: a test that wants one as a
  // starting point writes it with triggers off (the tables' checks still hold).
  const shortcut = ['reserved', 'allocated', 'handed_over'].includes(options.status ?? 'available')
  if (shortcut) await db.execute(sql`set local session_replication_role = replica`)
  const rows = await db
    .insert(units)
    .values(
      numbers.map((number) => ({
        organizationId: org.id,
        projectId: project.id,
        areaId: options.areaId ?? null,
        unitTypeId: type.id,
        number,
        sizeSqm: type.sizeSqm,
        status: options.status ?? ('available' as const),
        createdByUserId: org.owner.id,
        importJobId: options.importJobId ?? null,
        ...(options.archived && { archivedAt: new Date(), archivedByUserId: org.owner.id }),
      })),
    )
    .returning()
  if (shortcut) await db.execute(sql`set local session_replication_role = origin`)
  return { type, units: rows }
}

/**
 * A price list straight into the tables: a draft, or approved (with no rule, as the engine
 * would). An approved one is written with triggers off, so neither a test's own rules nor the
 * one-draft index of a draft beside it stand in the way; the tables' checks still hold.
 */
export async function createPriceList(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  project: { id: string },
  options: {
    name?: string
    effectiveFrom?: string
    status?: 'draft' | 'approved'
    prices?: { typeId: string; price: string }[]
    unitPrices?: { unitId: string; price: string }[]
    charges?: {
      name: string
      basis: 'fixed' | 'percent'
      amount?: string
      percent?: string
      due: 'with_deposit' | 'with_last_instalment'
    }[]
    createdBy?: Pick<TestUser, 'id'>
  } = {},
) {
  const approved = options.status === 'approved'
  if (approved) await db.execute(sql`set local session_replication_role = replica`)
  const [list] = await db
    .insert(priceLists)
    .values({
      organizationId: org.id,
      projectId: project.id,
      name: options.name ?? 'Phase 2 prices',
      effectiveFrom: options.effectiveFrom ?? lagosTodayIso(),
      createdByUserId: (options.createdBy ?? org.owner).id,
      ...(approved && {
        status: 'approved' as const,
        approvalBasis: 'no_rule' as const,
        approvedAt: new Date(),
      }),
    })
    .returning()
  if (!list) throw new Error('price list insert failed')
  const prices = [
    ...(options.prices ?? []).map((p) => ({ unitTypeId: p.typeId, price: p.price })),
    ...(options.unitPrices ?? []).map((p) => ({ unitId: p.unitId, price: p.price })),
  ]
  if (prices.length > 0) {
    await db.insert(priceListPrices).values(
      prices.map((p) => ({
        organizationId: org.id,
        projectId: project.id,
        priceListId: list.id,
        ...p,
      })),
    )
  }
  if (options.charges?.length) {
    await db.insert(priceListCharges).values(
      options.charges.map((c, i) => ({
        organizationId: org.id,
        priceListId: list.id,
        position: i + 1,
        name: c.name,
        basis: c.basis,
        amount: c.amount ?? null,
        percent: c.percent ?? null,
        due: c.due,
      })),
    )
  }
  if (approved) await db.execute(sql`set local session_replication_role = origin`)
  return list
}

/**
 * A buyer (Sales slice 2): a contact with the buyer role, its profile and its empty KYC record,
 * written straight to the tables (no audit). Chidi Eze in Manchester unless given. Pass
 * `contactId` to add the role to an existing contact (a vendor).
 */
export async function createBuyer(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  options: {
    name?: string
    kind?: ContactKind
    phone?: string
    email?: string | null
    country?: string
    city?: string | null
    timeZone?: string | null
    address?: string | null
    rcNumber?: string | null
    archived?: boolean
    /** A buyer a sales register import created (stamps the contact and profile). */
    importJobId?: string
  } = {},
) {
  const [contact] = await db
    .insert(contacts)
    .values({
      organizationId: org.id,
      kind: options.kind ?? 'individual',
      name: options.name ?? 'Chidi Eze',
      phone: options.phone ?? '+447911123456',
      email: options.email === undefined ? null : options.email,
      country: options.country ?? 'GB',
      city: options.city === undefined ? 'Manchester' : options.city,
      timeZone: options.timeZone === undefined ? 'Europe/London' : options.timeZone,
      address: options.address === undefined ? '12 Deansgate, Manchester' : options.address,
      rcNumber: options.rcNumber ?? null,
      roles: ['buyer'],
      createdByUserId: org.owner.id,
      importJobId: options.importJobId ?? null,
    })
    .returning()
  if (!contact) throw new Error('contact insert failed')
  await db.insert(buyerProfiles).values({
    organizationId: org.id,
    contactId: contact.id,
    createdByUserId: org.owner.id,
    importJobId: options.importJobId ?? null,
    ...(options.archived && { archivedAt: new Date(), archivedByUserId: org.owner.id }),
  })
  await db.insert(buyerKyc).values({ organizationId: org.id, contactId: contact.id })
  return contact
}

/** A finished KYC document upload (a PDF) by `uploadedBy`, attached to nothing yet. */
export async function createKycFile(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  options: {
    uploadedBy: Pick<TestUser, 'id'>
    storage?: Storage
    attached?: boolean
    pdf?: boolean
  },
) {
  return createReadyFile(db, org, {
    ...options,
    purpose: 'kyc_document',
    originalName: options.pdf ? 'CAC certificate.pdf' : 'Passport.jpg',
  })
}

/**
 * A buyer's complete KYC, written straight to the tables with a real sealed number (decision
 * 0041) and an attached ID scan: pending (saved by `savedBy`), or verified or flagged by
 * `decidedBy`. A company gets a director and a CAC certificate too.
 */
export async function createKyc(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  buyer: { id: string; kind: ContactKind },
  options: {
    savedBy: Pick<TestUser, 'id'>
    status?: Exclude<KycStatus, 'not_collected'>
    decidedBy?: Pick<TestUser, 'id'>
    idType?: KycIdType
    number?: string
    expiresOn?: string | null
    issuingCountry?: string | null
    sourceOfFunds?: 'employment' | null
    pep?: boolean
  },
) {
  const idType = options.idType ?? 'passport'
  const number = options.number ?? 'B04774921'
  const issuingCountry = idType === 'passport' ? (options.issuingCountry ?? 'NG') : null
  const sealed = await sealIdNumber(
    db,
    { organizationId: org.id, contactId: buyer.id },
    { type: idType, country: issuingCountry, number },
  )
  const document = async (kind: 'id_scan' | 'cac_certificate') => {
    const file = await createKycFile(db, org, {
      uploadedBy: options.savedBy,
      attached: true,
      pdf: kind === 'cac_certificate',
    })
    await db.insert(buyerKycDocuments).values({
      organizationId: org.id,
      contactId: buyer.id,
      kind,
      fileId: file.id,
      addedByUserId: options.savedBy.id,
    })
    return file
  }
  const scan = await document('id_scan')
  if (buyer.kind === 'company') await document('cac_certificate')
  const pep = options.pep ?? false
  await db
    .update(buyerKyc)
    .set({
      status: 'pending',
      directorName: buyer.kind === 'company' ? 'Ebube Nwosu' : null,
      idType,
      idIssuingCountry: issuingCountry,
      idNumberCiphertext: sealed.ciphertext,
      idNumberKeyId: sealed.keyId,
      idNumberHash: sealed.hash,
      idNumberLast4: sealed.last4,
      idExpiresOn:
        idType === 'nin'
          ? null
          : options.expiresOn === undefined
            ? addDays(lagosTodayIso(), 1095)
            : options.expiresOn,
      occupation: buyer.kind === 'company' ? null : 'Engineer',
      sourceOfFunds: options.sourceOfFunds === undefined ? 'employment' : options.sourceOfFunds,
      pep,
      pepNote: pep ? 'Former local government chairman; enhanced checks done' : null,
      savedAt: new Date(),
      savedByUserId: options.savedBy.id,
      makerUserIds: [options.savedBy.id],
    })
    .where(and(eq(buyerKyc.organizationId, org.id), eq(buyerKyc.contactId, buyer.id)))
  const status = options.status ?? 'pending'
  if (status !== 'pending') {
    await db
      .update(buyerKyc)
      .set({
        status,
        decidedAt: new Date(),
        decidedByUserId: (options.decidedBy ?? org.owner).id,
        decisionNote: status === 'flagged' ? 'Name on the ID does not match' : null,
        makerUserIds: [],
      })
      .where(and(eq(buyerKyc.organizationId, org.id), eq(buyerKyc.contactId, buyer.id)))
  }
  return { scan, sealed }
}

/**
 * A payment plan template straight into the table (payments slice 1): live, offered on all
 * projects unless `projectIds` names some, not the default unless asked.
 */
export async function createPlanTemplate(
  db: DbOrTx,
  org: Pick<TestOrg, 'id' | 'owner'>,
  options: {
    name?: string
    depositMinPercent?: string
    maxMonths?: number
    priceChangePercent?: string
    projectIds?: string[]
    isDefault?: boolean
    retired?: boolean
  } = {},
) {
  const [row] = await db
    .insert(paymentPlanTemplates)
    .values({
      organizationId: org.id,
      name: options.name ?? `Plan ${uniqueSuffix().slice(-6)}`,
      depositMinPercent: options.depositMinPercent ?? '30.00',
      maxMonths: options.maxMonths ?? 24,
      priceChangePercent: options.priceChangePercent ?? '0.00',
      allProjects: !options.projectIds,
      isDefault: options.isDefault ?? false,
      retiredAt: options.retired ? new Date() : null,
      retiredByUserId: options.retired ? org.owner.id : null,
      createdByUserId: org.owner.id,
    })
    .returning()
  if (!row) throw new Error('plan template insert failed')
  if (options.projectIds?.length) {
    await db.insert(paymentPlanTemplateProjects).values(
      options.projectIds.map((projectId) => ({
        organizationId: org.id,
        templateId: row.id,
        projectId,
      })),
    )
  }
  return row
}

/**
 * Puts units straight into a status for a test's setup ("sold" without a sale), past the
 * `units_status_moves` guard (0057), which only a real reserve, subscribe or activation passes.
 */
export async function forceUnitStatus(
  db: DbOrTx,
  where: SQL | undefined,
  status: (typeof units.$inferSelect)['status'],
): Promise<void> {
  await db.execute(sql`set local session_replication_role = replica`)
  await db.update(units).set({ status }).where(where)
  await db.execute(sql`set local session_replication_role = origin`)
}

/** The organization's ledger set up as the owner's first Accounting open would (chart-setup.ts). */
export async function ledgerReady(db: DbOrTx, org: TestOrg) {
  return ensureLedgerReady(db, {
    organizationId: org.id,
    userId: org.owner.id,
    name: org.owner.name,
  })
}

/**
 * A company's books started on `startOn` (the last day before the books), written directly, with
 * the covered links the opening balances' approval writes (slice 3 plan §2): every source dated
 * on or before the start, and the deliveries counted as at now, so a reversal of one posts fresh
 * and nothing in the opening balances posts again. No opening entry or round: the services' own
 * tests start books through send and approve (PR 3). Sets up the ledger first if it isn't.
 */
export async function startBooks(
  db: DbOrTx,
  org: TestOrg,
  entityId: string,
  options: { startOn: string; lockedThrough?: string },
) {
  await ledgerReady(db, org)
  const values = {
    ledgerStartOn: options.startOn,
    openingSentAt: new Date(),
    startedAt: new Date(),
  }
  await db
    .insert(booksSettings)
    .values({ organizationId: org.id, entityId, ...values })
    .onConflictDoUpdate({
      target: [booksSettings.organizationId, booksSettings.entityId],
      set: values,
    })
  // The lock moves only with its event (decision 0075), so it is set the way the database allows.
  await setLockForTest(db, org, entityId, options.lockedThrough ?? null)
  const company = { organizationId: org.id, entityId, startOn: options.startOn }
  await writeCoveredLinks(db, { ...company, countedGrnIds: await countedGrnIds(db, company) })
}

/** One stored Ask question (plan ask-brick-1 §3): answered unless told otherwise. */
export type AskQuestionSeed = {
  outcome?: 'answered' | 'refused' | 'failed' | null
  createdAt?: Date
  question?: string
}

/**
 * A member's Ask conversation with its questions, written directly (the store's reservation is
 * what's under test elsewhere). Outcomes get a matching kind or failure.
 */
export async function createAskConversation(
  db: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  memberId: string,
  questions: readonly AskQuestionSeed[] = [{}],
) {
  const at = questions[0]?.createdAt ?? new Date()
  const [conversation] = await db
    .insert(askConversations)
    .values({
      organizationId: org.id,
      memberId,
      // Failed questions free their slot (they don't count).
      questionCount: questions.filter((q) => q.outcome !== 'failed').length,
      lastAskedAt: at,
    })
    .returning()
  if (!conversation) throw new Error('ask conversation insert failed')
  let held = 0
  const rows = questions.map((q, i) => {
    const outcome = q.outcome === undefined ? 'answered' : q.outcome
    return {
      organizationId: org.id,
      conversationId: conversation.id,
      memberId,
      position: outcome === 'failed' ? null : ++held,
      question: q.question ?? `How much is overdue? (${i + 1})`,
      pageKey: 'home',
      outcome,
      kind: outcome === 'answered' ? 'answered' : outcome === 'refused' ? 'cannot_change' : null,
      failure: outcome === 'failed' ? 'api_error' : null,
      answer:
        outcome === 'answered'
          ? { kind: 'answered', answer: 'Answered.', basis: null, suggestions: [], links: [] }
          : null,
      createdAt: q.createdAt ?? at,
    } as const
  })
  const inserted = rows.length
    ? await db.insert(askQuestions).values(rows).returning({ id: askQuestions.id })
    : []
  return { id: conversation.id, questionIds: inserted.map((r) => r.id) }
}

/**
 * A Paystack gateway account (Finance slice 11, decision 0061): the company's Paystack balance,
 * NGN, no number, never on letters. Slice 11 PR 2's Connect approval makes these; until then the
 * gateway reader tests insert one directly.
 */
export async function createGatewayAccount(
  db: DbOrTx,
  o: { organizationId: string; entityId: string; companyName: string; createdByUserId: string },
): Promise<string> {
  const [row] = await db
    .insert(collectionAccounts)
    .values({
      organizationId: o.organizationId,
      entityId: o.entityId,
      kind: 'gateway',
      bankCode: null,
      bankName: 'Paystack',
      accountName: gatewayAccountName(o.companyName),
      accountNumber: null,
      currency: 'NGN',
      showOnLetters: false,
      createdByUserId: o.createdByUserId,
    })
    .returning({ id: collectionAccounts.id })
  if (!row) throw new Error('no gateway account')
  return row.id
}
