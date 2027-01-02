import type { SystemRoleKey } from '../access/default-roles'
import type { PermissionModule } from '../access/permissions'
import type { FeatureKey } from '../features/catalog'

// Metadata only (decision 0024): the web shows labels and chips from here, and the API's
// plug-in registry must have exactly these keys (tested there). No server code in this file.

/** What the detail's primary button needs to name the effect ("Make Aisha Bello an owner"). */
export type ApproveLabelInput = {
  title: string
  recordLabel: string
  amountText: string | null
  /** The plug-in's own words for the effect ("Clear caveat and unblock sales"), when it gave any. */
  actionLabel?: string | null
}

/** A default rule, by built-in role keys; turned into role ids per organization. */
export type DefaultApprovalRule = {
  /** "Over" this NGN amount (decimal string); null = any amount. */
  minAmount: string | null
  /** 1–3 steps, each one or more built-in roles. */
  steps: readonly (readonly SystemRoleKey[])[]
}

export type ApprovalActionMeta = {
  /** Approvers need Approve in this module; the audit and inbox file the request here. */
  module: PermissionModule
  /**
   * The feature the action belongs to: its rules show (and can be written) only where the
   * organization has it. null for platform actions, available everywhere.
   */
  feature: FeatureKey | null
  /** Imperative, for the rules page and the rule sheet's Action list. */
  label: string
  /** The action as a subject, for refusals: "Clearing an encumbrance needs an approval rule…". */
  doing: string
  /** The inbox row's type chip. */
  chip: string
  /** Rules may say "Over ₦X" only when the action carries an amount. */
  hasAmount: boolean
  /** Approving asks once more, with the amount (payroll, payment out). */
  irreversible: boolean
  /**
   * Approving asks the approver to confirm the summary's statement (its `confirm`), and the
   * decision carries `attested: true`, refused without it and audited with it (Paystack's
   * processor notice, plan finance-slice-11 §13 Q1). Not a claim that the action can't be undone.
   */
  confirmOnApprove?: true
  /**
   * Some step has nobody eligible (the maker, the excluded and anyone needed for another step
   * don't count): go ahead and mark the audit entry, or refuse before saving anything.
   * `sole_owner`: go ahead only when the maker is the organization's only active owner, and
   * refuse while any other owner exists, so demoting or limiting the other owners can't be used
   * to make an owner with nobody watching (security M1).
   */
  whenNoApprover: 'proceed' | 'refuse' | 'sole_owner'
  /**
   * No rule matches (decision 0026): `run` goes ahead at once, so owners can switch approval off
   * (decision 0024); `refuse` refuses before anything is saved, for actions that must never run
   * on one person's word.
   */
  whenNoRule: 'run' | 'refuse'
  /** Fixed text in the rules table's Extra condition column; null = none. */
  extraCondition: string | null
  /**
   * Another action whose rules this one uses, so it can't be used to dodge them (inviting an
   * owner instead of making one). Such an action has no rules or defaults of its own.
   */
  rulesFrom: ApprovalActionKey | null
  approveLabel: (s: ApproveLabelInput) => string
  defaults: readonly DefaultApprovalRule[]
  /**
   * The action works at company level only (decision 0060: Accounting is never project-scoped),
   * so a member limited to projects can't approve it, see it in the inbox or be emailed about it,
   * whatever their role, even though the request names no project.
   */
  companyLevel?: true
}

export const APPROVAL_ACTION_KEYS = [
  'access.role.update',
  'access.member.make_owner',
  'access.invitation.owner',
  'land.encumbrance.clear',
  'projects.boq.change',
  'projects.po.approve',
  'sales.price_list.approve',
  'sales.discount.approve',
  'finance.receipt.reverse',
  'sales.subscription.end',
  'sales.schedule.reschedule',
  'finance.opening_balances.post',
  'finance.journal.post',
  'finance.period.reopen',
  'finance.bill.approve',
  'finance.bill.void',
  'finance.bill_payment.reverse',
  'finance.wht_remittance.reverse',
  'finance.paystack.connect',
  'finance.bank_account.show',
] as const
export type ApprovalActionKey = (typeof APPROVAL_ACTION_KEYS)[number]

