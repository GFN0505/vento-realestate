# Plan: Three ways to get paid (bank account first, own Paystack, Vento's Paystack)

- **Status:** accepted 30 Dec 2026. The owner accepted every recommendation in §13, set the go-live list there, and asked for console off switches that cover all Paystack, for everyone and per company (§9a).
- **Asked for by:** the owner, 30 Dec 2026. §14 maps every line of the request to a section and a PR.
- **Decision:** [0091](../decisions/0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md) (accepted). It amends 0061 and 0087, and refines 0088, 0089 and 0090. If 0091 is taken at build time, the next free number is used.
- **Spec:** [finance.md](../specs/finance.md), *Paystack (slices 11–13)* and *Bank statement import and matching (slice 14)*. Vento's Paystack is **new scope**: the spec has each company connect its own account only. Approving this plan adds it, and the spec gains a section in PR V9.
- **Relies on:** 0009 and 0067 (hosts), 0012, 0015 (platform tables), 0024 (approvals), 0037 (frozen documents), 0044 and 0046 (public pages), 0047 (files from outside), 0061, 0064 (the record is the queue), 0087–0090.
- **Ideas from the hotels product** (read only, no code copied): its 0055, 0058, 0059, 0062, 0066 and 0075–0077.
- **Paystack:** checked 30 Dec 2026 on docs-v2.paystack.com and support.paystack.com, because paystack.com refuses automated reads. Anything the docs don't settle is marked *unverified*, with how to confirm it in §12.
- **Flags:** `finance.payment_page` (new: the public page and "I've sent it"), `finance.transfer_proof` (new: attaching a file to it), `finance.vento_paystack` (new). All start at `internal`. Flags hide features. They never stop webhooks, checks or receipts for money already on its way.
- **Migrations:** after slice 12's 0124–0127 and whatever slices 13 and 14 take. This plan names them M1–M7. Each PR takes the next free number when it rebases on `main`, regenerates with `pnpm db:generate`, and never renumbers one already merged.

## Reconciled 1 Jan 2027

