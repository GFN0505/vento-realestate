# 0066 · Journal lines name sales and buyers without a foreign key, so a late import can still be undone

- **Date:** 2026-12-24
- **Status:** accepted by the owner, 24 Dec 2026 (proposed by the architect, [Finance slice 2 plan](../plans/finance-slice-2.md), owner question 1). Amends 0012 for two columns of `journal_lines`; keeps 0057's "the import's Undo posts the mirror".

## Context
Decision 0012 says organization-scoped tables reference each other with composite foreign keys. Journal lines carry dimensions: project, phase, subscription, contact (buyer or vendor), counterparty company and bank account. Decision 0057 says a sales register import into a company whose books have started posts its opening positions (Dr 3200 / Cr 2200 per subscription), and that the import's Undo posts the mirror. Sales' Undo (decision 0048, `register-import/undo.ts`) hard-deletes the subscriptions, buyers and opening receipts it created, within 7 days and only while nothing else depends on them. Journal lines can never be deleted (0056). With a foreign key from `journal_lines.subscription_id` or `contact_id`, the Undo's deletes would fail as soon as the opening positions had posted, so 0057's Undo could never run.

## Decision
- `journal_lines.subscription_id` and `journal_lines.contact_id` have **no foreign key**. A guard trigger (`journal_lines_valid`) checks at insert that the subscription exists in the line's organization and company, and that the contact exists in the organization. Every other dimension (account, project, phase, counterparty company, bank account) and the line's entry keep composite foreign keys.
- Sales' Undo of an import whose opening positions have posted first posts each `opening_position · undone` entry (the mirror of `imported`, built from the entry, not from the rows about to go), then deletes as today. The sale's buyer money held nets to zero before the sale disappears.
- Nothing else deletes subscriptions or contacts that have ledger lines: Undo already refuses once any receipt, letter or other record depends on the import, and contacts are archived, never deleted, once they have history.
- Reports that join lines to sales or contacts use a left join and show "Removed by import undo" for a missing one.

## Consequences
- 0057's Undo after the books start works, and a wrong late import is fixed in one click rather than by ending each sale.
- A line can name a subscription or contact that no longer exists, but only through Undo, only with a mirror entry netting it to zero, and never across organizations or companies (the insert guard).
- Any new path that deletes subscriptions or contacts must post first, or be refused; the guards test lists the two columns so a reviewer sees it.

## Alternatives considered
- Keep the foreign keys and refuse Undo once the openings have posted: a late import's mistakes would have to be ended sale by sale, creating refunds that never happened.
- Leave the subscription and buyer off opening-position lines: the per-subscription control check on buyer money held (slice 6) couldn't account for imported sales.
- Post opening positions only after the 7-day Undo window: the ledger would trail Vento's records for a week, and a month locked in between would refuse the late posting.
- Make Undo archive instead of delete once posted: changes a built Sales feature and leaves empty sales on every list.
