/**
 * Test data for Playwright, created in the database the e2e API uses (DATABASE_URL).
 *
 *   tsx src/test/e2e-fixtures.ts member                 verified owner with two-step on
 *   tsx src/test/e2e-fixtures.ts unverified             account whose email is not verified
 *   tsx src/test/e2e-fixtures.ts half-onboarded [internal]  verified, organization made, no entity yet (internal: in the internal release group)
 *   tsx src/test/e2e-fixtures.ts invitation [status]    Finance invitation (pending|expired|withdrawn)
 *   tsx src/test/e2e-fixtures.ts reset-by-admin         member whose two-step an admin just reset
 *   tsx src/test/e2e-fixtures.ts age-session <email>    makes that person's sessions 40 minutes idle
 *   tsx src/test/e2e-fixtures.ts team                   organization, three entities, one member per role
 *   tsx src/test/e2e-fixtures.ts multi-org              Tunde in two organizations, plus one whose second role needs two-step
 *   tsx src/test/e2e-fixtures.ts set-role <email> <role>  changes that person's role in their current organization
 *   tsx src/test/e2e-fixtures.ts remove-member <email>  removes that person from their current organization (ends those sessions)
 *   tsx src/test/e2e-fixtures.ts team-scoped            owner, an admin limited to Parkview, and members with narrower and wider entity access
 *   tsx src/test/e2e-fixtures.ts starter-team [places]  Starter org (owner, admin, sales) with `places` people places left (default 2)
 *   tsx src/test/e2e-fixtures.ts team-invitation <orgId> <pending|expired|failed|bounced|complained> [email]  an open invitation with that state
 *   tsx src/test/e2e-fixtures.ts plans                  publishes the starting plans (Starter, Growth, Enterprise) if missing
 *   tsx src/test/e2e-fixtures.ts starter-org            standard organization on Starter: owner (two-step on), a sales member, one entity
 *   tsx src/test/e2e-fixtures.ts org-group <orgId> <standard|pilot|internal>
 *   tsx src/test/e2e-fixtures.ts org-override <orgId> <release|feature> <flag> <on|off|clear>
 *   tsx src/test/e2e-fixtures.ts org-override <orgId> limit <limit> <n|unlimited|clear>
 *   tsx src/test/e2e-fixtures.ts org-trial <orgId> <plan> <days>
 *   tsx src/test/e2e-fixtures.ts org-release <orgId> <flag,flag,...>   release overrides on, in one go
 *   tsx src/test/e2e-fixtures.ts companies [starter]    holding, Parkview, Lekki (two people only there), archived Ikoyi Crest; owner, Parkview-only admin, sales
 *   tsx src/test/e2e-fixtures.ts custom-role [name]     a custom role from Project manager held by one member, plus a viewer to give it to
 *   tsx src/test/e2e-fixtures.ts role-editor            an "Office manager" custom role (Settings, Sales; no Finance) with its holder, an admin and a sales member
 *   tsx src/test/e2e-fixtures.ts approvals-team [pending]        two owners, an admin, an office manager who may edit roles, a "Site engineer" role held by one person, the two default approval rules, and a few audited changes (brick 4)
 *   tsx src/test/e2e-fixtures.ts no-company             a member limited only to an archived company
 *   tsx src/test/e2e-fixtures.ts security-team          owner, admin, finance (two-step on), sales and viewer (password only) in an internal organization (brick 3d)
 *   tsx src/test/e2e-fixtures.ts fill-passkeys <email> <total>  adds stored passkeys until the person has `total` (limit tests)
 *   tsx src/test/e2e-fixtures.ts expire-grace <email>   moves the organization's "require two-step" switch and that person's sessions 8 and 9 days back
 *   tsx src/test/e2e-fixtures.ts age-reauth <email>     makes that person's password confirmations 10 minutes old ("Confirm it's you" asks again)
 *   tsx src/test/e2e-fixtures.ts session-expiry <email> days until the person's longest-lived session expires, and whether it is persistent
 *   tsx src/test/e2e-fixtures.ts force-reset <email>    marks a password reset as required without removing passkeys (the race path)
 *   tsx src/test/e2e-fixtures.ts super-admin <active|revoked|two-step-reset>  a super-admin: a staff account through the real staff sign-up, no organization
 *   tsx src/test/e2e-fixtures.ts staff-invitation <pending|expired|withdrawn|accepted|started> [inviterEmail]  a staff invitation and its link
 *   tsx src/test/e2e-fixtures.ts customer-account <email>  a customer account on that email (the staff sign-up's "customer account meanwhile")
 *   tsx src/test/e2e-fixtures.ts age-staff-invitation <email> <hours>  makes that staff invitation older (expiry without waiting)
 *   tsx src/test/e2e-fixtures.ts expire-staff-invitations  expires every open staff invitation (the cap of 5 is global)
 *   tsx src/test/e2e-fixtures.ts dashboard            four standard organizations for the Dashboard queue, an internal one that must never show, a break-glass row; prints the names
 *   tsx src/test/e2e-fixtures.ts age-console <email> <idle|max>  closes that person's console window (16 minutes idle, or opened 8 hours ago)
 *   tsx src/test/e2e-fixtures.ts age-second-factor <email>  makes that person's last code or passkey 10 minutes old (the console asks again)
 *   tsx src/test/e2e-fixtures.ts age-passkeys <email>  makes that person's passkeys 20 minutes old (added before the aged proof, so they may open the console)
 *   tsx src/test/e2e-fixtures.ts flag-stage <flag> <off|internal|pilot|on>  sets a global release stage (releases.spec.ts only, to restore its own keys)
 *   tsx src/test/e2e-fixtures.ts platform-activity <email>  a break-glass row by that super-admin in Vento's activity (channel command)
 *   tsx src/test/e2e-fixtures.ts projects               Projects: the land fixture plus Kunle Ojo (project manager) and the four golden-thread projects, made fresh each run (J-PRJ-05 starts from Victoria Gardens Phase 2 at 46%)
 *   tsx src/test/e2e-fixtures.ts site-diary [empty]     Site diary: the projects fixture plus Halima Yusuf (project manager limited to Victoria Gardens Phase 2) and the golden-thread diary (empty: none), made fresh each run (J-PRJ-02)
 *   tsx src/test/e2e-fixtures.ts vendors                Vendors (slice 4): the empty site-diary fixture plus the golden thread's six vendors and their registrations, with the server's Lagos `today` the expiries count from
 *   tsx src/test/e2e-fixtures.ts procurement            Requests and POs (slice 4 PR 5): the vendors fixture plus a viewer, approval rules (over ₦5m Finance; over ₦20m Finance then Owner), one open request by Halima, and Victoria Gardens Phase 2's POs: draft, waiting for approval, rejected with a comment, approved (deliver by today), cancelled, partly received and received (both deliver by today)
 *   tsx src/test/e2e-fixtures.ts bills                  Vendor bills (Finance slice 8): the procurement fixture plus Chidinma Eze (Finance, records bills), Finance members limited to Victoria Gardens Phase 2 and to Parkview, Victoria Gardens' books started and last month locked, a 2,000-bag PO delivered and unbilled, and bills approved, overdue, draft, waiting, void and sent back (see e2e-bills.ts)
 *   tsx src/test/e2e-fixtures.ts taxes                  Taxes (Finance slice 10): the bills fixture with last month open, with WHT paid this month and last (see e2e-taxes.ts)
 *   tsx src/test/e2e-fixtures.ts paystack               Paystack (Finance slice 11): the receipts fixture with five naira buyers at Victoria Gardens, a company with no bank account, a viewer and a Finance member limited to Lekki (see e2e-paystack.ts)
 *   tsx src/test/e2e-fixtures.ts paystack-state <orgId> <flag|crowd|no-rule|new-sale|sweep|documents|connected|waiting|stuck|started|foreign|statements|statement-receipt|notices> …  states the screens can't reach with the fake, and J-FIN-02's off-screen steps (a new sale, one sweep run of this organization, a sale's document words, Victoria connected, a transfer waiting or given up, Victoria's books started, a dollar payment queued, bank statements' world; see e2e-paystack.ts)
 *   tsx src/test/e2e-fixtures.ts sales                  Sales (slice 1): the projects fixture plus the golden thread's units and price lists (Phase 3 waiting for Aisha), and an empty "E2E Gardens" (Victoria Gardens Dev. Ltd, Blocks A–C) that J-SAL-01 adds its units to, so it never clashes with the seed's
 *   tsx src/test/e2e-fixtures.ts buyers                 Buyers and KYC (Sales slice 2): the sales fixture plus the golden thread's six buyers (Ifeoma pending, Ebube Holdings flagged, Bola not collected) and BUA Distributors Ltd with a fresh phone (`vendor.phone`) for the duplicate check
 *   tsx src/test/e2e-fixtures.ts bank-accounts-shown <org> <company>  B7: the naira bank accounts new letters and the payment page print for a company
 *   tsx src/test/e2e-fixtures.ts receipts               Receipts (payments slice 2): the subscriptions fixture plus the bank accounts, Tunde Bakare behind and Kelechi's held cash (Aisha records); Adaeze's and Chidi's deposits are left for the specs
 *   tsx src/test/e2e-fixtures.ts period-lock            Month locking (Finance slice 6): see e2e-period-lock.ts; `sole-owner` leaves out the second owner
 *   tsx src/test/e2e-fixtures.ts allocations            Allocation (Sales slice 6): the subscriptions fixture with every seeded receipt and the golden thread's allocations: Adaeze A-14 ready at 52%, Chidi B-02 allocated (AL-0001, signed contract v1), Kelechi's held cash and Tunde Bakare overdue; `overdue` adds yesterday's reminder to Tunde and today's promise; `endings` adds those and Femi Adebayo's part-paid refund and Yusuf Bello's offer; `reschedules` adds to `endings` Adaeze's ₦1,000,000.00 transfer (Aisha records), oldest due first: it finishes instalment 7 and part-pays instalment 8 with ₦345,831.00 (J-SAL-05); `finance-overview` adds to `overdue` a receipt moved to the 10th of last month, Adaeze due in 3 days, an empty Ikoyi Crest Ltd, a Finance member limited to Victoria Gardens and a Viewer (J-FIN-12); `ledger` adds to `finance-overview` a Finance member limited to Victoria Gardens Phase 2 (Chart of accounts, Finance slice 2: the organization is internal, so `finance.ledger` is on, and nobody has opened Accounting yet)
 *   tsx src/test/e2e-fixtures.ts subscriptions          Reserve and subscribe (Sales slice 3): the buyers fixture plus the starter plans and the golden thread's offers (Adaeze A-14, Chidi Parkview B-02 in GBP), Bola Ade's 7% discount waiting for the owner and Ifeoma's hold on C-05
 *   tsx src/test/e2e-fixtures.ts costs <organizationId> unbaselined  BoQ and budget (slice 3): adds Ikoyi Court to that organization, in construction with a BoQ and no original budget (Keep as original budget); original budgets can't be reset, so each scenario is a fresh project
 *   tsx src/test/e2e-fixtures.ts ask                    Ask (brick 1, J-AI-03): the `overdue` allocations fixture (internal, so `ai.ask` is on) plus Bisi Lawal, Finance limited to Parkview Residences SPV Ltd and the Parkview Residences project; Grace (Sales) has no AI view
 *   tsx src/test/e2e-fixtures.ts land [no-p0012-boundary]  Land & title: the six golden-thread parcels with sample files in the bucket and (slice 3) five boundaries; owner, Ngozi (Land & legal), Grace (sales, no cost), Aisha (finance), a Land & legal limited to Victoria Gardens. no-p0012-boundary removes Plot 22's (J-LND-01, J-LND-04)
 *
 * Organizations from `member`, `team` and `multi-org` are internal (everything, "Soon" tags), as
 * every organization was before feature flags. Fixtures only change per-organization data, never
 * global release stages, so specs can run in parallel.
 *
 * Prints one JSON line. Emails are unique per run, so specs never share or collide with seed data.
 */

import type { PermissionSet } from '@vento/shared'
import type { PlatformActor } from '@/platform/platform-audit'
import type { Storage } from '@/storage'

// Quiet logs so stdout stays one JSON line; set before the app modules read the environment.
process.env.LOG_LEVEL ??= 'error'

async function createMember() {
  const { testApp, browser } = await import('./auth-client')
  const { onboard, setUpTwoStep, signUpVerified } = await import('./flows')
  const { TEST_PASSWORD } = await import('./factories')
  const { uniqueEmail } = await import('./db')

  const { app, mailer } = testApp()
  const b = browser(app)
  const email = uniqueEmail('e2e.owner')
  const organizationName = `Parkview Homes ${Date.now().toString(36)}`
  await signUpVerified(b, mailer, email)
  await onboard(b, organizationName)
  const { totpURI, backupCodes } = await setUpTwoStep(b)
  const secret = new URL(totpURI).searchParams.get('secret') ?? ''
  await makeInternal(email)
  return { email, password: TEST_PASSWORD, totpSecret: secret, organizationName, backupCodes }
}

/** Onboarding makes a standard organization; the 3a journeys expect an internal one. */
async function makeInternal(ownerEmail: string) {
  const { db } = await import('@/db/client')
  const { members, organizationPlans, users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const [row] = await db
    .select({ organizationId: members.organizationId })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(users.email, ownerEmail))
  if (!row) throw new Error(`no organization for ${ownerEmail}`)
  await db
    .update(organizationPlans)
    .set({ releaseGroup: 'internal' })
    .where(eq(organizationPlans.organizationId, row.organizationId))
}

const E2E_ACTOR: PlatformActor = {
  userId: null,
  name: 'Vento (e2e)',
  channel: 'command',
  operator: 'e2e',
}
const E2E_REASON = 'e2e fixture'

async function publishPlans() {
  const { db } = await import('@/db/client')
  const { seedPlans } = await import('@/platform/seed-plans')
  return { published: await seedPlans(db, E2E_ACTOR) }
}

/** "Lekki Partners …" on Starter: the owner sees plan hints, the sales member never does. */
async function createStarterOrg() {
  const { db } = await import('@/db/client')
  const {
    createEntity,
    createMember: addMember,
    createOrganization,
    TEST_PASSWORD,
  } = await import('./factories')
  await publishPlans()
  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Bisi Lawal', 'e2e.starter.owner')
  const org = await createOrganization(db, {
    name: `Lekki Partners ${suffix}`,
    owner,
    planKey: 'starter',
  })
  await createEntity(db, org, { name: `Lekki Partners ${suffix} Ltd`, type: 'holding' })
  const sales = await passwordUser(db, 'Grace Umeh', 'e2e.starter.sales')
  await addMember(db, org, { role: 'sales', user: sales })
  const totpSecret = await turnOnTwoStep(owner.email)
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: TEST_PASSWORD,
    owner: { email: owner.email, name: owner.name, totpSecret },
    sales: { email: sales.email, name: sales.name },
  }
}

async function organizationRef(id: string | undefined) {
  const { db } = await import('@/db/client')
  const { organizationById } = await import('@/platform/operations/common')
  return { db, organization: await organizationById(db, id ?? '') }
}

async function orgGroup(id: string | undefined, group: string | undefined) {
  const { releaseGroup } = await import('@vento/shared')
  const { db, organization } = await organizationRef(id)
  const { setReleaseGroup } = await import('@/platform/operations/release')
  const to = releaseGroup.parse(group)
  const { releaseGroup: current } = await (
    await import('@/platform/snapshot')
  ).loadOrganizationPlan(db, organization.id)
  if (current !== to) {
    await setReleaseGroup(db, E2E_ACTOR, { organization, group: to, reason: E2E_REASON })
  }
  return { organizationId: organization.id, releaseGroup: to }
}

