import {
  customRolePluralName,
  defaultPermissions,
  defaultRole,
  normalisePermissions,
  PASSWORD_RULE_LABELS,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionSet,
  roleNeedsTwoStep,
  type SystemRoleKey,
  unmetPasswordRules,
} from '@vento/shared'
import { hashPassword } from 'better-auth/crypto'
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { loadMembership, type ServiceContext, setActiveOrganization } from '@/access/context'
import { syncSystemRoles } from '@/access/system-roles'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { webUrl } from '@/auth/hooks/deps'
import { INVITATION_TTL_MS } from '@/auth/policy'
import { env } from '@/env'
import { logger } from '@/lib/logger'
import { runWithRequestScope } from '@/lib/request-scope'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { type AuditInput, recordAudit } from '@/modules/audit/audit.service'
import { newInvitationToken } from '@/modules/invitations/invitation-token'
import { updateRole } from '@/modules/roles/roles.service'
import { findPlanVersion } from '@/platform/operations/common'
import { assignPlan } from '@/platform/operations/plans'
import { setReleaseOverride } from '@/platform/operations/release'
import { bootstrapStartingData, SETUP_ACTOR } from '@/platform/seed-plans'
import { availabilityForOrganization } from '@/platform/snapshot'
import { createStorage } from '@/storage'
import { type DbOrTx, db, pool } from './client'
import {
  accounts,
  approvalRequests,
  auditEvents,
  entities,
  invitations,
  memberEntityLimits,
  memberProjectLimits,
  members,
  organizationOverrides,
  organizationPlans,
  organizations,
  passkeys,
  passwordHistories,
  platformAdmins,
  projects,
  rolePermissions,
  roles,
  staffInvitations,
  users,
} from './schema'
import { seedAllocations } from './seed-allocations'
import { seedApplications } from './seed-applications'
import { seedBills } from './seed-bills'
import { seedBooks } from './seed-books'
import { seedBranding } from './seed-branding'
import { seedBuyers } from './seed-buyers'
import { seedCosts } from './seed-costs'
import { seedEndings } from './seed-endings'
import { seedFx } from './seed-fx'
import { seedJournals } from './seed-journals'
import { assertStorageUp, START_STORAGE, seedLand } from './seed-land'
import { seedLedger } from './seed-ledger'
import { seedOverdue } from './seed-overdue'
import { seedPaymentPlans } from './seed-payments'
import { seedProcurement } from './seed-procurement'
import { seedProjects } from './seed-projects'
import { seedPurchasing } from './seed-purchasing'
import { seedReceipts } from './seed-receipts'
import { seedSales } from './seed-sales'
import { seedSiteDiary } from './seed-site-diary'
import { seedSubscriptions } from './seed-subscriptions'

// Demo data from docs/design/DESIGN-NOTES.md for local development and demos. Run by hand
// (`pnpm db:seed`), never on app start, never in production. Safe to run again: it upserts.

const ORGANIZATION = 'Vento Homes Ltd'

const ENTITIES = [
  {
    name: 'Victoria Gardens Dev. Ltd',
    type: 'holding',
    rcNumber: 'RC 1652310',
    tin: '1652310-0001',
  },
  { name: 'Parkview Residences SPV Ltd', type: 'spv', rcNumber: 'RC 1789234', tin: '1789234-0001' },
  { name: 'Lekki Pearl Estates Ltd', type: 'spv', rcNumber: 'RC 1904417', tin: null },
] as const

type Person = {
  name: string
  email: string
  role: SystemRoleKey
  /** A custom role by name; `role` is then unused for access. */
  customRole?: string
  onlyEntity?: string
  /**
   * A project limit by project name (decision 0030), set once the projects are seeded: a
   * company limit can't name a project that doesn't exist yet.
   */
  onlyProject?: string
  /** Team page "Last active": days ago, or null for never since joining. */
  activeDaysAgo?: number | null
}

const PEOPLE: Person[] = [
  { name: 'Olumide Bankole', email: 'olumide@ventohomes.ng', role: 'owner', activeDaysAgo: 0 },
  { name: 'Ngozi Adeyemi', email: 'ngozi@ventohomes.ng', role: 'land_legal', activeDaysAgo: 1 },
  // No company limit since Projects slice 1: he runs all four golden-thread projects (owner
  // question 11). Funmi Akande and Bayo Ogunleye are the people limited to Parkview.
  { name: 'Kunle Ojo', email: 'kunle@ventohomes.ng', role: 'project_manager', activeDaysAgo: 3 },
  { name: 'Grace Umeh', email: 'grace@ventohomes.ng', role: 'sales', activeDaysAgo: 0 },
  { name: 'Aisha Bello', email: 'aisha@ventohomes.ng', role: 'finance', activeDaysAgo: 2 },
  { name: 'Kemi Adebayo', email: 'kemi@ventohomes.ng', role: 'hr', activeDaysAgo: 14 },
  // An admin since brick 4, so a role change has a second approver besides the owner (plan
  // question 6); Chinedu Eze took over the facility work.
  { name: 'Ope Martins', email: 'ope@ventohomes.ng', role: 'admin', activeDaysAgo: 0 },
  { name: 'Chinedu Eze', email: 'chinedu@ventohomes.ng', role: 'facility', activeDaysAgo: 4 },
  // Accountant in the designs; viewer until custom roles exist (owner's decision 12).
  { name: 'Tunde Ola', email: 'tunde@ventohomes.ng', role: 'viewer', activeDaysAgo: 6 },
  // An admin limited to Parkview: sees only Parkview's names on Team and manages only its people.
  {
    name: 'Funmi Akande',
    email: 'funmi@ventohomes.ng',
    role: 'admin',
    onlyEntity: 'RC 1789234',
    activeDaysAgo: 1,
  },
  // The site engineer of the golden thread: a project manager limited to one project, so she
  // sees Victoria Gardens Phase 2 only in Projects and Victoria Gardens Dev. Ltd elsewhere.
  {
    name: 'Halima Yusuf',
    email: 'halima@ventohomes.ng',
    role: 'project_manager',
    onlyProject: 'Victoria Gardens Phase 2',
    activeDaysAgo: 0,
  },
  // Holds the custom "Site engineer" role (J-ONB-08). Not "Emeka": Emeka Nwosu is the removed member.
  {
    name: 'Bayo Ogunleye',
    email: 'bayo@ventohomes.ng',
    role: 'viewer',
    customRole: 'Site engineer',
    onlyEntity: 'RC 1789234',
    activeDaysAgo: 1,
  },
]

/** Brick 3c custom roles. Auditor is held by nobody, so Delete role is offered on it. */
function siteEngineerPermissions(): PermissionSet {
  const set = defaultPermissions(defaultRole('project_manager'))
  set.land = []
  set.sales = []
  set.documents = ['view', 'create']
  // No Approve yet: the seeded approval request asks for it (brick 4).
  set.projects = set.projects.filter((a) => a !== 'approve')
  return set
}

