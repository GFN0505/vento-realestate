# Help centre

The in-app help centre and contextual help, written for customers (not developers). Articles live here as Markdown and are published into the app's help panel.

## Rules
- Every shipped journey (`docs/journeys/`) gets an article here in the same change that ships it. The article follows the journey's steps in the customer's words, with screenshots taken from the seed data.
- Follow the `ux-writing` skill: plain English, domain terms, no internal jargon, no field names.
- One task per article. Title starts with a verb: "Record a receipt", "Reschedule a payment plan".
- Each article ends with "Related" links to the next likely task.
- Vento Real Estate staff journeys (J-ADM-*, the console) aren't customer help: they're documented in [`docs/journeys/12-vento-admin.md`](../journeys/12-vento-admin.md) and [`docs/RUNBOOK.md`](../RUNBOOK.md), so they have no article here.

## Structure
```
docs/help/
  getting-started/   sign in, set up your organization, invite your team, import from Excel
  land-and-title/    parcels, title stages, title documents, encumbrances
  projects/          projects, BoQ, site diary, purchase orders
  sales/             units and prices, leads, subscriptions, reminders, cancellations, handover
  finance/           receipts, Paystack, bank matching, foreign currency, WHT, period close
  hr/                payroll, site workers, leave
  estate/            service charge, maintenance
  compliance/        KYC, AML reviews, permits
  documents/         templates, contracts, e-signature
  buyers/            articles for buyers, shown in the buyer portal
  realtors/          articles for realtors, shown in the realtor portal
  ai/                turning AI on, budgets, each AI feature
```