async function orgOverride(args: (string | undefined)[]) {
  const [id, kind, key, value] = args
  const { featureKey, limitKey } = await import('@vento/shared')
  const { db, organization } = await organizationRef(id)
  const ops = await import('@/platform/operations/plans')
  const release = await import('@/platform/operations/release')
  const base = { organization, reason: E2E_REASON }
  const onOff = (v: string | undefined) => {
    if (v === 'on' || v === 'off' || v === 'clear') return v
    throw new Error('value must be on, off or clear')
  }
  if (kind === 'release') {
    await release.setReleaseOverride(db, E2E_ACTOR, {
      ...base,
      key: featureKey.parse(key),
      value: onOff(value),
    })
  } else if (kind === 'feature') {
    await ops.setFeatureOverride(db, E2E_ACTOR, {
      ...base,
      key: featureKey.parse(key),
      value: onOff(value),
    })
  } else if (kind === 'limit') {
    const limit = limitKey.parse(key)
    await ops.setLimitOverride(db, E2E_ACTOR, {
      ...base,
      key: limit,
      value: ops.parseLimitValue(limit, value ?? ''),
    })
  } else {
    throw new Error('kind must be release, feature or limit')
  }
  return { organizationId: organization.id, kind, key, value }
}

/** Releases several flags to one organization in one process: a feature and what it needs. */
async function orgRelease(id: string | undefined, flags: string | undefined) {
  const keys = (flags ?? '').split(',').filter(Boolean)
  for (const key of keys) await orgOverride([id, 'release', key, 'on'])
  return { organizationId: id, released: keys }
}

async function orgTrial(
  id: string | undefined,
  plan: string | undefined,
  days: string | undefined,
) {
  const { db, organization } = await organizationRef(id)
  const { findPlanVersion } = await import('@/platform/operations/common')
  const { startTrial } = await import('@/platform/operations/plans')
  await publishPlans()
  const target = await findPlanVersion(db, plan ?? '')
  await startTrial(db, E2E_ACTOR, {
    organization,
    target,
    days: Number(days),
    reason: E2E_REASON,
  })
  return { organizationId: organization.id, plan: target.planKey, days: Number(days) }
}

async function createUnverified() {
  const { db } = await import('@/db/client')
  const { createUser, TEST_PASSWORD } = await import('./factories')
  const { uniqueEmail } = await import('./db')
  const user = await createUser(db, {
    email: uniqueEmail('e2e.unverified'),
    emailVerified: false,
    password: TEST_PASSWORD,
  })
  return { email: user.email, password: TEST_PASSWORD }
}

async function createHalfOnboarded(option?: string) {
  const { testApp, browser } = await import('./auth-client')
  const { signUpVerified } = await import('./flows')
  const { TEST_PASSWORD } = await import('./factories')
  const { uniqueEmail } = await import('./db')

  const { app, mailer } = testApp()
  const b = browser(app)
  const email = uniqueEmail('e2e.half')
  const organizationName = `Banana Island Homes ${Date.now().toString(36)}`
  await signUpVerified(b, mailer, email)
  await b.rpc('onboarding/createOrganization', { name: organizationName, headOfficeState: 'Lagos' })
  // Projects is still internal-only, so its onboarding step shows only for an internal organization.
  if (option === 'internal') await makeInternal(email)
  return { email, password: TEST_PASSWORD, organizationName }
}

async function createInvitationFixture(status: string | undefined) {
  const { db } = await import('@/db/client')
  const { createEntity, createInvitation, createOrganization } = await import('./factories')
  const { uniqueEmail } = await import('./db')

  const org = await createOrganization(db, {
    name: `Victoria Gardens Ltd ${Date.now().toString(36)}`,
  })
  // Without an entity the app would send the invitee to onboarding, which only an owner finishes.
  await createEntity(db, org)
  const email = uniqueEmail('e2e.finance')
  const expired = status === 'expired'
  const { token } = await createInvitation(db, org, {
    role: 'finance',
    email,
    status: expired ? 'expired' : status === 'withdrawn' ? 'withdrawn' : 'pending',
    ...(expired && { expiresAt: new Date(Date.now() - 24 * 3600_000) }),
  })
  return {
    token,
    email,
    organizationName: org.name,
    inviterName: org.owner.name,
    roleName: 'Finance',
  }
}

/** A member whose two-step an admin of the same organization reset, as the Team screen will. */
async function createResetByAdmin() {
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createAuth } = await import('@/auth/auth')
  const { createDevTransport } = await import('@/email/transports/dev')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const { resetMemberTwoStep } = await import('@/modules/members/members.service')
  const { sendAll } = await import('@/email/mailer')
  const { members, users } = await import('@/db/schema')
  const { contextFor, createMember: addMember } = await import('./factories')
  const { eq } = await import('drizzle-orm')

  const target = await createMember()
  const [targetUser] = await db.select().from(users).where(eq(users.email, target.email))
  const [targetMember] = await db
    .select()
    .from(members)
    .where(eq(members.userId, targetUser?.id ?? ''))
  if (!targetUser || !targetMember) throw new Error('target member missing')
  const roleIds = await syncSystemRoles(db, targetMember.organizationId)
  const org = {
    id: targetMember.organizationId,
    name: target.organizationName,
    roleIds,
    owner: targetUser,
    ownerMemberId: targetMember.id,
  }
  // The target is the only owner; a second owner does the reset.
  const { user: actor } = await addMember(db, org, { role: 'owner', name: 'Ngozi Adeyemi' })
  const ctx = await contextFor(db, actor, org)
  const result = await resetMemberTwoStep(ctx, targetMember.id)

  // Same sequence as the router: alert, then the emailed reset link, written to the dev mail folder.
  const mailer = createDevTransport(env.EMAIL_DEV_DIR)
  await sendAll(mailer, result.emails)
  const auth = createAuth({ db, mailer, rateLimit: false, surface: 'app' })
  await auth.api.requestPasswordReset({
    body: { email: result.resetPasswordFor, redirectTo: '/reset-password' },
  })
  return { email: target.email, password: target.password }
}

async function ageSession(email: string | undefined) {
  if (!email) throw new Error('age-session needs an email')
  const { db } = await import('@/db/client')
  const { sessions, users } = await import('@/db/schema')
  const { eq, inArray } = await import('drizzle-orm')
  const { sql } = await import('drizzle-orm')
  const owner = db.select({ id: users.id }).from(users).where(eq(users.email, email))
  const aged = await db
    .update(sessions)
    .set({ lastActiveAt: sql`now() - interval '40 minutes'` })
    .where(inArray(sessions.userId, owner))
    .returning({ id: sessions.id })
  return { aged: aged.length }
}

type Db = typeof import('@/db/client')['db']
type SystemRoleKey = import('@vento/shared').SystemRoleKey

const TEAM: { role: SystemRoleKey; name: string }[] = [
  { role: 'owner', name: 'Olumide Bankole' },
  { role: 'admin', name: 'Ngozi Adeyemi' },
  { role: 'land_legal', name: 'Chidi Okafor' },
  { role: 'project_manager', name: 'Emeka Obi' },
  { role: 'sales', name: 'Grace Umeh' },
  { role: 'finance', name: 'Aisha Bello' },
  { role: 'hr', name: 'Funke Adebayo' },
  { role: 'facility', name: 'Kunle Balogun' },
  { role: 'viewer', name: 'Yusuf Ibrahim' },
]

/** A user who can sign in with TEST_PASSWORD. */
async function passwordUser(db: Db, name: string, emailPrefix: string) {
  const { createUser, TEST_PASSWORD } = await import('./factories')
  const { uniqueEmail } = await import('./db')
  return createUser(db, { name, email: uniqueEmail(emailPrefix), password: TEST_PASSWORD })
}

/** Signs in through Better Auth and turns two-step on; returns the authenticator secret. */
async function turnOnTwoStep(email: string): Promise<string> {
  const { testApp, browser } = await import('./auth-client')
  const { setUpTwoStep, signIn } = await import('./flows')
  const b = browser(testApp().app)
  const res = await signIn(b, email)
  if (res.status !== 200) throw new Error(`sign-in failed for ${email}`)
  const { totpURI } = await setUpTwoStep(b)
  return new URL(totpURI).searchParams.get('secret') ?? ''
}

/** Makes `organizationId` where the person lands at their next sign-in. */
async function defaultOrganization(db: Db, userId: string, organizationId: string) {
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  await db
    .update(users)
    .set({ lastActiveOrganizationId: organizationId })
    .where(eq(users.id, userId))
}

/**
 * "Vento Homes" with a holding company and two SPVs, and one member per built-in role.
 * Kunle (facility) is limited to Parkview. Roles that need two-step have it on, with the secret.
 */
async function createTeam() {
  const { db } = await import('@/db/client')
  const { DEFAULT_ROLES } = await import('@vento/shared')
  const {
    createEntity,
    createMember: addMember,
    createOrganization,
    TEST_PASSWORD,
  } = await import('./factories')

  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Olumide Bankole', 'e2e.owner')
  const org = await createOrganization(db, { name: `Vento Homes ${suffix}`, owner })
  const holding = await createEntity(db, org, {
    name: `Vento Homes ${suffix} Ltd`,
    type: 'holding',
  })
  const parkview = await createEntity(db, org, { name: 'Parkview Residences SPV Ltd' })
  const lekki = await createEntity(db, org, { name: 'Lekki Gardens SPV Ltd' })

  const members: Record<string, { email: string; name: string; totpSecret?: string }> = {}
  for (const { role, name } of TEAM) {
    const user =
      role === 'owner' ? owner : await passwordUser(db, name, `e2e.${role.replace('_', '.')}`)
    if (role !== 'owner') {
      await addMember(db, org, {
        role,
        user,
        ...(role === 'facility' && { entityIds: [parkview.id] }),
      })
    }
    const needsTwoStep = DEFAULT_ROLES.find((r) => r.key === role)?.requiresTwoStep
    const totpSecret = needsTwoStep ? await turnOnTwoStep(user.email) : undefined
    members[role] = { email: user.email, name, ...(totpSecret && { totpSecret }) }
  }
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: TEST_PASSWORD,
    entities: {
      holding: { id: holding.id, name: holding.name },
      parkview: { id: parkview.id, name: parkview.name },
      lekki: { id: lekki.id, name: lekki.name },
    },
    members,
  }
}

/**
 * Tunde: finance in A (two-step on) and owner in B; lands in A. Zainab: viewer in A and finance
 * in B, without two-step, so switching to B sends her to two-step setup.
 */
async function createMultiOrg() {
  const { db } = await import('@/db/client')
  const {
    createEntity,
    createMember: addMember,
    createOrganization,
    TEST_PASSWORD,
  } = await import('./factories')

  const suffix = Date.now().toString(36)
  const a = await createOrganization(db, { name: `Vento Homes ${suffix}` })
  await createEntity(db, a, { name: `Vento Homes ${suffix} Ltd`, type: 'holding' })
  const b = await createOrganization(db, { name: `Lekki Partners ${suffix}` })
  await createEntity(db, b, { name: `Lekki Partners ${suffix} Ltd`, type: 'holding' })

  const tunde = await passwordUser(db, 'Tunde Ola', 'e2e.tunde')
  await addMember(db, a, { role: 'finance', user: tunde })
  await addMember(db, b, { role: 'owner', user: tunde })
  const totpSecret = await turnOnTwoStep(tunde.email)
  await defaultOrganization(db, tunde.id, a.id)

  const zainab = await passwordUser(db, 'Zainab Musa', 'e2e.zainab')
  await addMember(db, a, { role: 'viewer', user: zainab })
  await addMember(db, b, { role: 'finance', user: zainab })
  await defaultOrganization(db, zainab.id, a.id)

  return {
    password: TEST_PASSWORD,
    organizations: { a: { id: a.id, name: a.name }, b: { id: b.id, name: b.name } },
    tunde: { email: tunde.email, name: tunde.name, totpSecret },
    pendingTwoStep: { email: zainab.email, name: zainab.name },
  }
}

/** The person's current membership and an owner of the same organization to act for them. */
async function membershipAndActor(email: string | undefined) {
  if (!email) throw new Error('needs an email')
  const { db } = await import('@/db/client')
  const { loadMembership } = await import('@/access/context')
  const { members, roles, users } = await import('@/db/schema')
  const { and, eq, ne } = await import('drizzle-orm')
  const { contextFor } = await import('./factories')

  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase()))
  if (!user) throw new Error(`no user ${email}`)
  const membership = await loadMembership(db, user.id, user.lastActiveOrganizationId)
  if (!membership) throw new Error(`${email} has no organization`)
  const [owner] = await db
    .select({ user: users })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(
      and(
        eq(members.organizationId, membership.organizationId),
        eq(members.status, 'active'),
        eq(roles.key, 'owner'),
        ne(members.userId, user.id),
      ),
    )
    .limit(1)
  if (!owner) throw new Error('no other owner to act')
  const ctx = await contextFor(db, owner.user, { id: membership.organizationId })
  return { db, membership, ctx }
}

/** Changes the role the way an owner would (audited), keeping the entity limits. */
async function setRole(email: string | undefined, role: string | undefined) {
  const { systemRoleKey } = await import('@vento/shared')
  const key = systemRoleKey.parse(role)
  const { db, membership, ctx } = await membershipAndActor(email)
  const { roles } = await import('@/db/schema')
  const { and, eq } = await import('drizzle-orm')
  const { updateMemberAccess } = await import('@/modules/members/members.service')
  const [target] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(eq(roles.organizationId, membership.organizationId), eq(roles.key, key)))
  if (!target) throw new Error(`no role ${key}`)
  await updateMemberAccess(ctx, {
    memberId: membership.member.id,
    roleId: target.id,
    // Keep their access as given: a project limit stays one (its derived companies aren't).
    entityIds: membership.member.projectIds ? null : membership.member.entityIds,
    projectIds: membership.member.projectIds,
  })
  return { email, role: key, organizationName: membership.organizationName }
}

/** Removes the person the way an owner would: their sessions in that organization end. */
async function removeMemberFixture(email: string | undefined) {
  const { membership, ctx } = await membershipAndActor(email)
  const { removeMember } = await import('@/modules/members/members.service')
  await removeMember(ctx, membership.member.id)
  return { email, organizationName: membership.organizationName }
}

/**
 * "Vento Homes" for the Team screens' entity-scope rules. Ibrahim (admin) is limited to Parkview;
 * Kunle is Parkview only (within his reach), Tayo has Parkview and Lekki, and Grace and Aisha have
 * every entity (beyond his reach).
 */
async function createTeamScoped() {
  const { db } = await import('@/db/client')
  const {
    createEntity,
    createMember: addMember,
    createOrganization,
    TEST_PASSWORD,
  } = await import('./factories')

  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Olumide Bankole', 'e2e.scoped.owner')
  const org = await createOrganization(db, { name: `Vento Homes ${suffix}`, owner })
  await createEntity(db, org, { name: `Vento Homes ${suffix} Ltd`, type: 'holding' })
  const parkview = await createEntity(db, org, { name: 'Parkview Residences SPV Ltd' })
  const lekki = await createEntity(db, org, { name: 'Lekki Gardens SPV Ltd' })

  const people = [
    { key: 'limitedAdmin', role: 'admin', name: 'Ibrahim Sule', entityIds: [parkview.id] },
    { key: 'facility', role: 'facility', name: 'Kunle Balogun', entityIds: [parkview.id] },
    { key: 'both', role: 'sales', name: 'Tayo Adeleke', entityIds: [parkview.id, lekki.id] },
    { key: 'sales', role: 'sales', name: 'Grace Umeh', entityIds: undefined },
    { key: 'finance', role: 'finance', name: 'Aisha Bello', entityIds: undefined },
  ] as const
  const members: Record<string, { email: string; name: string; totpSecret?: string }> = {
    owner: {
      email: owner.email,
      name: owner.name,
      totpSecret: await turnOnTwoStep(owner.email),
    },
  }
  for (const p of people) {
    const user = await passwordUser(db, p.name, `e2e.scoped.${p.key.toLowerCase()}`)
    await addMember(db, org, {
      role: p.role,
      user,
      ...(p.entityIds && { entityIds: [...p.entityIds] }),
    })
    const needsTwoStep = p.role === 'admin' || p.role === 'finance'
    members[p.key] = {
      email: user.email,
      name: p.name,
      ...(needsTwoStep && { totpSecret: await turnOnTwoStep(user.email) }),
    }
  }
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: TEST_PASSWORD,
    entities: {
      parkview: { id: parkview.id, name: parkview.name },
      lekki: { id: lekki.id, name: lekki.name },
    },
    members,
  }
}