Slices 12, 13 and 14 merged before any bank PR started (slice 14 = #187–#192). None of B1–B7 is built. All seven are still needed. What changed:

**Numbers.** Migrations up to 0136 and decisions up to 0095 are taken. B-PRs start at migration **0137** and decision **0096**. 0091 is this plan's, as accepted.

**Files that moved or were named loosely**
- `documents/pdf/pay-accounts` does not exist: `PayAccounts` is in `apps/api/src/documents/pdf/letter-parts.tsx`, used by `letter-of-offer.tsx` and `statement.tsx`.
- Email templates: `apps/api/src/email/templates/`. Catalogs: `packages/shared/src/features/catalog.ts`, `approvals/catalog.ts`, `files/purposes.ts`.
- The console is still `apps/web/src/features/console` (API `apps/api/src/platform/console/`). #112 (`apps/admin`) is open with conflicts, so **B6 builds in the old folder** and #112 carries it over.

**What slices 12–14 already built**
- `/pay/:token` already asks two questions, `linkOpens` and `takesCardNow` (the three asks in §2 were built). Either failing gives the 404, so today the page needs Paystack, and links are only minted when a card can be taken. B2 keeps `linkOpens`, drops the Paystack part from it, and separates "print the link" from "can take a card now".
- The bank statement matcher (decision 0094, `packages/shared/src/statements/sub-ref.ts`, `modules/finance/statements/propose.ts`) already treats a line with exactly one sale number (`SUB-0142`, `SUB0142`, `SUB 0142`, `SUB/0142`) and the amount due as **Exact**, still confirmed by a person. Its regex reads `SUB0142G` as 142 and ignores the letter.
- Unmatched money in and its **Match and issue receipt** exist (slice 13, 0093). §2's "After B3 / Between the two" text is obsolete: B3 works alongside statement matching and the queue from day one.

**Changes to the B-PRs**
- **B1** also teaches the matcher the check letter: a right letter is read as the sale; a **wrong** letter makes the line *Check*, never Exact. The figure printed as "Amount to send" comes from the same function the matcher uses for "the amount due" (`dueOn`, moved into shared), so the page, the documents and the matcher never disagree.
- **B2** opens the page for foreign-currency sales too: their own currency's bank account, no card (owner, 1 Jan 2027).
- **B3a:** any receipt on a sale (Record receipt, statement Confirm or Match, the queue's Match) closes a waiting notice with the same amount in the same transaction, so a statement confirm never leaves a notice waiting for Finance to record again. **B4:** the statement line sheet and *Transfers to check* show a notice and a line as suggestions to each other, never Exact.
- **B6:** the switches stop new payments at `takesCardNow` (`modules/finance/paystack/money/pay-links.ts`), `startCheckout` (`paystack/money/checkout.ts`), `printableVirtualAccount` (`paystack/virtual-accounts/printable.ts`) and the virtual account runner. They never stop the sweep, webhooks, settling or settlements. The per-company stop follows the `organization_overrides` shape.
- **B7** is a new approval kind, modelled on `finance.paystack.connect`. Adding an account shown on letters, editing one, **and turning *Show on letters* on** need the Owner (owner, 1 Jan 2027). Turning it off and slice 14's statement import settings on the same row stay instant.

**Owner answers, 1 Jan 2027 (all as recommended)**
1. **A bare sale number stays Exact** (0094 unchanged). Every letter issued so far says "Use SUB-0142". §3 rule 3's "as a suggestion only" and §11 Docs' "the payment reference, not a bare sale number, is exact" are replaced by this: both forms are Exact; a wrong check letter is Check. Tighten later, once old letters are paid off.
2. **Foreign-currency sales get the page,** bank account only.
3. **Turning *Show on letters* on counts as a change** that needs the Owner in B7.

## 1. Summary

A buyer can pay a company in three ways:

1. **The company's own bank account.** Always first, on every letter, statement, reminder and payment page. No Paystack needed, and no fee from Paystack or Vento.
2. **The company's own Paystack account.** As built. The only change is that the bank account is now printed above it on new documents.
3. **Vento's Paystack.** For companies without an account. Off until the company signs an agreement, its Owner approves, Vento staff approve, and the Vento-wide switch is on.

**What it looks like**
- **Adaeze pays by bank transfer.** Her reminder says "Pay ₦2,479,167.00 to Wema Bank 0123456789, Victoria Gardens Dev. Ltd. Payment reference: **SUB0142G**". She transfers, opens the link, presses **I've sent it** and attaches her bank's receipt. Aisha in Finance sees "1 transfer to check", looks in the Wema account, sees the money and clicks **Record receipt**. Everything is filled in. Adaeze gets RCT-0207. The attached file never confirms anything by itself.
- **Aisha sets up Vento's Paystack in about four minutes.** She picks the Wema account, sees "Wema Bank holds this account as VICTORIA GARDENS DEV LTD", adds the SCUML number and CAC certificate, reads and signs the agreement, and sends it. Olumide (Owner) approves. A member of Vento's staff checks the documents and approves. The card then reads "Collecting through Vento".
- **Emeka pays ₦200,000.00 by card.** He sees "Towards your unit ₦200,000.00 · Paystack fee ₦2,000.00 · You pay ₦202,000.00" before paying. Paystack pays the company's share straight to its Wema account. Vento never holds it.
- **Emeka tries ₦2,479,167.00 by card.** That instalment is above the card limit, so the page offers a one-time transfer account if it is within that limit, and always the company's bank account.
- **Paystack is down.** The page shows the bank account and the exact amount, with no fee.

**Not in this work:** Vento sending refunds or dispute answers through Paystack's API; taking what a company owes out of later payouts automatically; an earnings report for Vento's fee; paying by card at a sales office; the buyer portal's **Pay now** (it reuses this page's service).

## 2. How this fits with Finance slices 12, 13 and 14

**Slice 12 has started and should finish as planned.** Its decisions (0089, 0090) stand. Nothing it builds is thrown away.

| Slice 12 piece | In this work |
|---|---|
| `settleReference`: one unit per company, Paystack account and reference | **Reused, with one addition (V5a).** Each Vento connection has its own `account_ref`, so a company on Vento's account still has its own unit. For a `vento` checkout it compares what Paystack took with the *gross* we asked for, and credits the sale with the amount before fees. `own` still compares and credits one figure |
| `paystack_transactions`, receipts "Recorded by Paystack", the queue | **Reused.** Four columns added (V5) |
| `payment_links`, `paystack_checkouts`, `/pay/:token` | **Reused and changed.** The page must open without Paystack (B2). Checkouts gain method, fees, limits and expiry (V5) |
| 0090: "every other case is the same neutral 404" | **Changes.** A sale that takes money always opens the page with the bank account. A dead link or a sale that takes no money is still a 404 |
| 0090: an amount that differs goes to the queue | **Stays, for both kinds.** §12 conflict 4 |
| Its §13 Q1: the company bears Paystack's fee | **Stays for `own`.** The choice of who pays is for `vento` only |
| Webhook at `/api/webhooks/paystack/:accountRef` | **Unchanged.** Vento's account gets a separate route |

**Three small things to ask the slice 12 session for now.** Each is a few lines, none delays it, and none blocks us: if that code is already written, B2 or V5 makes the change instead.
1. **PR 1, `classify.ts`:** find a checkout by *our own reference* (`vnt-<id>`) in our own table for that company. Use Paystack's metadata only as a cross-check.
2. **PR 2, `pay.routes.ts`:** ask two separate questions, "does this link open?" and "can it take a card now?", even though both still lead to a 404 today.
3. **PR 2, sweep:** gate only *starting* a checkout on `finance.paystack`. The plan gates the checkout checks too, so turning the flag off would stop checking payments already started.

**Order recommended**

| Step | Why there |
|---|---|
| 1. Slice 12, all four PRs | Under way. B2 changes the page its PR 2 creates |
| 2. **Bank account PRs B1–B7** | The primary way, useful to every customer. Needs nothing from Paystack |
| 3. Slice 13 (fees, settlements, clearing the queue) | Vento's Paystack needs all three |
| 4. Slice 14 (bank statement import) | Makes the *primary* way match itself. It isn't needed by Vento's Paystack (§13 Q2) |
| 5. **Vento's Paystack PRs V1–V9** | The main way to pay already matches itself by then |

B1 alone could be built before slice 12's PR 2, but both edit the statement and reminder files. One session at a time is simpler.

**What "a statement line matches it" means at each point.** There is no statement import today, and the queue's **Match and issue receipt** arrives in slice 13.
- **After B3:** a person looks in the bank and records the receipt. This is the only confirmation.
- **After slice 14:** an imported line with the right payment reference *and* the exact amount due is an exact match, still confirmed by a person. A right reference with another amount, a bare sale number, or a match to a buyer's "I've sent it" is only a suggestion, checked one by one. Everything else goes to Unmatched money in.
- **Between the two:** a bank credit nobody recognises stays outside Vento, as today. B3 does not add a manual way into the queue.

**Asked of slice 13:** post "the company's part of the fee" (§5) instead of always the whole fee. For `own` the two are equal. Expect a settlement to equal payments less Vento's service fee less Paystack's fee.

**Where the console pages go.** On `main` the console is still in `apps/web/src/features/console`; PR #112 moves it to `apps/admin` and currently has conflicts. The API side is the same either way (`@vento/shared/console`, built on `consoleWindow`). **Land #112 before V8.** If it still hasn't landed, V8 builds in the old folder and #112 carries it over.

## 3. Domain model

| Term | Belongs to | What it is |
|---|---|---|
| **Payment reference** | sale | `SUB0142G`: the sale number plus a check letter. Worked out, not stored |
| **Shown bank details** (`payment_page_accounts`) | company | The exact accounts a payment page showed, and when they were first shown |
| **Transfer notice** (`transfer_notices`) | company | A buyer's "I've sent it": amount, date, the account they were shown, an optional file |
| **Paid twice check** (`paid_twice_checks`) | company | Two payments on one sale that look like the same money |
| **Paystack connection** (changed) | company | Gains a kind, `own` or `vento`. At most one is live |
| **Collection request** (`vento_collection_requests`) | company | Asking to use Vento's Paystack. Never a connection, so it can't take money |
| **Agreement version** and **signature** | Vento; company | The published words; who signed which words, kept word for word |
| **Collection terms** | Vento, with an override per company | Limits and Vento's service fee, in dated versions |
| **Paystack fee rate** | Vento | Paystack's published price, in dated versions with its source |
| **Payment case** (`payment_cases`) | company | A dispute or refund on Vento's account, and what the company owes |
| **Collection problem** (`vento_collection_problems`) | Vento | Something only Vento's staff can fix |

### State machines
```
Transfer notice:  waiting ──Finance records the receipt──▶ received
                     └────Finance: "Not in the bank", with a reason──▶ not_seen ──found later──▶ received

Collection request:
  waiting_owner ──Owner approves──▶ waiting_vento ──staff approve──▶ creating ──▶ approved
     ├─ Owner rejects, or 7 days pass ──▶ closed      ├─ staff decline (reason) ──▶ declined
     └─ company withdraws ──▶ withdrawn               ├─ company withdraws ──▶ withdrawn
                                                      └─ 30 days pass ──▶ closed
  creating: a member of staff holds it for 2 minutes. If they or the server stop, anyone on the
            staff can press Finish approval. It reuses the saved subaccount code.
            Staff can still decline from here; an unused subaccount can take no money.

Connection, kind vento:  (inserted live by the approval) live ──▶ replaced | disconnected
  Paused is not a status: the company is stopped in the console (§9a). No new payments start meanwhile.

Checkout (0090, extended):  open ──verified──▶ paid
                              ├── 7 days unpaid ──▶ expired      (verified later: still recorded)
                              └── Paystack refused to start it ──▶ failed
Payment case:  open ──▶ answered ──▶ kept | lost        refunded (a refund starts here)
               lost, refunded ──amount owed set──▶ owed ──▶ repaid
```

### Rules

**Bank account**
1. **Order.** Bank accounts come first wherever payment details are shown. The buyer's own Paystack account (kind `own`) follows as "Or use your own account for payments". Letters already issued never change (0037).
2. **Which account.** The company's live accounts in the sale's currency with *Show on letters* on, oldest first, as today. A company with none still says "Payment details will follow from our finance team", and Finance's home says **Add a bank account**. We can't make "always on" true for a company that has given us no account.
3. **Payment reference.** `SUB` + the sale number, at least four digits + one check letter (the number divided by 23, remainder looked up in `TRWAGMYFPDXBNJZSQVHLCKE`).
   - Capital letters and digits only, so a bank that drops hyphens or spaces can't break it. Eight characters for most sales.
   - The letter catches every single wrong digit and every swap of two neighbours (tested over 20,000 sale numbers). This matters because neighbouring units often have the same instalment: `SUB-0124` for `SUB-0142` would be another real buyer.
   - Unique within an organization, because sale numbers are. Never changes. Nothing to store or migrate.
   - It counts as valid only when the letter touches the digits and no letter follows it, so "SUB0142 GARBA" is not read as `SUB0142G`.
   - Older documents say "Use SUB-0142". That stays recognised, as a suggestion only.
4. **Exact amount.** Every document and the page show one figure to send: overdue plus due today, or the next instalment if nothing is due.
5. **"I've sent it"** (§4 has the limits). It creates a notice, tells Finance and thanks the buyer. The page never says "paid". Reminders carry on, with "Already sent it? You can ignore this."
6. **Repeat presses.** The same amount and date on the same sale returns the waiting notice and lets the buyer add a file. Different amounts are separate notices, because buyers split transfers to fit their bank's daily limit. At most 5 waiting per sale.
7. **Only Finance confirms.** *Record receipt* opened from a notice is pre-filled and has one extra tick: "I've seen ₦2,479,167.00 in Wema ··6789". The receipt and the notice change in one transaction.
8. **What was shown is kept.** Letters, statements and reminders already keep their own copy. The page keeps each set of accounts it showed, and the notice names the set the buyer saw. If the details have changed since, the page says "These bank details changed on 3 Jan 2027."

**Vento's Paystack**
9. **One live connection.** The existing unique index already allows one live row per company. Vento's kind uses the same table, so the rule holds for both kinds.
10. **Asking.** The server looks up the name with Paystack before the request is saved. If Paystack can't find the account, nothing is saved. If the name isn't close to the company's, Finance must give a reason, the Owner and Vento's staff both see it, and staff give their own reason to approve it. No bank data beyond the name is kept.
11. **Signing comes before the Owner's approval.** The approval (`finance.paystack.vento`) moves the request on to Vento. It never creates a connection.
12. **Vento's approval.** One member of staff claims the request. The subaccount is created outside any transaction. Its code is saved in its own small transaction before anything else. Then, in one transaction, the account, documents and signature are checked again, the old connection is replaced and the new one goes live.
13. **Changing the bank account** is a new request, a new subaccount and a new connection. The old one works until that moment, and late payments on it still settle under it.
14. **Two methods, two buttons.** For `vento` the buyer picks *Card* or *One-time transfer account* on our page. Card starts a checkout limited to `channels: ["card"]`. Transfer uses the Charge API and shows an account that lasts 60 minutes. So we know the method before any money moves.
15. **Every payment** carries `subaccount`, `bearer: "subaccount"` and `transaction_charge` (Vento's service fee in kobo, `0` when none). The gateway adds the first two itself; calling code can't leave them out or change them.
16. **No permanent virtual accounts.** The gateway given out for `vento` has no such call.

### Limits, exactly
All figures are the amount going towards the sale, before fees.

| Test | Rule |
|---|---|
| **Per payment** | A card payment is at most the card limit. A transfer is at most the transfer limit |
| **The instalment itself** | If any instalment this payment would reach has a *full* amount above the method's limit, that method isn't offered, however small the amount typed. This closes splitting, now or a month later |
| **Per sale, any 30 days** | All payments through Vento on the sale, plus this one, are at most the transfer limit; the card part is at most the card limit. This closes splitting across instalments |
| **Per company, per calendar month (Lagos)** | Everything through Vento for the company, plus this one, is at most the monthly limit |

- **Counted:** paid checkouts, plus started ones still holding their place.
- **How long a started payment holds its place:**
  - *Company's month:* 30 minutes (card) or 75 (transfer: the account's 60 plus 15). Longer would let anyone with a payment link use up a company's month by starting payments and leaving.
  - *The sale's 30 days:* until the earlier payment can no longer be paid. A one-time account ends by itself. For a card link we set Paystack's account-wide timeout to 30 minutes. **Until staging proves that a link really stops working then (§12), a card link holds its place on the sale until its checkout expires, 7 days.** Otherwise a buyer could collect several links, let each hold lapse, and pay them all.
  - *What the buyer sees:* "You started a card payment of ₦200,000.00. Continue it, or pay into the bank account above."
- **What can still slip through:** the company's month can go over if several lapsed links on different sales are paid late. Each is recorded, marked over the limit and shown to Vento, who can pause the company.
- **At the same time:** starting a payment takes a lock for that company, adds up, and writes the checkout in one short transaction. Two buyers can't both take the last of the limit. Paystack is called after it commits.
- **Pressing Pay again** for the same amount and method reopens the same payment instead of taking more of the limit.
- **Late money above a limit** is always recorded in full. The transaction is marked over the limit and Vento gets a problem to look at.
- **Lock order:** this lock is only ever taken alone, before the connection and the switch are read. Settling money (0089's order) never takes it, so the two can't deadlock.

### What the agreement must say
Staff write the first draft in the console (V2) and publish it. V2 refuses to publish a version missing any of these headings:
- **Repaying Vento:** the company repays refunds, lost disputes, chargebacks and Paystack's charges on its payments, within a set number of days.
- **Evidence:** it sends Vento proof for a dispute within a set number of hours.
- **Recovery:** Vento may take unpaid amounts out of later payouts.
- **Pausing:** Vento may stop collecting at once.
- **Fees and limits:** what each is, that the buyer pays Vento's, and that the company may pay Paystack's.
- **Its own duties:** SCUML registration, correct details, and only taking money for its own sales.

**Signing** takes a full name, a position, and the tick "I confirm I may sign this for Victoria Gardens Dev. Ltd." The words on screen, blanks filled in, are saved exactly. The signer and every owner get them by email.

## 4. "I've sent it" on a public page

- **Who can press it:** anyone with the link, as with paying. The page shows no buyer name, email or phone. What was sent isn't shown back, except "You told us about ₦2,479,167.00 on 30 Dec."
- **The form:** amount (pre-filled), date (today, up to 30 days back), an optional bank reference (40 characters), and one optional file.
- **The file:** JPEG, PNG or PDF, checked by its content and not its name; 5 MB; photo location data removed. It is stored in `review/`, where files can be deleted (0047). Finance can only download it, never view it inside the app, and each download is audited. It is deleted 90 days after the notice is closed: the receipt is the record, not the file.
- **Malware:** nothing scans uploads yet, and that is already a release condition for the application form. So the file part has its own flag and waits for the same scan. The rest doesn't (§13 Q5).
- **Limits:** the application form's guards (address, link, two uploads at a time per address, slow senders dropped, posts from other sites refused); 10 presses an hour per link; 5 notices waiting per sale.
- **Telling Finance:** there is no notification centre in this product. They get a queue item on Finance's home, a *Transfers to check* list, and an email to people with Finance create for that company, at most one per sale per day.
- **"Not in the bank":** the buyer is emailed "Victoria Gardens hasn't seen your transfer of ₦2,479,167.00 yet", with the reason. Notices waiting over 3 days turn amber. None closes itself.

## 5. Fees and postings (`vento` only)

**Names.** *Credit* A goes towards the sale. *Service fee* S is Vento's. *Paystack's fee* F. *Gross* G is what the buyer pays.

- **Service fee:** S = A × percent + flat, at most its cap, rounded to the nearest kobo. The buyer pays it. It is set to zero until Vento's staff set it.
- **The company pays Paystack's fee:** G = A + S.
- **The buyer pays Paystack's fee:** find the smallest G where G less Paystack's fee on G covers A + S. With X = A + S, percent p, flat f, waived below w, cap c:
  1. G = X ÷ (1 − p), rounded up. If that is below w, use it.
  2. Otherwise G = (X + f) ÷ (1 − p), rounded up.
  3. If p × G + f is above c, G = X + c.
- **Rate today** (Paystack's support site, checked 30 Dec 2026): 1.5% + ₦100, the ₦100 waived under ₦2,500, at most ₦2,000. Kept as a dated row, never in code. It covers Nigerian cards and one-time transfers. **Foreign cards cost 3.9% + ₦100, and no cap is published for them**, so quoting ₦2,000 would leave the company far short. They stay off on Vento's Paystack; those buyers pay into a bank account.

| Goes towards the sale | Vento's fee | Who pays Paystack | Buyer pays | Paystack keeps | Company receives |
|---|---|---|---|---|---|
| ₦50,000.00 | none | buyer | ₦50,862.95 | ₦862.94 | ₦50,000.01 |
| ₦200,000.00 | none | buyer | ₦202,000.00 | ₦2,000.00 | ₦200,000.00 |
| ₦2,479,167.00 | ₦1,000.00 | buyer | ₦2,482,167.00 | ₦2,000.00 | ₦2,479,167.00 |
| ₦2,479,167.00 | ₦1,000.00 | company | ₦2,480,167.00 | ₦2,000.00 | ₦2,477,167.00 |

**If the real fee differs** from the quote (rounding, or a price change), the company bears or keeps the difference. It goes to *Payment processing fees*, never to the sale or to income. More than ₦1 out raises a problem for Vento, because the stored rate is probably old.

**Postings in the company's books.** One rule covers every combination: *the company's part of the fee* = Paystack's real fee − what the buyer paid towards it.

| Event | Entry |
|---|---|
| Receipt | Dr 1180 Paystack clearing A · Cr 2200 Buyer money held A |
| Fee (slice 13) | Dr 6410 · Cr 1180, the company's part. The other way round if it is negative (the 1 kobo above) |
| Settlement (slice 13) | Dr bank · Cr 1180, what Paystack paid out |

- **Company pays, no service fee:** part = F. Bank gets A − F. Clearing ends at nil.
- **Buyer pays, no service fee:** part = 0 or a kobo. Bank gets A.
- **Company pays, with service fee:** part = F, worked out on A + S, so the company pays Paystack on Vento's fee too (at most ₦2,000 in all). The agreement says so.
- **Buyer pays, with service fee:** part = 0 or a kobo. Bank gets A.
- Vento's service fee never appears in the company's books. It is kept on the transaction and named on the receipt: "You also paid a ₦2,000.00 Paystack fee and a ₦1,000.00 Vento service fee. They don't count towards your unit."
- **For `own`:** no change. The company bears the fee, as accepted in slice 12.

**When the amount differs** from what we asked, the reference is certain but the credit isn't. The money goes to Unmatched money in with the buyer and sale named (0089). The amount held there is what was paid, less S, less the buyer's quoted part of Paystack's fee; if that isn't above zero, it is a problem for Vento's staff instead.

## 6. Database

Every company table has `organization_id`, `entity_id`, composite foreign keys, `unique (org, id)`, timestamps and an isolation test. Only what is particular is listed.

**M1, payment page (B2)**
- `payment_page_accounts`: `link_id`, `accounts jsonb`, `accounts_hash`, `first_shown_at`. Unique `(org, link_id, accounts_hash)`. Append-only. Opening the page adds a row only when the details are new.

**M2, transfer notices (B3)**
- `transfer_notices`: `subscription_id`, `link_id`, `shown_accounts_id`, `amount numeric(14,2)`, `currency`, `sent_on date`, `bank_reference`, `status (waiting|received|not_seen)`, `receipt_id`, `file_id`, `reason`, `closed_by_user_id`, `closed_at`.
  - Partial unique `(org, subscription_id, amount, sent_on) where status = 'waiting'`; unique `receipt_id` where set.
  - Checks: `received` has a receipt; `not_seen` has a reason; amount above zero. A foreign key ties the receipt to the same company.
- `paid_twice_checks`: `subscription_id`, `first_receipt_id`, `second_receipt_id` or `transfer_notice_id`, `status (open|checked)`, `outcome`, `note`, `checked_by_user_id`. Unique per pair.
- `file_purpose` gains `transfer_proof` (held in `review/`). Audit labels.

**M3, Vento's settings (V2)**: platform tables with no `organization_id` (0015), changed only by staff
- The Vento-wide switch is a row in `paystack_switches` (M8, B6).
- `vento_collection_terms`: `card_max`, `transfer_max`, `month_max`, `service_percent numeric(7,4)`, `service_flat`, `service_cap` (nullable), `reason`, by. Append-only. Checks: `card_max <= transfer_max <= month_max`, service percent 0–10. **No row means no collecting.**
- `paystack_fee_rates`: `percent`, `flat`, `flat_waived_below`, `cap`, `effective_from date` (unique), `source`, `checked_on`. Append-only.
- `collection_agreement_versions`: `version`, `status (draft|published)`, `summary`, `evidence_hours`, `repay_days`, `sections jsonb`, `reason`, by. One draft at most. A trigger refuses any change to a published row.
- `vento_collection_problems`: `kind (unknown_reference|split_missed|fee_differs|over_limit|settlement_unproven|settlement_mixed|event_unreadable|credit_not_positive)`, nullable `organization_id` and `entity_id` (as `platform_audit_events`), `paystack_transaction_id`, `reference`, `detail jsonb` (no personal data), `status`, `note`, by. Unique `(kind, mode, reference)`.

**M8, off switches (B6, so it lands before M3)**: platform tables, changed only by staff
- `paystack_switches`: `scope (all|vento)`, `is_on`, `reason`, `changed_by_user_id`. Append-only, newest counts. **No row means `all` is on and `vento` is off.**
- `paystack_company_stops`: `organization_id`, `entity_id` (composite key), `stopped`, `reason`, by. Append-only, newest counts, no row means not stopped.

**M4, setting up (V3)**
- `vento_collection_requests`: `status`, `mode`, `collection_account_id`, a copy of `bank_code`, `paystack_bank_code`, `bank_name`, `account_number`, `account_name`, plus `held_name`, `held_name_checked_at`, `names_agree`, `mismatch_reason`, `rc_number`, `scuml_number`, `fee_payer (buyer|company)`, `signature_id`, `approval_request_id`, `asked_by_user_id`, `claimed_by_user_id`, `claim_token`, `claimed_until`, `subaccount_code`, `connection_id`, `decided_by_user_id`, `decided_at`, `decision_reason`, `version`.
  - Partial unique `(org, entity_id)` where status is `waiting_owner`, `waiting_vento` or `creating`. Unique `subaccount_code`.
  - Checks: a reason when the names don't agree or it's declined; `approved` has a connection and a code. A trigger allows only the moves in §3, and lets the code be set once.
- `vento_request_files`: `request_id`, `file_id`, `kind (cac|scuml|other)`.
- `collection_agreement_signatures`: `version_id`, `full_text`, `text_sha256`, `full_name`, `position`, `confirmed_words`, `signed_by_user_id`, `ip_masked`, `signed_at`. Unique `(org, entity_id, version_id)`. Append-only: update, delete and truncate are refused.
- `vento_collection_overrides`: per company, the same columns as the terms, each nullable (null means the default), `reason`, by. Append-only, newest counts.

**M5, connections of two kinds (V4)**: touches a table with existing rows
- `paystack_connections` gains `account_kind (own|vento) not null default 'own'`, `subaccount_code`, `request_id`, `fee_payer`.
- `secret_key_last4`, `buyers_expected` and `prepared_by_user_id` become nullable, each with a check that `own` still has them. The sealed-key check is re-created per kind: `own` exactly as today; `vento` has no key columns at all, a subaccount code, a request, `dva_status = 'unavailable'`, and is never `pending` or `cancelled`.
- Unique `subaccount_code`. Unique `(org, entity_id, account_kind, id)` for later keys.
- `paystack_connections_flow` is re-created with a second branch. The `own` branch is copied word for word. The `vento` branch lets a row be born live only from a request in `creating` with the same code, account and mode, and only the fee payer and ending may change.
- The gateway trigger: a company's `vento` connections in one mode share one gateway account, *Vento collections · Victoria Gardens Dev. Ltd*. For `own` it is unchanged.
- **Safety:** nullable columns and a constant default, so no rewrite. New checks are `NOT VALID`, then validated. The table has one or a few rows per company.

**M6, taking money (V5)**
- `paystack_checkouts` gains `method (card|transfer|any) default 'any'`, `gross`, `service_fee default 0`, `buyer_paystack_fee default 0`, `fee_rate_id`, `terms_id`, `override_id`, `holds_until`, `authorization_url`, and `transfer_bank`, `transfer_number`, `transfer_name`, `transfer_expires_at`. Unique `reference` across all organizations. Index `(org, entity_id, created_at)` for the sums. `gross` is filled for existing rows, then required.
- `paystack_transactions` gains `gross`, `service_fee`, `buyer_paystack_fee`, `split_reached boolean`, `late boolean`, `over_limit boolean`, all nullable or defaulted. Written once.

**M7, settlements and money going back (V6)**
- Slice 13's settlement table gains a unique index on Paystack's settlement id for `vento` rows, so two companies can never hold the same one.
- `payment_cases`: `paystack_transaction_id`, `kind (dispute|refund)`, `provider_id`, `mode`, `amount`, `answer_by`, `status`, `owed_amount`, `owed_reason`, `owed_due_on`, `repaid_on`, by and when for each step. Unique `(kind, mode, provider_id)`.

**Rollback:** M1–M4 and M7 are new tables. For M5 and M6, old code still reads `own` rows. Turn the switch off before rolling back V4 or later once a Vento connection exists.

## 7. Contract, permissions and gateway

**Customer procedures** (another organization's or company's id is always `NOT_FOUND`)

| Procedure | Input → output | Main refusals | Permission |
|---|---|---|---|
| `payments.transferNotices` | page, company, status → list | – | `finance.view` |
| `payments.transferNotice` | id → item with the accounts shown | – | `finance.view` |
| `payments.transferProof` | id → 5-minute download | `NOT_FOUND` once deleted | `finance.view`, audited |
| `payments.closeTransferNotice` | id, reason → item | `CONFLICT already_closed` | `finance.create` |
| `receipts.record` (changed) | + optional `transferNoticeId`, `seenInBank: true` | `CONFLICT notice_closed` | `finance.create` |
| `payments.checkPaidTwice` | id, outcome, note | `CONFLICT already_checked` | `finance.create` |
| `ventoPaystack.start` | company → accounts, last SCUML number, agreement, limits, fees | `CONFLICT not_available`, `already_waiting` | `finance.edit` |
| `ventoPaystack.lookupName` | account, bank → held name, agree or not | `CONFLICT account_not_found`; `SERVICE_UNAVAILABLE`; 6 a minute | `finance.edit` |
| `ventoPaystack.sign` | version, name, position, tick → signature | `CONFLICT version_changed` | `finance.edit` |
| `ventoPaystack.ask` | account, SCUML number, files, fee payer, reason | `CONFLICT not_signed`, `name_reason_needed`, `account_changed` | `finance.edit`, then approval |
| `ventoPaystack.withdraw`, `.disconnect`, `.setFeePayer` | id, version | `CONFLICT stale` | `finance.edit` |

- **Limits on people:** company scope applies to all. Members limited to projects see none of the setup, as with Paystack today.
- **Approval** `finance.paystack.vento`: default the Owner, refused when there is no rule, never the asker, except a sole owner (audited). The approver sees the account, the held name, any mismatch, who signed, the limits and what it replaces.

**Console procedures** (`console.payments.*`, active super-admin with fresh two-step; every change has a reason, an idempotency key and an audit row): `requests`, `request`, `openFile`, `approve`, `finishApproval`, `decline`, `companies`, `stopCompany`, `startCompany`, `setOverride`, `terms`, `setTerms`, `setFeeRate`, `agreement`, `saveDraft`, `publish`, `switch`, `setSwitch`, `problems`, `closeProblem`, `cases`, `markAnswered`, `setResult`, `setOwed`, `markRepaid`.
- Staff opening a company's document is new for this product. It is audited on both sides, and the setup screen tells the company so.
- Console lists show the company and the sale number, never the buyer's name.

**Public routes**
- `GET` and `POST /pay/:token` (changed), `POST /pay/:token/sent` (B3), `GET /pay/:token/done`.
- `POST /api/webhooks/vento-paystack` (V5). A new path, because `/api/webhooks/paystack/:accountRef` reads the last part as an account and must not change.

**Vento's key**
- `VENTO_PAYSTACK_SECRET_KEY`, server environment only. Its prefix sets test or live. Empty means the option doesn't exist and nothing else changes.
- `sk_live_` stops the server starting unless `PAYSTACK_LIVE_KEYS=on`. Where live keys are on, a test key is treated as no key: the API starts with a warning and doesn't offer Vento's Paystack. `PAYSTACK_TRANSPORT=fake` ignores the key and uses the built-in stand-in.
- Only `env.ts` and `integrations/paystack/vento.ts` may name it. That file gives out two things:
  - `ventoCollector(subaccountCode)`: verify, start a card checkout, make a one-time transfer account. Nothing else. The subaccount is fixed inside it.
  - `ventoAccount()`: banks, name lookup, create and find a subaccount, settlements. Only the setup, console and settlement files may import it.
- **How the test proves it:** `module-boundaries.test.ts` gains three walks: who names the variable, who imports each of the two, and that no file outside `integrations/paystack/` calls `transport.bind`. `env.ts` errors never print the value. The existing planted-key test runs with this key too: audit, logs, errors, outputs and console.

## 8. How money is recorded on a shared account

1. **Signature first.** The route checks Vento's key over the raw body. A bad signature gets 401 and nothing is stored.
2. **Company from our own records.** The payment's reference is looked up in `paystack_checkouts`, unique across all organizations. That row gives the organization, company and connection. The body's metadata, subaccount and email are never used to choose.
   - For a dispute the reference is `data.transaction.reference`; for a refund, `data.transaction_reference` (*dispute path unverified*).
   - **Unknown reference:** 200, no company told, one `unknown_reference` problem with the event name and reference only.
3. **Then the same path as today.** The event is stored for that company and `settleReference` runs. It asks Paystack, and records only success, NGN and our reference. The verified amount is compared with the checkout's `gross`; when they are equal, the sale is credited with the checkout's amount, never the gross.
4. **No webhook needed.** The per-minute sweep checks each started payment at 2, 10 and 60 minutes, 24 hours, 3 days and 7 days. The flag, the switch, a pause or a disconnect never stop it.
5. **Split check.** The verified subaccount must be the connection's, and Vento's part no more than the service fee. If not, the buyer still gets the receipt, the transaction is marked, and staff get a `split_missed` problem and email.
6. **Settlements** (after slice 13). For each Vento connection, live or ended within 60 days, list settlements for its subaccount and read every page of transactions. Keep one only if there is at least one and **every** reference is that connection's. If any belongs to someone else or is unknown, store nothing for the company and raise a problem.
7. **Disputes and refunds** open a case, email Vento's staff, alert the company, and post nothing. Staff record the result and what is owed. Saving an amount owed emails the owners with the reason and the date, counted from the days in the version that company signed.
8. **Paid twice.** Raised when a Paystack payment and a bank receipt on one sale have the same amount within 7 days, or a Paystack payment lands while a notice for the same amount is waiting. Both are kept. Finance sees **Paid twice?** on the sale and on their home, checks, and writes what happened. The second payment is credit on the sale.
9. **Paystack doesn't answer.** If starting a payment gets no answer in 8 seconds, the page changes to the bank account with the amount before fees, and says "If you already paid by card, don't pay again. We're checking." That checkout lets go of its limit but is still checked. The next buyer is offered Paystack as usual. The same fallback serves `own`.

**Isolation.** Company tables are found only through the checkout's own keys. Platform tables are staff-only. Problems never appear in a customer procedure.

## 9. Setup in awkward cases

| Case | What happens |
|---|---|
| Two staff press Approve together | One claims it. The other sees "Bola is approving this now." One subaccount, one connection |
| Server stops after the subaccount was made, before its code was saved | **Finish approval** first asks Paystack for a subaccount carrying our request id and uses it. If the search finds none it makes another; the lost one can never receive money, because nothing names it |
| Vento's key changed between test and live while a request waited | Approving is refused: "This was sent under a different Paystack mode. Decline it and ask them to send it again." |
| Test mode | Paystack's test mode doesn't accept real bank accounts for subaccounts (met by Hotels) and allows only a few name lookups a day. There the subaccount uses Paystack's test account, the company's own stays on the request, and the screen says "Test mode: the name wasn't checked" when it wasn't. In live mode an unchecked name is never accepted |
| Server stops after the code was saved | **Finish approval** reuses the code |
| The bank account was edited or archived while waiting | Approving is refused: "This account changed after it was checked. Ask them to send it again." Archiving or editing is refused while a request or a live connection names it, and for 14 days after a connection ends |
| A new agreement version is published while a request waits | It can be approved on the version signed. New requests need the new one |
| A new version is published for live companies | Collecting goes on under the version they signed. Owners are emailed and the card asks them to sign |
| `own` → `vento` | Vento's approval replaces the own connection. Buyers' own virtual accounts are retired, as for any different account (0087). The Owner is told how many before approving. Late money to the old ones is still recorded |
| `vento` → `own` | Today's Connect approval replaces it and withdraws any waiting request. "Same account?" compares only with earlier `own` connections, so reconnecting an old account keeps its webhook address |
| Pause | Immediate, with a reason, and owners emailed. The page shows the bank account. Resume needs a reason too |
| Disconnect | Finance edit with a confirm, as today. Late payments still settle |
| Owners emailed | Asked, Owner approved, Vento approved, declined, paused, resumed, disconnected, new version, amount owed. The signer and owners get the full signed text |

A subaccount made through the API starts unverified, and Paystack holds its first payout until it is verified in Paystack's dashboard. The approval screen says so, and the company stays on a "Verify in Paystack" list until staff tick it.

## 9a. Turning Paystack off from the console

One page in Vento's console, **Payments → Paystack on or off**. Each change needs a reason, is audited and takes effect at once.

| Control | Covers | Starts |
|---|---|---|
| **All Paystack, everyone** | Companies' own accounts and Vento's | On, so existing connections don't change |
| **Vento's Paystack, everyone** | `vento` only | Off |
| **One company** | Whatever Paystack that company uses, now or later | On |

- **Any "off" wins.** Turning everyone back on doesn't turn on a company that was stopped by itself.
- **What stops:** new card payments and one-time accounts, new virtual accounts, and the buyer's own account on new documents and the payment page. Buyers see the company's bank account.
- **What carries on:** checks, webhooks and receipts for money already sent. **An `own` virtual account a buyer already has still accepts transfers at Paystack; Vento can't close that from here.** Such money is recorded as usual.
- **Kept against the company, not the connection,** so reconnecting, or moving between `own` and `vento`, can't get round it. "Pause" elsewhere in this plan means this control.
- **Owners are emailed** when their company is stopped or started, with the reason. For an everyone switch, the companies' Paystack card says "Card and transfer payments through Paystack are off for now."
- **Tests (B6):** each control alone and together, for both kinds; reconnecting while stopped; a late payment and a virtual account transfer while off are receipted; another company is untouched; a customer can't reach either control; two staff at once.

## 10. UI and copy

No approved design exists for any screen here except the shells they sit in. Each needs the ui-designer before its PR opens.

| Screen | SCREENS.md (line today) | Design | Route |
|---|---|---|---|
| Payment page (bank first, card, one-time account, sent, result) | new row "Payment page (public)", replacing slice 12's "Card payment link" row | none; `page-frame.ts` | `/pay/:token` |
| Transfers to check | **new row** | list pattern | `/finance/transfers-to-check?entity=&status=&item=` |
| Record receipt from a notice; **Paid twice?** | 129 and the receipt sheet | pattern | existing |
| Letters, statement, reminder, new schedule | 308, 309, 316, 317 | layout kept | PDF and email |
| Integrations: *Get paid by card and transfer* | 284 | SetIntegrations (connected card only) | `/settings/integrations?company=&sheet=vento-paystack` |
| Approval detail | 29 | existing | existing |
| Console: Payments (Requests · Companies · Problems · Disputes and refunds · Settings · Agreement) | **six new rows** | AdminOrgs pattern | `/payments/*` in the admin app |

**Payment page, in this order**
1. The company, the sale and unit, and "Due now ₦2,479,167.00".
2. **Pay into our bank account.** Bank, account name, number with **Copy**, *Payment reference* `SUB0142G` with **Copy**, *Amount* with **Copy**. "Put the reference in the narration, so we can find your payment." Then **I've sent it**.
3. **Other ways to pay** (closed at first), only when available: card, one-time account, or for `own` the buyer's own account and Paystack checkout. Fees are shown line by line before the button **Pay ₦202,000.00**.
   - Above a limit: "This amount is above our limit for card payments. Please use the bank account above."
   - For `vento`: "Paystack takes this payment through Vento for Victoria Gardens Dev. Ltd. Your bank statement may show Paystack or Vento."
- After **I've sent it**: "Thank you. We've told Victoria Gardens Dev. Ltd. They'll check their bank account and email your receipt."
- The one-time account shows a countdown and "Send exactly ₦202,000.00. Paystack returns any other amount."

**Setup sheet:** *Bank account* → *Company details* → *Agreement* → *Check and send*. Pre-filled: the only naira account, the RC number, the last SCUML number, *Paystack's fee: the company pays* (as slice 12). Words: "The name doesn't look like Victoria Gardens Dev. Ltd. Tell us why." · "Waiting for Olumide Bankole" · "Vento is checking your details" · "Paused by Vento: …".

**States, all screens:** skeleton, empty, error with **Try again**, 375 px, 44 px targets, dark mode, keyboard. **Budgets:** the payment page stays server HTML and works without scripts; new web chunks are lazy and at most 30 KB; `/pay` at most 150 ms p95; starting a payment at most 100 ms of database time with 5,000 checkouts that month; lists at most 100 ms p95.

**Reuse:** `public/page-frame.ts`, the application form's upload guards, `DataTable`, `SheetFrame`, `StatusBadge`, the record receipt sheet, `paystack-card.tsx`, the Unmatched money in page, the console's `ChangeSheet` and `applyOnce`.

## 11. PRs, files, tests and docs

Each PR is safe to merge alone. Sizes are non-test lines, roughly. Elsewhere in this plan "B3", "V3", "V4", "V5" and "V8" mean all their parts.

**The switch stays off in production until V9 has merged and the checklist in §13 is complete**, so no company collects before disputes, settlements and the console exist.

### Bank account first

| PR | Contents | Behind | Size |
|---|---|---|---|
| **B1** `feat/bank-first` | Payment reference; bank before Paystack on new letters, statements, reminders and new schedules; the exact amount to send; owners emailed when an account shown to buyers is added or changed | nothing: live for everyone | 400 |
| **B2** `feat/payment-page` | M1. The page opens for any sale that takes money; bank first; shown details kept; link on documents without Paystack; fallback when Paystack is down | `finance.payment_page` | 600 |
| **B3a** `feat/transfer-notices-api` | M2. "I've sent it", list, close, receipt from a notice, emails, home item | `finance.payment_page` | 600 |
| **B3b** `feat/paid-twice-and-proof-api` | **Paid twice?**; the attached file, its download and 90-day deletion | `finance.payment_page`; file: `finance.transfer_proof` | 400 |
| **B4** `feat/transfer-notices-web` | Transfers to check, the pre-filled receipt sheet, **Paid twice?**, home | same | 600 |
| **B5** `feat/bank-pay-e2e` | e2e, journeys, help | – | 250 |
| **B6** `feat/paystack-off-switches` | M8. Console: turn off all Paystack for everyone, or for one company (§9a). Covers `own` from this PR, `vento` from V4 | staff only | 500 |
| **B7** `feat/bank-account-approval` | Changing or adding a bank account buyers see needs the Owner's approval | nothing: live for everyone | 350 |

### Vento's Paystack (after slice 13)

| PR | Contents | Behind | Size |
|---|---|---|---|
| **V1** `feat/vento-paystack-client` | The key, `vento.ts`, the two gateways, the stand-in, fee maths, boundary walks. No table, no screen | key unset | 700 |
| **V2** `feat/vento-paystack-settings-api` | M3. Console API: terms, fee rates, agreement | staff only | 800 |
| **V3a** `feat/vento-paystack-sign-api` | M4. Name lookup, agreement signing, signed copies emailed | `finance.vento_paystack` | 500 |
| **V3b** `feat/vento-paystack-ask-api` | Ask, documents, Owner approval, withdraw, expiry, emails | same | 500 |
| **V4a** `feat/paystack-connection-kinds` | M5 alone: two kinds of connection, with `own` proven unchanged | nothing visible | 400 |
| **V4b** `feat/vento-paystack-approve-api` | Claim, create, finish, decline; B6's switches applied to `vento`; overrides; switching kinds | flag; still no money | 600 |
| **V5a** `feat/vento-paystack-record-api` | M6. The shared webhook, settling with fees, split check, sweep. Recording ships before anything can be paid | never gated | 500 |
| **V5b** `feat/vento-paystack-card-api` | Limits and holds; fees on the page; card payments; fallback | flag **and** the switch **and** terms | 450 |
| **V5c** `feat/vento-paystack-transfer-api` | One-time transfer accounts | same | 300 |
| **V6** `feat/vento-paystack-money-back` | M7. Proven settlements, disputes, refunds, amounts owed, problems | never gated | 800 |
| **V7** `feat/vento-paystack-web` | The setup sheet, the card, the approval detail | flag | 700 |
| **V8a** `feat/vento-paystack-console` | Console: requests, companies, limits and fees, agreement | staff only | 600 |
| **V8b** `feat/vento-paystack-console-cases` | Console: problems, disputes and refunds, amounts owed | staff only | 400 |
| **V9** `feat/vento-paystack-e2e` | e2e, docs, runbook | – | 350 |

**Side by side:** B3's shared contract is pushed first, so B4 can start. V2 to V6 are one after another. V7 can start after V3's contract and V8 after V2's. Builders: payments for B2, B3 and V1–V6, with finance reviewing V5 and V6's postings; frontend for the rest; **security** reviews B3 and V5; devops adds the env name, the webhook route and the sweep's line in the runbook.

### Files (main ones)
- **shared:** `payments/payment-reference.ts`, `payments/transfer-notices-schema.ts`, `paystack/fees.ts`, `paystack/vento-schema.ts`, `paystack/vento-words.ts`, `console/payments-schema.ts`, the approvals and features catalogs, `files/purposes.ts`, audit labels; optional additions to the statement, letter and reminder snapshots so old ones still parse.
- **api, bank:** `modules/payments/payment-instructions.ts`, `modules/payments/transfer-notices/` (new), `reminders/reminder-facts.ts`, `statement/statement-snapshot.ts`, `documents/pdf/pay-accounts` users, email templates, `public/pay.routes.ts`, `public/pay-html.ts`.
- **api, Vento:** `integrations/paystack/vento.ts`, `integrations/paystack/vento-webhook.ts`, `modules/finance/vento-paystack/` (new: `lookup`, `sign`, `ask`, `approval`, `limits`, `collect`, `split`, `cases`), `platform/operations/vento-paystack.ts`, `platform/console/payments.service.ts`, `modules/finance/paystack/connections.ts` (`previousOf` looks at `own` only), `env.ts`, `platform/cli/finance.ts`, `test/module-boundaries.test.ts`.
- **web:** `features/finance/transfers/`, `features/integrations/vento-paystack/`; **admin:** `features/payments/`.

### Tests
No test calls Paystack. Races run on real Postgres.

| Asked for | Test | PR |
|---|---|---|
| Company and organization isolation, shared webhook | A's reference inside a body naming B's organization, checkout, subaccount and email writes only to A. An unknown reference writes to nobody. Two companies in one organization stay apart. Every new id gives `NOT_FOUND` elsewhere | V5 |
| Isolation, settlements | A settlement holding A's and B's payments is stored for neither. One with an unknown payment, an empty one, and one whose second page fails are not stored. The database refuses one settlement on two companies | V6 |
| Duplicate, late, wrong amount | Webhook, return page and sweep together make one receipt and one email. Paid after expiry, after a pause, after disconnect and after the switch is off: recorded and marked late. More and less than asked: in the queue with buyer and sale. Sweep alone, with the webhook route never called | V5 |
| Limits under simultaneous payments | 20 starts at once with room for 3: exactly 3. Card and transfer together. Month and sale limits together. A lapsed hold frees the company's month. Several card links collected on one sale, each left past 30 minutes: the next is refused while an earlier one can still be paid. The same press twice reuses one. An instalment over the limit is refused at ₦100. Splitting into 10 is refused. Late money above the limit is recorded and flagged | V5 |
| Paystack down, then paid both ways | Start times out → bank account with no fee → "I've sent it" → the old checkout verifies → Finance records the bank one → two receipts, one **Paid twice?**, no refund | B3 (`own`), V5 |
| Two staff at once | Two approvals: one subaccount call, one connection. Approve against decline. Approve against the company's withdraw. A stop at each step, then **Finish approval** | V4 |
| `own` unchanged | Slice 11's and 12's suites pass with no edits except the printed order. The exact body sent for `own` has no `subaccount`, `bearer` or `transaction_charge`. Existing rows pass M5 untouched. The `own` webhook file is not changed | V4, V5 |

**Also**
- **B1:** the check letter over 20,000 numbers; "SUB0142 GARBA"; an old letter prints as before; foreign sales show their own currency's account.
- **B2:** the page with no Paystack, no email, a foreign sale, no bank account; accounts changed between two visits; no buyer details in the HTML.
- **B3:** wrong type under a right name, 5 MB and one byte, a slow sender, another site's post, a sixth notice, the same press twice, a closed sale, the file gone after 90 days, a receipt racing "Not in the bank".
- **V1:** fees at ₦2,400.00, ₦2,462.49, ₦2,462.50 and ₦50,000.00, the cap's edge, each payer with and without a service fee; whole kobo or an error; `transaction_charge: 0` present in the body; the planted-key search; the start-up rules.
- **V2:** a published version can't be edited; two staff publishing at once; the live switch refuses without a published agreement, limits and a fee rate.
- **V3:** asking without signing; the signed text equals what was shown; mismatch without a reason; the sole owner; expiry.
- **V6:** a reminder event twice; a refund after a lost dispute is one case; nothing is ever posted.
- **e2e:** J-FIN-14 (bank transfer from reminder to receipt, with file), J-FIN-15 (setup from Finance through Owner and staff to a card payment), and a click-through of every control on every new screen, phone and dark.

### Docs in the same PRs
- **SCREENS** rows above and **CHANGES** for every departure. **DOMAIN:** the terms in §3; *Paystack connection* and *Unmatched money in* amended.
- **Journeys:** J-FIN-02 amended (bank first); J-FIN-14 *Buyer pays by bank transfer* and J-FIN-15 *Collect through Vento's Paystack* added; `12-vento-admin.md` gains approving a company and working a dispute.
- **Help:** *How buyers pay you*, *Transfers to check*, *Collect through Vento*, *Refunds and disputes*. **CHANGELOG** at B1, B5 and V9.
- **Decisions:** 0091, with "refined by" lines on 0061, 0087, 0088, 0089 and 0090.
- **Spec:** the Paystack section, and slice 14's rule 3 (the payment reference, not a bare sale number, is exact).
- **Skill, RUNBOOK, `.env.example`:** the key's name, the second webhook, the new sweep steps, what to do when Paystack freezes the account, and how to change the key.

## 12. Conflicts, unverified points and risks

### Where the request meets something else
1. **"It is off by default."** Read as: *collecting through Vento's Paystack is off until staff turn it on.* The other reading (a stop button that starts unpressed) would mean collecting starts on. §13 Q3.
2. **Vento's key in the environment.** 0061 ruled this out because one key would mix customers' money. Subaccounts answer that: each company's share goes to its own bank. 0091 records the change, for `vento` only.
3. **The page when Paystack is off.** 0090 (accepted today) gives a 404. The request needs the bank account always. B2 changes 0090. 0088's "virtual account first" also changes to second.
4. **"Different amounts are still recorded, and flagged."** They are recorded in Unmatched money in with the buyer and sale named, not as an automatic receipt. That is 0089's rule, and "never guess" in the same request.
5. **Paystack returns wrong transfer amounts itself.** For a one-time account, its docs describe a "rejected" event when the amount is wrong. So on Vento's Paystack a wrong transfer normally never arrives. The page tells the buyer.
6. **An expiry on every link.** Paystack allows 15 minutes to 8 hours for a one-time account. For a card checkout it documents no expiry per payment, only one timeout for the whole Paystack account. Our own hold ends after 30 minutes, and later payments are still recorded.
7. **"Vento's account has one webhook."** If this is the same Paystack business Vento Hotels uses, its webhook already belongs to Hotels. §13 Q4.
8. **"A statement line matches it."** Statement import doesn't exist until slice 14. Until then only a person confirms (§2).
9. **"Recover unpaid amounts from later payouts."** The agreement will allow it. The software won't do it: Paystack documents no way to hold back part of a payout, and a person should decide. Staff record what is owed; Vento asks for it.
10. **"Payment pages" and "always on"** can't hold for a company with no bank account in Vento. Rule 2.
11. **Existing `own` connections** keep everything except the printed order. Reminders used to show only the buyer's own account; they now show the bank account and then that one.

### Unverified at Paystack
Confirm on staging in test mode straight after V1, before V4 and V5 are built on them, and write the answers into the paystack skill. This needs Vento's *test* key, typed by the owner into staging's own settings. "Ask" means Paystack support, in writing.

| Point | How |
|---|---|
| `transaction_charge: 0` is honoured, not ignored | Pay ₦1,000, read `fees_split` on Verify. The docs are silent |
| What `percentage_charge: 0` means. One page describes it as the main account's share; another example gives that share to the subaccount | Same payment. If wrong, the split check catches it on the first payment |
| Subaccount, `bearer` and `transaction_charge` work on one-time transfer accounts, and the split is right once *paid* | Pay one with the test bank. Hotels has only confirmed that the request is accepted |
| Field names: `settlement_bank` or `bank_code`; the `subaccount` and `fees_split` shapes; dispute fields | Read real answers |
| `bank.transfer.rejected`: on one docs page but missing from the event list | Send a wrong amount in test mode |
| Whether a test dispute can be made at all. Nothing in the docs says so | Ask. This is on your checklist |
| Whether the account's timeout also ends an unopened checkout, and whether late card payments can happen | Set it, wait, try to pay. **This decides how long a card link holds its place on a sale (§3, Limits), so it is answered before V5b** |
| Whether the settlement filter wants the subaccount's code or number; whether the list is reliable | Compare with the dashboard. We prove each one regardless |
| Whether prices include VAT; how Paystack rounds a kobo | Compare `fees` on ten payments |
| Whether more than one webhook address is allowed. A search result mentions a newer feature; the page wouldn't open | Ask |
| Highest amount for a card or a one-time account | Ask |

**Known already:** disputes must be answered within 16 hours or Paystack accepts them and refunds from the balance; Vento, as the main account, carries refunds and disputes; money already paid to a company can't be pulled back by Paystack; one-time transfer accounts must be switched on by Paystack support; a "Starter" business can only ever receive ₦8,000,000, so Vento's must be a registered business.

### Risks
- **One frozen account stops every company on it.** Mitigation: limits, checks before approving, and the bank account is always first and unaffected.
- **Money Vento can't recover.** Paid out, then disputed. Bounded by the monthly limit for each month, though several months can be disputed at once. The agreement gives a right to it, not the money.
- **A wrong bank account shown to buyers.** This matters more now that it's first. Owners are emailed in B1; approval is §13 Q6.
- **A public page that takes files.** Own flag, scan first, security review.
- **The buyer doesn't recognise "Vento" on a bank statement** and disputes it. Said before paying and on the receipt.
- **Charging buyers Paystack's fee** may meet card-scheme or consumer rules. The default is that the company pays.
- **Scale of V.** Fourteen small PRs before the first naira. The bank PRs give value on their own if Vento's Paystack is delayed.

## 13. Questions for the owner (all answered 30 Dec 2026: as recommended)

1. **Starting limits.** All before fees; you can change them in the console at any time.

   | | Careful | **Recommended** | Wider |
   |---|---|---|---|
   | Card, per payment and per sale in 30 days | ₦100,000 | **₦250,000** | ₦500,000 |
   | Transfer, per payment and per sale in 30 days | ₦1,000,000 | **₦3,000,000** | ₦5,000,000 |
   | Company, per month | ₦10,000,000 | **₦25,000,000** | ₦50,000,000 |

   - **Why:** card payments can be disputed months later, transfers rarely. ₦3,000,000 fits a normal monthly instalment (₦2,479,167.00 in our example) and stays under the ₦5,000,000 cash figure in the money-laundering law. ₦25,000,000 is about ten such instalments, and caps what one month of one company can cost Vento. Earlier months can add to it, because a card payment can be disputed long after. Raise a company after three clean months.
   - **What it means in practice:** at ₦250,000, a buyer whose instalments are ₦2,479,167.00 can't use a card at all, even for part of one. Cards suit small plans, fees and deposits; the rest use the bank account or a one-time transfer account.
   - **If you choose lower or higher:** only the numbers change. With ₦1,000,000, most instalments would go to the bank account. An instalment above a limit can't be part-paid that way at all; that is what stops splitting.
2. **Statement import before Vento's Paystack?** *Recommend yes:* finish slice 12, then the bank PRs, slices 13 and 14, then Vento's. The main way to pay then matches itself. *If no:* Vento's Paystack comes one slice sooner, and Finance keeps checking the bank by eye for longer.
3. **The console switch.** *I read it as:* collecting is **off** until you turn it on. *If you meant the opposite,* collecting starts for each company as soon as staff approve it.
4. **A separate Paystack business for Vento Real Estate?** *Recommend yes,* even if Vento Hotels already has one: its own key, its own webhook, and a freeze on one doesn't stop the other. *If you share one:* instant notice goes to Hotels, so ours depends on the once-a-minute check, and one problem stops both products.
5. **Buyers attaching proof before files are scanned for viruses?** *Recommend no:* ship "I've sent it" first and turn on the attachment once a scan exists. *If yes:* it can go live with B5, with Finance downloading unscanned files from strangers.
6. **Changing the bank account buyers see.** Today anyone with Finance edit can do it alone. *Recommend:* email every owner at once (in B1), and add Owner approval as its own small PR (B7). *If email only:* faster for Finance, but one person could redirect buyers' money until an owner reads the email.
7. **The agreement's two numbers.** *Recommend:* 7 days to pay Vento back and 8 hours to send evidence, because Paystack gives 16 hours in all. When you publish new words, companies keep collecting under what they signed and are asked to sign again. *If you'd rather stop them until they sign,* every edit pauses every company.
8. **Vento's service fee is paid by the buyer,** as in Hotels, whoever pays Paystack's. *Recommend yes,* at zero for now. *If the company should pay it instead,* the buyer sees no Vento fee and the company receives less, and it becomes a cost in the company's books.

### Before any live payment
The console shows this list. The live switch checks the published agreement, the fee rate, the limits and a live key; the rest is yours to confirm.

One technical need: one-time transfer accounts work only once Paystack support switches them on, so V5c is tested against that and the transfer button stays hidden until it works. Vento's service fee stays at zero until staff set it.
- [ ] One test dispute and one test refund in Paystack's test mode, compared with what the console shows
- [ ] One test payment by card and one by transfer, each split checked in Paystack's dashboard
- [ ] The live key typed by you into the server's own settings. **Never send a key in chat, email or a ticket**

## 14. Where each line of the request is covered

| Request | Section | PR |
|---|---|---|
| Bank account always on, first on letters, statements, reminders, pages | 3 rules 1–2, 10 | B1, B2 |
| Own Paystack as built, virtual accounts for `own` only | 3 rules 9, 16; 11 tests | V4, V5 |
| Vento's Paystack off until signed and approved | 3, 9 | V3, V4 |
| At most one live connection, of kind `own` or `vento` | 3 rule 9; 6 M5 | V4 |
| Hotels read only; keep this repo's approvals, secrets, sweeps, gateways, flags, console | header, 7, 8 | all |
| Short payment reference, exact amount | 3 rules 3–4 | B1 |
| "I've sent it", proof never confirms | 3 rules 5–7; 4 | B3, B4 |
| Counts only when seen or matched; uncertain to the queue; never guess | 2, 3 rule 7 | B3, slice 14 |
| Keep the bank details shown | 3 rule 8; 6 M1 | B2 |
| Subaccount per company, paid straight to its bank | 3 rules 12, 15 | V4, V5 |
| No permanent accounts; own link or one-time account, fixed amount, reference, expiry | 3 rules 14, 16; 12 conflict 6 | V5 |
| Pick account, name lookup, sign, Owner, Vento; mismatch reason; owners emailed | 3 rules 10–12; 9 | V3, V4 |
| SCUML number and CAC details checked by staff | 6 M4; 7 | V3, V8 |
| Request is its own row; subaccount code saved first | 3 rule 12; 9 | V3, V4 |
| New bank account means new request, subaccount, connection | 3 rule 13 | V4 |
| `subaccount`, `bearer`, `transaction_charge` always, 0 when none | 3 rule 15 | V1, V5 |
| Key only in the environment; gateway tied to one subaccount | 7 Vento's key | V1 |
| Agreement: indemnity, days, hours, recovery, pause | 3 What the agreement must say; 12 conflict 9; 13 Q7 | V2 |
| Signing: name, position, tick, exact words, append-only, emailed | 3 What the agreement must say; 6 M4; 9 | V3 |
| No signature, no collecting; staff edit and publish | 7; 13 checklist | V2, V3, V8 |
| Limits with default and override | 3 Limits; 6 | V2, V4, V5 |
| Server enforces; bank account above a limit; no splitting | 3 Limits | V5 |
| Pause at once, with a reason | 9, 9a | B6 |
| Console can turn off all Paystack, for everyone or one company (asked with the approval) | 9a | B6 |
| Recommend figures | 13 Q1 | – |
| Company chooses who pays Paystack; rates versioned | 5; 6 M3 | V2, V3 |
| Service fee %, flat or both, cap, zero until set | 5; 6 M3 | V2, V5 |
| Fees seen before paying; never price or revenue | 5, 10 | V5 |
| Verify; success, NGN, our reference only | 8.3 | V5 |
| One idempotent function; sweep works alone | 8.3–8.4 | V5 |
| Late or different amounts recorded and flagged | 5; 8; 12 conflict 4 | V5 |
| One webhook; signature; company from our records | 8.1–8.2 | V5 |
| Split check; recorded anyway; Vento alerted | 8.5 | V5 |
| Settlement kept only when every payment is proven | 8.6 | V6 |
| Disputes and refunds alert, post nothing; staff record what's owed | 8.7 | V6, V8 |
| Paystack silent: bank account, no fees | 8.9 | B2, V5 |
| Keep checking; "Paid twice?"; never refund | 8.4, 8.8 | B3, V5 |
| One switch, off, reason, audited; checks carry on | 6 M8; 8.4; 9a | B6, V5 |
| Six required tests | 11 tests | B3, V4–V6 |
| Before any live payment | 13 checklist | – |
| Small PRs, bank first | 11 | B1–B7, V1–V9 |

## Sources
Checked 30 Dec 2026.
- **Paystack docs:** [split payments](https://docs-v2.paystack.com/docs/payments/split-payments/) · [subaccounts](https://docs-v2.paystack.com/docs/api/subaccount/) · [payment channels](https://docs-v2.paystack.com/docs/payments/payment-channels/) (one-time accounts: 15 minutes to 8 hours; by request; wrong amounts rejected) · [transactions](https://docs-v2.paystack.com/docs/api/transaction/) · [charge](https://docs-v2.paystack.com/docs/api/charge/) · [settlements](https://docs-v2.paystack.com/docs/api/settlement/) · [webhooks](https://docs-v2.paystack.com/docs/payments/webhooks/) (retries for 72 hours) · [disputes](https://docs-v2.paystack.com/docs/payments/manage-disputes/) (16 hours) · [dispute fields](https://docs-v2.paystack.com/docs/api/dispute/) · [refunds](https://docs-v2.paystack.com/docs/payments/refunds/) · [account timeout](https://docs-v2.paystack.com/docs/api/integration/) · [name lookup](https://docs-v2.paystack.com/docs/identity-verification/verify-account-number/) (free)
- **Paystack support:** [prices](https://support.paystack.com/en/articles/2130306) · [first payout held until a subaccount is verified](https://support.paystack.com/en/articles/2125314) · [stamp duty](https://support.paystack.com/en/articles/7573314) (Paystack adds none to the buyer; their bank may) · [foreign cards](https://support.paystack.com/hc/en-us/articles/360009882000). The Starter limit and "add a second business" come from search summaries of Paystack's support site, not pages I read in full.
