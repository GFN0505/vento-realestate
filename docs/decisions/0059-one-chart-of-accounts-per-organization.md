# 0059 · One chart of accounts per organization, switched on per company

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md), owner question 2, as recommended). Changes DOMAIN's "accounts per entity".

## Context
An organization is a developer group: a holding company and its SPVs (0003). Each company keeps its own books (0004). If every company had its own chart, "All companies" would need mapping before it could add up, intercompany pairs would be matched by name, and R3 consolidation would need a mapping table. Accountants still need to rename accounts, add accounts and switch some off in a company.

## Decision
- **One chart per organization:** `ledger_accounts`, organization-scoped, with code unique in the organization. Each account has a code, name, class (asset, liability, equity, income, expense), subtype, currency (set only for foreign bank accounts), `is_control` (posted only by Vento's own postings), `revalues` (a foreign monetary item), required dimensions and `archived_at`.
- **Per-company activation:** `ledger_account_companies` (organization, account, entity). A line may post only to an account active in its entry's company, which a composite key enforces.
- **Copied once from the Vento template** when the ledger first opens for the organization. The template is about 60 accounts from the finance advice note, kept as versioned data in `packages/shared`. Later template changes never touch an existing chart; they reach existing organizations only through a migration.
- **Frozen once used.** After an account has lines, its code, class and subtype never change (trigger). Its name can change and it can be archived. Accounts are archived, never deleted.
- **Posting roles** (`ledger_posting_roles`, one per role per organization) map each role (`contract_liability`, `paystack_clearing`, `grni`, `wip_construction`, `wht_payable_federal`, `rounding`, …) to an account. Code posts to roles and never to codes. A role's account must be active in the posting company, or the posting refuses with a plain message.
- **Bank accounts get a child account,** parented by kind and currency, never by *Show on letters*: `bank` + NGN under 1100, `bank` + foreign under 1150 (*revalues*), `gateway` under 1180 (control). The child is created with the bank account. When a company's books start, every existing account gets one, archived accounts with receipts included.
- Codes show only in Accounting. Finance pages use plain names.

## Consequences
- "All companies" is a plain sum by code. Consolidation in R3 adds eliminations, not mapping.
- Renaming or renumbering needs no deploy (roles), but the codes of used accounts are permanent.
- An accountant who wants an account in one company only switches it off in the others.
- DOMAIN's chart entry changes to "one per organization, switched on per company".

## Alternatives considered
- One chart per company: every group report needs a mapping, and intercompany pairs are matched by hand.
- A fixed chart Vento owns as platform configuration (0015): accountants couldn't add or rename accounts.
- No template, only a blank chart: every customer has to design a chart before the first posting, and the postings' roles would have nothing to point at.