/** A Starter organization with `places` people places left, so a batch can be too big for it. */
async function createStarterTeam(places: string | undefined) {
  const { db } = await import('@/db/client')
  const {
    createEntity,
    createMember: addMember,
    createOrganization,
    TEST_PASSWORD,
  } = await import('./factories')
  await publishPlans()
  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Bisi Lawal', 'e2e.limit.owner')
  const org = await createOrganization(db, {
    name: `Lekki Partners ${suffix}`,
    owner,
    planKey: 'starter',
  })
  await createEntity(db, org, { name: `Lekki Partners ${suffix} Ltd`, type: 'holding' })
  const admin = await passwordUser(db, 'Ngozi Adeyemi', 'e2e.limit.admin')
  await addMember(db, org, { role: 'admin', user: admin })
  const sales = await passwordUser(db, 'Grace Umeh', 'e2e.limit.sales')
  await addMember(db, org, { role: 'sales', user: sales })
  // Owner, admin and sales fill three places.
  const limit = 3 + Number(places ?? '2')
  await orgOverride([org.id, 'limit', 'members', String(limit)])
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: TEST_PASSWORD,
    limit,
    owner: { email: owner.email, name: owner.name, totpSecret: await turnOnTwoStep(owner.email) },
    admin: { email: admin.email, name: admin.name, totpSecret: await turnOnTwoStep(admin.email) },
    sales: { email: sales.email, name: sales.name },
  }
}

/** An open invitation in an existing organization, in the given delivery or expiry state. */
async function createTeamInvitation(
  orgId: string | undefined,
  state: string | undefined,
  email: string | undefined,
) {
  const { db } = await import('@/db/client')
  const { members, organizations, roles, users } = await import('@/db/schema')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const { and, eq } = await import('drizzle-orm')
  const { createInvitation } = await import('./factories')
  const { uniqueEmail } = await import('./db')
  if (!orgId) throw new Error('team-invitation needs an organization id')

  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId))
  const [owner] = await db
    .select({ user: users, memberId: members.id })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(members.organizationId, orgId), eq(roles.key, 'owner')))
    .limit(1)
  if (!org || !owner) throw new Error(`no organization or owner for ${orgId}`)
  const roleIds = await syncSystemRoles(db, orgId)
  const testOrg = {
    id: org.id,
    name: org.name,
    roleIds,
    owner: owner.user,
    ownerMemberId: owner.memberId,
  }

  const delivery = ['failed', 'bounced', 'complained'].includes(state ?? '') ? state : 'sent'
  const expired = state === 'expired'
  const address = email ?? uniqueEmail('e2e.invited')
  const { invitation } = await createInvitation(db, testOrg, {
    role: 'sales',
    email: address,
    status: 'pending', // past its date, an open invitation reads as expired
    ...(expired && { expiresAt: new Date(Date.now() - 24 * 3600_000) }),
    delivery: delivery as 'sent' | 'failed' | 'bounced' | 'complained',
  })
  return { id: invitation.id, email: address, state }
}

/** The archived SPV every 3c fixture uses: RC clash, Restore, "Archived … by …". */
const IKOYI = { name: 'Ikoyi Crest SPV Ltd', rcNumber: 'RC 1832276' }

/**
 * Settings → Companies (J-ONB-07). Lekki Gardens is the only company Kunle and Ope can see, so
 * archiving it asks first. `starter`: on Starter at 2 of 2 active companies, with an
 * all-companies admin, for the plan message and the admin's server refusal.
 */
async function createCompanies(mode: string | undefined) {
  const { db } = await import('@/db/client')
  const f = await import('./factories')
  const starter = mode === 'starter'
  if (starter) await publishPlans()
  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Olumide Bankole', 'e2e.companies.owner')
  const org = await f.createOrganization(db, {
    name: `Vento Homes ${suffix}`,
    owner,
    ...(starter && { planKey: 'starter' }),
  })
  const holding = await f.createEntity(db, org, {
    name: `Vento Homes ${suffix} Ltd`,
    type: 'holding',
  })
  const parkview = await f.createEntity(db, org, {
    name: 'Parkview Residences SPV Ltd',
    rcNumber: 'RC 1789234',
  })
  const lekki = starter
    ? null
    : await f.createEntity(db, org, { name: 'Lekki Gardens SPV Ltd', rcNumber: 'RC 1904417' })
  const ikoyi = await f.archiveEntityRow(db, await f.createEntity(db, org, IKOYI), owner)

  const people: Record<string, { email: string; name: string; totpSecret?: string }> = {
    owner: { email: owner.email, name: owner.name, totpSecret: await turnOnTwoStep(owner.email) },
  }
  const add = async (
    key: string,
    name: string,
    role: 'admin' | 'sales' | 'project_manager' | 'facility',
    entityIds?: string[],
  ) => {
    const user = await passwordUser(db, name, `e2e.companies.${key.toLowerCase()}`)
    await f.createMember(db, org, { role, user, ...(entityIds && { entityIds }) })
    const totpSecret = role === 'admin' ? await turnOnTwoStep(user.email) : undefined
    people[key] = { email: user.email, name, ...(totpSecret && { totpSecret }) }
  }
  if (starter) await add('admin', 'Ngozi Adeyemi', 'admin')
  else {
    await add('parkviewAdmin', 'Funmi Akande', 'admin', [parkview.id])
    if (lekki) {
      await add('kunle', 'Kunle Ojo', 'project_manager', [lekki.id])
      await add('ope', 'Ope Martins', 'facility', [lekki.id])
    }
  }
  await add('sales', 'Grace Umeh', 'sales')
  const ref = (e: { id: string; name: string } | null) => e && { id: e.id, name: e.name }
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: f.TEST_PASSWORD,
    entities: {
      holding: ref(holding),
      parkview: { ...ref(parkview), rcNumber: 'RC 1789234' },
      ...(lekki && { lekki: { ...ref(lekki), rcNumber: 'RC 1904417' } }),
      ikoyi: { ...ref(ikoyi), rcNumber: IKOYI.rcNumber },
    },
    members: people,
  }
}

/** A custom role made from Project manager, held by Bayo; Chidi (viewer) is there to be given it. */
async function createCustomRoleFixture(name: string | undefined) {
  const { db } = await import('@/db/client')
  const { defaultPermissions, defaultRole } = await import('@vento/shared')
  const f = await import('./factories')
  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Olumide Bankole', 'e2e.roles.owner')
  const org = await f.createOrganization(db, { name: `Vento Homes ${suffix}`, owner })
  await f.createEntity(db, org, { name: `Vento Homes ${suffix} Ltd`, type: 'holding' })
  // Project manager's Approve ticks would make two-step mandatory (decision 0024); the roles
  // journeys start from a role with none, so two-step is the holder's to choose.
  const permissions = Object.fromEntries(
    Object.entries(defaultPermissions(defaultRole('project_manager'))).map(([module, actions]) => [
      module,
      actions.filter((action) => action !== 'approve'),
    ]),
  ) as PermissionSet
  const role = await f.createCustomRole(db, org, {
    name: name ?? 'Site supervisor',
    permissions,
  })
  const bayo = await passwordUser(db, 'Bayo Ogunleye', 'e2e.roles.holder')
  await f.createMember(db, org, { role: 'viewer', roleId: role.id, user: bayo })
  const chidi = await passwordUser(db, 'Chidi Okafor', 'e2e.roles.chidi')
  await f.createMember(db, org, { role: 'viewer', user: chidi })
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: f.TEST_PASSWORD,
    role: { id: role.id, name: role.name },
    owner: { email: owner.email, name: owner.name, totpSecret: await turnOnTwoStep(owner.email) },
    holder: { email: bayo.email, name: bayo.name },
    viewer: { email: chidi.email, name: chidi.name },
  }
}

/**
 * The permission ceiling: Ngozi holds "Office manager" (Settings create, edit and delete, and
 * Sales; no Finance or HR; two-step on). Kemi is an admin (wider), Grace is sales (within).
 */
async function createRoleEditor() {
  const { db } = await import('@/db/client')
  const f = await import('./factories')
  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Olumide Bankole', 'e2e.editor.owner')
  const org = await f.createOrganization(db, { name: `Vento Homes ${suffix}`, owner })
  await f.createEntity(db, org, { name: `Vento Homes ${suffix} Ltd`, type: 'holding' })
  const ngozi = await passwordUser(db, 'Ngozi Eze', 'e2e.editor.office')
  const editor = await f.createOfficeManager(db, org, ngozi)
  const kemi = await passwordUser(db, 'Kemi Adebayo', 'e2e.editor.admin')
  await f.createMember(db, org, { role: 'admin', user: kemi })
  const grace = await passwordUser(db, 'Grace Umeh', 'e2e.editor.sales')
  await f.createMember(db, org, { role: 'sales', user: grace })
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: f.TEST_PASSWORD,
    role: { id: editor.role.id, name: editor.role.name },
    editor: { email: ngozi.email, name: ngozi.name, totpSecret: await turnOnTwoStep(ngozi.email) },
    admin: { email: kemi.email, name: kemi.name, totpSecret: await turnOnTwoStep(kemi.email) },
    sales: { email: grace.email, name: grace.name },
  }
}

/**
 * Brick 4: "Vento Homes" where approval rules apply. Olumide and Aisha are owners, Ibrahim is an
 * admin (all three can approve), Kunle holds a custom "Office manager" role (Settings edit, so he
 * can ask for a role change but not approve), and Halima holds "Site engineer". The two default
 * rules exist (role changes: Owner or Admin; making an owner: Owner), as onboarding makes them.
 * Everyone who approves or edits has two-step on. A couple of audited changes give the log rows.
 */
async function createApprovalsTeam(withRequest = false) {
  const { db } = await import('@/db/client')
  const { defaultPermissions, defaultRole } = await import('@vento/shared')
  const f = await import('./factories')
  const suffix = Date.now().toString(36)
  const olumide = await passwordUser(db, 'Olumide Bankole', 'e2e.appr.olumide')
  const org = await f.createOrganization(db, { name: `Vento Homes ${suffix}`, owner: olumide })
  await f.createEntity(db, org, { name: `Vento Homes ${suffix} Ltd`, type: 'holding' })
  const parkview = await f.createEntity(db, org, { name: 'Parkview Residences SPV Ltd' })
  const aisha = await passwordUser(db, 'Aisha Bello', 'e2e.appr.aisha')
  await f.createMember(db, org, { role: 'owner', user: aisha })
  const ibrahim = await passwordUser(db, 'Ibrahim Musa', 'e2e.appr.ibrahim')
  await f.createMember(db, org, { role: 'admin', user: ibrahim })
  const kunle = await passwordUser(db, 'Kunle Ojo', 'e2e.appr.kunle')
  const office = await f.createOfficeManager(db, org, kunle)
  const site = await f.createCustomRole(db, org, {
    name: 'Site engineer',
    // Within the Office manager's reach (Sales and what it sees), so Kunle can edit it.
    permissions: defaultPermissions(defaultRole('sales')),
  })
  const halima = await passwordUser(db, 'Halima Yusuf', 'e2e.appr.halima')
  await f.createMember(db, org, { role: 'viewer', roleId: site.id, user: halima })
  const chidi = await passwordUser(db, 'Chidi Okafor', 'e2e.appr.chidi')
  await f.createMember(db, org, { role: 'viewer', user: chidi })
  await f.createApprovalRule(db, org, {
    actionKey: 'access.role.update',
    steps: [['owner', 'admin']],
  })
  await f.createApprovalRule(db, org, { actionKey: 'access.member.make_owner', steps: [['owner']] })

  const people = { olumide, aisha, ibrahim, kunle } as const
  const secrets: Record<string, string> = {}
  for (const [key, user] of Object.entries(people)) secrets[key] = await turnOnTwoStep(user.email)
  const person = (key: keyof typeof people) => ({
    email: people[key].email,
    name: people[key].name,
    totpSecret: secrets[key] ?? '',
  })
  // An audited change by an owner (Chidi becomes Sales), so the log has a row to open.
  await setRole(chidi.email, 'sales')
  // Optionally Kunle's request is already waiting (Site engineer loses Sales & CRM edit).
  if (withRequest) {
    const { updateRole } = await import('@/modules/roles/roles.service')
    const { toggleCell } = await import('@vento/shared')
    const ctx = await f.contextFor(db, kunle, org)
    await updateRole(ctx, {
      id: site.id,
      version: 1,
      permissions: toggleCell(defaultPermissions(defaultRole('sales')), 'sales', 'edit', false),
      reason: 'Halima signs off site POs now',
    })
  }
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: f.TEST_PASSWORD,
    parkview: { id: parkview.id, name: parkview.name },
    role: { id: site.id, name: site.name },
    officeRole: { id: office.role.id, name: office.role.name },
    owner: person('olumide'),
    secondOwner: person('aisha'),
    admin: person('ibrahim'),
    maker: person('kunle'),
    holder: { email: halima.email, name: halima.name },
    changed: { email: chidi.email, name: chidi.name },
  }
}

/** Kunle can see only Ikoyi Crest, which is archived: "No company" and the Home card. */
async function createNoCompany() {
  const { db } = await import('@/db/client')
  const f = await import('./factories')
  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Olumide Bankole', 'e2e.nocompany.owner')
  const org = await f.createOrganization(db, { name: `Vento Homes ${suffix}`, owner })
  await f.createEntity(db, org, { name: `Vento Homes ${suffix} Ltd`, type: 'holding' })
  const ikoyi = await f.archiveEntityRow(db, await f.createEntity(db, org, IKOYI), owner)
  const kunle = await passwordUser(db, 'Kunle Ojo', 'e2e.nocompany.member')
  // Sales needs no two-step (Project manager approves, so it does), keeping the sign-in simple.
  await f.createMember(db, org, { role: 'sales', user: kunle, entityIds: [ikoyi.id] })
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: f.TEST_PASSWORD,
    archived: { id: ikoyi.id, name: ikoyi.name },
    owner: { email: owner.email, name: owner.name },
    member: { email: kunle.email, name: kunle.name },
  }
}

/**
 * Brick 3d: an internal organization (passkeys available) with an owner, an admin and finance
 * (two-step on, with secrets) and sales and viewer members who sign in with the password alone.
 */
