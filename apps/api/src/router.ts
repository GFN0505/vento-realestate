import { askRouter } from '@/ai/ask/ask.router'
import { accessRouter } from '@/modules/access/access.router'
import { accountRouter } from '@/modules/account/account.router'
import { approvalRulesRouter } from '@/modules/approval-rules/approval-rules.router'
import { approvalsRouter } from '@/modules/approvals/approvals.router'
import { auditRouter } from '@/modules/audit/audit.router'
import { brandingRouter } from '@/modules/branding/branding.router'
import { checklistRouter } from '@/modules/checklist/checklist.router'
import { entitiesRouter } from '@/modules/entities/entities.router'
import { filesRouter } from '@/modules/files/files.router'
import { paystackRouter } from '@/modules/finance/paystack/paystack.router'
import { statementsRouter } from '@/modules/finance/statements/statements.router'
import { healthRouter } from '@/modules/health/health.router'
import { invitationsRouter } from '@/modules/invitations/invitations.router'
import { landRouter } from '@/modules/land/land.router'
import { accountingRouter } from '@/modules/ledger/accounting.router'
import { membersRouter } from '@/modules/members/members.router'
import { onboardingRouter } from '@/modules/onboarding/onboarding.router'
import { organizationRouter } from '@/modules/organization/organization.router'
import { financeRouter } from '@/modules/payments/payments.router'
import { transferNoticesRouter } from '@/modules/payments/transfer-notices/transfer-notices.router'
import { projectsRouter } from '@/modules/projects/projects.router'
import { rolesRouter } from '@/modules/roles/roles.router'
import { salesRouter } from '@/modules/sales/sales.router'
import { teamRouter } from '@/modules/team/team.router'
import { os } from '@/orpc'
import { CONSOLE_PUBLIC_PROCEDURES, consoleRouter } from '@/platform/console/console.router'

/**
 * The app surface's router: every customer procedure. During the transition (console-own-app
 * plan, PR 3) it still holds `console`, because the web app serves `/console` until PR 4, which
 * removes that line together with switching on CONSOLE_ON_ADMIN_HOST.
 */
export const appRouter = os.router({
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
  payments: transferNoticesRouter,
  accounting: accountingRouter,
  paystack: paystackRouter,
  statements: statementsRouter,
  ask: askRouter,
  console: consoleRouter,
})
export type Router = typeof appRouter

/** Procedures that answer without a session. Everything else must return UNAUTHORIZED. */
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
