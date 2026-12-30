# Feature specs

One file per feature, written by the **product-manager** agent before the architect plans it. Copy [`_template.md`](_template.md) to `docs/specs/<feature>.md`.

A spec links to the journeys it adds or changes (`docs/journeys/`), the screens (`docs/design/SCREENS.md`) and any decision record (`docs/decisions/`). When the feature ships, set its status to `shipped` and make sure the journey, screens, help article and changelog are updated in the same change.

| Spec | Module | Journeys | Status |
|---|---|---|---|
| [Accounts and access (brick 2a)](accounts-and-access.md) | Platform | J-ONB-01, J-ONB-02, J-ONB-04 | shipped (PR #2) |
| [App shell (brick 3a)](app-shell.md) | Platform | J-ONB-05, J-ONB-01 | shipped (PR #3) |
| [Feature flags and plan entitlements](feature-flags.md) | Platform | J-ADM-01, J-ADM-02, J-ONB-05, J-AI-04 | shipped (PR #4) |
| [Team (brick 3b)](team.md) | Platform | J-ONB-02, J-ONB-06, J-ONB-01 | shipped (PR #5) |
| [Roles and organization (brick 3c)](roles-and-organization.md) | Platform | J-ONB-07, J-ONB-08, J-ONB-01, J-ONB-05 | shipped (PR #7) |
| [My security and passkeys (brick 3d)](my-security.md) | Platform | J-ONB-04, J-ONB-09, J-ONB-10, J-ONB-06 | shipped (PR #8) |
| [Vento Real Estate console (super-admin)](admin-console.md) | Platform | J-ADM-01, J-ADM-02, J-ADM-03, J-ADM-05, J-ADM-06, J-ADM-07, J-ADM-04, J-ONB-11 | shipped (slices 1 and 1b, PR #9; slice 2 in the console backlog) |
| [Approvals and audit (brick 4)](approvals-and-audit.md) | Platform | J-EXE-02, J-ONB-12, J-ONB-13, J-ONB-08, J-ONB-06 | shipped (PR #10) |
| [Land & title](land-and-title.md) | Land & title | J-LND-01, J-LND-02, J-LND-03 | approved (3 slices; slice 1 built; slice 2 built; slice 3 (boundary and map) next) |
| [Projects & site](projects-and-site.md) | Projects & construction | J-PRJ-01, J-PRJ-02, J-PRJ-03 | approved (4 slices; slice 1 planned) |
| [Sales & CRM](sales-and-crm.md) | Sales & CRM | J-SAL-01, J-SAL-03, J-SAL-10, J-SAL-11, J-ONB-14, J-SAL-04, J-SAL-06, J-SAL-07, J-ONB-03; R2: J-SAL-02, J-SAL-08 | approved (7 Dec 2026); 8 Dec additions: branding and price sheet in slice 3, application form as slice 4 (9 slices; questions 17–18 accepted 8 Dec) |
| [Payments & collections](payments-and-collections.md) | Sales & CRM (plans, schedules) and Finance (receipts, collections) | J-FIN-09, J-FIN-01, J-FIN-04, J-FIN-05, J-SAL-03, J-SAL-04, J-SAL-05, J-SAL-06, J-ONB-03; later J-FIN-02, J-FIN-03 | approved (8 Dec 2026; 9 slices, slices 1–2 ship with Sales slice 3) |
| [Reschedule a payment plan](reschedule-a-payment-plan.md) | Sales & CRM (schedule, approval) on Payments' seam | J-SAL-05; J-SAL-06, J-SAL-04 (notes) | shipped (Sales slice 8, PRs 1–7; approved 20 Dec 2026) |
| [Finance: ledger, bills, Paystack, bank matching and the month](finance.md) | Finance (Accounting sub-menu) | J-FIN-10, J-FIN-11, J-FIN-12 (new); J-FIN-02, J-FIN-03, J-FIN-06, J-FIN-08 (rewritten); J-FIN-01, J-FIN-04, J-FIN-05, J-FIN-09 (notes); J-FIN-07 (R3) | approved (23 Dec 2026: all 20 owner questions as recommended; 15 Release 1 slices; takes over payments slices 7–8); slices 1–11 built (slice 11, Paystack connection and virtual accounts, 30 Dec 2026) |
| [Ask (ask about your business)](ask-vento.md) | AI add-on (reads Land, Projects, Sales, Finance, Approvals) | J-AI-03 | built (brick 1; PR pending; approved 24 Dec 2026) |
| [Ask, brick 2 (one record and its history; Ask usage in the console)](ask-vento-brick-2.md) | AI add-on (reads Sales, Land, Projects) and console | J-AI-03 (steps 6–7), J-ADM-08 | in build (PR 1, sales and units, built; PRs 2–3 planned; approved 25 Dec 2026) |

Status: `draft` · `approved` (owner agreed, ready to plan) · `in build` · `shipped` · `dropped`