async function createSecurityTeam() {
  const { db } = await import('@/db/client')
  const {
    createEntity,
    createMember: addMember,
    createOrganization,
    TEST_PASSWORD,
  } = await import('./factories')
  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Olumide Bankole', 'e2e.sec.owner')
  const org = await createOrganization(db, { name: `Vento Homes ${suffix}`, owner })
  await createEntity(db, org, { name: `Vento Homes ${suffix} Ltd`, type: 'holding' })
  const members: Record<string, { email: string; name: string; totpSecret?: string }> = {
    owner: { email: owner.email, name: owner.name, totpSecret: await turnOnTwoStep(owner.email) },
  }
  const others = [
    { role: 'admin', name: 'Ngozi Adeyemi', twoStep: true },
    { role: 'finance', name: 'Aisha Bello', twoStep: true },
    { role: 'sales', name: 'Grace Umeh', twoStep: false },
    { role: 'viewer', name: 'Yusuf Ibrahim', twoStep: false },
  ] as const
  for (const { role, name, twoStep } of others) {
    const user = await passwordUser(db, name, `e2e.sec.${role}`)
    await addMember(db, org, { role, user })
    const totpSecret = twoStep ? await turnOnTwoStep(user.email) : undefined
    members[role] = { email: user.email, name, ...(totpSecret && { totpSecret }) }
  }
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: TEST_PASSWORD,
    members,
  }
}

async function userByEmail(email: string | undefined) {
  if (!email) throw new Error('needs an email')
  const { db } = await import('@/db/client')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase()))
  if (!user) throw new Error(`no user ${email}`)
  return { db, user }
}

/** Stored passkeys (not usable to sign in) until the person has `total`: for the limit of 10. */
async function fillPasskeys(email: string | undefined, total: string | undefined) {
  const { db, user } = await userByEmail(email)
  const { passkeys } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const have = (
    await db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.userId, user.id))
  ).length
  const target = Number(total)
  const stamp = Date.now().toString(36)
  for (let n = have; n < target; n++) {
    await db.insert(passkeys).values({
      userId: user.id,
      name: `Fixture passkey ${n + 1}`,
      publicKey: 'AAAA',
      credentialID: `fixture-${stamp}-${n}`,
      counter: 0,
      deviceType: 'multiDevice',
      backedUp: true,
    })
  }
  return { email, passkeys: Math.max(have, target) }
}

/**
 * The organization's switch was turned on 8 days ago and this person's sessions entered it 9
 * days ago: the 7 days have run out, so their next request needs two-step set up.
 */
async function expireGrace(email: string | undefined) {
  const { db, user } = await userByEmail(email)
  const { organizations, sessions } = await import('@/db/schema')
  const { eq, sql } = await import('drizzle-orm')
  if (!user.lastActiveOrganizationId) throw new Error('person has no current organization')
  await db
    .update(organizations)
    .set({ twoStepRequiredChangedAt: sql`now() - interval '8 days'` })
    .where(eq(organizations.id, user.lastActiveOrganizationId))
  const moved = await db
    .update(sessions)
    .set({ organizationEnteredAt: sql`now() - interval '9 days'` })
    .where(eq(sessions.userId, user.id))
    .returning({ id: sessions.id })
  return { email, sessions: moved.length }
}

/** The 5-minute "Confirm it's you" window has closed on every session of this person. */
async function ageReauth(email: string | undefined) {
  const { db, user } = await userByEmail(email)
  const { sessions } = await import('@/db/schema')
  const { eq, sql } = await import('drizzle-orm')
  const aged = await db
    .update(sessions)
    .set({ reauthenticatedAt: sql`now() - interval '10 minutes'` })
    .where(eq(sessions.userId, user.id))
    .returning({ id: sessions.id })
  return { email, sessions: aged.length }
}

/** How long the person's newest session lasts on the server, whatever the browser's cookie says. */
async function sessionExpiry(email: string | undefined) {
  const { db, user } = await userByEmail(email)
  const { sessions } = await import('@/db/schema')
  const { desc, eq } = await import('drizzle-orm')
  const [row] = await db
    .select({ expiresAt: sessions.expiresAt, persistent: sessions.persistent })
    .from(sessions)
    .where(eq(sessions.userId, user.id))
    .orderBy(desc(sessions.createdAt))
    .limit(1)
  if (!row) throw new Error(`no session for ${email}`)
  return { days: (row.expiresAt.getTime() - Date.now()) / 86_400_000, persistent: row.persistent }
}

/** A reset that kept the passkey: only the race path can produce this in the real app. */
async function forceReset(email: string | undefined) {
  const { db, user } = await userByEmail(email)
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  await db
    .update(users)
    .set({ twoFactorEnabled: false, twoStepSetupRequired: true, passwordResetRequired: true })
    .where(eq(users.id, user.id))
  return { email }
}

type SuperAdminState = 'active' | 'revoked' | 'two-step-reset'

/**
 * A super-admin to sign in as (admin-console plan §1b.17): a staff account made through the real
 * staff sign-up, with no organization. `revoked` is a removed one (staff account closed);
 * `two-step-reset` keeps the password and must set two-step up again.
 */
async function createSuperAdminFixture(state: string | undefined) {
  const allowed: SuperAdminState[] = ['active', 'revoked', 'two-step-reset']
  if (!allowed.includes(state as SuperAdminState)) {
    throw new Error(`super-admin needs one of: ${allowed.join(', ')}`)
  }
  const { db } = await import('@/db/client')
  const { platformAdmins } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const { testApp, browser } = await import('./auth-client')
  const { joinAsStaff } = await import('./flows')
  const { TEST_PASSWORD } = await import('./factories')
  const { closeStaffAccount } = await import('@/platform/staff-accounts')
  const { clearSecondFactors } = await import('@/auth/clear-second-factors')
  const b = browser(testApp().app)
  const joined = await joinAsStaff(b, 'Ada Okafor')
  const totpSecret = new URL(joined.totpURI).searchParams.get('secret') ?? ''
  if (state === 'revoked') {
    await db.transaction(async (tx) => {
      await tx
        .update(platformAdmins)
        .set({ revokedAt: new Date() })
        .where(eq(platformAdmins.userId, joined.userId))
      await closeStaffAccount(tx, joined.userId)
    })
  }
  if (state === 'two-step-reset') {
    await db.transaction((tx) =>
      clearSecondFactors(tx, joined.userId, { mode: 'reset_keep_password' }),
    )
  }
  return {
    email: joined.email,
    password: TEST_PASSWORD,
    totpSecret,
    backupCodes: joined.backupCodes,
    organizationName: null,
    userId: joined.userId,
    state,
  }
}

const STAFF_INVITATION_STATES = ['pending', 'expired', 'withdrawn', 'accepted', 'started'] as const

/** A staff invitation in a given state and its link (from the token it just made). */
async function staffInvitationFixture(state: string | undefined, inviterEmail: string | undefined) {
  if (!STAFF_INVITATION_STATES.includes(state as (typeof STAFF_INVITATION_STATES)[number])) {
    throw new Error(`staff-invitation needs one of: ${STAFF_INVITATION_STATES.join(', ')}`)
  }
  const { db } = await import('@/db/client')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const { createStaffInvitation } = await import('./factories')
  const { uniqueEmail } = await import('./db')
  const { staffInvitationLink } = await import('@/platform/operations/staff-invitations')
  const [inviter] = inviterEmail
    ? await db.select().from(users).where(eq(users.email, inviterEmail.toLowerCase()))
    : []
  const invitation = await createStaffInvitation(db, {
    email: uniqueEmail('e2e.staff'),
    name: 'Tunde Bello',
    invitedBy: inviter ?? null,
    status:
      state === 'started' ? 'pending' : (state as 'pending' | 'expired' | 'withdrawn' | 'accepted'),
    started: state === 'started',
  })
  return {
    email: invitation.email,
    name: invitation.name,
    link: staffInvitationLink(invitation.token),
    inviterName: inviter?.name ?? null,
  }
}

/** A customer account on this email (the staff sign-up's "got a customer account meanwhile"). */
async function customerAccount(email: string | undefined) {
  if (!email) throw new Error('customer-account needs an email')
  const { db } = await import('@/db/client')
  const { createUser, TEST_PASSWORD } = await import('./factories')
  const user = await createUser(db, { email: email.toLowerCase(), password: TEST_PASSWORD })
  return { email: user.email, userId: user.id }
}

/** Makes a staff invitation `hours` older, so it expires without waiting. */
async function ageStaffInvitation(email: string | undefined, hours: string | undefined) {
  const { db } = await import('@/db/client')
  const { staffInvitations } = await import('@/db/schema')
  const { eq, sql } = await import('drizzle-orm')
  const h = Number(hours ?? '49')
  if (!email || !Number.isFinite(h)) throw new Error('age-staff-invitation needs <email> <hours>')
  const shift = sql`make_interval(hours => ${h})`
  const rows = await db
    .update(staffInvitations)
    .set({
      expiresAt: sql`${staffInvitations.expiresAt} - ${shift}`,
      lastSentAt: sql`${staffInvitations.lastSentAt} - ${shift}`,
      createdAt: sql`${staffInvitations.createdAt} - ${shift}`,
    })
    .where(eq(staffInvitations.email, email.toLowerCase()))
    .returning({ id: staffInvitations.id })
  return { email, invitations: rows.length }
}

/**
 * Expires every open staff invitation (49 hours older). The cap of 5 open invitations is global, so
 * the e2e run clears the ones earlier runs and fixtures left before it starts.
 */
async function expireStaffInvitations() {
  const { db } = await import('@/db/client')
  const { staffInvitations } = await import('@/db/schema')
  const { and, eq, gt, sql } = await import('drizzle-orm')
  const shift = sql`make_interval(hours => 49)`
  const rows = await db
    .update(staffInvitations)
    .set({
      expiresAt: sql`${staffInvitations.expiresAt} - ${shift}`,
      lastSentAt: sql`${staffInvitations.lastSentAt} - ${shift}`,
      createdAt: sql`${staffInvitations.createdAt} - ${shift}`,
    })
    .where(and(eq(staffInvitations.status, 'pending'), gt(staffInvitations.expiresAt, sql`now()`)))
    .returning({ id: staffInvitations.id })
  return { invitations: rows.length }
}

/**
 * The Dashboard's queue (J-ADM-06): four standard organizations with unique names (trial ending in
 * 2 days, people over the limit, no plan, nobody active for 18 days), one internal organization
 * with all of these (it must never appear), and a break-glass row. Prints the names.
 */
async function dashboardFixture(withCommand?: string) {
  const { db } = await import('@/db/client')
  const { members, organizations, platformAuditEvents } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const {
    createMember: addMember,
    createOrganization,
    createSuperAdmin,
  } = await import('./factories')
  const { findPlanVersion } = await import('@/platform/operations/common')
  const { startTrial } = await import('@/platform/operations/plans')
  const { SETUP_ACTOR } = await import('@/platform/seed-plans')
  const tag = Date.now().toString(36)
  const names = {
    trial: `Lekki Partners ${tag} Ltd`,
    overLimit: `Parkview Homes ${tag}`,
    noPlan: `Abuja Heights ${tag} Ltd`,
    quiet: `Lekki Pearl Estates ${tag}`,
    internal: `Vento Real Estate QA ${tag}`,
  }
  const enterprise = await findPlanVersion(db, 'enterprise')
  const trialFor = async (org: { id: string; name: string }) =>
    startTrial(db, SETUP_ACTOR, { organization: org, target: enterprise, days: 2, reason: 'e2e' })
  const quietFor = async (id: string) => {
    const old = new Date(Date.now() - 20 * 24 * 3600_000)
    await db.update(organizations).set({ createdAt: old }).where(eq(organizations.id, id))
    await db
      .update(members)
      .set({ lastActiveAt: new Date(Date.now() - 18 * 24 * 3600_000) })
      .where(eq(members.organizationId, id))
  }
  const trial = await createOrganization(db, { name: names.trial, planKey: 'starter' })
  await trialFor(trial)
  const over = await createOrganization(db, { name: names.overLimit, planKey: 'starter' })
  // Far over the Starter limit, so it ranks first among organizations over a limit.
  for (let i = 0; i < 40; i++) await addMember(db, over, { role: 'viewer', name: `Viewer ${i}` })
  await createOrganization(db, { name: names.noPlan, releaseGroup: 'standard' })
  const quiet = await createOrganization(db, { name: names.quiet, planKey: 'starter' })
  await quietFor(quiet.id)
  const internal = await createOrganization(db, { name: names.internal })
  await trialFor(internal)
  for (let i = 0; i < 10; i++)
    await addMember(db, internal, { role: 'viewer', name: `Viewer ${i}` })
  await quietFor(internal.id)
  if (withCommand === 'command') {
    const ada = await createSuperAdmin(db, { name: 'Ada Okafor' })
    await db.insert(platformAuditEvents).values({
      actorUserId: ada.id,
      actorName: ada.name,
      operator: 'ada@api-1',
      channel: 'command',
      action: 'release.stage_changed',
      targetType: 'feature',
      targetKey: 'sales',
      before: { stage: 'on' },
      after: { stage: 'off' },
      reason: 'e2e break-glass',
    })
  }
  return names
}

/** Closes the console window on every session: idle (16 minutes) or past the 8-hour limit. */
async function ageConsole(email: string | undefined, how: string | undefined) {
  if (how !== 'idle' && how !== 'max') throw new Error('age-console needs idle or max')
  const { db, user } = await userByEmail(email)
  const { sessions } = await import('@/db/schema')
  const { eq, sql } = await import('drizzle-orm')
  const aged = await db
    .update(sessions)
    .set(
      how === 'idle'
        ? { consoleActiveAt: sql`now() - interval '16 minutes'` }
        : {
            consoleOpenedAt: sql`now() - interval '8 hours 1 minute'`,
            consoleActiveAt: sql`now()`,
          },
    )
    .where(eq(sessions.userId, user.id))
    .returning({ id: sessions.id })
  return { email, sessions: aged.length }
}

/** The last code or passkey proven 10 minutes ago: opening the console asks again. */
async function ageSecondFactor(email: string | undefined) {
  const { db, user } = await userByEmail(email)
  const { sessions } = await import('@/db/schema')
  const { eq, sql } = await import('drizzle-orm')
  const aged = await db
    .update(sessions)
    .set({ secondFactorAt: sql`now() - interval '10 minutes'` })
    .where(eq(sessions.userId, user.id))
    .returning({ id: sessions.id })
  return { email, sessions: aged.length }
}

/** Passkeys added 20 minutes ago: older than an aged proof, so Use passkey may open the console. */
async function agePasskeys(email: string | undefined) {
  const { db, user } = await userByEmail(email)
  const { passkeys } = await import('@/db/schema')
  const { eq, sql } = await import('drizzle-orm')
  const aged = await db
    .update(passkeys)
    .set({ createdAt: sql`now() - interval '20 minutes'` })
    .where(eq(passkeys.userId, user.id))
    .returning({ id: passkeys.id })
  return { email, passkeys: aged.length }
}

/**
 * A global release stage. Only releases.spec.ts may use it, on the keys it owns, to put them back
 * (fixtures otherwise never change global stages, so specs can run in parallel).
 */
async function flagStage(key: string | undefined, stage: string | undefined) {
  const { isFeatureKey, RELEASE_STAGES } = await import('@vento/shared')
  if (!key || !isFeatureKey(key)) throw new Error(`unknown flag ${key}`)
  if (!(RELEASE_STAGES as readonly string[]).includes(stage ?? '')) {
    throw new Error(`stage must be one of ${RELEASE_STAGES.join(', ')}`)
  }
  const { db } = await import('@/db/client')
  const { featureReleases } = await import('@/db/schema')
  const value = stage as (typeof RELEASE_STAGES)[number]
  await db
    .insert(featureReleases)
    .values({ featureKey: key, stage: value, reason: 'e2e restore' })
    .onConflictDoUpdate({ target: featureReleases.featureKey, set: { stage: value } })
  return { key, stage: value }
}

/** A break-glass change by that super-admin, as the command line records it. */
async function platformActivity(email: string | undefined) {
  const { db, user } = await userByEmail(email)
  const { recordPlatformAudit } = await import('@/platform/platform-audit')
  await recordPlatformAudit(db, {
    actor: { userId: user.id, name: user.name, channel: 'command', operator: 'ada@ops-laptop' },
    action: 'release.stage_changed',
    targetType: 'feature',
    targetKey: 'documents.contracts',
    before: { stage: 'internal' },
    after: { stage: 'internal' },
    reason: 'e2e break-glass fixture',
  })
  return { email }
}

