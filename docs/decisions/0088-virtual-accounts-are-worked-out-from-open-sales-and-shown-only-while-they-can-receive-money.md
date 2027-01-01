# 0088 · Virtual accounts are worked out from open sales, assigned by the sweep, and shown only while they can receive money

- **Date:** 2026-12-30
- **Status:** accepted 30 Dec 2026 by the owner ([Finance slice 11 plan](../plans/finance-slice-11.md)); built in Finance slice 11 (30 Dec 2026). Builds on 0037 (frozen documents), 0061, 0064 and [0087](0087-a-paystack-connection-is-tested-before-approval-and-a-key-change-keeps-its-account.md).
- **Refined by [0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md)** (bank account first; Paystack connections of kind `own` or `vento`). Built in B2 (1 Jan 2027): the public payment page deliberately leaves the buyer's own account off (slice 12's rule: it's named after them), saying only "If your statement shows your own account number, you can pay into that too." when they have one; statements and reminders keep printing it.

## Context
Once a company's Paystack connection is live, each buyer with a sale in that company gets a dedicated virtual account (DVA). That includes hundreds of existing buyers, and new buyers made in many places: the subscription sheet, the sales register import, and an accepted application. Creating a DVA takes calls to Paystack, which must never run inside a database transaction. Those calls can time out with an unknown result, be rate limited, hit Paystack's default limit of 1,000 accounts, or be refused for the company's business category. Paystack keys a customer by email, so two buyers sharing an email address would share one account. Letters are frozen when issued (0037). A letter or statement that prints an account that can't receive money, such as a test-mode account or one belonging to a disconnected connection, sends buyers' money somewhere it won't be receipted.

## Decision
- **Who gets one:** each contact with an `offered` or `active` NGN sale in a company whose connection is live and whose test found virtual accounts available. Paystack is NGN only, so a buyer whose sales are all in foreign currency gets none. One current virtual account per buyer per company.
- **The record is the queue (0064).** `virtual_accounts` rows run `pending → active | failed`, and later `→ retired`. The per-minute `finance paystack-sweep` inserts `pending` rows for buyers who need one, worked out from the sales. Sales doesn't call Finance. Connect's `afterCommit` starts the first batch in-process, and the sweep picks up new buyers within about a minute.
- **Calls outside transactions.** A runner per company claims rows by setting a 2-minute lease in a short transaction, calls Paystack with nothing held, and writes the result under the same lease. It makes two calls: create the customer (the code is stored before the next call), then create the DVA for that customer. After a timeout, the next attempt first asks Paystack for the customer's existing DVA and adopts it, so a retry never makes a second account. Retries back off on 429 and 5xx, up to 8 attempts.
- **Failures are kept and named:**
  - **Fixed in Vento:** a missing email or phone, or only one name. The sweep re-queues the row once the contact is fixed.
  - **Two buyers on one Paystack customer:** refused by a unique index on the customer code.
  - **Paystack's own refusals:** Paystack's words are stored, truncated, and shown to Finance only. Five identical refusals in a row stop the company's runner and flag the connection.
  - **A rejected key:** stops the runner and flags the connection.
- **Shown only while it can receive money.** `paymentInstructions` puts the buyer's DVA first only when all of these hold: the sale is in NGN, the DVA is `active`, and the company's connection is live and on the DVA's Paystack account. A test-mode DVA is never printed where live keys are allowed (production). New letters, reminders and statements read it when they are made. Issued ones never change. A different Paystack account retires the company's pending, active and failed DVAs in the approving transaction (0087), and new ones are assigned on the new account.
- **What Paystack receives:** first name, last name, email and phone (`+` and the phone key), plus Vento's contact id as metadata. Never a BVN, an ID number or an address. Where Paystack requires customer validation (BVN) for the company's category, Vento assigns none and says so (0061). The lawful basis and the buyer notice follow plan §13 Q1.

## Consequences
- Every way a sale is created gets a DVA without touching Sales, and a crash or deploy loses nothing.
- A brand-new buyer's first letter of offer is frozen in the sale's own transaction, before a DVA can exist, so it shows the company's bank accounts. The DVA appears from the next reminder, statement or letter version, and on the sale page (plan §13 Q3).
- A buyer's DVA keeps the name Paystack gave it ("Product / Customer"). Updating a Paystack customer after the contact changes is a follow-up.
- `finance.paystack` stays below `pilot` until slice 13 posts Paystack's fees and settlements and resolves Unmatched money in, so no customer runs a Paystack clearing account that can't agree with Paystack (slice 12 plan §13 Q5, owner 30 Dec 2026; slice 12 turned webhooks into receipts). *Amended 31 Dec 2026 (Finance slice 13 plan §13 Q6, owner):* slice 13 built those, and the flag still stays `internal` until counsel confirms the NDPA point, a staging test-mode run confirms the unverified Paystack behaviour, and the pilot company's accountant has answered slice 13's Q1–Q2.

## Alternatives considered
- Create the DVA in the subscription's transaction: a network call inside a database transaction, or a partial failure that can't be rolled back.
- Hooks in every Sales path that makes a buyer: easy to miss one (imports, applications), and Sales would depend on Finance.
- Paystack's single-step `POST /dedicated_account/assign`: asynchronous through webhooks, and built for the BVN-validation flow Vento never uses.
- Print the DVA on every document from the moment it exists: test accounts and disconnected accounts would reach buyers.