const CUSTOM_ROLES: {
  name: string
  description: string
  requiresTwoStep: boolean
  permissions: () => PermissionSet
}[] = [
  {
    name: 'Site engineer',
    description: 'Based on Project manager',
    requiresTwoStep: false,
    permissions: siteEngineerPermissions,
  },
  {
    name: 'Auditor',
    description: 'Based on Viewer',
    requiresTwoStep: false,
    permissions: () =>
      normalisePermissions(Object.fromEntries(PERMISSION_MODULES.map((m) => [m, ['view']]))),
  },
]

/** An SPV wound up a month ago: the Archived chip, "Archived … by …" and the RC clash. */
const ARCHIVED_ENTITY = {
  name: 'Ikoyi Crest SPV Ltd',
  type: 'spv',
  rcNumber: 'RC 1832276',
  tin: null,
} as const

/** Someone who left, for the Team page's Removed chip. */
const REMOVED = { name: 'Emeka Nwosu', email: 'emeka@ventohomes.ng', role: 'sales' } as const

const INVITES = [
  { email: 'chidi.okafor@ventohomes.ng', role: 'finance', expired: false, delivery: 'sent' },
  { email: 'segun.adeleke@ventohomes.ng', role: 'sales', expired: true, delivery: 'sent' },
  // Shows "Email not delivered" on Team.
  { email: 'yemi.ade@ventohomes.ng', role: 'sales', expired: false, delivery: 'bounced' },
] as const

const DAY_MS = 24 * 3600_000

/** By name among live roles (the partial unique index); permissions replaced, as syncSystemRoles. */
async function upsertCustomRoles(tx: DbOrTx, organizationId: string): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  for (const role of CUSTOM_ROLES) {
    const values = {
      name: role.name,
      pluralName: customRolePluralName(role.name),
      description: role.description,
      requiresTwoStep: role.requiresTwoStep,
    }
    const [existing] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(
        and(
          eq(roles.organizationId, organizationId),
          isNull(roles.archivedAt),
          sql`lower(${roles.name}) = lower(${role.name})`,
        ),
      )
    const id =
      existing?.id ??
      (
        await tx
          .insert(roles)
          .values({ ...values, organizationId, key: null, isSystem: false })
          .returning({ id: roles.id })
      )[0]?.id
    if (!id) throw new Error(`Role insert failed for ${role.name}`)
    ids.set(role.name, id)
    // A role saved in the app since (version above 1, e.g. an approved request) is left as it is.
    const [current] = await tx
      .select({ version: roles.version })
      .from(roles)
      .where(eq(roles.id, id))
    if (existing && (current?.version ?? 1) > 1) continue
    if (existing) await tx.update(roles).set(values).where(eq(roles.id, id))
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id))
    const set = role.permissions()
    await tx.insert(rolePermissions).values(
      PERMISSION_MODULES.flatMap((module) =>
        PERMISSION_ACTIONS.filter((a) => set[module].includes(a)).map((action) => ({
          organizationId,
          roleId: id,
          module,
          action,
        })),
      ),
    )
  }
  return ids
}

/** Archived once, 30 days ago by the owner, with its audit row; left alone after that. */
async function upsertArchivedEntity(tx: DbOrTx, organizationId: string, ownerId: string) {
  const ids = await upsertEntities(tx, organizationId, [ARCHIVED_ENTITY])
  const id = ids.get(ARCHIVED_ENTITY.rcNumber)
  if (!id) throw new Error('Archived entity insert failed')
  const archivedAt = new Date(Date.now() - 30 * DAY_MS)
  const [row] = await tx
    .update(entities)
    .set({ status: 'archived', archivedAt, archivedByUserId: ownerId })
    .where(and(eq(entities.id, id), eq(entities.status, 'active')))
    .returning({ id: entities.id })
  if (!row) return
  const [owner] = await tx.select({ name: users.name }).from(users).where(eq(users.id, ownerId))
  await tx.insert(auditEvents).values({
    organizationId,
    actorUserId: ownerId,
    actorName: owner?.name ?? 'Olumide Bankole',
    action: 'entity.archived',
    targetType: 'entity',
    targetId: id,
    targetLabel: ARCHIVED_ENTITY.name,
    before: { status: 'active' },
    after: { status: 'archived' },
    metadata: { membersOnlyThisEntity: 0 },
    createdAt: archivedAt,
    updatedAt: archivedAt,
  })
}

async function upsertOrganization(
  tx: DbOrTx,
  name: string = ORGANIZATION,
  releaseGroup: 'standard' | 'internal' = 'internal',
): Promise<string> {
  const [existing] = await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, name))
  const id =
    existing?.id ??
    (
      await tx
        .insert(organizations)
        .values({ name, headOfficeState: 'Lagos', financialYearStartMonth: 1 })
        .returning({ id: organizations.id })
    )[0]?.id
  if (!id) throw new Error('Organization insert failed')
  await tx
    .insert(organizationPlans)
    .values({ organizationId: id, releaseGroup })
    .onConflictDoUpdate({ target: organizationPlans.organizationId, set: { releaseGroup } })
  return id
}

// A second developer on Starter, so plan behaviour shows locally (spec: development and tests).
const LEKKI = 'Lekki Partners Ltd'
const LEKKI_ENTITIES = [
  { name: 'Lekki Partners Holdings Ltd', type: 'holding', rcNumber: 'RC 2011458', tin: null },
  { name: 'Lekki Pearl Residences SPV Ltd', type: 'spv', rcNumber: 'RC 2011459', tin: null },
] as const
const LEKKI_PEOPLE: Person[] = [
  { name: 'Bisi Lawal', email: 'bisi@lekkipartners.ng', role: 'owner' },
  { name: 'Femi Adeoye', email: 'femi@lekkipartners.ng', role: 'sales' },
]
// Vento Real Estate staff (admin-console plan §1b.17): staff accounts with no organization, so
// signing in lands them on the console. Chika has an open staff invitation from Ada.
const SUPER_ADMINS = [
  { name: 'Ada Okafor', email: 'ada@ventoerp.com' },
  { name: 'Tunde Bello', email: 'tunde@ventoerp.com' },
] as const
const STAFF_INVITEE = { name: 'Chika Obi', email: 'chika@ventoerp.com' } as const

/** What to run when the local database predates staff accounts (the kind can't be changed). */
const STALE_STAFF_MESSAGE = `This local database is from before staff accounts: ada@ventoerp.com is still a customer account, and an account's kind can't change. Reset the local database (this deletes your local development data) and seed again:
  docker compose down -v && pnpm db:up && pnpm db:migrate && pnpm db:seed`