/**
 * Land & title (PR 3 e2e): an internal organization with the three companies, the six
 * golden-thread parcels from the seed (sample PDFs and PNGs in the real bucket, queue items
 * counted from today, slice 2's encumbrances with the default clearing rule), and the people the
 * journeys need. Prints parcel, stage and encumbrance ids.
 */
async function createLandFixture(option?: string) {
  if (option !== undefined && option !== 'no-p0012-boundary') {
    throw new Error('Use: land [no-p0012-boundary]')
  }
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedLand } = await import('@/db/seed-land')
  const { seedDefaultRules } = await import('@/modules/approval-rules/approval-rules.service')
  const { encumbrances, titleStages } = await import('@/db/schema')
  const { DEFAULT_ROLES } = await import('@vento/shared')
  const { eq } = await import('drizzle-orm')
  const {
    createEntity,
    createMember: addMember,
    createOrganization,
    TEST_PASSWORD,
  } = await import('./factories')

  const suffix = Date.now().toString(36)
  const owner = await passwordUser(db, 'Olumide Bankole', 'e2e.land.owner')
  const org = await createOrganization(db, { name: `Vento Homes ${suffix}`, owner })
  const company = async (name: string, type: 'holding' | 'spv') => {
    const e = await createEntity(db, org, { name, type })
    return { id: e.id, name: e.name }
  }
  const companies = {
    victoria: await company('Victoria Gardens Dev. Ltd', 'holding'),
    parkview: await company('Parkview Residences SPV Ltd', 'spv'),
    lekki: await company('Lekki Pearl Estates Ltd', 'spv'),
  }
  const people = [
    { key: 'landLegal', role: 'land_legal', name: 'Ngozi Adeyemi', entityIds: undefined },
    { key: 'sales', role: 'sales', name: 'Grace Umeh', entityIds: undefined },
    { key: 'finance', role: 'finance', name: 'Aisha Bello', entityIds: undefined },
    { key: 'limited', role: 'land_legal', name: 'Bola Ade', entityIds: [companies.victoria.id] },
  ] as const
  const members: Record<string, { email: string; name: string; totpSecret?: string }> = {
    owner: { email: owner.email, name: owner.name, totpSecret: await turnOnTwoStep(owner.email) },
  }
  const users: Record<string, { id: string; name: string; email: string }> = {}
  for (const p of people) {
    const user = await passwordUser(db, p.name, `e2e.land.${p.key.toLowerCase()}`)
    await addMember(db, org, {
      role: p.role,
      user,
      ...(p.entityIds && { entityIds: [...p.entityIds] }),
    })
    users[p.key] = user
    const needsTwoStep = DEFAULT_ROLES.find((r) => r.key === p.role)?.requiresTwoStep
    members[p.key] = {
      email: user.email,
      name: p.name,
      ...(needsTwoStep && { totpSecret: await turnOnTwoStep(user.email) }),
    }
  }
  const officer = users.landLegal
  const finance = users.finance
  if (!officer || !finance) throw new Error('Ngozi or Aisha was not created')
  // The clearing rule (slice 2), as sign-up writes it: the seed's cleared caveat runs through it.
  await seedDefaultRules(db, org.id, org.ownerMemberId)
  const seeded = await seedLand(db, {
    organizationId: org.id,
    companies,
    officer,
    approvers: { finance, owner },
    storage: createStorage(env),
  })
  if (option === 'no-p0012-boundary') {
    const { contextOf } = await import('@/db/seed-land-encumbrances')
    const { removeBoundary } = await import('@/modules/land/boundaries.service')
    const plot22 = seeded.find((p) => p.reference === 12)
    if (!plot22) throw new Error('P-0012 was not seeded')
    const ngozi = await contextOf(
      db,
      {
        organizationId: org.id,
        companies,
        officer,
        approvers: { finance, owner },
        storage: createStorage(env),
      },
      officer,
    )
    await removeBoundary(ngozi, { parcelId: plot22.id, expectedVersion: 1 })
  }
  const parcels: Record<
    string,
    {
      id: string
      name: string
      stages: Record<string, string>
      encumbrances: { id: string; type: string; status: string }[]
    }
  > = {}
  for (const p of seeded) {
    const stages = await db
      .select({ id: titleStages.id, type: titleStages.type })
      .from(titleStages)
      .where(eq(titleStages.parcelId, p.id))
    // P-0012's caveat is cleared, so J-LND-03 starts with nothing active there.
    const claims = await db
      .select({ id: encumbrances.id, type: encumbrances.type, status: encumbrances.status })
      .from(encumbrances)
      .where(eq(encumbrances.parcelId, p.id))
    parcels[`P-${String(p.reference).padStart(4, '0')}`] = {
      id: p.id,
      name: p.name,
      stages: Object.fromEntries(stages.map((s) => [s.type, s.id])),
      encumbrances: claims,
    }
  }
  return {
    organizationId: org.id,
    organizationName: org.name,
    password: TEST_PASSWORD,
    entities: companies,
    members,
    parcels,
  }
}

/**
 * The land fixture's organization, people and parcels, plus Kunle Ojo and the four golden-thread
 * projects (seed-projects.ts). Each run is a new organization, so "reset" is a fresh fixture.
 */
async function createProjectsFixture() {
  const land = await createLandFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedProjects } = await import('@/db/seed-projects')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const { createMember: addMember } = await import('./factories')
  const { projects } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const kunle = await passwordUser(db, 'Kunle Ojo', 'e2e.projects.pm')
  const org = {
    id: land.organizationId,
    name: land.organizationName,
    roleIds: await syncSystemRoles(db, land.organizationId),
  }
  // createMember reads only the id and the role ids of the organization it's given.
  await addMember(db, org as Parameters<typeof addMember>[1], {
    role: 'project_manager',
    user: kunle,
  })
  const totpSecret = await turnOnTwoStep(kunle.email)
  await seedProjects(db, {
    organizationId: land.organizationId,
    companies: land.entities,
    manager: kunle,
    storage: createStorage(env),
  })
  // Slice 3: material rates and the BoQs, so the owner's Home has budgets to weigh by.
  const { seedCosts } = await import('@/db/seed-costs')
  const { users } = await import('@/db/schema')
  const [owner] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, land.members.owner?.email ?? ''))
  if (!owner) throw new Error('The land fixture has no owner')
  await seedCosts(db, {
    organizationId: land.organizationId,
    kunle: { id: kunle.id, name: kunle.name, email: kunle.email },
    owner,
    storage: createStorage(env),
  })
  const rows = await db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(eq(projects.organizationId, land.organizationId))
  return {
    ...land,
    members: { ...land.members, pm: { email: kunle.email, name: kunle.name, totpSecret } },
    projects: Object.fromEntries(rows.map((p) => [p.name, p.id])),
  }
}

/**
 * The projects fixture plus Halima Yusuf, a project manager limited to Victoria Gardens Phase 2
 * (two-step on), and the golden thread's site diary (seed-site-diary.ts) unless `empty`. Each
 * run is a new organization, so Halima starts with no entries of her own from an earlier run;
 * the browser's outbox lives in the Playwright context, which every spec makes fresh.
 */
async function createSiteDiaryFixture(option?: string) {
  const projectsFixture = await createProjectsFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedSiteDiary } = await import('@/db/seed-site-diary')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const { createMember: addMember } = await import('./factories')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const vg = projectsFixture.projects['Victoria Gardens Phase 2']
  if (!vg) throw new Error('Victoria Gardens Phase 2 is missing')
  const halima = await passwordUser(db, 'Halima Yusuf', 'e2e.diary.engineer')
  const org = {
    id: projectsFixture.organizationId,
    name: projectsFixture.organizationName,
    roleIds: await syncSystemRoles(db, projectsFixture.organizationId),
  }
  await addMember(db, org as Parameters<typeof addMember>[1], {
    role: 'project_manager',
    user: halima,
    projectIds: [vg],
  })
  const totpSecret = await turnOnTwoStep(halima.email)
  // Tunde writes entries like Halima but holds Projects edit, not delete: within 24 hours he may
  // change his own entries, after that only someone with delete can (J-PRJ-02 step 5).
  const { defaultPermissions, defaultRole } = await import('@vento/shared')
  const { createCustomRole } = await import('./factories')
  const authorRole = await createCustomRole(db, org as Parameters<typeof createCustomRole>[1], {
    name: 'Site author',
    // No Approve anywhere (it would make two-step mandatory, decision 0024) and no Projects delete.
    permissions: Object.fromEntries(
      Object.entries(defaultPermissions(defaultRole('project_manager'))).map(
        ([module, actions]) => [
          module,
          actions.filter(
            (action) => action !== 'approve' && !(module === 'projects' && action === 'delete'),
          ),
        ],
      ),
    ) as PermissionSet,
  })
  const tunde = await passwordUser(db, 'Tunde Bello', 'e2e.diary.author')
  await addMember(db, org as Parameters<typeof addMember>[1], {
    role: 'viewer',
    roleId: authorRole.id,
    user: tunde,
    projectIds: [vg],
  })
  const pm = projectsFixture.members.pm
  const [kunle] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, pm.email))
  if (!kunle) throw new Error('Kunle Ojo is missing')
  const entries =
    option === 'empty'
      ? 0
      : await seedSiteDiary(db, {
          organizationId: projectsFixture.organizationId,
          halima: { id: halima.id, name: halima.name, email: halima.email },
          kunle,
          storage: createStorage(env),
        })
  return {
    ...projectsFixture,
    members: {
      ...projectsFixture.members,
      engineer: { email: halima.email, name: halima.name, userId: halima.id, totpSecret },
      author: { email: tunde.email, name: tunde.name, userId: tunde.id },
    },
    diaryEntries: entries,
  }
}

/**
 * Vendors and contractors (slice 4 PR 3): the site-diary fixture's people (Halima limited to
 * Victoria Gardens Phase 2) with no diary, plus the golden thread's six vendors through the real
 * services as Kunle (seed-procurement.ts): BUA with a TIN and a ₦9,800 cement quote, Lekki
 * Building Supplies with no TIN, Lagos Roofing Co.'s COREN valid, Bayo Finishes' CORBON
 * expiring in 10 days and Ikeja Piling's COREN expired 60 days ago. `today` is the server's
 * Lagos day the expiries count from, so specs never read the clock.
 */
async function createVendorsFixture() {
  const fixture = await createSiteDiaryFixture('empty')
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedProcurement } = await import('@/db/seed-procurement')
  const { lagosIsoDate } = await import('@/lib/format')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const [kunle] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, fixture.members.pm.email))
  if (!kunle) throw new Error('Kunle Ojo is missing')
  const now = new Date()
  await seedProcurement(db, {
    organizationId: fixture.organizationId,
    kunle,
    storage: createStorage(env),
    now,
  })
  return { ...fixture, today: lagosIsoDate(now) }
}

/**
 * Requests and POs (slice 4 PR 5): the vendors fixture, a viewer, the organization's own
 * default rules on `projects.po.approve` (over ₦5m Finance; over ₦20m Finance, then Owner) and, through the real
 * services on Victoria Gardens Phase 2's "Cement for foundations, Block A" item (BUA's ₦9,800 a bag against
 * the BoQ's ₦8,600): one open request by Halima (1,200 bags, needed in 3 days, Block A) and
 * Kunle's POs:
 * - `draft`: 100 bags, not sent.
 * - `waiting`: 2,000 bags, ₦21,070,000 with VAT, waiting for Aisha, then Olumide.
 * - `rejected`: 600 bags, ₦6,321,000; Aisha rejected it with a comment.
 * - `approved`: 300 bags, issued at once, deliver by `today`.
 * - `cancelled`: 50 bags, cancelled while a draft.
 * - `partlyReceived`: 400 bags, issued at once, deliver by `today`; Halima received 150 (GRN-0001).
 * - `received`: 200 bags, issued at once, deliver by `today`; Halima received all of it (GRN-0002).
 * Victoria Gardens' spending is then ₦8,820,000: ₦2,940,000 + ₦2,450,000 committed on the
 * approved and partly received POs, ₦1,470,000 + ₦1,960,000 received.
 */
/**
 * Sales (slice 1): the projects fixture plus the golden thread's units and price lists through
 * the services as Grace and Aisha (seed-sales.ts), and an empty project, E2E Gardens, with Blocks
 * A–C for J-SAL-01's own units. Each run is a new organization.
 */
async function createSalesFixture() {
  const fixture = await createProjectsFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedSales } = await import('@/db/seed-sales')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const f = await import('./factories')
  // Grace and Aisha are in `members` from the land fixture; the narrowed type doesn't say so.
  const people: Record<string, { email: string } | undefined> = fixture.members
  const person = async (email: string | undefined) => {
    const [u] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email ?? ''))
    if (!u) throw new Error(`${email} is missing`)
    return u
  }
  const grace = await person(people.sales?.email)
  const aisha = await person(people.finance?.email)
  await seedSales(db, {
    organizationId: fixture.organizationId,
    grace,
    aisha,
    storage: createStorage(env),
  })
  const [owner] = await db
    .select()
    .from(users)
    .where(eq(users.email, people.owner?.email ?? ''))
  if (!owner) throw new Error('The land fixture has no owner')
  // createProject reads the owner (its creator) and the owner's member only for a default manager.
  const org = { id: fixture.organizationId, owner, ownerMemberId: '' }
  const gardens = await f.createProject(db, org, {
    entityId: fixture.entities.victoria.id,
    name: 'E2E Gardens',
    status: 'in_construction',
    managerMemberId: null,
  })
  for (const name of ['Block A', 'Block B', 'Block C']) await f.createArea(db, org, gardens, name)
  // Kemi Adebayo, an auditor: reads Settings and Sales, changes nothing (the read-only views).
  const { syncSystemRoles } = await import('@/access/system-roles')
  const auditorRole = await f.createCustomRole(
    db,
    { id: fixture.organizationId },
    {
      name: 'Auditor',
      permissions: { settings: ['view'], sales: ['view'], projects: ['view'] },
    },
  )
  const kemi = await passwordUser(db, 'Kemi Adebayo', 'e2e.sales.auditor')
  const roleOrg = {
    id: fixture.organizationId,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
  }
  await f.createMember(db, roleOrg as Parameters<typeof f.createMember>[1], {
    role: 'viewer',
    roleId: auditorRole.id,
    user: kemi,
  })
  return {
    ...fixture,
    members: { ...fixture.members, auditor: { email: kemi.email, name: kemi.name } },
    projects: { ...fixture.projects, 'E2E Gardens': gardens.id },
  }
}

/**
 * Buyers and KYC (Sales slice 2): the sales fixture plus the golden thread's six buyers through
 * the services as Grace and Ngozi (seed-buyers.ts), and a vendor, BUA Distributors Ltd, with a
 * phone made fresh each run (`vendorPhone`, as its vendor sheet holds it) for the duplicate demo.
 */
async function createBuyersFixture() {
  const fixture = await createSalesFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedBuyers } = await import('@/db/seed-buyers')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const f = await import('./factories')
  const people: Record<string, { email: string } | undefined> = fixture.members
  const person = async (email: string | undefined) => {
    const [u] = await db
      .select()
      .from(users)
      .where(eq(users.email, email ?? ''))
    if (!u) throw new Error(`${email} is missing`)
    return u
  }
  const grace = await person(people.sales?.email)
  const ngozi = await person(people.landLegal?.email)
  const owner = await person(people.owner?.email)
  await seedBuyers(db, {
    organizationId: fixture.organizationId,
    grace: { id: grace.id, name: grace.name, email: grace.email },
    ngozi: { id: ngozi.id, name: ngozi.name, email: ngozi.email },
    storage: createStorage(env),
  })
  const digits = String(Math.floor(Math.random() * 1e7)).padStart(7, '0')
  const vendorPhone = `0803 ${digits.slice(0, 3)} ${digits.slice(3)}`
  const org = { id: fixture.organizationId, owner }
  const bua = await f.createVendor(db, org, { phone: vendorPhone })
  return { ...fixture, vendor: { id: bua.id, name: bua.name, phone: vendorPhone } }
}

