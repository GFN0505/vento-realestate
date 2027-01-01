import {
  accessContract,
  invitationsContract,
  membersContract,
  rolesContract,
} from './access/contract'
import { accountContract } from './account/contract'
import { approvalRulesContract, approvalsContract } from './approvals/contract'
import { askContract } from './ask/contract'
import { auditContract } from './audit/contract'
import { brandingContract } from './brand/contract'
import { filesContract } from './files/contract'
import { healthContract } from './health/contract'
import { landContract } from './land/contract'
import { accountingContract } from './ledger/contract'
import { entitiesContract, onboardingContract, organizationContract } from './organization/contract'
import { financeContract } from './payments/contract'
import { paymentsContract } from './payments/transfer-notices-contract'
import { paystackContract } from './paystack/contract'
import { projectsContract } from './projects/contract'
import { salesContract } from './sales/contract'
import { statementsContract } from './statements/contract'
import { checklistContract, teamContract } from './team/contract'

/** The whole API surface. The server implements it and the web client calls it. */
export const contract = {
  health: healthContract,
  account: accountContract,
  onboarding: onboardingContract,
  organization: organizationContract,
  entities: entitiesContract,
  roles: rolesContract,
  members: membersContract,
  invitations: invitationsContract,
  access: accessContract,
  team: teamContract,
  checklist: checklistContract,
  approvals: approvalsContract,
  approvalRules: approvalRulesContract,
  audit: auditContract,
  branding: brandingContract,
  files: filesContract,
  land: landContract,
  projects: projectsContract,
  sales: salesContract,
  finance: financeContract,
  /** Three ways to get paid B3: transfer notices ("I've sent it"). */
  payments: paymentsContract,
  accounting: accountingContract,
  paystack: paystackContract,
  statements: statementsContract,
  ask: askContract,
}
export type Contract = typeof contract
