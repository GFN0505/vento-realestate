import type { AskLinkKey, FeatureKey, PermissionModule } from '@vento/shared'

// Every help article's area (spec "How it works" 6): the features it needs (all of them), the
// module whose View opens its page (null: anyone in the organization), and the page Ask links
// to (an ASK_LINKS key; null when that page isn't one Ask links to). A test fails when an
// article under docs/help isn't here, or an entry has no article. Paths are relative to
// docs/help, without README.md.

export type HelpArea = {
  features: readonly FeatureKey[]
  module: PermissionModule | null
  link: AskLinkKey | null
}

const area = (
  features: readonly FeatureKey[],
  module: PermissionModule | null,
  link: AskLinkKey | null = null,
): HelpArea => ({ features, module, link })

export const HELP_CATALOG: Readonly<Record<string, HelpArea>> = {
  'ai/ask-about-a-parcel-or-project.md': area(['ai.ask'], 'ai'),
  'ai/ask-about-a-sale-or-unit.md': area(['ai.ask', 'sales'], 'sales', 'subscriptions'),
  'ai/ask-about-your-business.md': area(['ai.ask'], 'ai'),

  'compliance/record-and-verify-kyc.md': area(['sales'], 'sales', 'subscriptions'),

  'finance/add-bank-accounts.md': area(['finance'], 'finance', 'finance_overview'),
  // Bills have no page Ask links to yet; the overview's You owe opens them.
  'finance/bills.md': area(['finance.vendor_bills'], 'finance', 'finance_overview'),
  // Paystack: Settings → Integrations isn't a page Ask links to yet.
  'finance/buyer-virtual-accounts.md': area(['finance.paystack'], 'finance'),
  'finance/chart-of-accounts.md': area(['finance.ledger'], 'accounting'),
  'finance/clear-held-cash.md': area(['finance'], 'finance', 'receipts'),
  'finance/connect-paystack.md': area(['finance.paystack'], 'finance'),
  'finance/fx-rates-and-revaluation.md': area(['finance.ledger'], 'accounting'),
  // Three ways to get paid (B1–B2): bank first on documents; the payment page is early access.
  'finance/how-buyers-pay-you.md': area(['finance'], 'finance', 'subscriptions'),
  // Bank statements (Finance slice 14): Bank accounts isn't a page Ask links to yet.
  'finance/import-bank-statement.md': area(['finance.bank_import'], 'finance', 'finance_overview'),
  'finance/journals-and-trial-balance.md': area(['finance.ledger'], 'accounting'),
  'finance/manual-journals.md': area(['finance.ledger'], 'accounting'),
  // Paying bills: as bills, the overview's You owe and Spent open them.
  'finance/pay-a-bill.md': area(['finance.vendor_bills'], 'finance', 'finance_overview'),
  'finance/reverse-a-bill-payment.md': area(
    ['finance.vendor_bills'],
    'finance',
    'finance_overview',
  ),
  'finance/match-bank-statement.md': area(['finance.bank_import'], 'finance', 'finance_overview'),
  'finance/month-locking.md': area(['finance.ledger', 'finance.close'], 'accounting'),
  // Paystack's receipts and Unmatched money in are reached from Receipts.
  'finance/paystack-payments.md': area(['finance.paystack'], 'finance', 'receipts'),
  'finance/record-a-receipt.md': area(['finance'], 'finance', 'receipts'),
  'finance/record-a-refund-payment.md': area(['finance'], 'finance', 'subscriptions'),
  // Taxes has no page Ask links to yet; the overview's Taxes due next opens it.
  'finance/remit-wht.md': area(['finance.tax'], 'finance', 'finance_overview'),
  'finance/reverse-a-receipt.md': area(['finance'], 'finance', 'receipts'),
  'finance/reverse-a-wht-remittance.md': area(['finance.tax'], 'finance', 'finance_overview'),
  'finance/see-where-the-money-stands.md': area(['finance'], 'finance', 'finance_overview'),
  'finance/set-up-payment-plans.md': area(['finance'], 'finance'),
  'finance/start-your-books.md': area(['finance.ledger'], 'accounting'),
  'finance/statement-of-account.md': area(['finance'], 'finance', 'subscriptions'),
  'finance/transfers-to-check.md': area(['finance.payment_page'], 'finance', 'receipts'),
  'finance/unmatched-money-in.md': area(['finance.paystack'], 'finance', 'receipts'),
  'finance/turn-on-automatic-reminders.md': area(['finance'], 'finance'),
  'finance/wht-credit-notes.md': area(['finance.tax'], 'finance', 'finance_overview'),
  'finance/wht-on-bill-payments.md': area(['finance.vendor_bills'], 'finance', 'finance_overview'),

  'getting-started/approve-or-reject-a-request.md': area([], null, 'approvals'),
  'getting-started/brand-your-documents.md': area([], 'settings'),
  'getting-started/find-your-way-around.md': area([], null),
  'getting-started/invite-your-team.md': area([], 'settings'),
  'getting-started/join-your-team.md': area([], null),
  'getting-started/keep-your-account-secure.md': area([], null),
  'getting-started/make-a-role.md': area([], 'settings'),
  'getting-started/manage-your-team.md': area([], 'settings'),
  'getting-started/read-the-audit-log.md': area([], 'settings'),
  'getting-started/set-approval-rules.md': area([], 'settings'),
  'getting-started/set-up-your-companies.md': area([], 'settings'),
  'getting-started/set-up-your-organization.md': area([], 'settings'),
  'getting-started/sign-in-and-two-step.md': area([], null),

  'land-and-title/add-a-boundary.md': area(['land'], 'land', 'land'),
  'land-and-title/add-a-parcel.md': area(['land'], 'land', 'land'),
  'land-and-title/manage-title-documents.md': area(['land'], 'land', 'land'),
  'land-and-title/move-a-title-stage.md': area(['land'], 'land', 'land'),
  'land-and-title/record-and-clear-an-encumbrance.md': area(['land'], 'land', 'land'),

  'projects/budget-changes-after-the-baseline.md': area(['projects.costs'], 'projects', 'projects'),
  'projects/budget-vs-actual.md': area(['projects.costs'], 'projects', 'projects'),
  'projects/create-a-project.md': area(['projects'], 'projects', 'projects'),
  'projects/edit-the-boq.md': area(['projects.costs'], 'projects', 'projects'),
  'projects/import-a-boq.md': area(['projects.costs'], 'projects', 'projects'),
  'projects/log-the-site-diary.md': area(['projects.site_diary'], 'projects', 'projects'),
  'projects/material-rates.md': area(['projects.costs'], 'projects'),
  'projects/purchase-orders.md': area(['projects.procurement'], 'projects', 'purchase_orders'),
  'projects/receive-goods.md': area(['projects.procurement'], 'projects', 'purchase_orders'),
  'projects/request-materials.md': area(['projects.procurement'], 'projects', 'projects'),
  'projects/resolve-a-site-issue.md': area(['projects.site_diary'], 'projects', 'projects'),
  'projects/update-progress.md': area(['projects'], 'projects', 'projects'),
  'projects/vendors.md': area(['projects.procurement'], 'projects'),

  'sales/add-a-buyer.md': area(['sales'], 'sales'),
  'sales/add-units.md': area(['sales'], 'sales', 'units'),
  'sales/cancel-or-default-a-sale.md': area(['sales'], 'sales', 'subscriptions'),
  'sales/chase-overdue-buyers.md': area(['sales', 'finance'], 'sales', 'overdue_buyers'),
  'sales/create-a-subscription.md': area(['sales'], 'sales', 'units'),
  'sales/extend-an-offer.md': area(['sales'], 'sales', 'subscriptions'),
  'sales/import-existing-sales.md': area(['sales'], 'sales', 'units'),
  'sales/issue-an-allocation-letter.md': area(['sales'], 'sales', 'subscriptions'),
  'sales/reschedule-a-payment-plan.md': area(['sales', 'finance'], 'sales', 'subscriptions'),
  'sales/reserve-a-unit.md': area(['sales'], 'sales', 'units'),
  'sales/review-an-application.md': area(['sales.applications'], 'sales', 'applications'),
  'sales/send-an-application-form.md': area(['sales.applications'], 'sales', 'applications'),
  'sales/set-unit-prices.md': area(['sales'], 'sales', 'units'),
  'sales/share-availability-and-prices.md': area(['sales'], 'sales', 'units'),
  'sales/upload-a-signed-contract.md': area(['sales'], 'sales', 'subscriptions'),
}