/**
 * Reserve and subscribe (Sales slice 3 PR 6): the buyers fixture plus the starter payment plans
 * and the golden thread's sales: Adaeze's offer on A-14, Chidi's in pounds on Parkview B-02,
 * Bola Ade's 7% discount on Lekki Pearl C-11 waiting for the owner, and Ifeoma's hold on C-05.
 */
async function createSubscriptionsFixture() {
  const fixture = await createBuyersFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedPaymentPlans } = await import('@/db/seed-payments')
  const { seedSubscriptions } = await import('@/db/seed-subscriptions')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const people: Record<string, { email: string } | undefined> = fixture.members
  const [grace] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, people.sales?.email ?? ''))
  if (!grace) throw new Error('The sales fixture has no Grace')
  await seedPaymentPlans(db, [fixture.organizationId])
  await seedSubscriptions(db, {
    organizationId: fixture.organizationId,
    grace,
    storage: createStorage(env),
  })
  return fixture
}

/**
 * Month locking (Finance slice 6, J-FIN-08): the subscriptions fixture with books started on
 * 30 Sep 2026 and open items in November (e2e-period-lock.ts), Tunde Ola (Finance), Kemi Ade
 * (Accounting view only), Chioma Obi (Viewer) and a second owner, Folake Ade, unless
 * `sole-owner`.
 */
async function createPeriodLockFixture(option?: string) {
  if (option !== undefined && option !== 'sole-owner') {
    throw new Error('Use: period-lock [sole-owner]')
  }
  const fixture = await createSubscriptionsFixture()
  const { db } = await import('@/db/client')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const f = await import('./factories')
  const { periodLockExtras } = await import('./e2e-period-lock')
  const { accountingOnlyMember } = await import('./e2e-ledger-views')
  const people: Record<string, { email: string } | undefined> = fixture.members
  const person = async (email: string | undefined) => {
    const [u] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email ?? ''))
    if (!u) throw new Error(`The period lock fixture is missing ${email}`)
    return u
  }
  const aisha = await person(people.finance?.email)
  const owner = await person(people.owner?.email)
  const companies = await periodLockExtras(db, {
    organizationId: fixture.organizationId,
    aisha,
    owner,
  })
  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
  } as Parameters<typeof f.createMember>[1]
  const twoStep = async (name: string, prefix: string, role: 'finance' | 'owner') => {
    const user = await passwordUser(db, name, prefix)
    await f.createMember(db, org, { role, user })
    return { email: user.email, name, totpSecret: await turnOnTwoStep(user.email) }
  }
  const tunde = await twoStep('Tunde Ola', 'e2e.lock.tunde', 'finance')
  const secondOwner =
    option === 'sole-owner' ? null : await twoStep('Folake Ade', 'e2e.lock.owner', 'owner')
  const kemi = await passwordUser(db, 'Kemi Ade', 'e2e.lock.reader')
  await accountingOnlyMember(db, fixture.organizationId, kemi.id)
  const chioma = await passwordUser(db, 'Chioma Obi', 'e2e.lock.viewer')
  await f.createMember(db, org, { role: 'viewer', user: chioma })
  return {
    ...fixture,
    companies,
    members: {
      ...fixture.members,
      tunde,
      ...(secondOwner && { secondOwner }),
      reader: { email: kemi.email, name: kemi.name },
      viewer: { email: chioma.email, name: chioma.name },
    },
  }
}

/**
 * B7: what new letters, statements, reminders and the payment page print for a company in
 * naira, as `["Wema Bank 0123456789", …]`, so a spec can prove nothing moved before approval.
 */
async function bankAccountsShownFixture(organizationId?: string, entityId?: string) {
  if (!organizationId || !entityId) throw new Error('Use: bank-accounts-shown <org> <company>')
  const { db } = await import('@/db/client')
  const { shownBankAccounts } = await import('@/modules/payments/payment-instructions')
  const rows = await shownBankAccounts(db, organizationId, { entityId, currency: 'NGN' })
  return rows.map((a) => `${a.bankName} ${a.accountNumber}`)
}

/**
 * Receipts (payments slice 2 PR 7): the subscriptions fixture plus the companies' bank accounts,
 * Tunde Bakare's sale behind on its instalments and Kelechi's ₦6m in cash held for AML review,
 * all recorded by Aisha (Finance). Adaeze's A-14 and Chidi's B-02 stay offered: the specs record
 * their deposits. `fx` adds the golden thread's CBN GBP rate (seed-fx.ts: Chidi's sale rate, dated
 * today), so Record receipt offers it (Finance slice 7).
 */
async function createReceiptsFixture(option?: string) {
  if (option !== undefined && option !== 'fx') throw new Error('Use: receipts [fx]')
  const fixture = await createSubscriptionsFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedReceipts } = await import('@/db/seed-receipts')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const people: Record<string, { email: string } | undefined> = fixture.members
  const person = async (email: string | undefined) => {
    const [u] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email ?? ''))
    if (!u) throw new Error(`The receipts fixture is missing ${email}`)
    return u
  }
  await seedReceipts(db, {
    organizationId: fixture.organizationId,
    aisha: await person(people.finance?.email),
    grace: await person(people.sales?.email),
    storage: createStorage(env),
    skipUnits: ['A-14', 'B-02'],
  })
  if (option === 'fx') {
    const { seedFx } = await import('@/db/seed-fx')
    await seedFx(db, {
      organizationId: fixture.organizationId,
      aisha: await person(people.finance?.email),
      storage: createStorage(env),
    })
  }
  return fixture
}

/**
 * FX rates (Finance slice 7 PR 3): the receipts fixture (Chidi's pound sale on Parkview B-02 still
 * offered, the companies' bank accounts) with no FX rates, plus Kemi Ade (Accounting view only)
 * and Ifeanyi Okafor (Finance, Victoria Gardens only: adds rates, can't change them). `many`
 * adds 55 old manual euro rates at ₦1,690.00 (a day each, from 300 days ago), for the pages; none
 * is in a 7-day window, so today's strip is unchanged. All figures fictional.
 */
async function createFxRatesFixture(option?: string) {
  if (option !== undefined && option !== 'many') throw new Error('Use: fx-rates [many]')
  const fixture = await createReceiptsFixture()
  // Aisha is in `members` from the land fixture; the narrowed type doesn't say so.
  const people: Record<string, { email: string } | undefined> = fixture.members
  const { db } = await import('@/db/client')
  const { users } = await import('@/db/schema')
  const { eq, sql } = await import('drizzle-orm')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const f = await import('./factories')
  const { accountingOnlyMember } = await import('./e2e-ledger-views')
  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
  } as Parameters<typeof f.createMember>[1]
  const kemi = await passwordUser(db, 'Kemi Ade', 'e2e.fx.reader')
  await accountingOnlyMember(db, fixture.organizationId, kemi.id)
  const ifeanyi = await passwordUser(db, 'Ifeanyi Okafor', 'e2e.fx.limited')
  await f.createMember(db, org, {
    role: 'finance',
    user: ifeanyi,
    entityIds: [fixture.entities.victoria.id],
  })
  if (option === 'many') {
    const [aisha] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, people.finance?.email ?? ''))
    if (!aisha) throw new Error('The fx-rates fixture has no Aisha')
    await db.execute(sql`
      insert into fx_rates (organization_id, currency, rate_date, rate, source, entered_by_user_id)
      select ${fixture.organizationId}, 'EUR', (now() at time zone 'Africa/Lagos')::date - (300 - n),
        1690, 'manual', ${aisha.id}
      from generate_series(0, 54) as n
    `)
  }
  return {
    ...fixture,
    members: {
      ...fixture.members,
      reader: { email: kemi.email, name: kemi.name },
      oneCompany: {
        email: ifeanyi.email,
        name: ifeanyi.name,
        totpSecret: await turnOnTwoStep(ifeanyi.email),
      },
    },
  }
}

/**
 * Revaluation (Finance slice 7 PR 4, J-FIN-08 step 2): the receipts fixture with Parkview's books
 * started 30 Sep 2026, Temitope Ogunleye's pound sale paid and cancelled in October (refunds payable
 * £11,340.00), Chidi Eze's £12,600.00 deposit on 12 Oct, and the CBN GBP rate of 30 Oct 2026
 * (e2e-fx-revaluation.ts says what the books hold), plus Kemi Ade (Accounting view only) and
 * Ifeanyi Okafor (Finance, Victoria Gardens only). All figures fictional.
 */
async function createFxRevaluationFixture() {
  const fixture = await createReceiptsFixture()
  const people: Record<string, { email: string } | undefined> = fixture.members
  const { db } = await import('@/db/client')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const { fxRevaluationExtras } = await import('./e2e-fx-revaluation')
  const { accountingOnlyMember } = await import('./e2e-ledger-views')
  const person = async (email: string | undefined) => {
    const [u] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email ?? ''))
    if (!u) throw new Error(`The revaluation fixture is missing ${email}`)
    return u
  }
  const companies = await fxRevaluationExtras(db, {
    organizationId: fixture.organizationId,
    aisha: await person(people.finance?.email),
    grace: await person(people.sales?.email),
    owner: await person(people.owner?.email),
  })
  const kemi = await passwordUser(db, 'Kemi Ade', 'e2e.reval.reader')
  await accountingOnlyMember(db, fixture.organizationId, kemi.id)
  // Ifeanyi Okafor: Finance, Victoria Gardens only (Parkview is out of his scope).
  const f = await import('./factories')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
  } as Parameters<typeof f.createMember>[1]
  const ifeanyi = await passwordUser(db, 'Ifeanyi Okafor', 'e2e.reval.limited')
  await f.createMember(db, org, {
    role: 'finance',
    user: ifeanyi,
    entityIds: [fixture.entities.victoria.id],
  })
  return {
    ...fixture,
    companies,
    members: {
      ...fixture.members,
      reader: { email: kemi.email, name: kemi.name },
      oneCompany: {
        email: ifeanyi.email,
        name: ifeanyi.name,
        totpSecret: await turnOnTwoStep(ifeanyi.email),
      },
    },
  }
}

/**
 * Allocation (Sales slice 6): the subscriptions fixture with every seeded receipt, Adaeze's
 * included, then the golden thread's allocations through the real services: Adaeze at 52% and
 * ready, Chidi allocated with AL-0001 and his signed contract, Kelechi's held cash and Tunde
 * Bakare overdue, each with its reason. `facility` adds Kunle Balogun (Facility, no Compliance
 * view), who sees only that a signed contract is on file. `blocked` adds an active caveat on Victoria Gardens Phase
 * 2's land after the sales, so Adaeze's allocation is refused for blocked land. `overdue` adds
 * the golden thread's chase (Sales slice 7): yesterday's reminder to Tunde Bakare and Grace's
 * call today, in which he promised to pay today; `endings` adds the golden thread's endings on top
 * (seed-endings.ts: Femi Adebayo's part-paid refund, Yusuf Bello's offer); `reschedules` adds to
 * `endings` Adaeze's ₦1,000,000.00 transfer, recorded by Aisha through the real `recordReceipt`:
 * it finishes instalment 7 (already part-paid by her ₦16.7m) and part-pays instalment 8 with
 * ₦345,831.00, so the reschedule sheet shows a part row (Sales slice 8). (Abuja Heights
 * can't carry a sale: its caveat predates every sale and Subscribe refuses blocked land.)
 */
async function createAllocationsFixture(option?: string) {
  const options = [
    'blocked',
    'facility',
    'overdue',
    'endings',
    'reschedules',
    'finance-overview',
    'ledger',
    'ledger-views',
  ]
  if (option !== undefined && !options.includes(option)) {
    throw new Error(
      'Use: allocations [blocked | facility | overdue | endings | reschedules | finance-overview | ledger | ledger-views]',
    )
  }
  const views = option === 'ledger-views'
  const overview = option === 'finance-overview' || option === 'ledger' || views
  const ending = option === 'endings' || option === 'reschedules'
  const fixture = await createSubscriptionsFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedReceipts } = await import('@/db/seed-receipts')
  const { seedAllocations } = await import('@/db/seed-allocations')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const people: Record<string, { email: string } | undefined> = fixture.members
  const person = async (email: string | undefined) => {
    const [u] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email ?? ''))
    if (!u) throw new Error(`The allocations fixture is missing ${email}`)
    return u
  }
  const storage = createStorage(env)
  const aisha = await person(people.finance?.email)
  const grace = await person(people.sales?.email)
  await seedReceipts(db, { organizationId: fixture.organizationId, aisha, grace, storage })
  await seedAllocations(db, { organizationId: fixture.organizationId, aisha, grace, storage })
  if (option === 'overdue' || overview || ending) {
    // Sales slice 7: yesterday's reminder to Tunde Bakare and today's call, promised today.
    const { seedOverdue } = await import('@/db/seed-overdue')
    await seedOverdue(db, { organizationId: fixture.organizationId, grace, storage })
    if (overview) {
      const made = await financeOverviewFixture(fixture, option === 'ledger' || views)
      return views ? ledgerViewsFixture(made, aisha, people.owner?.email) : made
    }
    if (ending) {
      // Lekki Pearl's refund terms, Femi Adebayo defaulted with ₦13,800,000.00 of his refund
      // still to pay, and Yusuf Bello's offer with nothing received.
      const { seedEndings } = await import('@/db/seed-endings')
      const owner = await person(people.owner?.email)
      await seedEndings(db, {
        organizationId: fixture.organizationId,
        grace,
        aisha,
        owner,
        storage,
      })
    }
    if (option === 'reschedules') await adaezePartPayment(fixture.organizationId, aisha, storage)
    return fixture
  }
  const { syncSystemRoles } = await import('@/access/system-roles')
  const f = await import('./factories')
  const [owner] = await db
    .select()
    .from(users)
    .where(eq(users.email, people.owner?.email ?? ''))
  if (!owner) throw new Error('The allocations fixture has no owner')
  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
    owner,
    ownerMemberId: '',
  }
  if (option === 'blocked') {
    const { projectParcels } = await import('@/db/schema')
    const { and } = await import('drizzle-orm')
    const projects: Record<string, string | undefined> = fixture.projects
    const vg = projects['Victoria Gardens Phase 2']
    if (!vg) throw new Error('The allocations fixture has no Victoria Gardens Phase 2')
    const [land] = await db
      .select({ id: projectParcels.parcelId })
      .from(projectParcels)
      .where(
        and(
          eq(projectParcels.organizationId, fixture.organizationId),
          eq(projectParcels.projectId, vg),
        ),
      )
    if (!land) throw new Error('Victoria Gardens Phase 2 has no land')
    await f.createEncumbrance(db, org, land, { type: 'caveat', blocksSales: true, storage })
  }
  if (option !== 'facility') return fixture
  const kunle = await passwordUser(db, 'Kunle Balogun', 'e2e.alloc.facility')
  await f.createMember(db, org, { role: 'facility', user: kunle })
  const facility = {
    email: kunle.email,
    name: kunle.name,
    totpSecret: await turnOnTwoStep(kunle.email),
  }
  return { ...fixture, members: { ...fixture.members, facility } }
}