async function upsertEntities(
  tx: DbOrTx,
  organizationId: string,
  list: readonly {
    name: string
    type: 'holding' | 'spv'
    rcNumber: string
    tin: string | null
  }[] = ENTITIES,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  for (const e of list) {
    const [row] = await tx
      .insert(entities)
      .values({ ...e, organizationId, vatRegistered: e.type === 'spv' })
      .onConflictDoUpdate({
        target: [entities.organizationId, entities.rcNumber],
        targetWhere: isNotNull(entities.rcNumber),
        set: { name: e.name, type: e.type },
      })
      .returning({ id: entities.id })
    if (row) ids.set(e.rcNumber, row.id)
  }
  return ids
}

async function upsertPerson(
  tx: DbOrTx,
  person: Pick<Person, 'name' | 'email'>,
  passwordHash: string,
  companyName: string = ORGANIZATION,
): Promise<string> {
  const [user] = await tx
    .insert(users)
    .values({
      name: person.name,
      email: person.email,
      emailVerified: true,
      companyName,
    })
    .onConflictDoUpdate({ target: users.email, set: { name: person.name, emailVerified: true } })
    .returning({ id: users.id })
  if (!user) throw new Error(`User insert failed for ${person.email}`)
  const [account] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.userId, user.id), eq(accounts.providerId, 'credential')))
  if (account) {
    await tx.update(accounts).set({ password: passwordHash }).where(eq(accounts.id, account.id))
  } else {
    await tx.insert(accounts).values({
      userId: user.id,
      accountId: user.id,
      providerId: 'credential',
      password: passwordHash,
    })
    await tx.insert(passwordHistories).values({ userId: user.id, passwordHash })
  }
  return user.id
}

async function upsertMembership(
  tx: DbOrTx,
  input: {
    organizationId: string
    userId: string
    roleId: string
    entityId?: string
    activeDaysAgo?: number | null
  },
) {
  const [existing] = await tx
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        eq(members.organizationId, input.organizationId),
        eq(members.userId, input.userId),
        eq(members.status, 'active'),
      ),
    )
  const memberId =
    existing?.id ??
    (
      await tx
        .insert(members)
        .values({
          organizationId: input.organizationId,
          userId: input.userId,
          roleId: input.roleId,
        })
        .returning({ id: members.id })
    )[0]?.id
  if (!memberId) throw new Error('Member insert failed')
  const lastActiveAt =
    input.activeDaysAgo === undefined || input.activeDaysAgo === null
      ? null
      : new Date(Date.now() - input.activeDaysAgo * DAY_MS)
  await tx
    .update(members)
    .set({ roleId: input.roleId, lastActiveAt })
    .where(eq(members.id, memberId))
  await tx.delete(memberEntityLimits).where(eq(memberEntityLimits.memberId, memberId))
  if (input.entityId) {
    await tx
      .insert(memberEntityLimits)
      .values({ organizationId: input.organizationId, memberId, entityId: input.entityId })
  }
  await setActiveOrganization(tx, {
    userId: input.userId,
    sessionId: null,
    organizationId: input.organizationId,
  })
}

/** A removed membership (once), removed by the owner five days ago. */
async function upsertRemoved(
  tx: DbOrTx,
  input: { organizationId: string; userId: string; roleId: string; ownerId: string },
) {
  const [existing] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.organizationId, input.organizationId), eq(members.userId, input.userId)))
  if (existing) return
  const removedAt = new Date(Date.now() - 5 * DAY_MS)
  await tx.insert(members).values({
    organizationId: input.organizationId,
    userId: input.userId,
    roleId: input.roleId,
    status: 'removed',
    joinedAt: new Date(Date.now() - 90 * DAY_MS),
    removedAt,
    removedByUserId: input.ownerId,
  })
}

/** Gives each demo invitation a fresh link (only hashes are stored, so old links can't be shown). */
async function upsertInvitations(
  tx: DbOrTx,
  organizationId: string,
  roleIds: Map<string, string>,
  ownerId: string,
) {
  const links: string[] = []
  for (const invite of INVITES) {
    const { token, tokenHash } = newInvitationToken()
    const expiresAt = new Date(Date.now() + (invite.expired ? -24 * 3600_000 : INVITATION_TTL_MS))
    const values = {
      status: 'pending' as const,
      tokenHash,
      expiresAt,
      lastSentAt: new Date(),
      roleId: roleIds.get(invite.role) ?? '',
      delivery: invite.delivery,
      deliveryChangedAt: new Date(),
      deliveryMessageId: null,
    }
    const [existing] = await tx
      .select({ id: invitations.id })
      .from(invitations)
      .where(
        and(eq(invitations.organizationId, organizationId), eq(invitations.email, invite.email)),
      )
    if (existing) await tx.update(invitations).set(values).where(eq(invitations.id, existing.id))
    else
      await tx
        .insert(invitations)
        .values({ ...values, organizationId, email: invite.email, invitedByUserId: ownerId })
    const state = invite.expired ? 'expired' : invite.delivery === 'bounced' ? 'bounced' : 'pending'
    links.push(`${invite.email} (${state}): ${webUrl(`/accept-invitation/${token}`)}`)
  }
  return links
}