## Articles
| Article | Journey | Status |
|---|---|---|
| [Set up your organization](getting-started/set-up-your-organization.md) | J-ONB-01 | written |
| [Sign in with two-step](getting-started/sign-in-and-two-step.md) | J-ONB-04 | written |
| [Join your team](getting-started/join-your-team.md) | J-ONB-02 | written |
| [Find your way around](getting-started/find-your-way-around.md) | J-ONB-05 | written |
| [Invite your team](getting-started/invite-your-team.md) | J-ONB-02 | written |
| [Manage your team](getting-started/manage-your-team.md) | J-ONB-06 | written |
| [Set up your organization and companies](getting-started/set-up-your-companies.md) | J-ONB-07 | written |
| [Make a role that fits the job](getting-started/make-a-role.md) | J-ONB-08 | written |
| [Keep your account secure](getting-started/keep-your-account-secure.md) | J-ONB-09, J-ONB-10 | written |
| [Approve or reject a request](getting-started/approve-or-reject-a-request.md) | J-EXE-02 | written |
| [Set approval rules](getting-started/set-approval-rules.md) | J-ONB-12 | written |
| [Read the audit log](getting-started/read-the-audit-log.md) | J-ONB-13 | written |
| [Add a parcel](land-and-title/add-a-parcel.md) | J-LND-01 | written |
| [Add a boundary](land-and-title/add-a-boundary.md) | J-LND-04 | written |
| [Move a title stage](land-and-title/move-a-title-stage.md) | J-LND-02 | written |
| [Manage title documents](land-and-title/manage-title-documents.md) | J-LND-02 | written |
| [Record and clear an encumbrance](land-and-title/record-and-clear-an-encumbrance.md) | J-LND-03 | written |
| [Create a project](projects/create-a-project.md) | J-PRJ-01 | written |
| [Update a project's progress](projects/update-progress.md) | J-PRJ-05 | written |
| [Log the site diary](projects/log-the-site-diary.md) | J-PRJ-02 | written |
| [Resolve a site issue](projects/resolve-a-site-issue.md) | J-PRJ-06 | written |
| [Import a BoQ from Excel](projects/import-a-boq.md) | J-PRJ-01 (step 4) | written |
| [Edit a project's BoQ](projects/edit-the-boq.md) | J-PRJ-01 (step 4) | written |
| [Keep your material rates current](projects/material-rates.md) | J-PRJ-01 (step 4) | written |
| [Track budget vs actual](projects/budget-vs-actual.md) | J-PRJ-01, J-PRJ-05 | written |
| [Change the BoQ after the original budget is kept](projects/budget-changes-after-the-baseline.md) | J-PRJ-01 (step 4), J-PRJ-03 | written |
| [Keep your vendors and contractors](projects/vendors.md) | Projects spec, slice 4 (vendors) | written |
| [Request materials from site](projects/request-materials.md) | J-PRJ-03 (request) | written |
| [Raise and issue a purchase order](projects/purchase-orders.md) | J-PRJ-03 (PO, approval, PDF) | written |
| [Receive goods on site](projects/receive-goods.md) | J-PRJ-03 (goods received, offline) | written |
| [Add units](sales/add-units.md) | J-SAL-01 (steps 1–3) | written |
| [Set unit prices with a price list](sales/set-unit-prices.md) | J-SAL-01 (steps 4–5) | written |
| [Add a buyer](sales/add-a-buyer.md) | J-SAL-09 | written |
| [Record and verify a buyer's KYC](compliance/record-and-verify-kyc.md) | J-CMP-01 | written |
| [Brand your documents](getting-started/brand-your-documents.md) | J-ONB-14 | written |
| [Share availability and prices](sales/share-availability-and-prices.md) | J-SAL-10 | written |
| [Send a buyer the application form](sales/send-an-application-form.md) | J-SAL-11 (steps 1–2) | written |
| [Review an application](sales/review-an-application.md) | J-SAL-11 (steps 3–4) | written |
| [Reserve a unit](sales/reserve-a-unit.md) | J-SAL-03 | written |
| [Create a subscription](sales/create-a-subscription.md) | J-SAL-03 | written |
| [Extend an offer](sales/extend-an-offer.md) | J-SAL-03 | written |
| [Import existing sales](sales/import-existing-sales.md) | J-ONB-03 | written |
| [Issue an allocation letter](sales/issue-an-allocation-letter.md) | J-SAL-07 (step 1) | written |
| [Upload a signed contract of sale](sales/upload-a-signed-contract.md) | J-SAL-07 (step 1b) | written |
| [Chase overdue buyers](sales/chase-overdue-buyers.md) | J-SAL-04 | written |
| [Set up payment plans](finance/set-up-payment-plans.md) | J-FIN-09 (plans) | written |
| [See where the money stands](finance/see-where-the-money-stands.md) | J-FIN-12 (slice 1) | written |
| [Record a receipt](finance/record-a-receipt.md) | J-FIN-01, J-FIN-04 | written |
| [Reverse a receipt](finance/reverse-a-receipt.md) | J-FIN-05 | written |
| [Clear held cash](finance/clear-held-cash.md) | J-CMP-02 (held cash) | written |
| [Add the accounts buyers pay into](finance/add-bank-accounts.md) | J-FIN-09 (accounts) | written |
| [Keep your chart of accounts](finance/chart-of-accounts.md) | Finance slice 2 (Chart of accounts; no journey yet) | written |
| [Start your books](finance/start-your-books.md) | J-FIN-10 | written (Small company for WHT added, Finance slice 9) |
| [Check your books: journals, account ledgers and the trial balance](finance/journals-and-trial-balance.md) | J-FIN-13 | written |
| [Record and approve a bill](finance/bills.md) | J-FIN-06 (steps 1–2) | written (updated for bill payments, Finance slice 9) |
| [Pay a bill and keep back WHT](finance/pay-a-bill.md) | J-FIN-06 (step 3), J-ALL-00 (step 16) | written (the WHT due date and Taxes added, Finance slice 10) |
| [WHT on bill payments](finance/wht-on-bill-payments.md) | J-FIN-06 (step 3) | written |
| [Reverse a bill payment](finance/reverse-a-bill-payment.md) | J-FIN-06 (step 3) | written (a remitted payment can't be reversed, Finance slice 10) |
| [Record a WHT remittance](finance/remit-wht.md) | J-FIN-06 (step 4) | written (Finance slice 10) |
| [Email and download WHT credit notes](finance/wht-credit-notes.md) | J-FIN-06 (step 4) | written (Finance slice 10) |
| [Reverse a WHT remittance](finance/reverse-a-wht-remittance.md) | J-FIN-06 (step 4) | written (Finance slice 10) |
| [Lock a finished month](finance/month-locking.md) | J-FIN-08 (steps 1 and 3) | written (updated for bills, Finance slice 8, bill payments, slice 9, WHT, slice 10, Paystack's two items, slice 13, and Bank statements, slice 14) |
| [Connect Paystack](finance/connect-paystack.md) | J-FIN-02 (step 1) | written (Finance slice 11) |
| [Give buyers their own account for transfers](finance/buyer-virtual-accounts.md) | J-FIN-02 (step 1) | written (Finance slice 11) |
| [Get paid through Paystack](finance/paystack-payments.md) | J-FIN-02 (steps 2–3) | written (Finance slice 12; fees and settlements, Finance slice 13) |
| [How buyers pay you](finance/how-buyers-pay-you.md) | J-FIN-02 (step 2, the payment page), J-FIN-14 ("I've sent it") | written (three ways to get paid B2, B3a) |
| [Check transfers buyers tell you about](finance/transfers-to-check.md) | J-FIN-14 (steps 4–9) | written (three ways to get paid B4) |
| [Match money Vento Real Estate couldn't place](finance/unmatched-money-in.md) | J-FIN-02 (step 4) | written (Finance slice 12; matching, Leave for later, closing foreign money and reversals, Finance slice 13; Bank statements tab, Not buyer money and Cleared, Finance slice 14) |
| [Import a bank statement](finance/import-bank-statement.md) | J-FIN-03 (steps 1–2) | written (Finance slice 14; bank exports unverified until the pilot's files are checked) |
| [Match a bank statement](finance/match-bank-statement.md) | J-FIN-03 (steps 3–7), J-FIN-11 (step 3) | written (Finance slice 14) |
| [Keep FX rates and revalue foreign balances](finance/fx-rates-and-revaluation.md) | J-FIN-04, J-FIN-08 (step 2) | written |
| [Post a manual journal](finance/manual-journals.md) | J-FIN-11 | written (journals; bank items with slice 14) |
| [Turn on automatic reminders](finance/turn-on-automatic-reminders.md) | J-FIN-09, J-SAL-04 (step 5) | written |
| [Record a refund payment](finance/record-a-refund-payment.md) | J-SAL-06 (step 3) | written |
| [Cancel or default a sale](sales/cancel-or-default-a-sale.md) | J-SAL-06 (steps 1–2) | written |
| [Reschedule a payment plan](sales/reschedule-a-payment-plan.md) | J-SAL-05 | written |
| [Send a statement of account](finance/statement-of-account.md) | J-SAL-04 (step 4) | written |
| [Ask about your business](ai/ask-about-your-business.md) | J-AI-03 | written |
| [Ask about a sale or a unit](ai/ask-about-a-sale-or-unit.md) | J-AI-03 (steps 6–7, Ask brick 2 PR 1) | written |
| [Ask about a parcel or a project](ai/ask-about-a-parcel-or-project.md) | J-AI-03 (steps 6–7, Ask brick 2 PR 2) | written |

Status: `todo` · `written` · `published`