/**
 * Finance slice 1 (J-FIN-12): the `overdue` allocations fixture plus last month's receipt and
 * Adaeze's instalment due in 3 days (e2e-finance-overview.ts), an empty fourth company (Ikoyi
 * Crest Ltd, nothing received or owed), Bisi Lawal (Finance, limited to Victoria Gardens Dev.
 * Ltd) and Chioma Obi (Viewer).
 */
async function financeOverviewFixture(
  fixture: Awaited<ReturnType<typeof createSubscriptionsFixture>>,
  ledger = false,
) {
  const { db } = await import('@/db/client')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const f = await import('./factories')
  const { financeOverviewExtras } = await import('./e2e-finance-overview')
  const extras = await financeOverviewExtras(db, fixture.organizationId)
  const people: Record<string, { email: string } | undefined> = fixture.members
  const [owner] = await db
    .select()
    .from(users)
    .where(eq(users.email, people.owner?.email ?? ''))
  if (!owner) throw new Error('The finance overview fixture has no owner')
  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
    owner,
    ownerMemberId: '',
  }
  const ikoyi = await f.createEntity(db, org, { name: 'Ikoyi Crest Ltd', type: 'spv' })
  const victoria = (fixture.entities as Record<string, { id: string } | undefined>).victoria
  if (!victoria) throw new Error('The finance overview fixture has no Victoria Gardens Dev. Ltd')
  const bisi = await passwordUser(db, 'Bisi Lawal', 'e2e.fin.limited')
  await f.createMember(db, org, { role: 'finance', user: bisi, entityIds: [victoria.id] })
  const chioma = await passwordUser(db, 'Chioma Obi', 'e2e.fin.viewer')
  await f.createMember(db, org, { role: 'viewer', user: chioma })
  // Finance slice 2: Finance limited to one project has no Accounting (the books are per company).
  const projectFinance = ledger ? await projectLimitedFinance(db, org, fixture.projects) : null
  return {
    ...fixture,
    entities: { ...fixture.entities, ikoyi: { id: ikoyi.id, name: ikoyi.name } },
    members: {
      ...fixture.members,
      limitedFinance: {
        email: bisi.email,
        name: bisi.name,
        totpSecret: await turnOnTwoStep(bisi.email),
      },
      viewer: { email: chioma.email, name: chioma.name },
      ...(projectFinance && { projectFinance }),
    },
    finance: extras,
  }
}

/** Finance slice 4: the books started and filled (e2e-ledger-views.ts), and Kemi Ade, Auditor. */
async function ledgerViewsFixture(
  made: Awaited<ReturnType<typeof financeOverviewFixture>>,
  aisha: { id: string; name: string; email: string },
  ownerEmail: string | undefined,
) {
  const { db } = await import('@/db/client')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const [owner] = await db
    .select()
    .from(users)
    .where(eq(users.email, ownerEmail ?? ''))
  if (!owner) throw new Error('The ledger views fixture has no owner')
  const { ledgerViewsExtras, accountingOnlyMember } = await import('./e2e-ledger-views')
  const views = await ledgerViewsExtras(db, { organizationId: made.organizationId, aisha, owner })
  const kemi = await passwordUser(db, 'Kemi Ade', 'e2e.ledger.auditor')
  await accountingOnlyMember(db, made.organizationId, kemi.id)
  return {
    ...made,
    members: { ...made.members, auditor: { email: kemi.email, name: kemi.name } },
    views,
  }
}

/** Yinka Afolabi: Finance, limited to Victoria Gardens Phase 2 (two-step on, as Finance needs). */
async function projectLimitedFinance(
  db: Db,
  org: Parameters<typeof import('./factories').createMember>[1],
  projects: Record<string, string | undefined>,
) {
  const f = await import('./factories')
  const vg = projects['Victoria Gardens Phase 2']
  if (!vg) throw new Error('The ledger fixture has no Victoria Gardens Phase 2')
  const yinka = await passwordUser(db, 'Yinka Afolabi', 'e2e.fin.project')
  await f.createMember(db, org, { role: 'finance', user: yinka, projectIds: [vg] })
  return { email: yinka.email, name: yinka.name, totpSecret: await turnOnTwoStep(yinka.email) }
}

/**
 * Sales slice 8 (J-SAL-05): Aisha records ₦1,000,000.00 from Adaeze today through the real
 * service, allocated oldest due first: ₦654,169.00 finishes instalment 7 and ₦345,831.00
 * part-pays instalment 8, which a reschedule keeps as a part row.
 */
async function adaezePartPayment(
  organizationId: string,
  aisha: { id: string; name: string; email: string },
  storage: Storage,
) {
  const { db } = await import('@/db/client')
  const { lagosTodayIso } = await import('@vento/shared')
  const { record } = await import('@/db/seed-receipts')
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const ctx = await seedContextOf(db, { organizationId, grace: aisha, storage })
  await record(ctx, {
    buyer: 'Adaeze Okonkwo',
    unit: 'A-14',
    amount: '1000000.00',
    currency: 'NGN',
    method: 'bank_transfer',
    account: '0123456789',
    reference: 'FT-ADZ-PART-03',
    receivedOn: lagosTodayIso(),
  })
}

/**
 * Ask brick 1 (J-AI-03): the `overdue` allocations fixture (an internal organization, so `ai.ask`
 * is on; Owner and Finance have AI view, Sales doesn't) plus Bisi Lawal, Finance limited to one
 * company and one project (Parkview), whose answers cover Parkview only. Fresh each run, so the
 * daily question count starts at zero.
 */
async function createAskFixture() {
  const fixture = await createAllocationsFixture('overdue')
  const { db } = await import('@/db/client')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const { createMember: addMember } = await import('./factories')
  const entities = fixture.entities as Record<string, { id: string; name: string } | undefined>
  const projects: Record<string, string | undefined> = fixture.projects
  const parkview = entities.parkview
  const project = projects['Parkview Residences']
  if (!parkview || !project) throw new Error('The ask fixture has no Parkview company or project')
  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
  }
  const bisi = await passwordUser(db, 'Bisi Lawal', 'e2e.ask.limited')
  // createMember reads only the id and the role ids of the organization it's given.
  await addMember(db, org as Parameters<typeof addMember>[1], {
    role: 'finance',
    user: bisi,
    entityIds: [parkview.id],
    projectIds: [project],
  })
  const people: Record<string, { email: string } | undefined> = fixture.members
  return {
    ...fixture,
    members: {
      ...fixture.members,
      limited: { email: bisi.email, name: bisi.name, totpSecret: await turnOnTwoStep(bisi.email) },
    },
    limitedTo: { company: parkview.name, project: 'Parkview Residences' },
    records: await askRecords(fixture.organizationId, org.roleIds, {
      grace: people.sales?.email ?? '',
      aisha: people.finance?.email ?? '',
    }),
  }
}

/**
 * Ask brick 2 (plan §10, J-AI-03 steps 6–7): Chidi Eze's Parkview B-02 rescheduled onto 12
 * months (Grace asks, Aisha approves, through the real request and decide), Adaeze's Victoria
 * Gardens A-14 (outside Bisi's Parkview) and Parkview's unit B-02 for the unit page.
 */
async function askRecords(
  organizationId: string,
  roleIds: Map<string, string>,
  emails: { grace: string; aisha: string },
) {
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { addDays, buildReschedule, lagosTodayIso, parcelReference, subscriptionRef } =
    await import('@vento/shared')
  const { and, eq } = await import('drizzle-orm')
  const s = await import('@/db/schema')
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const { startReschedule } = await import('@/modules/sales/reschedule/start')
  const { requestReschedule } = await import('@/modules/sales/reschedule/request')
  const { decide } = await import('@/approvals/engine')
  const { approvalPlugins } = await import('@/approvals/registry')
  const { createApprovalRule } = await import('./factories')
  const storage = createStorage(env)
  const today = lagosTodayIso()
  const ctxOf = async (email: string) => {
    const [u] = await db
      .select({ id: s.users.id, name: s.users.name, email: s.users.email })
      .from(s.users)
      .where(eq(s.users.email, email))
    if (!u) throw new Error(`The ask fixture is missing ${email}`)
    return seedContextOf(db, { organizationId, grace: u, storage })
  }
  const saleOf = async (buyer: string, unit: string) => {
    const [row] = await db
      .select({ id: s.subscriptions.id, number: s.subscriptions.number })
      .from(s.subscriptions)
      .innerJoin(s.contacts, eq(s.contacts.id, s.subscriptions.contactId))
      .innerJoin(s.units, eq(s.units.id, s.subscriptions.unitId))
      .where(
        and(
          eq(s.subscriptions.organizationId, organizationId),
          eq(s.contacts.name, buyer),
          eq(s.units.number, unit),
        ),
      )
    if (!row) throw new Error(`The ask fixture has no sale of ${unit} to ${buyer}`)
    return { id: row.id, reference: subscriptionRef(row.number) }
  }
  const grace = await ctxOf(emails.grace)
  const aisha = await ctxOf(emails.aisha)
  const [rule] = await db
    .select({ id: s.approvalRules.id })
    .from(s.approvalRules)
    .where(
      and(
        eq(s.approvalRules.organizationId, organizationId),
        eq(s.approvalRules.actionKey, 'sales.schedule.reschedule'),
      ),
    )
  if (!rule) {
    const org = { id: organizationId, roleIds, ownerMemberId: grace.member.id }
    await createApprovalRule(db, org as Parameters<typeof createApprovalRule>[1], {
      actionKey: 'sales.schedule.reschedule',
      steps: [['finance']],
    })
  }
  // Chidi Eze's Parkview B-02 (GBP, nothing overdue): rescheduling it moves no figure brick 1's
  // Ask e2e reads (overdue totals, Lekki Pearl's overdue, Parkview's ₦0, units, approvals waiting).
  const chidi = await saleOf('Chidi Eze', 'B-02')
  const start = await startReschedule(grace, { subscriptionId: chidi.id }, today)
  const nextDueOn = addDays(today, 30)
  const preview = buildReschedule({
    lines: start.lines,
    currency: start.currency,
    ngnRate: start.rate?.rate ?? null,
    months: 12,
    nextDueOn,
    today: start.today,
  })
  const asked = await requestReschedule(
    grace,
    {
      subscriptionId: chidi.id,
      expectedVersion: start.subscription.version,
      expectedReceived: start.received,
      months: 12,
      nextDueOn,
      reason: 'catching_up',
      note: 'Lost a contract in November, can pay from February',
      digest: preview.digest || 'none',
    },
    today,
  )
  await decide(aisha, { requestId: asked.requestId, decision: 'approve' }, approvalPlugins())
  const [unit] = await db
    .select({ id: s.units.id, number: s.units.number, project: s.projects.name })
    .from(s.units)
    .innerJoin(s.projects, eq(s.projects.id, s.units.projectId))
    .where(
      and(
        eq(s.units.organizationId, organizationId),
        eq(s.projects.name, 'Parkview Residences'),
        eq(s.units.number, 'B-02'),
      ),
    )
  if (!unit) throw new Error('The ask fixture has no Parkview B-02')
  // PR 2: P-0012, whose name carries a person ("Plot 22, Folu Ayo": the name is given only so the
  // spec can check it never shows), and the Parkview Residences project.
  const [parcel] = await db
    .select({ id: s.parcels.id, n: s.parcels.referenceNumber, name: s.parcels.name })
    .from(s.parcels)
    .where(and(eq(s.parcels.organizationId, organizationId), eq(s.parcels.referenceNumber, 12)))
  const [project] = await db
    .select({ id: s.projects.id, name: s.projects.name })
    .from(s.projects)
    .where(
      and(
        eq(s.projects.organizationId, organizationId),
        eq(s.projects.name, 'Parkview Residences'),
      ),
    )
  if (!parcel || !project) throw new Error('The ask fixture has no P-0012 or Parkview Residences')
  return {
    rescheduled: chidi,
    outOfScope: await saleOf('Adaeze Okonkwo', 'A-14'),
    unit,
    parcel: { id: parcel.id, reference: parcelReference(parcel.n), name: parcel.name },
    project,
  }
}

async function createProcurementFixture() {
  const fixture = await createVendorsFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const { addDays, createPoInput, createRequestInput } = await import('@vento/shared')
  const { decide } = await import('@/approvals/engine')
  const { approvalPlugins } = await import('@/approvals/registry')
  const { approvalRequests, boqItems, contacts, projectAreas, users } = await import('@/db/schema')
  const { and, eq, like } = await import('drizzle-orm')
  const f = await import('./factories')
  const { createRequest } = await import('@/modules/projects/requests.service')
  const { cancelPo, createPo, sendPo } = await import('@/modules/projects/po.service')
  const { lagosIsoDate } = await import('@/lib/format')

  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
  }
  // Aisha is in `members` from the land fixture; the narrowed type doesn't say so.
  const people: Record<string, { email: string } | undefined> = fixture.members
  const viewer = await passwordUser(db, 'Tobi Adams', 'e2e.procurement.viewer')
  await f.createMember(db, org as Parameters<typeof f.createMember>[1], {
    role: 'viewer',
    user: viewer,
  })
  const storage = createStorage(env)
  const ctxOf = async (email: string) => {
    const [u] = await db.select().from(users).where(eq(users.email, email))
    if (!u) throw new Error(`${email} is missing`)
    return f.contextFor(db, u, org, storage)
  }
  const kunle = await ctxOf(fixture.members.pm.email)
  const halima = await ctxOf(fixture.members.engineer.email)
  const aisha = await ctxOf(people.finance?.email ?? '')

  const vgId = fixture.projects['Victoria Gardens Phase 2']
  if (!vgId) throw new Error('Victoria Gardens Phase 2 is missing')
  const [cement] = await db
    .select({
      id: boqItems.id,
      phaseId: boqItems.phaseId,
      quantity: boqItems.quantity,
      description: boqItems.description,
      unit: boqItems.unit,
    })
    .from(boqItems)
    // The import adds the block to each description: "Cement for foundations, Block A (1)".
    .where(and(eq(boqItems.projectId, vgId), like(boqItems.description, 'Cement for foundations%')))
    .orderBy(boqItems.description)
    .limit(1)
  const [bua] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.organizationId, org.id), eq(contacts.name, 'BUA Distributors Ltd')))
  if (!cement || !bua) throw new Error('The cement item or BUA is missing')
  const [blockA] = await db
    .select({ id: projectAreas.id })
    .from(projectAreas)
    .where(and(eq(projectAreas.projectId, vgId), eq(projectAreas.name, 'Block A')))

  const request = await createRequest(
    halima,
    createRequestInput.parse({
      projectId: vgId,
      neededBy: addDays(fixture.today, 3),
      areaId: blockA?.id ?? null,
      note: 'For the Block A raft',
      lines: [{ boqItemId: cement.id, quantity: '1200' }],
    }),
    fixture.today,
  )
  const draftPo = (quantity: string, deliverInDays = 5) =>
    createPo(
      kunle,
      createPoInput.parse({
        projectId: vgId,
        vendorId: bua.id,
        deliverBy: addDays(fixture.today, deliverInDays),
        lines: [
          {
            boqItemId: cement.id,
            phaseId: cement.phaseId,
            kind: 'goods',
            description: cement.description,
            unit: cement.unit,
            quantity,
            rate: '9800',
          },
        ],
      }),
      fixture.today,
    )
  const send = (po: { id: string; version: number }) =>
    sendPo(
      kunle,
      { id: po.id, expectedVersion: po.version, reason: 'Needed for the Block A raft' },
      fixture.today,
    )
  const draft = await draftPo('100')
  const waiting = await draftPo('2000')
  const waitingSent = await send(waiting)
  const toReject = await draftPo('600')
  const rejectSent = await send(toReject)
  const [pending] = await db
    .select({ id: approvalRequests.id })
    .from(approvalRequests)
    .where(
      and(eq(approvalRequests.organizationId, org.id), eq(approvalRequests.subjectId, toReject.id)),
    )
  if (!pending) throw new Error('The PO to reject has no approval request')
  await decide(
    aisha,
    {
      requestId: pending.id,
      decision: 'reject',
      comment: 'Ask Lekki Building Supplies for a price first',
    },
    approvalPlugins(),
  )
  const toApprove = await draftPo('300', 0)
  const issued = await send(toApprove)
  const toCancel = await draftPo('50')
  await cancelPo(kunle, { id: toCancel.id, reason: 'Ordered by phone instead' })
  const partly = await draftPo('400', 0)
  await send(partly)
  const whole = await draftPo('200', 0)
  await send(whole)
  const { receiveGoodsInput } = await import('@vento/shared')
  const { randomUUID } = await import('node:crypto')
  const { receiveGoods } = await import('@/modules/projects/goods.service')
  const { deliveryNotePhoto } = await import('@/db/seed-receiving')
  const receiveOn = async (po: { id: string; lines: { id: string }[] }, accepted: string) => {
    const now = new Date()
    return receiveGoods(
      halima,
      receiveGoodsInput.parse({
        clientId: randomUUID(),
        expectedUserId: halima.user.id,
        purchaseOrderId: po.id,
        receivedOn: lagosIsoDate(now),
        savedOnDeviceAt: now.toISOString(),
        queued: false,
        signedForBy: halima.user.name,
        lines: [{ poLineId: po.lines[0]?.id ?? '', accepted }],
        photos: [await deliveryNotePhoto(db, halima)],
      }),
      now,
    )
  }
  const partlyGot = await receiveOn(partly, '150')
  const wholeGot = await receiveOn(whole, '200')
  return {
    ...fixture,
    members: { ...fixture.members, viewer: { email: viewer.email, name: viewer.name } },
    boqItemId: cement.id,
    cementBoqQuantity: cement.quantity,
    request: { id: request.id, reference: request.reference, quantity: '1200' },
    pos: {
      draft: { id: draft.id, reference: draft.reference, total: draft.total },
      waiting: { id: waiting.id, reference: waiting.reference, total: waitingSent.po.total },
      rejected: { id: toReject.id, reference: toReject.reference, total: rejectSent.po.total },
      approved: { id: toApprove.id, reference: toApprove.reference, total: issued.po.total },
      cancelled: { id: toCancel.id, reference: toCancel.reference },
      partlyReceived: {
        id: partly.id,
        reference: partly.reference,
        total: partlyGot.po.total,
        receipt: partlyGot.receipt.reference,
      },
      received: {
        id: whole.id,
        reference: whole.reference,
        total: wholeGot.po.total,
        receipt: wholeGot.receipt.reference,
      },
    },
  }
}

