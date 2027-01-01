# 0091 · Buyers pay into the company's bank account first, and Paystack is the company's own or Vento's

- **Date:** 2026-12-30
- **Status:** accepted 30 Dec 2026 by the owner (plan: [Three ways to get paid](../plans/three-ways-to-get-paid.md)). Amends [0061](0061-integration-secrets-and-paystack-per-company.md) (where a Paystack key may live, and whose account it is) and [0087](0087-a-paystack-connection-is-tested-before-approval-and-a-key-change-keeps-its-account.md) (connection kinds and how one goes live). Refines [0088](0088-virtual-accounts-are-worked-out-from-open-sales-and-shown-only-while-they-can-receive-money.md) (print order), [0089](0089-paystack-money-is-settled-once-per-transaction-reference-into-receipts-or-the-queue.md) (fees and the shared account) and [0090](0090-a-card-payment-link-is-a-per-sale-public-page-that-starts-a-paystack-checkout-with-our-own-reference.md) (when the page opens). Builds on 0015, 0024, 0037, 0047, 0064 and 0067.
- **Refined by [0096](0096-the-payment-reference-carries-a-check-letter-and-a-bare-sale-number-stays-exact.md)** (the check letter; a bare sale number stays exact, a wrong letter is a Check).

## Context
Most developers are paid by bank transfer, and many have no Paystack account. Until now the product put Paystack first: a buyer's virtual account led every document (0088), and the payment page was a 404 without a live Paystack connection (0090). A company without its own Paystack had no way to take a card.

0061 rejected one Paystack key for the whole deployment because customers' money would mix. Paystack's subaccounts remove that objection: each company is a subaccount, and Paystack pays its share straight to its own bank. They bring another problem. Vento is Paystack's customer, so refunds, disputes and chargebacks fall on Vento even after the company has been paid. And one webhook and one list of settlements then serve many companies.

## Decision

**1. The company's bank account comes first.** New letters, statements, reminders and payment pages show it above any Paystack option. It needs no Paystack.
- The buyer gets a **payment reference**: the sale number without its hyphen, and a check letter (`SUB0142G`). The letter catches a wrong digit or two swapped ones.
- **I've sent it** makes a transfer notice with an optional file. It never confirms money. Only a person who sees it in the bank does, or later confirms a matching statement line.
- The details a buyer was shown are kept, whatever changes later.
- The payment page opens for every sale that takes money. Only a dead link, or a sale that takes no money, is a 404.

**2. A Paystack connection has a kind, `own` or `vento`.** Both live in `paystack_connections`, so the existing rule of one live connection per company covers both. `own` keeps everything 0061 and 0087 gave it, virtual accounts included. `vento` has a subaccount code, no key, and no virtual accounts.

**3. Vento's key is in the server's environment only** (`VENTO_PAYSTACK_SECRET_KEY`). This is the one exception to 0061's store. One file reads it, and gives other code a gateway already tied to one subaccount. A live key is refused unless `PAYSTACK_LIVE_KEYS=on`.

**4. Asking is not connecting.** A request is its own row. The company signs the agreement, its Owner approves (0024), then Vento's staff approve in the console. Only that last step makes a connection, and it makes it live. The subaccount code is saved before anything else, so a retry reuses it. A new bank account is a new request, subaccount and connection.

**5. No signature, no collecting.** The words are versioned platform data (0015), published by staff and never edited afterwards. Each signature keeps the full text, append-only. A company keeps to what it signed until it signs again.

**6. Limits and fees are dated data.** Staff set the most per card payment, per transfer and per company per month, with an override per company. The server checks them under a lock before a payment starts.
- The buyer picks card or a one-time transfer account on our page, so the method is known before any money moves.
- An instalment above a limit can't be paid that way in any size, which is what stops splitting.
- Late money above a limit is still recorded.
- Every payment sends `subaccount`, `bearer: "subaccount"` and `transaction_charge`, `0` included.

**7. One shared webhook, and the company comes from our records.** The signature is checked with Vento's key, then the reference is looked up in our own checkouts. Nothing in the body chooses a company. Settling is 0089's `settleReference`: each `vento` connection is its own `account_ref`. One thing is added for `vento`: the amount Paystack took is compared with the total we asked for, fees included, and the sale is credited with the amount before fees.
- A payment whose split missed the company is still receipted, and staff are alerted.
- A settlement is kept only when every payment in it is proven to be that connection's.
- Disputes and refunds open a case and post nothing.

**8. Fees stay out of the sale.** The buyer is credited with the amount towards the unit. The company's part of Paystack's fee (the real fee less what the buyer paid towards it) posts as a processing cost. Vento's service fee never enters the company's books. On `own` the company bears Paystack's fee, as slice 12 decided.

**9. Staff can turn Paystack off in the console,** with a reason, at once: all Paystack for everyone (starts on), Vento's Paystack for everyone (starts **off**), or all Paystack for one company. Any "off" wins. A company's stop is kept against the company, so reconnecting can't get round it. These, a disconnect or a feature flag stop new payments only. Checks, webhooks and receipts for money already sent carry on, including transfers to an `own` virtual account a buyer already has.

## Consequences
- Every company can be paid from day one, and a Paystack outage costs nobody a payment.
- **Vento carries risk it didn't have.** One frozen Paystack account stops every company on it. A company that can't repay a lost dispute leaves Vento short, up to its limits. The agreement gives a right to the money, not the money.
- What must be true before the first live payment is the list in the plan's §13, set by the owner on 30 Dec 2026.
- Vento's staff can open a company's CAC and SCUML documents. That is new, and audited on both sides.
- Losing or changing Vento's key affects every `vento` company at once. Payments made meanwhile are found by the sweep.
- Any new query on `paystack_connections` must say which kind it means. Anything about keys, virtual accounts or webhook addresses is `own` only.
- What a company owes Vento is recorded, not collected. Taking it from later payouts needs a new record.
- Statement matching (slice 14) treats the payment reference as exact and a bare sale number as a suggestion. *Refined by 0096 (owner, 1 Jan 2027): both stay exact for now; a wrong check letter is a Check.*

## Alternatives considered
- **Own Paystack accounts only (0061 as it was):** safest for Vento, but leaves out companies that have none.
- **Paystack first, bank account as the fallback** (as in Vento Hotels): instalments here are large, transfers are how buyers already pay, and they carry no Paystack fee.
- **A "waiting" status on the connection:** every place that takes money would have to check it, and one miss pays an unapproved account.
- **A separate table for Vento's connections:** "one live connection" would need a rule across two tables, and settling would need two paths.
- **Virtual accounts on Vento's Paystack:** money arrives with no amount, limit or reference agreed first.
- **Seal Vento's key in 0061's store:** the store is per organization, and a platform key would then sit in every backup.
- **One checkout for every method, with the limit checked afterwards:** the card limit couldn't be enforced, because the method isn't known until the buyer has paid.
- **Limits counted per payment only:** ten small payments would get round them.
- **The sale number alone as the reference:** one wrong digit is another real buyer, often with the same instalment.
- **Two records, one for the bank account and one for Vento's Paystack:** they decide one thing together, what a buyer is offered and in what order, and both change the same page.