async function seed() {
  if (env.NODE_ENV === 'production') throw new Error('The seed is for development only')
  const password = env.SEED_PASSWORD
  if (!password) throw new Error('Set SEED_PASSWORD in .env (see .env.example)')
  const missing = unmetPasswordRules(password)
  if (missing.length > 0) {
    // Names the missing rules only; never echoes the password.
    const rules = missing.map((rule) => PASSWORD_RULE_LABELS[rule].toLowerCase()).join('; ')
    throw new Error(
      `SEED_PASSWORD must meet the password rules: at least 8 characters, an uppercase letter, a lowercase letter, a number and a special character. Missing: ${rules}. Update it in .env.`,
    )
  }
  // Land's sample documents need the bucket: stop before writing anything if it's down.
  await assertStorageUp(seedStorage)
  const passwordHash = await hashPassword(password)

  const links = await db.transaction(async (tx) => {
    const organizationId = await upsertOrganization(tx)
    const roleIds = await syncSystemRoles(tx, organizationId)
    const entityIds = await upsertEntities(tx, organizationId)
    const customRoleIds = await upsertCustomRoles(tx, organizationId)
    let ownerId = ''
    for (const person of PEOPLE) {
      const userId = await upsertPerson(tx, person, passwordHash)
      if (person.role === 'owner') ownerId = userId
      await upsertMembership(tx, {
        organizationId,
        userId,
        roleId: person.customRole
          ? (customRoleIds.get(person.customRole) ?? '')
          : (roleIds.get(person.role) ?? ''),
        entityId: person.onlyEntity ? entityIds.get(person.onlyEntity) : undefined,
        activeDaysAgo: person.activeDaysAgo,
      })
    }
    await upsertRemoved(tx, {
      organizationId,
      userId: await upsertPerson(tx, REMOVED, passwordHash),
      roleId: roleIds.get(REMOVED.role) ?? '',
      ownerId,
    })
    await upsertArchivedEntity(tx, organizationId, ownerId)
    await upsertDisplayPasskey(tx)
    const [ownerMember] = await tx
      .select({ id: members.id })
      .from(members)
      .where(
        and(
          eq(members.organizationId, organizationId),
          eq(members.userId, ownerId),
          eq(members.status, 'active'),
        ),
      )
    if (ownerMember) await seedDefaultRules(tx, organizationId, ownerMember.id)
    return upsertInvitations(tx, organizationId, roleIds, ownerId)
  })
  await seedApprovalsAndAudit()
  const parcelCount = await seedVentoLand()
  const projectCount = await seedVentoProjects()
  await seedProjectLimits()
  const diaryCount = await seedVentoSiteDiary()
  const costs = await seedVentoCosts()
  const procurement = await seedVentoProcurement()
  const purchasing = await seedVentoPurchasing()
  const sales = await seedVentoSales()
  const buyers = await seedVentoBuyers()

  await bootstrapStartingData(db)
  await seedLekki(passwordHash)
  const plans = await seedPaymentPlans(
    db,
    (
      await db
        .select({ id: organizations.id })
        .from(organizations)
        .where(inArray(organizations.name, [ORGANIZATION, LEKKI]))
    ).map((o) => o.id),
  )
  const branding = await seedVentoBranding()
  const sold = await seedVentoSubscriptions()
  const money = await seedVentoReceipts()
  const allocated = await seedVentoAllocations()
  const chased = await seedVentoOverdue()
  const ended = await seedVentoEndings()
  const applied = await seedVentoApplications()
  const chart = await seedVentoLedger()
  const books = await seedVentoBooks()
  const journals = await seedVentoJournals()
  const fxRates = await seedVentoFx()
  const bills = await seedVentoBills()
  const adminSecrets: [string, string][] = []
  for (const admin of SUPER_ADMINS) {
    const secret = await seedSuperAdmin(admin, passwordHash, password)
    if (secret) adminSecrets.push([admin.email, secret])
  }
  const staffLink = await seedStaffInvitation()

  logger.info('Seeded Vento Homes Ltd and Lekki Partners Ltd', {
    people: PEOPLE.length + LEKKI_PEOPLE.length,
    customRoles: CUSTOM_ROLES.map((r) => r.name),
    archivedCompanies: [ARCHIVED_ENTITY.name],
    parcels: parcelCount,
    projects: projectCount,
    diaryEntries: diaryCount,
    materials: costs.materials,
    materialRates: costs.rates,
    boqItems: costs.items,
    vendors: procurement.vendors,
    quotesLinkedToVendors: procurement.relinked,
    purchaseOrders: purchasing.purchaseOrders,
    materialRequests: purchasing.requests,
    goodsReceipts: purchasing.receipts,
    units: sales.units,
    priceLists: sales.priceLists,
    buyers: buyers.buyers,
    paymentPlans: plans.templates,
    brands: branding.brands,
    offers: sold.offered,
    discountsWaiting: sold.pending,
    reservations: sold.reserved,
    bankAccounts: money.accounts,
    receipts: money.receipts + allocated.receipts,
    allocations: allocated.allocations,
    calls: chased.calls,
    salesEnded: ended.ended,
    refundPayments: ended.refundPayments,
    applicationLinks: applied.sent + applied.expired + applied.submitted,
    applicationsToReview: applied.submitted,
    ledgerAccounts: chart.accounts,
    bankLedgerAccounts: chart.bankAccounts,
    companiesWithBooksStarted: books.started,
    recordsPostedByCatchUp: books.posted,
    catchUpsStopped: books.stopped,
    journalsWaiting: journals.waiting,
    fxRates: fxRates.rates,
    billsApproved: bills.approved,
    billsWaiting: bills.waiting,
  })
  const everyone = [...PEOPLE, ...LEKKI_PEOPLE, ...SUPER_ADMINS].map((p) => p.email)
  process.stdout.write(
    `\nSign in as any of: ${everyone.join(', ')}\n(password: SEED_PASSWORD from .env)\n\nInvitation links:\n  ${links.join('\n  ')}\n\n`,
  )
  process.stdout.write(
    `Staff invitation for ${STAFF_INVITEE.name} (${STAFF_INVITEE.email}), new each run:\n  ${staffLink}\n\n`,
  )
  if (branding.linkUrl) {
    // A share token is a credential: shown once on the console, like the invitation links.
    process.stdout.write(`Victoria Gardens Phase 2 price sheet, shared:\n  ${branding.linkUrl}\n\n`)
  }
  if (applied.url) {
    // Also a credential, shown once: Tolu's application link (single use, 14 days).
    process.stdout.write(`Application form sent to Tolu Adebayo:\n  ${applied.url}\n\n`)
  }
  for (const [email, secret] of adminSecrets) {
    process.stdout.write(
      `Super-admin ${email}: two-step is on. Add this secret to an authenticator app now; it isn't shown again:\n  ${secret}\n\n`,
    )
  }
}

/**
 * Aisha's passkey on My security and Team ("1 passkey", the reset copy). DISPLAY ONLY: no device
 * holds its private key, so it can never sign in; the public key is a throwaway. For a real
 * passkey sign-in in a demo, add one on your own device.
 */
async function upsertDisplayPasskey(tx: DbOrTx): Promise<void> {
  const [aisha] = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, 'aisha@ventohomes.ng'))
  if (!aisha) return
  await tx
    .insert(passkeys)
    .values({
      userId: aisha.id,
      name: 'iCloud Keychain · iPhone',
      publicKey: 'c2VlZC1kaXNwbGF5LW9ubHktbm90LWEta2V5',
      credentialID: 'seed-display-only-aisha-iphone',
      counter: 0,
      deviceType: 'multiDevice',
      backedUp: true,
      transports: 'internal',
      createdAt: new Date(Date.now() - 20 * DAY_MS),
      lastUsedAt: new Date(Date.now() - DAY_MS),
    })
    .onConflictDoNothing({ target: passkeys.credentialID })
}

/**
 * Lekki Partners Ltd: standard, on Starter, at its entity limit, with Commissions released to
 * it, and "Require two-step for everyone" turned on by Bisi Lawal 2 days ago: Femi Adeoye (sales,
 * no two-step) sees the banner with 5 days left, and a new sign-in as Femi asks for setup first.
 * Vento Homes Ltd stays off, so the golden-thread sign-ins aren't interrupted.
 */
