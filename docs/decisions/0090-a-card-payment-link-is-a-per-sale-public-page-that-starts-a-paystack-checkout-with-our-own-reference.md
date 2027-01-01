# 0090 · A card payment link is a per-sale public page that starts a Paystack checkout with our own reference

- **Date:** 2026-12-30
- **Status:** accepted 30 Dec 2026 by the owner ([Finance slice 12 plan](../plans/finance-slice-12.md)). Builds on 0037, 0044, 0088, 0089.
- **Refined by [0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md)** (bank account first; Paystack connections of kind `own` or `vento`). Built in B2 (1 Jan 2027): behind `finance.payment_page` the page opens for every sale that takes money, in any currency, bank account first; only a dead link, an archived company or a sale that takes no money is the neutral 404, and a link is printed without Paystack (on statements and reminders; letters of offer stay without it). Deliberate change (coordinator, 1 Jan 2027): when Initialize times out or gets a 5xx, the checkout is no longer marked failed but stays open for the sweep, with the flag off too, since the charge may have been made; only a refusal (4xx) fails it. With the page on, Pay then answers 303 to `/pay/<token>?down=1` (the bank account, "don't pay again", **Try card again**); with it off, slice 12's 502 page.

## Context
The spec puts a card payment link on statements and reminders, and Pay now in the buyer portal,
which doesn't exist yet. A Paystack checkout link expires and is bound to one amount, while a
statement is kept and forwarded. Paystack needs the buyer's email, and the money must come back
to the right sale for certain.

## Decision
- One link per sale (`payment_links`): a 128-bit token, kept as its hash and a sealed copy (0044's
  model), made the first time a document or the sale page needs it. It opens Vento's own public page,
  never a Paystack URL.
- The page shows the company, the sale number, unit and what's due, never the buyer's name or email.
  Paying creates a `paystack_checkouts` row and calls Initialize Transaction with reference
  `vnt-<checkout id>`, the amount in kobo, NGN, the buyer's email and the checkout in metadata, then
  redirects to Paystack's checkout host only.
- The return page and the sweep settle through 0089; a checkout's money pays its own sale, and an
  amount that differs goes to the queue.
- It is printed and opens only while it can take money: a naira sale that takes receipts, the
  company's live connection (live mode where live keys are on), `finance.paystack`, and a buyer
  email. Every other case is the same neutral 404. Issued documents keep what they printed.
- The portal's Pay now reuses the checkout service.

## Consequences
- A forwarded statement lets anyone pay toward the sale, never see who the buyer is.
- Links never expire by themselves; replacing a leaked link is a follow-up.
- One public route more to rate-limit and monitor.
- *As built:* a statement's frozen snapshot keeps the full pay link, because the statement itself (its PDF) prints it and is frozen (0037). Reminders store only that a link was printed and look it up when sending. The card form needs at least Paystack's NGN minimum (₦50.00, *unverified* until staging); below it the page offers transfer only.

## Alternatives considered
- Print Paystack's authorization URL: expires and fixes the amount.
- A Paystack Payment Page per company: payments arrive without our reference and can't be matched for certain.
- A token per instalment: a new link on every document, and allocation is oldest due first anyway.
- Wait for the portal: statements and reminders, where buyers actually are, would have no card option.
