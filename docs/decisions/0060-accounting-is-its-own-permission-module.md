# 0060 · Accounting is its own permission module, at company level

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md), owner question 10, as recommended). Builds on 0010, 0014, 0016, 0030 and 0055.

## Context
Decision 0055 put the accountant's tools (journals, chart, trial balance, month locking, FX rates) one level down from Finance, and said they need their own permission. Receipts and the overview already ship under the `finance` module and flag. The `permission_module` Postgres enum is shared by `role_permissions` and `approval_rules`. Members can be limited to companies (0014) or to projects (0030), but entries, the trial balance and statements belong to a company.

## Decision
- **`accounting` is added** to the `permission_module` enum (a safe add), to `PERMISSION_MODULES`, to `MODULE_LABELS` ("Accounting") and to the default roles. The usual actions apply:
  - `view`: journals, chart, trial balance, balance sheet, FX rates, between companies and books settings.
  - `create`: draft a journal, record a bank item, run revaluation, add FX rates.
  - `edit`: the chart, books settings, the opening draft, and locking a month.
  - `approve`: opening balances, journals and reopening, and posting to a control account as maker, with a reason.
  - `export`: statements, the trial balance and ledgers.
- **Defaults.** A migration gives the Owner, Admin and Finance system roles full Accounting in every existing organization. Custom roles start at none, and so does Viewer. `roleNeedsTwoStep` treats Accounting above view the same as Finance.
- **Company-level only.** Accounting procedures filter with `entityScope`. A member limited to projects (0030) gets an empty Accounting area and doesn't see the menu, because a project slice of a company's books isn't a set of books. The overview's ledger tiles (Cash) are left out for such members.
- **FORBIDDEN or NOT_FOUND.** A missing permission answers FORBIDDEN with the usual refusal ("Only people with Accounting can see the ledger. Ask your organization owner."). NOT_FOUND is only for an unavailable feature, or a record in another company or organization that the member can't see.
- **The flag.** `finance.ledger` ("Accounting") is a new catalog key that needs `finance` and starts at `internal`. `finance.close`, `finance.vendor_bills`, `finance.tax`, `finance.intercompany`, `finance.revenue_recognition` and `finance.facilities` gain `requires: ['finance.ledger']`, and `finance.tax` is relabelled "Taxes". Plan versions are immutable, so these keys reach customers only through new plan versions.
- **Approvals** `finance.opening_balances.post`, `finance.journal.post` and `finance.period.reopen` are checked against `accounting.approve`. Bills and Paystack stay under `finance`.

## Consequences
- An organization can give its outside accountant Accounting without Sales, or give a cashier Finance without the ledger.
- Every Accounting procedure is built on `forFeature('finance.ledger')` (or its child key) with `requirePermission('accounting', …)`, and the procedure-guard and isolation tests list them.
- Role editor, default-roles tests and the approvals catalog test all gain a module.

## Alternatives considered
- Reuse `finance` actions: a cashier who records receipts could post journals and lock months.
- A permission per accounting screen: no other module does this, and the role editor would grow by a dozen rows.
- Let project limits narrow ledger reads by line dimension: a trial balance that doesn't balance, shown to someone as if it were the books.