async function seedLekki(passwordHash: string) {
  const organizationId = await db.transaction(async (tx) => {
    const id = await upsertOrganization(tx, LEKKI, 'standard')
    const roleIds = await syncSystemRoles(tx, id)
    await upsertEntities(tx, id, LEKKI_ENTITIES)
    let bisiId: string | null = null
    for (const person of LEKKI_PEOPLE) {
      const userId = await upsertPerson(tx, person, passwordHash, LEKKI)
      if (person.role === 'owner') bisiId = userId
      await upsertMembership(tx, {
        organizationId: id,
        userId,
        roleId: roleIds.get(person.role) ?? '',
      })
    }
    const [bisi] = await tx
      .select({ id: members.id })
      .from(members)
      .where(
        and(
          eq(members.organizationId, id),
          eq(members.userId, bisiId ?? ''),
          eq(members.status, 'active'),
        ),
      )
    if (bisi) await seedDefaultRules(tx, id, bisi.id)
    await tx
      .update(organizations)
      .set({
        twoStepRequiredForEveryone: true,
        twoStepRequiredChangedAt: new Date(Date.now() - 2 * DAY_MS),
        twoStepRequiredChangedByUserId: bisiId,
      })
      .where(and(eq(organizations.id, id), eq(organizations.twoStepRequiredForEveryone, false)))
    return id
  })
  const organization = { id: organizationId, name: LEKKI }
  const [plan] = await db
    .select({ planVersionId: organizationPlans.planVersionId })
    .from(organizationPlans)
    .where(eq(organizationPlans.organizationId, organizationId))
  const starter = await findPlanVersion(db, 'starter')
  if (plan?.planVersionId !== starter.versionId) {
    await assignPlan(db, SETUP_ACTOR, { organization, target: starter, reason: 'Demo data' })
  }
  // Shows the owner's "Commissions · Available on Growth" hint locally.
  const [override] = await db
    .select({ id: organizationOverrides.id })
    .from(organizationOverrides)
    .where(
      and(
        eq(organizationOverrides.organizationId, organizationId),
        eq(organizationOverrides.key, 'sales.commissions'),
        isNull(organizationOverrides.clearedAt),
      ),
    )
  if (!override) {
    await setReleaseOverride(db, SETUP_ACTOR, {
      organization,
      key: 'sales.commissions',
      value: 'on',
      reason: 'Demo data',
    })
  }
}

// ---------------------------------------------------------------------------------------------
// Approvals and audit (brick 4, plan §10). Written once, through the real services, the first
// time the organization has no approval requests: decided ones fill Decided and My requests, one
// waits for Olumide, and about forty audit events over the last 7 days make the log read like the
// board.

// One client for the whole run: nothing connects until the first call. Land's seed puts its
// sample documents here.
const seedStorage = createStorage(env)

/** The service context of a seeded person in Vento Homes Ltd, as the middleware would build it. */
async function contextAs(email: string, organizationId: string): Promise<ServiceContext> {
  const [user] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, email))
  if (!user) throw new Error(`Seed person missing: ${email}`)
  const membership = await loadMembership(db, user.id, organizationId)
  if (membership?.organizationId !== organizationId) throw new Error(`Not a member: ${email}`)
  return {
    db,
    organizationId,
    organizationName: membership.organizationName,
    user,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(db, organizationId),
    storage: seedStorage,
  }
}

/**
 * Land & title's golden-thread parcels (seed-land.ts), with Ngozi as the officer and Aisha and
 * Olumide approving the cleared caveat.
 */
async function seedVentoLand(): Promise<number> {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const rows = await db
    .select({ id: entities.id, name: entities.name, rcNumber: entities.rcNumber })
    .from(entities)
    .where(eq(entities.organizationId, org.id))
  const company = (rc: string) => {
    const found = rows.find((r) => r.rcNumber === rc)
    if (!found) throw new Error(`Company ${rc} is missing`)
    return { id: found.id, name: found.name }
  }
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  const officer = await person('ngozi@ventohomes.ng')
  const seeded = await seedLand(db, {
    organizationId: org.id,
    companies: {
      victoria: company('RC 1652310'),
      parkview: company('RC 1789234'),
      lekki: company('RC 1904417'),
    },
    officer,
    // Clearing Plot 22's caveat: Aisha approves step 1, Olumide step 2 (J-LND-03).
    approvers: {
      finance: await person('aisha@ventohomes.ng'),
      owner: await person('olumide@ventohomes.ng'),
    },
    storage: seedStorage,
  })
  return seeded.length
}

/** Projects' golden thread (seed-projects.ts): four projects on the seeded parcels, as Kunle Ojo. */
async function seedVentoProjects(): Promise<number> {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const rows = await db
    .select({ id: entities.id, name: entities.name, rcNumber: entities.rcNumber })
    .from(entities)
    .where(eq(entities.organizationId, org.id))
  const company = (rc: string) => {
    const found = rows.find((r) => r.rcNumber === rc)
    if (!found) throw new Error(`Company ${rc} is missing`)
    return { id: found.id, name: found.name }
  }
  const [kunle] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'kunle@ventohomes.ng'))
  if (!kunle) throw new Error('Seed person missing: kunle@ventohomes.ng')
  const seeded = await seedProjects(db, {
    organizationId: org.id,
    companies: {
      victoria: company('RC 1652310'),
      parkview: company('RC 1789234'),
      lekki: company('RC 1904417'),
    },
    manager: kunle,
    storage: seedStorage,
  })
  return seeded.length
}

/**
 * People limited to projects (Halima Yusuf), after the projects exist. Delete-and-insert like
 * the members service, so a rerun leaves exactly the seeded limit.
 */
async function seedProjectLimits(): Promise<void> {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  await db.transaction(async (tx) => {
    for (const person of PEOPLE) {
      if (!person.onlyProject) continue
      const [member] = await tx
        .select({ id: members.id })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(
          and(
            eq(members.organizationId, org.id),
            eq(users.email, person.email),
            eq(members.status, 'active'),
          ),
        )
      const [project] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.organizationId, org.id),
            eq(projects.name, person.onlyProject),
            isNull(projects.archivedAt),
          ),
        )
      if (!member || !project) throw new Error(`Project limit for ${person.email} can't be set`)
      await tx.delete(memberProjectLimits).where(eq(memberProjectLimits.memberId, member.id))
      await tx
        .insert(memberProjectLimits)
        .values({ organizationId: org.id, memberId: member.id, projectId: project.id })
    }
  })
}

/** Material rates and BoQs (seed-costs.ts): Kunle's quotes, the four BoQs bar Lekki Pearl's, Victoria Gardens Phase 2's imported. */
async function seedVentoCosts() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const [kunle] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'kunle@ventohomes.ng'))
  if (!kunle) throw new Error('Seed person missing: kunle@ventohomes.ng')
  const [owner] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'olumide@ventohomes.ng'))
  if (!owner) throw new Error('Seed person missing: olumide@ventohomes.ng')
  return seedCosts(db, { organizationId: org.id, kunle, owner, storage: seedStorage })
}