export const APPROVAL_ACTIONS: Readonly<Record<ApprovalActionKey, ApprovalActionMeta>> = {
  'access.role.update': {
    module: 'settings',
    feature: null,
    label: "Change a role's permissions",
    doing: "Changing a role's permissions",
    chip: 'Roles',
    hasAmount: false,
    irreversible: false,
    whenNoApprover: 'proceed',
    whenNoRule: 'run',
    extraCondition: "Can't give access the approver doesn't have",
    rulesFrom: null,
    approveLabel: () => 'Approve role change',
    defaults: [{ minAmount: null, steps: [['owner', 'admin']] }],
  },
  'access.member.make_owner': {
    module: 'settings',
    feature: null,
    label: 'Make someone an owner',
    doing: 'Making someone an owner',
    chip: 'Owners',
    hasAmount: false,
    irreversible: false,
    whenNoApprover: 'sole_owner',
    whenNoRule: 'run',
    extraCondition: 'Not the person being made an owner',
    rulesFrom: null,
    approveLabel: (s) => `Make ${s.recordLabel} an owner`,
    defaults: [{ minAmount: null, steps: [['owner']] }],
  },
  'access.invitation.owner': {
    module: 'settings',
    feature: null,
    label: 'Invite someone as an owner',
    doing: 'Inviting someone as an owner',
    chip: 'Owners',
    hasAmount: false,
    irreversible: false,
    whenNoApprover: 'sole_owner',
    whenNoRule: 'run',
    extraCondition: null,
    // Plan question 2: covered by "Make someone an owner", so inviting can't bypass it.
    rulesFrom: 'access.member.make_owner',
    approveLabel: (s) => `Invite ${s.recordLabel} as an owner`,
    defaults: [],
  },
  // Land & title slice 2: clearing unblocks sales, so it never runs on one person's word, even
  // when the rule is deleted or narrowed (decision 0026).
  'land.encumbrance.clear': {
    module: 'land',
    feature: 'land',
    label: 'Clear an encumbrance',
    doing: 'Clearing an encumbrance',
    chip: 'Land',
    hasAmount: false,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: null,
    rulesFrom: null,
    approveLabel: (s) => s.actionLabel ?? 'Clear encumbrance',
    defaults: [{ minAmount: null, steps: [['land_legal', 'finance', 'admin'], ['owner']] }],
  },
  // Projects & site slice 4 PR 1 (decision 0038): once a project's original budget is kept, a
  // BoQ change that moves money waits. Owners can narrow or remove the rule (`run`); a developer
  // with one owner can still work (`sole_owner`).
  'projects.boq.change': {
    module: 'projects',
    feature: 'projects.costs',
    label: 'Change the BoQ after the original budget is kept',
    doing: 'Changing the BoQ after the original budget is kept',
    chip: 'Budget',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'sole_owner',
    whenNoRule: 'run',
    extraCondition: 'Only changes that move money, once the original budget is kept',
    rulesFrom: null,
    approveLabel: (s) => s.actionLabel ?? 'Approve budget change',
    defaults: [{ minAmount: null, steps: [['owner', 'admin']] }],
  },
  // Projects & site slice 4 PR 4: a purchase order commits money to a vendor. Owners can narrow
  // or remove the rules (`run`: under the lowest threshold a PO is issued at once); a PO never
  // goes out on the maker's word when a rule applies and nobody else can approve (`refuse`).
  'projects.po.approve': {
    module: 'projects',
    feature: 'projects.procurement',
    label: 'Approve a purchase order',
    doing: 'Issuing a purchase order',
    chip: 'Purchase order',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'run',
    extraCondition: 'Not whoever sent it',
    rulesFrom: null,
    approveLabel: (s) => (s.amountText ? `Approve ${s.amountText} PO` : 'Approve PO'),
    defaults: [
      { minAmount: '5000000.00', steps: [['finance']] },
      { minAmount: '20000000.00', steps: [['finance'], ['owner']] },
    ],
  },
  // Sales & CRM slice 1 (decision 0040): a price list is what every quote reads, so Finance
  // approves it. Owners can narrow or remove the rule (`run`); a list never goes current on the
  // maker's word while a rule applies and nobody else can approve (`refuse`).
  'sales.price_list.approve': {
    module: 'sales',
    feature: 'sales',
    label: 'Change a price list',
    doing: 'Changing a price list',
    chip: 'Prices',
    hasAmount: false,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'run',
    extraCondition: 'Not whoever drafted or changed it',
    rulesFrom: null,
    approveLabel: (s) => `Approve ${s.recordLabel}`,
    defaults: [{ minAmount: null, steps: [['finance']] }],
  },
  // Sales slice 3 (plan §6): a discount above the organization's limit. The unit is held for the
  // buyer while it waits; the subscription is created by the last approval, re-checked then.
  'sales.discount.approve': {
    module: 'sales',
    feature: 'sales',
    label: 'Give a discount above the limit',
    doing: 'Giving a discount above the limit',
    chip: 'Discounts',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'run',
    extraCondition: 'Not whoever asked for it',
    rulesFrom: null,
    approveLabel: (s) => (s.amountText ? `Approve ${s.amountText} discount` : 'Approve discount'),
    defaults: [{ minAmount: null, steps: [['owner']] }],
  },
  // Payments slice 2 (plan §6): money comes off a buyer's balance, so it never runs on one
  // person's word, even with the rule deleted (decision 0026), and never with nobody else to
  // approve. The person who recorded the receipt can't approve its reversal.
  'finance.receipt.reverse': {
    module: 'finance',
    feature: 'finance',
    label: 'Reverse a receipt',
    doing: 'Reversing a receipt',
    chip: 'Receipts',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever recorded it',
    rulesFrom: null,
    approveLabel: (s) =>
      s.amountText ? `Approve reversal of ${s.amountText}` : 'Approve reversal',
    defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
  },
  // Sales slice 7 (plan §4, decision 0051): ending a sale with money received works out a refund
  // and gives the unit back, so it never runs on one person's word (even with the rule deleted)
  // and never with nobody else to approve. Finance then Owner by default. Nothing received ends at
  // once, without a request.
  'sales.subscription.end': {
    module: 'sales',
    feature: 'sales',
    label: 'Cancel or default a subscription',
    doing: 'Cancelling or defaulting a subscription',
    chip: 'Endings',
    hasAmount: true,
    irreversible: true,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever asked for it',
    rulesFrom: null,
    approveLabel: (s) =>
      s.title.startsWith('Default') ? 'Approve default' : 'Approve cancellation',
    defaults: [{ minAmount: null, steps: [['finance'], ['owner']] }],
  },
  // Sales slice 8 (plan §4, decisions 0053 and 0054): a reschedule wipes arrears off Overdue
  // buyers and stops the chase, so it never runs on one person's word (owner question 3: refused
  // with no rule) and never with nobody else to approve. Finance by default; the maker never.
  // Not irreversible: a plan can be rescheduled again.
  'sales.schedule.reschedule': {
    module: 'sales',
    feature: 'finance',
    label: 'Reschedule a payment plan',
    doing: 'Rescheduling a payment plan',
    chip: 'Reschedules',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever asked for it',
    rulesFrom: null,
    approveLabel: () => 'Approve new schedule',
    defaults: [{ minAmount: null, steps: [['finance']] }],
  },
  // Finance slice 3 (plan §7, decision 0057): posting opening balances starts a company's books
  // for good, so it never runs on one person's word (refused with no rule) and approving asks
  // once with the amount. Owner by default; a company with one owner can still start its books
  // (`sole_owner`, marked in the audit trail).
  'finance.opening_balances.post': {
    module: 'accounting',
    companyLevel: true,
    feature: 'finance.ledger',
    label: 'Post opening balances',
    doing: 'Posting opening balances',
    chip: 'Books',
    hasAmount: true,
    irreversible: true,
    whenNoApprover: 'sole_owner',
    whenNoRule: 'refuse',
    extraCondition: null,
    rulesFrom: null,
    approveLabel: () => 'Approve opening balances',
    defaults: [{ minAmount: null, steps: [['owner']] }],
  },
  // Finance slice 5 (plan §6, decision 0074): a manual journal posts only on someone else's
  // approval, never on one person's word, and its reversal goes through the same rule. Reverse
  // exists, so approving is one click on a button that already names the amount.
  'finance.journal.post': {
    module: 'accounting',
    companyLevel: true,
    feature: 'finance.ledger',
    label: 'Post a manual journal',
    doing: 'Posting a manual journal',
    chip: 'Journals',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever drafted it',
    rulesFrom: null,
    approveLabel: (s) =>
      s.title.startsWith('Reverse')
        ? 'Approve reversal'
        : s.amountText
          ? `Approve ${s.amountText} journal`
          : 'Approve journal',
    defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
  },
  // Finance slice 6 (plan §6, decisions 0063 and 0075): locking only restricts, so it needs no
  // approval; reopening changes figures the outside accountant already has, so it does. A sole
  // owner confirms their own (audited as such); with no rule it's refused.
  'finance.period.reopen': {
    module: 'accounting',
    companyLevel: true,
    feature: 'finance.close',
    label: 'Reopen a month',
    doing: 'Reopening a month',
    chip: 'Books',
    hasAmount: false,
    irreversible: false,
    whenNoApprover: 'sole_owner',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever asked for it',
    rulesFrom: null,
    approveLabel: (s) => (s.actionLabel ? `Approve: ${s.actionLabel}` : 'Approve reopening'),
    defaults: [{ minAmount: null, steps: [['owner']] }],
  },
  // Finance slice 8 (plan §2 rule 11, §6): a bill posts to trade payables only on someone else's
  // approval, never on one person's word. Whoever made or changed it can't approve it. Void
  // exists (it posts the mirror), so approving is one click on a button that names the amount.
  'finance.bill.approve': {
    module: 'finance',
    companyLevel: true,
    feature: 'finance.vendor_bills',
    label: 'Approve a bill',
    doing: 'Approving a bill',
    chip: 'Bills',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever made or changed it',
    rulesFrom: null,
    approveLabel: (s) => (s.amountText ? `Approve ${s.amountText} bill` : 'Approve bill'),
    defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
  },
  // Finance slice 8 PR 5 (decision 0082, owner 29 Dec): voiding an approved bill takes its entry
  // out of the books with a mirror, so it needs a second person, as approving it did. Drafts and
  // waiting bills post nothing and keep the direct void. Refused with no rule; never the asker.
  'finance.bill.void': {
    module: 'finance',
    companyLevel: true,
    feature: 'finance.vendor_bills',
    label: 'Void an approved bill',
    doing: 'Voiding an approved bill',
    chip: 'Bills',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever asked for it',
    rulesFrom: null,
    approveLabel: (s) => (s.amountText ? `Void ${s.amountText} bill` : 'Approve void'),
    defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
  },
  // Finance slice 9 PR 3 (decision 0084, owner 29 Dec): reversing a bill payment puts a paid debt
  // back on the books and takes WHT off what is owed to the tax office, so it never runs on one
  // person's word (refused with no rule) and never with nobody else to approve. Neither the asker
  // nor whoever recorded the payment approves it. The amount is what the payment settled.
  'finance.bill_payment.reverse': {
    module: 'finance',
    companyLevel: true,
    feature: 'finance.vendor_bills',
    label: 'Reverse a bill payment',
    doing: 'Reversing a bill payment',
    chip: 'Bills',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever asked or recorded it',
    rulesFrom: null,
    approveLabel: (s) =>
      s.amountText ? `Approve reversal of ${s.amountText}` : 'Approve reversal',
    defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
  },
  // Decision 0086: a wrong WHT remittance is corrected only by a reversal someone else approves;
  // it cancels the remittance's credit notes and puts its payments back to remit.
  'finance.wht_remittance.reverse': {
    module: 'finance',
    companyLevel: true,
    feature: 'finance.tax',
    label: 'Reverse a WHT remittance',
    doing: 'Reversing a WHT remittance',
    chip: 'Taxes',
    hasAmount: true,
    irreversible: false,
    whenNoApprover: 'refuse',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever asked or recorded it',
    rulesFrom: null,
    approveLabel: (s) =>
      s.amountText ? `Approve reversal of ${s.amountText}` : 'Approve reversal',
    defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
  },
  // Finance slice 11 (decisions 0061, 0087; spec Q12, Q18): a company's Paystack account goes
  // live, or its settlement account changes, only on the Owner's approval. Refused with no rule;
  // a sole owner may approve their own (audited as such); otherwise never the asker. Approving
  // asks the Owner to confirm buyers were told Paystack holds their details (plan §13 Q1): an
  // attestation, recorded with the decision. Not irreversible: Disconnect undoes it.
  'finance.paystack.connect': {
    module: 'finance',
    companyLevel: true,
    feature: 'finance.paystack',
    label: 'Connect or change Paystack',
    doing: 'Connecting or changing Paystack',
    chip: 'Paystack',
    hasAmount: false,
    irreversible: false,
    confirmOnApprove: true,
    whenNoApprover: 'sole_owner',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever asked for it',
    rulesFrom: null,
    approveLabel: (s) => s.actionLabel ?? 'Approve connection',
    defaults: [{ minAmount: null, steps: [['owner']] }],
  },
  // Three ways to get paid B7 (decision 0098, owner 1 Jan 2027): adding a bank account shown on
  // letters, changing one buyers see, and turning *Show on letters* on wait for the Owner, because
  // one person could otherwise send buyers' money to another account. Modelled on Connect: refused
  // with no rule, never the asker, a sole owner goes ahead (audited, the others emailed). Turning
  // it off, a hidden account's edits and the statement import's settings stay instant.
  'finance.bank_account.show': {
    module: 'finance',
    companyLevel: true,
    feature: 'finance',
    label: 'Change the bank details buyers see',
    doing: 'Changing the bank details buyers see',
    chip: 'Bank account',
    hasAmount: false,
    irreversible: false,
    whenNoApprover: 'sole_owner',
    whenNoRule: 'refuse',
    extraCondition: 'Not whoever asked for it',
    rulesFrom: null,
    approveLabel: (s) => s.actionLabel ?? 'Approve bank details',
    defaults: [{ minAmount: null, steps: [['owner']] }],
  },
}

/** Actions a member limited to projects never approves or sees (decision 0060). */
export const COMPANY_LEVEL_ACTION_KEYS: readonly ApprovalActionKey[] = APPROVAL_ACTION_KEYS.filter(
  (key) => APPROVAL_ACTIONS[key].companyLevel === true,
)

export function isApprovalActionKey(value: string): value is ApprovalActionKey {
  return (APPROVAL_ACTION_KEYS as readonly string[]).includes(value)
}

/** The action whose rules apply to `key`: itself, or the one named in `rulesFrom`. */
export function ruleActionKey(key: ApprovalActionKey): ApprovalActionKey {
  return APPROVAL_ACTIONS[key].rulesFrom ?? key
}

/** Actions an owner can write rules for (the rule sheet's Action list), in catalog order. */
export const RULE_ACTION_KEYS: readonly ApprovalActionKey[] = APPROVAL_ACTION_KEYS.filter(
  (k) => APPROVAL_ACTIONS[k].rulesFrom === null,
)