/** Vendor bills (Finance slice 8): the procurement fixture, then e2e-bills.ts. */
async function createBillsFixture(more: { lockLastMonth?: boolean } = {}) {
  const fixture = await createProcurementFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const { boqItems, contacts, users } = await import('@/db/schema')
  const { and, eq } = await import('drizzle-orm')
  const f = await import('./factories')
  const { billsWorld } = await import('./e2e-bills')
  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
  }
  const projectId = fixture.projects['Victoria Gardens Phase 2']
  if (!projectId) throw new Error('Victoria Gardens Phase 2 is missing')
  const finance = async (
    name: string,
    prefix: string,
    scope: { projectIds?: string[]; entityIds?: string[] } = {},
  ) => {
    const user = await passwordUser(db, name, prefix)
    await f.createMember(db, org as Parameters<typeof f.createMember>[1], {
      role: 'finance',
      user,
      ...scope,
    })
    return {
      user,
      member: { email: user.email, name, totpSecret: await turnOnTwoStep(user.email) },
    }
  }
  const officer = await finance('Chidinma Eze', 'e2e.bills.officer')
  const limited = await finance('Yinka Afolabi', 'e2e.bills.project', { projectIds: [projectId] })
  const parkview = await finance('Femi Ade', 'e2e.bills.parkview', {
    entityIds: [fixture.entities.parkview.id],
  })
  const storage = createStorage(env)
  const userOf = async (email: string | undefined) => {
    const [u] = await db
      .select()
      .from(users)
      .where(eq(users.email, email ?? ''))
    if (!u) throw new Error(`${email} is missing`)
    return u
  }
  const people: Record<string, { email: string } | undefined> = fixture.members
  const contextOf = async (email: string | undefined) =>
    f.contextFor(db, await userOf(email), org, storage)
  const [boq] = await db.select().from(boqItems).where(eq(boqItems.id, fixture.boqItemId))
  const [bua] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.organizationId, org.id), eq(contacts.name, 'BUA Distributors Ltd')))
  if (!boq || !bua) throw new Error('The cement item or BUA is missing')
  const world = await billsWorld(db, {
    organizationId: org.id,
    organizationName: org.name,
    companies: fixture.entities,
    projectId,
    officer: officer.user,
    aisha: await userOf(people.finance?.email),
    owner: await userOf(people.owner?.email),
    halima: await contextOf(fixture.members.engineer.email),
    kunle: await contextOf(fixture.members.pm.email),
    boq: { id: boq.id, phaseId: boq.phaseId, description: boq.description, unit: boq.unit },
    buaId: bua.id,
    receivedPoId: fixture.pos.received.id,
    partlyPoId: fixture.pos.partlyReceived.id,
    today: fixture.today,
    ...more,
  })
  return {
    ...fixture,
    members: {
      ...fixture.members,
      officer: officer.member,
      projectFinance: limited.member,
      parkviewFinance: parkview.member,
    },
    ...world,
  }
}

/** Taxes (Finance slice 10): the bills fixture with last month open, then e2e-taxes.ts. */
async function createTaxesFixture() {
  const fixture = await createBillsFixture({ lockLastMonth: false })
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const storage = createStorage(env)
  const ctxOf = async (email: string) => {
    const [user] = await db.select().from(users).where(eq(users.email, email))
    if (!user) throw new Error(`No user ${email}`)
    return seedContextOf(db, {
      organizationId: fixture.organizationId,
      grace: { id: user.id, name: user.name, email: user.email },
      storage,
    })
  }
  const members = fixture.members as Record<string, { email: string } | undefined>
  const { taxesWorld } = await import('./e2e-taxes')
  const taxes = await taxesWorld(db, {
    organizationId: fixture.organizationId,
    entityId: fixture.entities.victoria.id,
    officer: await ctxOf(fixture.members.officer.email),
    aisha: await ctxOf(members.finance?.email ?? ''),
    owner: await ctxOf(members.owner?.email ?? ''),
    vendors: fixture.vendors,
    today: fixture.today,
  })
  return { ...fixture, taxes }
}

/** Paystack (Finance slice 11): the receipts fixture, then e2e-paystack.ts. */
async function createPaystackFixture() {
  const fixture = await createReceiptsFixture()
  const { db } = await import('@/db/client')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const { users } = await import('@/db/schema')
  const { eq } = await import('drizzle-orm')
  const { syncSystemRoles } = await import('@/access/system-roles')
  const f = await import('./factories')
  const people: Record<string, { email: string } | undefined> = fixture.members
  const person = async (email: string | undefined) => {
    const [u] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email ?? ''))
    if (!u) throw new Error(`The paystack fixture is missing ${email}`)
    return u
  }
  const { paystackWorld } = await import('./e2e-paystack')
  const paystack = await paystackWorld(db, {
    organizationId: fixture.organizationId,
    grace: await person(people.sales?.email),
    owner: await person(people.owner?.email),
    storage: createStorage(env),
  })
  const org = {
    id: fixture.organizationId,
    name: fixture.organizationName,
    roleIds: await syncSystemRoles(db, fixture.organizationId),
  } as Parameters<typeof f.createMember>[1]
  const viewer = await passwordUser(db, 'Chioma Obi', 'e2e.paystack.viewer')
  await f.createMember(db, org, { role: 'viewer', user: viewer })
  const limited = await passwordUser(db, 'Ifeanyi Okafor', 'e2e.paystack.limited')
  await f.createMember(db, org, {
    role: 'finance',
    user: limited,
    entityIds: [fixture.entities.lekki.id],
  })
  return {
    ...fixture,
    paystack,
    members: {
      ...fixture.members,
      viewer: { email: viewer.email, name: viewer.name },
      oneCompany: {
        email: limited.email,
        name: limited.name,
        totpSecret: await turnOnTwoStep(limited.email),
      },
    },
  }
}

async function paystackStateFixture(
  organizationId: string | undefined,
  args: (string | undefined)[],
) {
  if (!organizationId) throw new Error('Use: paystack-state <organizationId> <state> …')
  const { db } = await import('@/db/client')
  const { paystackState } = await import('./e2e-paystack')
  return paystackState(db, organizationId, args)
}

/**
 * BoQ and budget states the golden thread doesn't have (slice 3). Original budgets are fixed
 * once kept (a trigger), so nothing is reset: each scenario adds a fresh project to the given
 * organization (a projects or site-diary fixture's), through the real services as its owner.
 * - `unbaselined`: "Ikoyi Court", in construction with a three-item BoQ (₦1,250,000,000) and no
 *   original budget, as a project that started before its BoQ (Keep as original budget).
 */
async function costsFixture(organizationId: string | undefined, scenario: string | undefined) {
  if (!organizationId || scenario !== 'unbaselined') {
    throw new Error('Use: costs <organizationId> unbaselined')
  }
  const { db } = await import('@/db/client')
  const { createProjectInput, addBoqItemInput } = await import('@vento/shared')
  const { members, roles, users, entities } = await import('@/db/schema')
  const { and, eq, isNull } = await import('drizzle-orm')
  const { contextFor } = await import('./factories')
  const { createProject } = await import('@/modules/projects/project-create.service')
  const { setProjectStatus } = await import('@/modules/projects/project-changes.service')
  const { addBoqItem } = await import('@/modules/projects/boq.service')
  const [owner] = await db
    .select({ user: users })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(
      and(
        eq(members.organizationId, organizationId),
        eq(members.status, 'active'),
        eq(roles.key, 'owner'),
      ),
    )
    .limit(1)
  const [company] = await db
    .select({ id: entities.id })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), isNull(entities.archivedAt)))
    .limit(1)
  if (!owner || !company) throw new Error('The organization needs an owner and a company')
  const ctx = await contextFor(db, owner.user, { id: organizationId })
  const { lagosIsoDate } = await import('@/lib/format')
  const today = lagosIsoDate(new Date())
  let project = await createProject(
    ctx,
    createProjectInput.parse({
      name: 'Ikoyi Court',
      entityId: company.id,
      type: 'residential_estate',
      state: 'Lagos',
      lga: 'Eti-Osa',
      area: 'Ikoyi',
      plannedStartOn: today,
      plannedHandoverOn: `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`,
    }),
  )
  // Into construction with no BoQ, so nothing is kept (question 7); the BoQ comes after.
  for (const status of ['approved', 'in_construction'] as const) {
    project = await setProjectStatus(ctx, {
      id: project.id,
      expectedVersion: project.version,
      status,
    })
  }
  const phase = (key: string) => {
    const found = project.phases.find((p) => p.phase === key)
    if (!found) throw new Error(`Ikoyi Court has no ${key}`)
    return found.id
  }
  const lines = [
    {
      phase: 'substructure',
      description: 'Piling to 18 m',
      unit: 'nr',
      quantity: '120',
      rate: '2500000',
    },
    {
      phase: 'superstructure',
      description: 'Reinforced concrete frame',
      unit: 'm³',
      quantity: '2500',
      rate: '250000',
    },
    {
      phase: 'finishing',
      description: 'Finishes provisional sum',
      unit: 'sum',
      quantity: '1',
      rate: '325000000',
    },
  ]
  for (const { phase: key, ...line } of lines) {
    await addBoqItem(
      ctx,
      addBoqItemInput.parse({ projectId: project.id, phaseId: phase(key), ...line }),
    )
  }
  return { projectId: project.id, name: project.name, total: '1250000000.00' }
}

async function main() {
  const { assertLocalOnly } = await import('@/lib/local-only')
  const { env } = await import('@/env')
  // Fixtures make accounts with a known password: never against a real database.
  assertLocalOnly({ ...env, CI: process.env.CI })
  const [name, arg, arg2, arg3, arg4] = process.argv.slice(2)
  const runs: Record<string, () => Promise<unknown>> = {
    member: createMember,
    unverified: createUnverified,
    'half-onboarded': () => createHalfOnboarded(arg),
    invitation: () => createInvitationFixture(arg),
    'reset-by-admin': createResetByAdmin,
    'age-session': () => ageSession(arg),
    team: createTeam,
    'multi-org': createMultiOrg,
    'set-role': () => setRole(arg, arg2),
    'remove-member': () => removeMemberFixture(arg),
    'team-scoped': createTeamScoped,
    'starter-team': () => createStarterTeam(arg),
    'team-invitation': () => createTeamInvitation(arg, arg2, arg3),
    plans: publishPlans,
    'starter-org': createStarterOrg,
    'org-group': () => orgGroup(arg, arg2),
    'org-override': () => orgOverride([arg, arg2, arg3, arg4]),
    'org-trial': () => orgTrial(arg, arg2, arg3),
    'org-release': () => orgRelease(arg, arg2),
    companies: () => createCompanies(arg),
    'custom-role': () => createCustomRoleFixture(arg),
    'role-editor': createRoleEditor,
    'approvals-team': () => createApprovalsTeam(arg === 'pending'),
    'no-company': createNoCompany,
    'security-team': createSecurityTeam,
    'fill-passkeys': () => fillPasskeys(arg, arg2),
    'expire-grace': () => expireGrace(arg),
    'age-reauth': () => ageReauth(arg),
    'session-expiry': () => sessionExpiry(arg),
    'force-reset': () => forceReset(arg),
    'super-admin': () => createSuperAdminFixture(arg),
    'staff-invitation': () => staffInvitationFixture(arg, arg2),
    'customer-account': () => customerAccount(arg),
    'age-staff-invitation': () => ageStaffInvitation(arg, arg2),
    'expire-staff-invitations': () => expireStaffInvitations(),
    dashboard: () => dashboardFixture(arg),
    'age-console': () => ageConsole(arg, arg2),
    'age-second-factor': () => ageSecondFactor(arg),
    'age-passkeys': () => agePasskeys(arg),
    'flag-stage': () => flagStage(arg, arg2),
    'platform-activity': () => platformActivity(arg),
    land: () => createLandFixture(arg),
    projects: createProjectsFixture,
    'site-diary': () => createSiteDiaryFixture(arg),
    vendors: createVendorsFixture,
    procurement: createProcurementFixture,
    bills: createBillsFixture,
    taxes: createTaxesFixture,
    paystack: createPaystackFixture,
    'paystack-state': () => paystackStateFixture(arg, [arg2, arg3, arg4, process.argv[7]]),
    sales: createSalesFixture,
    buyers: createBuyersFixture,
    subscriptions: createSubscriptionsFixture,
    receipts: () => createReceiptsFixture(arg),
    'bank-accounts-shown': () => bankAccountsShownFixture(arg, arg2),
    allocations: () => createAllocationsFixture(arg),
    'period-lock': () => createPeriodLockFixture(arg),
    'fx-rates': () => createFxRatesFixture(arg),
    'fx-revaluation': createFxRevaluationFixture,
    ask: createAskFixture,
    costs: () => costsFixture(arg, arg2),
  }
  const run = name ? runs[name] : undefined
  if (!run) throw new Error(`Unknown fixture "${name}". Use: ${Object.keys(runs).join(', ')}`)
  process.stdout.write(`${JSON.stringify(await run())}\n`)
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error)
    process.exit(1)
  },
)