/** Vendors and contractors (seed-procurement.ts), as Kunle Ojo, after the library exists. */
async function seedVentoProcurement() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const [kunle] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'kunle@ventohomes.ng'))
  if (!kunle) throw new Error('Seed person missing: kunle@ventohomes.ng')
  return seedProcurement(db, { organizationId: org.id, kunle, storage: seedStorage })
}

/**
 * Requests and purchase orders (seed-purchasing.ts): the history POs, MR-0012 by Halima and
 * PO-0007 through Aisha's and Olumide's approvals, after the vendors exist.
 */
async function seedVentoPurchasing() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedPurchasing(db, {
    organizationId: org.id,
    kunle: await person('kunle@ventohomes.ng'),
    halima: await person('halima@ventohomes.ng'),
    aisha: await person('aisha@ventohomes.ng'),
    owner: await person('olumide@ventohomes.ng'),
    storage: seedStorage,
  })
}

/**
 * Units and price lists (seed-sales.ts): Grace's units on the four projects and their prices,
 * Phase 3 prices waiting for Aisha. After Land's encumbrances and the projects.
 */
async function seedVentoSales() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedSales(db, {
    organizationId: org.id,
    grace: await person('grace@ventohomes.ng'),
    aisha: await person('aisha@ventohomes.ng'),
    storage: seedStorage,
  })
}

/**
 * Buyers and KYC (seed-buyers.ts): Grace's six buyers with their KYC; Ngozi verifies three and
 * flags Ebube Holdings'. After the units and prices.
 */
async function seedVentoBuyers() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedBuyers(db, {
    organizationId: org.id,
    grace: await person('grace@ventohomes.ng'),
    ngozi: await person('ngozi@ventohomes.ng'),
    storage: seedStorage,
  })
}

/**
 * Offers, a discount waiting and a hold (seed-subscriptions.ts): Grace's sales on the golden
 * thread. After the buyers, the starter plans and the branding (letters carry the brand).
 */
async function seedVentoSubscriptions() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const [grace] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'grace@ventohomes.ng'))
  if (!grace) throw new Error('Seed person missing: grace@ventohomes.ng')
  return seedSubscriptions(db, { organizationId: org.id, grace, storage: seedStorage })
}

/**
 * The application form (seed-applications.ts): Victoria Gardens Dev. Ltd's options, a link sent
 * to Tolu Adebayo, one that expired and Emeka Obi's submitted application. After the receipts.
 */
async function seedVentoApplications() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const [grace] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'grace@ventohomes.ng'))
  if (!grace) throw new Error('Seed person missing: grace@ventohomes.ng')
  return seedApplications(db, { organizationId: org.id, grace, storage: seedStorage })
}

/**
 * Bank accounts, two more sales and the receipts (seed-receipts.ts): Adaeze and Chidi active,
 * Tunde Bakare 61–90 days behind, Kelechi's cash held for AML review. After the subscriptions.
 */
async function seedVentoReceipts() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedReceipts(db, {
    organizationId: org.id,
    aisha: await person('aisha@ventohomes.ng'),
    grace: await person('grace@ventohomes.ng'),
    storage: seedStorage,
  })
}

/**
 * Allocations (seed-allocations.ts): Adaeze at 52% and ready, Chidi at 65% with AL-0001 and B-02
 * allocated. After the receipts.
 */
async function seedVentoAllocations() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedAllocations(db, {
    organizationId: org.id,
    aisha: await person('aisha@ventohomes.ng'),
    grace: await person('grace@ventohomes.ng'),
    storage: seedStorage,
  })
}

/**
 * The overdue chase (seed-overdue.ts): Grace's reminder to Tunde Bakare, then her call in which he
 * promised to pay today. Automatic reminders stay off.
 * After the allocations.
 */
async function seedVentoOverdue() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const [grace] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'grace@ventohomes.ng'))
  if (!grace) throw new Error('Seed person missing: grace@ventohomes.ng')
  return seedOverdue(db, { organizationId: org.id, grace, storage: seedStorage })
}

/**
 * Endings (seed-endings.ts): Lekki Pearl's refund terms, Femi Adebayo's sale defaulted with part of
 * its refund paid, and Yusuf Bello's offer for the e2e to cancel. After the overdue chase.
 */
async function seedVentoEndings() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedEndings(db, {
    organizationId: org.id,
    grace: await person('grace@ventohomes.ng'),
    aisha: await person('aisha@ventohomes.ng'),
    owner: await person('olumide@ventohomes.ng'),
    storage: seedStorage,
  })
}

/**
 * Branding and the shared price sheet (seed-branding.ts): Olumide's brand for the organization and
 * Parkview's own; Grace shares Victoria Gardens Phase 2. After the price lists and plans.
 */
/** The chart of accounts (seed-ledger.ts), as Olumide's first Accounting open. After receipts. */
async function seedVentoLedger() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.email, 'olumide@ventohomes.ng'))
  if (!owner) throw new Error('Seed person missing: olumide@ventohomes.ng')
  return seedLedger(db, { organizationId: org.id, owner })
}

/**
 * Every live company's books started through the real path (seed-books.ts): Aisha sends, Olumide
 * approves, the catch-up posts what came after. After the chart.
 */
async function seedVentoBooks() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedBooks(db, {
    organizationId: org.id,
    aisha: await person('aisha@ventohomes.ng'),
    owner: await person('olumide@ventohomes.ng'),
    storage: seedStorage,
  })
}

/** Aisha's prepaid insurance journal, sent through the real service and waiting. After the books. */
async function seedVentoJournals() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const [aisha] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'aisha@ventohomes.ng'))
  if (!aisha) throw new Error('Seed person missing: aisha@ventohomes.ng')
  return seedJournals(db, { organizationId: org.id, aisha, storage: seedStorage })
}

/**
 * The golden thread's two bills (seed-bills.ts): BILL-0001 approved by Aisha, BILL-0002 waiting
 * for her; Olumide records both. After the books (catch-up has put PO-0007's goods on 2120).
 */
async function seedVentoBills() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [p] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!p) throw new Error(`Seed person missing: ${email}`)
    return p
  }
  return seedBills(db, {
    organizationId: org.id,
    olumide: await person('olumide@ventohomes.ng'),
    aisha: await person('aisha@ventohomes.ng'),
    storage: seedStorage,
  })
}

/** The CBN GBP rate Chidi's sale was priced at, added by Aisha (seed-fx.ts). After the journals. */
async function seedVentoFx() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const [aisha] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, 'aisha@ventohomes.ng'))
  if (!aisha) throw new Error('Seed person missing: aisha@ventohomes.ng')
  return seedFx(db, { organizationId: org.id, aisha, storage: seedStorage })
}

async function seedVentoBranding() {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedBranding(db, {
    organizationId: org.id,
    owner: await person('olumide@ventohomes.ng'),
    grace: await person('grace@ventohomes.ng'),
    storage: seedStorage,
  })
}

