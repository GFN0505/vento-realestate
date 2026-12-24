import { implement } from '@orpc/server'
import { contract } from '@vento/shared'
import type { BaseContext } from '@/context'
import { accessRouter } from '@/modules/access/access.router'
import { accountRouter } from '@/modules/account/account.router'
import { approvalRulesRouter } from '@/modules/approval-rules/approval-rules.router'
import { approvalsRouter } from '@/modules/approvals/approvals.router'
import { auditRouter } from '@/modules/audit/audit.router'
import { brandingRouter } from '@/modules/branding/branding.router'
import { checklistRouter } from '@/modules/checklist/checklist.router'
import { entitiesRouter } from '@/modules/entities/entities.router'
import { filesRouter } from '@/modules/files/files.router'
import { healthRouter } from '@/modules/health/health.router'
import { invitationsRouter } from '@/modules/invitations/invitations.router'
import { landRouter } from '@/modules/land/land.router'
import { accountingRouter } from '@/modules/ledger/accounting.router'
import { membersRouter } from '@/modules/members/members.router'
import { onboardingRouter } from '@/modules/onboarding/onboarding.router'
import { organizationRouter } from '@/modules/organization/organization.router'
import { financeRouter } from '@/modules/payments/payments.router'
import { projectsRouter } from '@/modules/projects/projects.router'
import { rolesRouter } from '@/modules/roles/roles.router'
import { salesRouter } from '@/modules/sales/sales.router'
import { teamRouter } from '@/modules/team/team.router'
import { CONSOLE_PUBLIC_PROCEDURES, consoleRouter } from '@/platform/console/console.router'

/**
 * The app surface's router: every customer procedure. The console lives only on the console
 * surface's router (decision 0067), so a console call on the customer host is "no such route".
 * Checked against the customer contract alone, which has no `console`.
 */
export const appRouter = implement(contract).$context<BaseContext>().router({
  health: healthRouter,
  account: accountRouter,
  onboarding: onboardingRouter,
  organization: organizationRouter,
  entities: entitiesRouter,
  roles: rolesRouter,
  members: membersRouter,
  invitations: invitationsRouter,
  access: accessRouter,
  team: teamRouter,
  checklist: checklistRouter,
  approvals: approvalsRouter,
  approvalRules: approvalRulesRouter,
  audit: auditRouter,
  branding: brandingRouter,
  files: filesRouter,
  land: landRouter,
  projects: projectsRouter,
  sales: salesRouter,
  finance: financeRouter,
  accounting: accountingRouter,
})
export type Router = typeof appRouter

/**
 * Procedures that answer without a session, across both surfaces (decision 0067): the app
 * router's, plus the console surface's public staff sign-up (`console.join.get` and
 * `console.join.start`, which only the admin host serves). Everything else must return
 * UNAUTHORIZED.
 */
export const PUBLIC_PROCEDURES = [
  'health.check',
  'account.passwordResetInfo',
  'invitations.preview',
  'invitations.acceptAsNewUser',
  'invitations.decline',
  ...CONSOLE_PUBLIC_PROCEDURES,
] as const

/**
 * Personal procedures the console surface also serves: My account and two-step set-up use them,
 * and they read nothing about any organization. Add to this list deliberately; the router walk in
 * procedure-guard.test.ts checks the console surface holds exactly these plus `console.*`.
 */
export const CONSOLE_SURFACE_PERSONAL = [
  'health.check',
  'account.me',
  'account.passwordResetInfo',
  'account.security',
  'account.confirmPassword',
  'account.updateName',
  'account.passkeys.rename',
  'account.passkeys.remove',
  'account.sessions.list',
  'account.sessions.revoke',
  'account.sessions.revokeOthers',
] as const

/**
 * The console surface's router (decision 0067): the console and the personal list above, and no
 * customer procedure at all, so a session on the admin host can't reach customer data by route.
 */
export const consoleSurfaceRouter = {
  health: healthRouter,
  account: {
    me: accountRouter.me,
    passwordResetInfo: accountRouter.passwordResetInfo,
    security: accountRouter.security,
    confirmPassword: accountRouter.confirmPassword,
    updateName: accountRouter.updateName,
    passkeys: accountRouter.passkeys,
    sessions: accountRouter.sessions,
  },
  console: consoleRouter,
}