/** The site diary (seed-site-diary.ts): Halima's and Kunle's entries and issues. */
async function seedVentoSiteDiary(): Promise<number> {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) throw new Error(`${ORGANIZATION} is missing`)
  const person = async (email: string) => {
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
    if (!row) throw new Error(`Seed person missing: ${email}`)
    return row
  }
  return seedSiteDiary(db, {
    organizationId: org.id,
    halima: await person('halima@ventohomes.ng'),
    kunle: await person('kunle@ventohomes.ng'),
    storage: seedStorage,
  })
}

async function seedApprovalsAndAudit(): Promise<void> {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, ORGANIZATION))
  if (!org) return
  const [any] = await db
    .select({ id: approvalRequests.id })
    .from(approvalRequests)
    .where(eq(approvalRequests.organizationId, org.id))
    .limit(1)
  if (any) return
  await seedAuditHistory(org.id)
  const ope = await contextAs('ope@ventohomes.ng', org.id)
  const olumide = await contextAs('olumide@ventohomes.ng', org.id)
  const [role] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(
      and(
        eq(roles.organizationId, org.id),
        eq(roles.name, 'Site engineer'),
        isNull(roles.archivedAt),
      ),
    )
  if (!role) return
  const plugins = approvalPlugins()
  const ask = async (change: (p: PermissionSet) => PermissionSet, reason: string) => {
    const [current] = await db
      .select({ version: roles.version })
      .from(roles)
      .where(eq(roles.id, role.id))
    const perms = await db
      .select({ module: rolePermissions.module, action: rolePermissions.action })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, role.id))
    const set = normalisePermissions(
      Object.fromEntries(
        PERMISSION_MODULES.map((m) => [
          m,
          perms.filter((p) => p.module === m).map((p) => p.action),
        ]),
      ),
    )
    const sent = await updateRole(ope, {
      id: role.id,
      version: current?.version ?? 1,
      permissions: normalisePermissions(change(set)),
      // Approve anywhere needs two-step (decision 0024); the other changes don't touch it.
      requiresTwoStep: roleNeedsTwoStep(normalisePermissions(change(set))) || undefined,
      reason,
    })
    if (sent.outcome.ran) throw new Error('Seed: expected the Site engineer change to wait')
    return sent.outcome.requestId
  }
  // Approved: documents edit, so Decided and My requests aren't empty.
  const approved = await ask(
    (p) => ({ ...p, documents: ['view', 'create', 'edit'] }),
    'Site engineers update drawings on site',
  )
  await decide(olumide, { requestId: approved, decision: 'approve', comment: 'Fine' }, plugins)
  // Rejected, with the comment Ope sees.
  const rejected = await ask(
    (p) => ({ ...p, finance: ['view'] }),
    'So they can see the cement budget',
  )
  await decide(
    olumide,
    {
      requestId: rejected,
      decision: 'reject',
      comment: "Site engineers don't need Finance. Kunle shares the budget.",
    },
    plugins,
  )
  // Waiting for Olumide (J-EXE-02).
  await ask(
    (p) => ({ ...p, projects: [...p.projects, 'approve'] }),
    'Halima signs off site POs now',
  )
}

type HistoryEvent = Omit<AuditInput, 'organizationId' | 'at'> & {
  daysAgo: number
  hour: number
  device?: string
  ip?: string
}

/** One person's sign-in on a phone or laptop, from Lagos. */
const signIn = (
  actor: AuditInput['actor'],
  daysAgo: number,
  hour: number,
  device: string,
  ip: string,
): HistoryEvent => ({
  action: 'auth.signed_in',
  actor,
  target: { type: 'user', id: actor.userId },
  daysAgo,
  hour,
  device,
  ip,
})

async function seedAuditHistory(organizationId: string): Promise<void> {
  const byEmail = new Map(
    (await db.select({ id: users.id, email: users.email, name: users.name }).from(users)).map(
      (u) => [u.email, u],
    ),
  )
  const person = (email: string) => {
    const u = byEmail.get(email)
    return { userId: u?.id ?? null, name: u?.name ?? email }
  }
  const [parkview] = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.rcNumber, 'RC 1789234')))
  const [auditor] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(eq(roles.organizationId, organizationId), eq(roles.name, 'Auditor')))
  const regulars = ['olumide', 'aisha', 'grace', 'ope', 'funmi'].map((n) => ({
    email: `${n}@ventohomes.ng`,
  }))
  const devices = ['Chrome on Mac', 'Safari on iPhone', 'Chrome on Android', 'Edge on Windows']
  const ips = ['102.89.34.x', '105.112.18.x', '197.210.54.x', '102.67.21.x']
  const events: HistoryEvent[] = []
  for (let day = 6; day >= 0; day--) {
    for (const [i, p] of regulars.entries()) {
      if ((day + i) % 2 === 0 || i === 0) {
        const slot = (day + i) % 4
        events.push(signIn(person(p.email), day, 8 + i, devices[slot] ?? '', ips[slot] ?? ''))
      }
    }
  }
  const olumide = person('olumide@ventohomes.ng')
  const aisha = person('aisha@ventohomes.ng')
  const grace = person('grace@ventohomes.ng')
  events.push(
    {
      action: 'auth.sign_in_failed',
      actor: grace,
      target: { type: 'user', id: grace.userId },
      daysAgo: 5,
      hour: 7,
      device: 'Safari on iPhone',
      ip: '197.210.54.x',
    },
    {
      action: 'auth.sign_in_failed',
      actor: grace,
      target: { type: 'user', id: grace.userId },
      daysAgo: 5,
      hour: 7,
      device: 'Safari on iPhone',
      ip: '197.210.54.x',
    },
    {
      action: 'two_step.enabled',
      actor: aisha,
      target: { type: 'user', id: aisha.userId },
      daysAgo: 6,
      hour: 10,
    },
    {
      action: 'passkey.added',
      actor: aisha,
      target: { type: 'user', id: aisha.userId, label: 'iCloud Keychain · iPhone' },
      daysAgo: 6,
      hour: 10,
      device: 'Safari on iPhone',
    },
    {
      action: 'member.access_changed',
      actor: olumide,
      target: { type: 'member', label: 'Aisha Bello' },
      before: { role: 'Sales', entities: 'all' },
      after: { role: 'Finance', entities: 'all' },
      daysAgo: 4,
      hour: 14,
    },
    {
      action: 'member.access_changed',
      actor: olumide,
      target: { type: 'member', label: 'Funmi Akande' },
      before: { role: 'Admin', entities: 'all' },
      after: { role: 'Admin', entities: [parkview?.name ?? 'Parkview Residences SPV Ltd'] },
      daysAgo: 4,
      hour: 14,
    },
    {
      action: 'invitation.sent',
      actor: olumide,
      target: { type: 'invitation', label: 'chidi.okafor@ventohomes.ng' },
      after: { email: 'chidi.okafor@ventohomes.ng', role: 'Finance', entities: 'all' },
      daysAgo: 3,
      hour: 9,
    },
    {
      action: 'entity.updated',
      actor: aisha,
      target: { type: 'entity', id: parkview?.id, label: parkview?.name },
      before: { tin: null },
      after: { tin: '1789234-0001' },
      metadata: { entityId: parkview?.id },
      daysAgo: 3,
      hour: 11,
    },
    {
      action: 'organization.updated',
      actor: olumide,
      target: { type: 'organization', id: organizationId, label: ORGANIZATION },
      before: { financialYearStartMonth: 4 },
      after: { financialYearStartMonth: 1 },
      daysAgo: 2,
      hour: 16,
    },
    {
      action: 'role.updated',
      actor: olumide,
      target: { type: 'role', id: auditor?.id, label: 'Auditor' },
      before: { description: 'Read-only' },
      after: { description: 'Based on Viewer' },
      daysAgo: 2,
      hour: 16,
    },
    {
      action: 'session.revoked',
      actor: grace,
      target: { type: 'session', label: 'Chrome on Android' },
      daysAgo: 1,
      hour: 18,
      device: 'Safari on iPhone',
    },
    {
      action: 'account.password_changed',
      actor: grace,
      target: { type: 'user', id: grace.userId },
      daysAgo: 1,
      hour: 18,
      device: 'Safari on iPhone',
    },
    {
      action: 'two_step.backup_codes_regenerated',
      actor: olumide,
      target: { type: 'user', id: olumide.userId },
      daysAgo: 0,
      hour: 9,
    },
  )
  const now = Date.now()
  for (const e of events) {
    const at = new Date(now - e.daysAgo * 86_400_000)
    // Lagos hours (UTC+1), on that day.
    at.setUTCHours(e.hour - 1, (e.hour * 7) % 60, 0, 0)
    if (at.getTime() > now) at.setTime(now - 60_000)
    const { daysAgo: _d, hour: _h, device, ip, ...input } = e
    await runWithRequestScope(
      {
        requestId: 'seed',
        ip: null,
        ipMasked: ip ?? '102.89.34.x',
        userAgent: null,
        userAgentSummary: device ?? 'Chrome on Mac',
        auth: {},
      },
      () => recordAudit(db, { ...input, organizationId, at }),
    )
  }
}

/** Stops with the reset instructions rather than half-converting a pre-1b local database. */
async function assertNoStaleStaff(): Promise<void> {
  const emails = SUPER_ADMINS.map((a) => a.email)
  const stale = await db
    .select({ email: users.email })
    .from(users)
    .where(and(inArray(users.email, emails), eq(users.accountKind, 'customer')))
  if (stale.length) throw new Error(STALE_STAFF_MESSAGE)
}

/**
 * A super-admin: a staff account with no organization (decision 0023). Two-step is switched on
 * through Better Auth the way the e2e fixtures do it; returns the authenticator secret the first
 * time only. The platform_admins row comes first, so the staff sign-in guard lets them in.
 */
async function seedSuperAdmin(
  admin: (typeof SUPER_ADMINS)[number],
  passwordHash: string,
  password: string,
): Promise<string | null> {
  await assertNoStaleStaff()
  const userId = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ name: admin.name, email: admin.email, emailVerified: true, accountKind: 'staff' })
      .onConflictDoUpdate({ target: users.email, set: { name: admin.name, emailVerified: true } })
      .returning({ id: users.id })
    if (!user) throw new Error(`User insert failed for ${admin.email}`)
    const [account] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, user.id), eq(accounts.providerId, 'credential')))
    if (account) {
      await tx.update(accounts).set({ password: passwordHash }).where(eq(accounts.id, account.id))
    } else {
      await tx.insert(accounts).values({
        userId: user.id,
        accountId: user.id,
        providerId: 'credential',
        password: passwordHash,
      })
      await tx.insert(passwordHistories).values({ userId: user.id, passwordHash })
    }
    const [row] = await tx
      .select({ id: platformAdmins.id })
      .from(platformAdmins)
      .where(and(eq(platformAdmins.userId, user.id), isNull(platformAdmins.revokedAt)))
    if (!row)
      await tx.insert(platformAdmins).values({ userId: user.id, reason: 'Demo super-admin' })
    return user.id
  })
  const [user] = await db
    .select({ twoFactorEnabled: users.twoFactorEnabled })
    .from(users)
    .where(eq(users.id, userId))
  if (user?.twoFactorEnabled) return null
  const { testApp, browser } = await import('@/test/auth-client')
  const { setUpTwoStep, signIn } = await import('@/test/flows')
  const b = browser(testApp().app)
  const res = await signIn(b, admin.email, password)
  if (res.status !== 200) throw new Error(`Super-admin sign-in failed for ${admin.email}`)
  const { totpURI } = await setUpTwoStep(b, password)
  return new URL(totpURI).searchParams.get('secret')
}

/** Chika's open staff invitation from Ada: a fresh link and 48 hours on every run. */
async function seedStaffInvitation(): Promise<string> {
  const { newInvitationToken } = await import('@/modules/invitations/invitation-token')
  const { staffInvitationLink } = await import('@/platform/operations/staff-invitations')
  const { STAFF_INVITATION_TTL_MS } = await import('@/auth/policy')
  const { token, tokenHash } = newInvitationToken()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + STAFF_INVITATION_TTL_MS)
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('platform_admins'))`)
    const [ada] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, 'ada@ventoerp.com'))
    const [open] = await tx
      .select({ id: staffInvitations.id })
      .from(staffInvitations)
      .where(
        and(
          eq(staffInvitations.email, STAFF_INVITEE.email),
          eq(staffInvitations.status, 'pending'),
        ),
      )
    if (open) {
      await tx
        .update(staffInvitations)
        .set({ tokenHash, expiresAt, lastSentAt: now, userId: null, startedAt: null })
        .where(eq(staffInvitations.id, open.id))
    } else {
      await tx.insert(staffInvitations).values({
        ...STAFF_INVITEE,
        reason: 'Joins the release rota',
        invitedByUserId: ada?.id ?? null,
        tokenHash,
        expiresAt,
        lastSentAt: now,
      })
    }
  })
  return staffInvitationLink(token)
}

try {
  await seed()
} catch (error) {
  // Instructions for the developer, readable as is (not only inside the log line).
  if (
    error instanceof Error &&
    (error.message === STALE_STAFF_MESSAGE || error.message === START_STORAGE)
  ) {
    process.stderr.write(`\n${error.message}\n\n`)
  }
  logger.error('Seed failed', { error: error instanceof Error ? error.message : String(error) })
  process.exitCode = 1
} finally {
  await pool.end()
}
