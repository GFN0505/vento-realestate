# Plan: Finance, slice 11 (Paystack connection and virtual accounts)

- **Status:** accepted 30 Dec 2026. The owner accepted every §13 recommendation (Q1 Owner confirms buyers were told, with a processor notice; Q2 secret key only; Q3 a new buyer's first letter shows the bank accounts) and decisions 0087–0088. Everything Paystack-specific below was checked against Paystack's developer docs on 30 Dec 2026 (see Sources). Where they say nothing, the plan marks it *unverified*, and it stays unverified until a builder confirms it against the test API.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 11 (`finance.paystack`; SCREENS "Integrations (Paystack)")
  - *Paystack (slices 11–13)*: Connect, Webhook address, On approval
  - *The ledger*: gateway accounts, bank accounts get a child ledger account (`gateway` → under 1180)
  - *Permissions* ("ask to connect Paystack" is `finance.edit`)
  - *Approvals*: `finance.paystack.connect` (Owner, `sole_owner`, refuses with no rule)
  - *Jobs*: virtual account assignment "in batches, resumable by the sweep"
  - *Behind the scenes*: `paystack_connections`, `virtual_accounts`, `provider_events`, `collection_accounts.kind`; audit `finance.paystack.connect_requested`, `.connected`, `.disconnected`; the checklist item "Connect Paystack"
  - *Acceptance criteria*: a gateway never on letters or account lists, and refused by the database with *Show on letters* on or not NGN
  - *UI copy*: the Paystack row
  - Owner questions 12 and 18
- **Also promised to this slice:**
  - [Finance slice 9](finance-slice-9.md) §5 and §12: "The slice that adds gateways must put `kind = 'bank'` into both `bill_payments_payable` and `accountsOf`, and add the gateway refusal test."
  - [Finance slice 10](finance-slice-10.md) §9: a remittance from a gateway is refused "once slice 11 adds them".
  - 0111's comment: "Slice 11's gateway accounts add `kind = 'bank'` here."
- **Decisions relied on:** 0009 (hosts), 0012 (composite keys), 0024/0026 (approvals; `sole_owner`), 0037 (frozen documents), 0041 (envelope crypto), 0044/0046 (public routes outside oRPC), 0056 (posts once), 0059 (bank children), **0061** (integration secrets; Paystack per company; gateway accounts; webhook route; no BVN), **0064** (the record is the queue; in-process follow-ups and a per-minute sweep).
- **New decisions (accepted 30 Dec):**
  - [0087](../decisions/0087-a-paystack-connection-is-tested-before-approval-and-a-key-change-keeps-its-account.md): a connection is tested before it's stored. It is `cancelled` when its request ends without running. A key change on the same Paystack account keeps the gateway, the buyers' virtual accounts and the webhook address. One gateway per Paystack account, refining 0061's "one per connection". Live keys are taken only in production.
  - [0088](../decisions/0088-virtual-accounts-are-worked-out-from-open-sales-and-shown-only-while-they-can-receive-money.md): virtual accounts are worked out from open NGN sales and assigned by the sweep, with Paystack called outside transactions and timeouts made safe by adopting what exists. Documents show one only while it can receive money.
- **Built on:** this branch carries slices 1–10. Nothing for Paystack exists yet:
  - No `integrations/` folder, no secrets store, no `kind` column. `finance.paystack` is only a catalog key (`feature('Paystack payments', ['finance'])`, in all three plan files).
  - The pieces to reuse:
    - `pii/crypto.ts` (`seal`, `open`, `deriveKey`, `hmac`) and `pii/keyring.ts` (`activeDataKey`, `dataKeyById`).
    - `pii/sealed-values.ts`, the model for a second domain with its own additional data.
    - `pii/rotation.ts` (`rotateDataKey`: re-seal per table in batches of 500).
    - `test/module-boundaries.test.ts` (the opener walk).
    - `modules/audit/audit.service.ts` (`redact`, `SECRET_KEY = /password|secret|token|code|backup/i`).
    - `modules/ledger/catch-up/run.ts` (`startCatchUp`, the in-process runner and its runner lock).
    - `platform/cli/finance.ts` (the `finance` command group).
    - `public/price-sheet.routes.ts` and `app.ts` (Hono routes mounted before Better Auth, `publicRateLimiter`, `bodyLimit`).
    - `approvals/plugin.ts` (`released`, `afterCommit`) and the catalog's `finance.period.reopen` (the `sole_owner` model).
    - `modules/payments/payment-instructions.ts` (one reader behind letters, statements, reminders and the new-schedule email).
    - `modules/ledger/bank-children.ts` (`addBankChildren`, `BANK_PARENT_ROLE`).
    - `modules/checklist/items.ts` (`start_books`, the per-company model).
    - `ai/ask/model/anthropic.ts` (an injected `fetch` in tests; the scripted mock outside production when no key is set).
- **Design boards:** [SetIntegrations](../design/claude-design/SetIntegrations.dc.html) (+ Dark) and [IntegrationsMobile](../design/claude-design/IntegrationsMobile.dc.html) (+ Dark) show the Paystack card **connected only**: "Connected · Mode Live · key ••••a91c · Webhooks Healthy · last event 2 min ago · Settles to GTBank ••6789 per entity · Test webhook · Disconnect". There is no board for the connect sheet, the pending state, the virtual account panel or several companies. SCREENS row 284.
- **Journeys:** J-FIN-02 step 1 becomes built. Steps 2–4 stay draft for slice 12 (§11).
- **Flag:** the procedures, the sweep's assignment work, the virtual account on documents and the checklist item ride `finance.paystack`. The webhook route, the gateway's database checks and the `kind = 'bank'` guards never do. **`finance.paystack` stays at `internal` until slice 12 turns webhooks into receipts**, so no customer prints an account whose money Vento doesn't yet receipt (0088).
- **Branches:** five PRs (§10). Migrations `0118`–`0123`, two per API PR. Decisions 0087–0088. Numbers move if anything takes them first.
- **Written:** 30 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Aisha (finance manager) connects Victoria Gardens Dev. Ltd to Paystack in about a minute** (J-FIN-02 step 1). *Settings → Integrations*, then on the company's Paystack card **Connect Paystack**. She pastes the secret key from Paystack (Settings → API Keys & Webhooks) and picks *Settles to* "Wema ··6789" (the company's only NGN bank account, pre-filled). She clicks **Test connection** (1). Within a few seconds the sheet reads "Live key ••••a91c works. Buyers can get their own accounts at Wema Bank. 212 buyers with open naira sales will get one." She clicks **Send for approval** (2). The card reads "Waiting for Olumide Bankole's approval" with **Cancel request**, and shows the webhook address with **Copy** so she can paste it into Paystack while she waits.
- **Olumide (MD, Owner) approves in the Approvals inbox.** The request reads "Connect Paystack · Victoria Gardens Dev. Ltd · Live · settles to Wema ··6789 · 212 buyers will get their own account". He clicks **Approve connection**. In the same transaction the connection goes live and the company gets its gateway account *Paystack · Victoria Gardens Dev. Ltd* (never on letters, never offered in a picker). If the books have started, the gateway also gets ledger account 1180-01. Right after commit, the first batch of virtual accounts starts.
- **Buyers get their own account without anyone typing it.** The card counts up, "Giving buyers their own accounts · 140 of 212", then reads "210 of 212 buyers have their own account · 2 need attention". Each of those two names its reason and a fix: "Chidi Eze · no phone number · **Add phone**" and "Ngozi Eze · same email as Chidi Eze, so Paystack can't tell them apart · **Edit contact**". **Try again** retries one, or all.
- **New buyers get one within about a minute** of their first naira sale in the company. The sale page's payments card shows "Pay by transfer · Wema Bank 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO" with **Copy**.
- **New letters, reminders and statements lead with it.** From now on Adaeze's statement and reminder say "Your own account for payments: Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO. Transfers to it are matched to you." The company's bank accounts follow, as today. Letters already issued never change (0037).
- **Changing keys keeps everything buyers were given** (0087). A rotated key on the same Paystack account keeps the account numbers, the gateway and the webhook address. A different Paystack account, or moving from test to live, is approved the same way, and the approver is told "A different Paystack account: 210 buyers' accounts will be replaced. Letters already sent show the old numbers."
- **Disconnect** (Finance edit, confirm) stops new virtual accounts and takes them off new documents. Events from Paystack are still verified and stored.

**Ships:**
- `collection_accounts.kind` (`bank | gateway`) with per-kind checks, and every reader and money-out guard made to take banks only (§5 lists each one).
- The integration-secrets store (`pii/integration-secrets.ts`), with its own additional data, opener, keyed hash, rotation and redaction (0061).
- The Paystack client behind a `PaystackGateway` interface, with an HTTP transport and a deterministic fake. No test or e2e ever calls Paystack (§9).
- `paystack_connections` (pending → live → replaced | disconnected; pending → cancelled), the *Connect Paystack* approval plug-in, the gateway account and its ledger child, *Change settlement account*, and *Disconnect*.
- `virtual_accounts`, assigned by `finance paystack-sweep` and the in-process runner (0064, 0088).
- `provider_events` and the webhook route `POST /api/webhooks/paystack/:accountRef`, which verifies and **stores** events (§12 explains why the route can't wait for slice 12). It processes nothing yet.
- The virtual account on new letters, reminders, statements and the new-schedule email; on the sale page; on the **Integrations** page.
- The *Connect Paystack for {company}* setup checklist item.

**Not in this slice:**
- **Slice 12:** turning `charge.success` into receipts, Verify Transaction, card payment links and **Pay now**, and the *Unmatched money in* queue.
- **Slice 13:** Paystack fees, settlements and the settlement pull.
- Requery Dedicated Account (slice 12, with receipts).
- Deactivating a buyer's virtual account at Paystack, or an opt-out (§13 Q1).
- Updating a Paystack customer when the contact's name, email or phone changes (follow-up).
- Splits and subaccounts.
- "Test webhook" from the board (Paystack's dashboard has its own test). WhatsApp, e-signature, e-KYC, bank feeds and SMS cards from the board.
- Forgetting the keys of replaced or disconnected connections after a while (follow-up).
- An IP allow-list in the API (devops may add one at the proxy; §11).
- Foreign-currency collections (Paystack is NGN only here; spec).

**Codebase facts that shaped this:**
- `paymentInstructions` reads accounts by company and currency only, and reminders cache it per `entityId:currency`. A virtual account is per buyer, so the reader takes the contact and the reminder batch prefetches virtual accounts for its sales. One query per batch, never per sale (§5).
- The letter of offer's snapshot is taken in the sale's create transaction (`sales/letters.ts`). A virtual account needs Paystack, so it can't exist yet for a brand-new buyer's first letter (§13 Q3).
- `accountTail(accountNumber)` is called on collection accounts in nine raw-SQL readers that type `account_number` as `string`. A gateway has none, so every one of them moves to one shared `collectionAccountLabel()` (§5). TypeScript won't flag the raw ones, so the PR lists them.
- No outbound HTTP pattern exists apart from the Claude SDK's injected `fetch`. There is no network guard in tests, so `setup-env.ts` gains one (§9).
- `contacts` has one `name`, one `phone` and one `email`. Paystack needs first name, last name, email and phone, so the split is ours (§5).
- No money moves in this slice. No receipt, journal or amount is written.

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **Paystack connection** (`paystack_connections`, new) | company | A secret key (sealed, last 4, keyed hash), mode (`test`/`live` from the prefix), the settlement bank account, the test's findings (virtual accounts available, their bank, same account as before), `account_ref` (the Paystack account's lineage), the gateway account, status. |
| **Gateway account** (`collection_accounts`, `kind = 'gateway'`) | company | The company's Paystack balance: NGN, no number, never *Show on letters*, bank name "Paystack", account name "Paystack · Victoria Gardens Dev. Ltd". One per Paystack account (0087). Created by the Connect approval; nobody edits or archives it. |
| **Virtual account** (`virtual_accounts`, new) | company | One current per buyer per company: the Paystack customer code, the DVA's id, bank, account name and number, status, failure reason, attempts, lease. |
| **Provider event** (`provider_events`, new) | company | A verified webhook body as received, unique on provider, event and reference. Slice 11 stores; slice 12 processes. |
| **Account lineage** (`account_ref`) | read on the connection | The id of the first connection on a Paystack account. Shared by later connections on the same account, and used in the webhook address. |

### Lifecycle
```
Connection:  (Test connection ok) ──▶ pending ──Send for approval──▶ pending (waiting) ──last approval──▶ live
                                        │                               └──rejected, cancelled, expired──▶ cancelled (key wiped)
                                        └──not sent within 24 h, or Discard──▶ cancelled (key wiped)
             live ──another connection approved──▶ replaced
             live ──Disconnect──▶ disconnected
             replaced, disconnected, cancelled: final. Replaced and disconnected keep their key (webhooks still verify).

Virtual account:  (sweep: buyer needs one) ──▶ pending ──customer + DVA created──▶ active
                                                 ├── 429, 5xx, timeout ──▶ pending (attempts+1, next try later; 8 tries ──▶ failed provider_error)
                                                 └── missing details, shared customer, Paystack refusal ──▶ failed
                  failed ──Try again, or the contact fixed (missing_*)──▶ pending
                  pending, active, failed ──a different Paystack account approved──▶ retired (final; a new row follows)
                  The runner always calls Paystack with the company's live connection; a row's connection_id records who created it.

Collection account kind: fixed at insert. A gateway is never edited or archived by a person.
```

### Rules
1. **One live connection per company and one pending per company** (partial unique indexes). Another company in the organization can't use the same secret key while either connection is pending or live (keyed hash; 0087): "This key is already connected for Vento Homes Ltd. Each company connects its own Paystack account." The same key again on its own company is refused too ("This key is already connected for Victoria Gardens Dev. Ltd."): changing only where money settles is *Change settlement account*.
2. **Key format and mode.** The secret key is `sk_test_` or `sk_live_` followed by letters and digits (≤ 100 characters; Paystack doesn't publish a length, *unverified*). The prefix sets the mode. `sk_live_` is refused with no call where `PAYSTACK_LIVE_KEYS` is off ("This copy of Vento Real Estate takes Paystack test keys only."). A public key isn't asked for (§13 Q2).
3. **Test connection** (no row is written until it passes), with the two calls in parallel and an 8-second timeout each:
   - **`GET /balance`.** A 401 means the key is refused: "Paystack didn't accept this key. Copy it again from Paystack → Settings → API Keys & Webhooks." A timeout or 5xx means "Paystack didn't answer. Try again in a minute." Nothing is stored in either case. (PR 2:) a refused or 404 balance (*unverified*: a business without transfers may get one) counts as accepted only when the providers call answered 2xx with the same key; with neither 2xx, "Paystack didn't answer". A 429, 5xx or timeout on the providers call also answers "Paystack didn't answer", rather than storing virtual accounts as unavailable.
   - **`GET /dedicated_account/available_providers`.** The first provider's slug is stored, or `test-bank` in test mode. If it fails with any status other than 401, virtual accounts are `unavailable`. The connection can still go live, and the card says "Paystack hasn't turned on dedicated virtual accounts for this business. Card payment links will still work once they arrive." (*Unverified:* Paystack doesn't document this endpoint's error for a business without DVAs, or one that needs BVN validation; the builder records what the test API returns.)
   - **Same account (0087).** If the company has an earlier connection, read one of its virtual accounts (`GET /dedicated_account/:id`) or, failing that, one of its customers (`GET /customer/:code`) with the new key. Found means the same account. A 404 means a different account. A different mode is always a different account. With nothing to read, a key in the same mode counts as the same account.
   - **Buyers who'll get one:** the count from rule 9. Above 1,000, an amber note: "Paystack allows 1,000 virtual accounts per business unless you ask them for more. Ask Paystack support before connecting." (Paystack's documented default.)
   - Only then does the key go onto a pending row. Testing again replaces an unsent pending row of the same company.
   - **One key, one company (PR 2):** a key whose hash matches another company's pending, live, replaced or disconnected connection is refused (`key_in_use`): a replaced or disconnected key still verifies that company's webhooks. The company may connect its own old key again. A *different* key of the same Paystack account in another company is caught only by PR 3's account probe (`accountProbeOf`); until then the hash is the only check.
4. **Settles to:** a live NGN `bank` account of the company. Vento can't read Paystack's settlement bank (no endpoint, *unverified*), so this is what Finance says. Slice 13 checks it against settlements.
5. **Send for approval** (`finance.paystack.connect`, 0061): the payload is `{ kind: 'connect', connectionId }` or `{ kind: 'settlement', connectionId, settlementAccountId, version }`. Never a key, never its last 4. The subject is the company, so there is one waiting request per company. With no rule the request is refused, as for money. A sole owner may approve their own, audited as such (Q18); on that direct path the request carries `processorNoticeConfirmed: true`, refused without it (`notice_unconfirmed`). The maker is excluded otherwise: "You asked to connect Paystack, so someone else approves it." (PR 2, stricter than this plan:) whoever tested the key is excluded too, so the person who typed a key never approves it. Approving asks the approver to confirm the processor notice (Q1): the catalog's `confirmOnApprove`, the decision's `attested: true` (refused without it, `attestation_required`), kept in the decision's audit. It is not marked `irreversible`: Disconnect undoes a connection.
6. **`execute`**, in the approving transaction, as the maker, with no call to Paystack:
   - Re-checks that the row is still pending and the settlement account is still a live NGN bank account of the company.
   - Puts the old live connection to `replaced`.
   - On the same account, takes over its `account_ref` and gateway. On a different account, starts a new `account_ref` (its own id), creates a new gateway and retires the company's `pending`, `active` and `failed` virtual accounts (`account_changed`).
   - Sets `live`, adds the gateway's ledger child when the organization has a chart, and writes `finance.paystack.connected`.
   - `afterCommit` starts the company's runner.
   - *Settlement* changes only `settlement_account_id` on the live row (`finance.paystack.settlement_changed`).
7. **Released** (rejected, cancelled or expired) → `cancelled`, with the ciphertext and key id set to null in the same transaction. A pending row never sent is cancelled after 24 hours by the sweep.
8. **Disconnect** (Finance edit, a confirm dialog, no approval; the spec puts approval on connect and change only): `live → disconnected`. No new virtual accounts are assigned and documents stop showing them. Virtual account rows stay `active`, because money may still arrive and slice 12 still receipts it. Connect again is a new connection (rule 3 decides same account or not).
9. **Who gets a virtual account (0088):** each contact with an `offered` or `active` sale in `NGN` in a company whose connection is live with virtual accounts available, and with no `pending`, `active` or `failed` row there.
10. **What Paystack is sent** (`POST /customer`, then `POST /dedicated_account { customer, preferred_bank }`):
    - **Names:** `first_name` is the name up to its last space and `last_name` is the rest. A single word fails as `name_incomplete` ("Add the buyer's full name"). A company buyer is split the same way ("Bankole Holdings" / "Ltd"). Whether Paystack needs anything else for a company is *unverified*.
    - **Email:** trimmed and lower-cased.
    - **Phone:** `+` and `phone_key` (international digits). Whether Paystack accepts a non-Nigerian number for a DVA customer is *unverified*; a refusal is shown as Paystack's words.
    - **Metadata:** `{ vento_contact: <id> }`. Never a BVN, an ID number or an address.
11. **Idempotency.**
    - The customer code is written before the DVA call.
    - On a timeout or unknown result, the next attempt first lists the customer's DVAs (`GET /dedicated_account?customer=<id>&active=true`) and adopts an existing one.
    - Two contacts that come back with the same customer code (a shared email) hit a partial unique index: the second fails as `shared_customer`.
12. **Pacing.**
    - One runner per company (an advisory lock, as the catch-up).
    - Calls run one at a time at no more than 5 a second. Paystack publishes no rate limit, *unverified*.
    - 429 waits for `Retry-After`, or 30 s, doubling up to 10 minutes. A 5xx or timeout backs off 1, 2, 4 … 60 minutes for 8 tries, then fails as `provider_error`.
    - A 401 stops the runner and flags the connection as `key_rejected`: "Paystack refused the key on 3 Jan 2027. Change keys." Five identical 4xx refusals in a row stop the runner and flag `refusing`, with Paystack's words on the card. Each is cleared by a new test (Change keys) or **Try again**.
    - The sweep gives each company 100 rows per run, within a 45-second budget.
13. **Documents (0088).** `paymentInstructions` puts the buyer's virtual account first only when all of these hold:
    - the sale is `NGN`;
    - the virtual account is `active`;
    - the company's live connection has the same `account_ref` as the virtual account's connection;
    - and, where `PAYSTACK_LIVE_KEYS` is on, the connection is `live` mode.

    The accounts list gains `{ …, kind: 'virtual' }` (optional, so every stored snapshot still parses and renders as before). New letters, reminders, statements and the new-schedule email read it when made. Issued ones never change.
14. **Gateway accounts (0061):**
    - Never in *Into account* (Record receipt), the refund payment's or the bill payment's *From account*, the remittance's *From account*, or `paymentInstructions`.
    - Refused by those tables' triggers (§3).
    - Shown on Bank accounts and in Cash with a "Paystack" chip, without the ⋯ menu.
    - Their ledger child sits under the `paystack_clearing` role's account, is a control account, and is named "Paystack · Victoria Gardens Dev. Ltd" (cut to 80 characters).
15. **Webhook route.** It stores every verified event, whatever the flag, the connection's status (`live`, `replaced` or `disconnected`; a `pending` key's event gets 503, a `cancelled` one is never tried) or the mode. A bad signature gets 401 and nothing is stored. An unknown or cancelled lineage gets 404 (§5).

## 3. Database

**`0118_collection_account_kind`** (PR 1, generated):
- **New enum:** `collection_account_kind` (`bank`, `gateway`).
- **`collection_accounts`:**
  - `kind collection_account_kind not null default 'bank'`, a safe add with a default.
  - `account_number` drops NOT NULL (metadata only).
  - Drop `collection_accounts_nuban` and `collection_accounts_foreign_number`, and re-add them per kind:
    - `kind = 'gateway' or bank_code is null or account_number ~ '^[0-9]{10}$'`;
    - `kind = 'gateway' or bank_code is not null or account_number ~ '^[A-Z0-9]{6,34}$'`.
  - New check `collection_accounts_kind_shape`: `kind = 'bank'` requires `account_number is not null`. `kind = 'gateway'` requires `currency = 'NGN'`, `not show_on_letters`, `account_number is null` and `bank_code is null`.
  - New `unique (organization_id, entity_id, id, kind)`, for the connection's composite foreign key, so a gateway can only be the same company's and only a gateway.
  - Every existing row is a bank account with a number, so the checks validate in one scan of a small table.

**`0119_gateway_guards`** (PR 1, custom):
1. `collection_account_is_bank(org uuid, id uuid) returns boolean` (stable, `search_path` pinned).
2. `collection_accounts_fixed` re-created: `kind` never changes. A gateway's bank name, account name, currency and *Show on letters* never change, and a person never archives one. (The service refuses with words; the trigger is the backstop.)
3. `bill_payments_payable` re-created with `AND collection_account_is_bank(...)` in its account check (DETAIL `account_unavailable`, unchanged words).
4. `refund_payments_fit` re-created with the same test beside `account_archived`.
5. New `wht_remittances_from_bank` (before insert): refuses a gateway, DETAIL `account_unavailable`.
6. New `receipts_into_gateway` (before insert): refuses any receipt into a gateway until slice 12 replaces it with "only Paystack's own receipts" (an obligation in §12).

**`0120_paystack_connections`** (PR 2, generated):
- **New enums:**
  - `paystack_connection_status` (`pending`, `live`, `replaced`, `disconnected`, `cancelled`)
  - `paystack_mode` (`test`, `live`)
  - `paystack_flag` (`key_rejected`, `refusing`)
  - `provider` (`paystack`)
  - `provider_event_status` (`received`, `verified`, `queued`, `failed`), as 0064 names them for slice 12
- **`paystack_connections`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`;
    - `status paystack_connection_status not null default 'pending'`, `mode paystack_mode not null`;
    - `secret_key_ciphertext bytea`, `secret_key_key_id uuid`, `secret_key_last4 char(4) not null`, `secret_key_hash bytea`;
    - `settlement_account_id uuid not null`, `settlement_currency char(3) not null default 'NGN'`;
    - `gateway_account_id uuid`, `gateway_kind collection_account_kind not null default 'gateway'`;
    - `account_ref uuid not null` (its own id by default, set in the service);
    - `dva_status text not null` (`available` | `unavailable`), `dva_bank_slug text`, `dva_bank_name text`, `dva_unavailable_message text`;
    - `same_account boolean`, `buyers_expected integer not null`;
    - `flag paystack_flag`, `flag_message text`, `flagged_at timestamptz`;
    - `approval_request_id uuid`, `requested_by_user_id uuid`, `requested_at timestamptz`;
    - `approved_at timestamptz`, `ended_at timestamptz`, `ended_by_user_id uuid`;
    - `version integer not null default 1`, `prepared_by_user_id uuid not null`, timestamps.
  - **Keys:**
    - `unique (org, id)`, `unique (org, entity, id)`.
    - FK `(org, entity)` → `entities`.
    - FK `(org, entity, settlement_account_id, settlement_currency)` → `collection_accounts (organization_id, entity_id, id, currency)`.
    - FK `(org, entity, gateway_account_id, gateway_kind)` → `collection_accounts (organization_id, entity_id, id, kind)`.
    - FK `(org, secret_key_key_id)` → `organization_data_keys`.
    - FK `(org, approval_request_id)` → `approval_requests`.
    - User FKs.
  - **Checks:**
    - `settlement_currency = 'NGN'`; `gateway_kind = 'gateway'`.
    - `secret_key_last4 ~ '^[A-Za-z0-9]{4}$'`.
    - The ciphertext, key id and hash are all null or all set, and all null only when `status = 'cancelled'`.
    - `status = 'live'` requires `gateway_account_id` and `approved_at`; `status in ('replaced', 'disconnected')` requires `ended_at`.
    - `dva_status in ('available', 'unavailable')`, and `available` requires `dva_bank_slug`.
    - `(flag is null) = (flagged_at is null)`; `buyers_expected >= 0`; `version >= 1`.
  - **Indexes:**
    - Partial unique `(org, entity) where status = 'live'` and `(org, entity) where status = 'pending'`.
    - Partial unique `(org, secret_key_hash) where status in ('pending', 'live')`.
    - Partial unique `(gateway_account_id) where status = 'live'`.
    - `(org, account_ref)`; `(org, entity, created_at desc)` (the latest connection for "same account").
    - Partial `(created_at) where status = 'pending' and approval_request_id is null` (the 24-hour sweep).
    - FK indexes.
- **`provider_events`:**
  - **Columns:** `id`, `organization_id`, `entity_id`, `connection_id`, `account_ref uuid not null` (the matching connection's lineage), `provider provider not null`, `event text not null`, `reference text not null`, `mode paystack_mode not null`, `payload jsonb not null` (any NUL character removed: jsonb can't hold one; the signature is checked on the raw body), `personal_data_scrubbed_at timestamptz` (the NDPA scrub, below), `received_at timestamptz not null default now()`, `status provider_event_status not null default 'received'`, `attempts smallint not null default 0`, `next_attempt_at timestamptz`, `processed_at timestamptz`, `error text`, timestamps.
  - **Keys:** `unique (org, id)`; `unique (org, entity, provider, account_ref, mode, event, reference)`, so test and live events, or two Paystack accounts' events, of one company never dedupe each other (PR 2 review C1); FK `(org, entity, connection_id, account_ref, mode)` → `paystack_connections (org, entity, id, account_ref, mode)` (a new `unique` there), so an event names its connection's own lineage and mode.
  - **Checks:** `char_length(event) between 1 and 80`; `char_length(reference) between 1 and 200`; `attempts between 0 and 20`; `error` ≤ 500.
  - **Indexes:** partial `(next_attempt_at) where status in ('received', 'failed')` (slice 12's sweep, across organizations, as 0064's); `(org, connection_id, received_at desc)` ("last event").

**`0121_paystack_connections_guards`** (PR 2, custom):
1. `paystack_connections_flow` (before insert or update):
   - **Insert:** only `pending`, with the sealed key and hash present and no approval fields.
   - **Status moves:** only `pending → live | cancelled` and `live → replaced | disconnected`.
   - **Never change:** `organization_id`, `entity_id`, `mode`, `account_ref` (from insert: a pending row can't move onto another lineage's webhook address, PR 2 review), `secret_key_last4`, `prepared_by_user_id`, `created_at`.
   - **Insert:** `account_ref` is the row's own id or a lineage the same company already has.
   - **The ciphertext** changes only together with its key id (rotation), or to null on `cancelled`. The hash changes only with rotation or the wipe.
   - **Mutable while live:** `settlement_account_id`, the flag columns, the `dva_*` columns and `version`.
   - Delete and truncate are refused.
2. `paystack_connections_gateway` (before update to `live`): the gateway is the same company's `kind = 'gateway'` account and isn't archived. On the same `account_ref`, it is the previous connection's gateway, and no other lineage's gateway (DETAIL `gateway_taken`). The settlement account is a live NGN bank account of the company (also on a settlement change). Plus `paystack_connections_settles_to_bank` on insert.
3. `provider_events_kept` (before update or delete): `event`, `reference`, `account_ref`, `mode`, `connection_id` and `received_at` never change; `payload` changes only by the **NDPA scrub**, once: `provider_event_scrubbed(payload)` as `personal_data_scrubbed_at` is set. The scrub removes the buyer's names, email, phone, the sender's name and account number, free-text narration and the customer's own metadata, and keeps amounts, references, dates, fees, channel and the receiving account (`modules/finance/paystack/scrub.ts`, audited `finance.paystack.event_scrubbed`; no screen calls it yet, it serves an erasure request). Delete and truncate are refused.
3a. `journal_lines_valid` (0101's function, re-created): `paystack_clearing` joins `bank_ngn` and `bank_foreign` in the bank-parent roles, so 1180 refuses direct lines whether or not a gateway is under it yet.
4. **Default approval rule** *Connect or change Paystack* for every organization with an active owner and none yet: any amount, one step, Owner, all companies, with its `approval_rule.created` audit event (0117's statement).

**`0122_virtual_accounts`** (PR 3, generated):
- **New enums:**
  - `virtual_account_status` (`pending`, `active`, `failed`, `retired`)
  - `virtual_account_failure` (`missing_email`, `missing_phone`, `name_incomplete`, `shared_customer`, `provider_refused`, `provider_error`)
- **`virtual_accounts`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`, `contact_id`, `connection_id`;
    - `status virtual_account_status not null default 'pending'`;
    - `paystack_customer_code text`, `paystack_customer_id text`, `paystack_account_id text`;
    - `bank_name text`, `bank_slug text`, `account_name text`, `account_number text`;
    - `failure virtual_account_failure`, `provider_message text`;
    - `attempts smallint not null default 0`, `next_attempt_at timestamptz not null default now()`, `lease_until timestamptz`;
    - `assigned_at timestamptz`, `retired_at timestamptz`, `retired_reason text`, timestamps.
  - **Keys:** `unique (org, id)`; FKs `(org, entity)`, `(org, contact_id)` → `contacts`, `(org, entity, connection_id)` → `paystack_connections`.
  - **Checks:**
    - `active` requires the account number (`~ '^[0-9]{10}$'`), bank name, account name, Paystack account id and `assigned_at`.
    - `failed` requires `failure`; `retired` requires `retired_at` and `retired_reason in ('account_changed')`.
    - `attempts between 0 and 8`; `provider_message` ≤ 200.
  - **Indexes:**
    - Partial unique `(org, entity, contact_id) where status in ('pending', 'active', 'failed')` (one current per buyer per company).
    - Partial unique `(org, entity, account_number) where status = 'active'`.
    - Partial unique `(org, entity, paystack_customer_code) where status <> 'retired' and paystack_customer_code is not null` (rule 11).
    - Partial `(next_attempt_at) where status = 'pending'` (the sweep).
    - `(org, entity, status)` (the card's counts and the panel).
    - `(org, contact_id)` (documents and the sale page).

**`0123_virtual_accounts_guards`** (PR 3, custom):
1. `virtual_accounts_flow`:
   - **Status moves:** only `pending → active | failed`, `failed → pending`, and `pending | active | failed → retired`.
   - **Never change:** `organization_id`, `entity_id`, `contact_id` and `connection_id`.
   - **Once active:** the account number, bank, Paystack account id and `assigned_at` never change.
   - Delete and truncate are refused.
2. `virtual_accounts_connection_live` (before insert): the connection is `live`.

**Migration safety:**
- 0118: one enum, one column with a default (no rewrite on Postgres 11+), one NOT NULL dropped, three checks on a small table (validated in one scan), one unique constraint (an index build on a small table).
- 0119: function replacements and two new row triggers. No scan.
- 0120–0123: empty tables, triggers on them, and one approval rule row per organization.
- Pre-deploy queries for the PR descriptions: `select count(*) from collection_accounts`; `select count(*) from organizations`.
- Rollback: the `kind` column and checks are additive. Reverting the code leaves gateways unreadable by old readers, so revert only before any connection goes live (internal organizations only while the flag is `internal`).

## 4. Contract (`packages/shared/src/paystack/`, zod)

```ts
paystackMode = z.enum(['test', 'live'])
connectionStatus = z.enum(['pending', 'live', 'replaced', 'disconnected', 'cancelled'])
secretKeyInput = z.string().trim().regex(/^sk_(test|live)_[A-Za-z0-9]{8,92}$/,
  { message: 'Paste the secret key from Paystack. It starts with sk_live_ or sk_test_.' })

paystack.companies    input  paginationInput.extend({ entityId: id.optional() })   // pageSize ≤ 50
                      output paginated(companyCard)
companyCard = { entity: { id, name }, canConnect: boolean,
  connection: { id, status, mode, keyLast4, settlesTo: { id, label }, webhookUrl, webhookReachable: boolean,
    connectedAt, connectedBy, lastEventAt: iso | null, flag: { kind, message, at } | null,
    dva: { status: 'available' | 'unavailable', bankName | null, message | null },
    virtualAccounts: { active, pending, failed, needed }, version } | null,
  pending: { id, mode, keyLast4, settlesTo, sameAccount: boolean | null, buyersExpected,
    request: { id, waitingFor: string } | null, preparedAt } | null,
  settlementOptions: { id, label }[] }                                // live NGN banks only

paystack.prepare      input  { entityId, secretKey: secretKeyInput, settlementAccountId }
                      output { pendingId, mode, keyLast4, dva: {...}, sameAccount, buyersExpected, overLimit: boolean }
paystack.request      input  { pendingId }                      output { status: 'waiting', requestId } | { status: 'connected', notice }
paystack.discard      input  { pendingId }                      output void
paystack.changeSettlement input { connectionId, settlementAccountId, version } output (as request)
paystack.disconnect   input  { connectionId, version }          output { notice }
paystack.virtualAccounts input  paginationInput.extend({ entityId, status: z.enum(['failed','pending','active']).optional() })
                      output paginated({ id, contact: { id, name }, status, reason: { code, words } | null,
                        account: { bankName, accountName, accountNumber } | null, updatedAt })
paystack.retryVirtualAccounts input  { entityId, ids?: id[] }           output { queued: number }
paystack.saleAccount  input  { subscriptionId }                 output { bankName, accountName, accountNumber } | null
```
- `collectionAccountRow` gains `kind`, and `accountNumber: z.string().nullable()`. `collectionAccountLabel({ kind, bankName, accountName, accountNumber })` gives "Wema Bank ··6789", or "Paystack · Victoria Gardens Dev. Ltd" for a gateway.
- `paymentInstructions` in `letters-schema.ts` and `statement-schema.ts`: each account gains `kind: z.literal('virtual').optional()`. The reminder facts' account gains `virtual: z.boolean().optional()`. No version bump: the field is additive and optional.
- **Errors** (`common/errors.ts` codes, words in `paystack-words.ts`):
  - **NOT_FOUND:** another organization or company out of scope.
  - **BAD_REQUEST:** `key_format`, `live_keys_off`.
  - **CONFLICT:**
    - `key_rejected`;
    - `key_in_use` (names the other company);
    - `already_pending` (with the request id, **See the request**);
    - `not_pending` ("This connection was already decided. Refresh to see it.");
    - `not_live`;
    - `stale` (version);
    - `account_unavailable` (the settlement account);
    - `nothing_to_retry`.
  - **SERVICE_UNAVAILABLE:** `provider_unavailable`, through a new `providerUnavailable()` in `lib/errors.ts`.
  - **TOO_MANY_REQUESTS:** `prepare`, 10 a minute per member, so Vento can't be used to test stolen keys.
  - The approval refuses with no rule using the engine's words.

## 5. Services and code (`apps/api/src/integrations/paystack/` and `apps/api/src/modules/finance/paystack/`)

**Secrets (`pii/integration-secrets.ts`, PR 1; 0061):**
- `sealIntegrationSecret(db, ref, plaintext)` seals with the additional data `vento:secret:v1|<org>|<connection>|<field>`.
- `openIntegrationSecret(db, ref, sealed)` is the only opener.
- `integrationSecretHash(db, org, plaintext)` is an HMAC under `deriveKey(dek, 'vento:secret-hash:v1')`.
- `rotation.ts` gains `resealIntegrationSecrets`, which re-seals and re-hashes `paystack_connections` rows under the retiring key in batches of 500. `RotationResult` gains `integrationSecrets`, and `pnpm pii` prints it.
- `module-boundaries.test.ts`: `openIntegrationSecret` is allowed only in `integrations/paystack/client.ts` and `integrations/paystack/webhook.ts`. The ID-number walk also refuses it everywhere else.
- `redact()`: `SECRET_KEY` already drops `secretKey`. Add `/api_?key|private_?key/i` and drop any string value matching `/^(sk|pk)_(test|live)_/` at any depth (0061).

**Client (`integrations/paystack/`, PR 1):**
- `gateway.ts`: the `PaystackGateway` interface. Its methods are `checkKey`, `providers`, `fetchDedicatedAccount`, `fetchCustomer`, `createCustomer`, `createDedicatedAccount` and `listDedicatedAccounts`. Each returns `{ ok: true, data } | { ok: false, kind: 'rejected' | 'not_found' | 'limited' | 'refused' | 'unavailable', status, message, retryAfter? }`. Slice 12 adds `verifyTransaction`.
- `http.ts`:
  - Native `fetch` to `https://api.paystack.co`, with the bearer key from `client.ts`.
  - An 8 s timeout (`AbortSignal.timeout`) and no retries inside a call (rows retry).
  - The response body is parsed with zod per endpoint, and only the fields used are kept.
  - Paystack's `message` is cut to 200 characters and never logged.
- `fake.ts`: deterministic, for local, CI and e2e.
  - `sk_test_` and `sk_live_` keys are accepted. A key containing `rejected` gets a 401, `novas` makes DVAs unavailable, `slow` times out, and `limit3` refuses after 3 DVAs.
  - Account numbers are `99` plus 8 digits from a hash of the customer, the bank is "Test Bank", and the account name is "VENTO/<FIRST LAST>".
  - Tests use `scriptedGateway()`, which returns queued results per call.
- `client.ts`: `paystackFor(db, connection, deps)` opens the key with `openIntegrationSecret` and returns a gateway bound to it. The key never leaves this file.
- `transport.ts`: `createPaystack(env)` picks `http` or `fake` from `PAYSTACK_TRANSPORT`, and the app's deps carry it (as `mailer`). `env.ts` gains `PAYSTACK_TRANSPORT` (`http | fake`; default `fake` outside production, `http` in production; `fake` refused in production) and `PAYSTACK_LIVE_KEYS` (`on | off`, default `off`; production config sets `on`). `env.production.test.ts` covers both.
- `names.ts`: `paystackCustomerOf(contact)` returns the payload or a failure (rule 10).

**Gateway readers (PR 1).** Each reader below takes `kind = 'bank'` (or labels a gateway), and each has a test:
- `payments/payment-instructions.ts` (and §5 below);
- `payments/receipts.service.ts` *Into account* check, and the Record receipt account list in `receipts-read.ts`;
- `payments/refunds/refund-payments.service.ts` `accountFor`, and `refunds-read.ts`'s list;
- `finance/bills/pay.ts` `accountFor` and `pay-read.ts` `accountsOf` (which the remittance sheet also uses);
- `finance/taxes/remit.ts` `holdAccount`;
- `payments/accounts.service.ts` (update and archive refuse a gateway: "Paystack keeps this account up to date. It can't be edited."; create can't make one);
- `ledger/bank-children.ts` (a gateway's parent is the `paystack_clearing` role's account and its child is control, using `BANK_PARENT_ROLE.gateway = 'paystack_clearing'`);
- these labels: `ledger/chart-read.ts`, `ledger/chart.service.ts`, `ledger/views/entry.ts`, `ledger/views/balances.ts`, `finance/bills/payments-read.ts`, `finance/taxes/periods.ts`, `finance/taxes/remittance-reversal-approval.ts`, `payments/receipt-snapshot.ts`.

FX revaluation reads foreign accounts only, and a gateway is NGN, so it's unchanged. Cash includes gateways, as the spec says.

**Connections (`modules/finance/paystack/`, PR 2):**
- `prepare.ts`:
  1. Scope.
  2. Format and the live-keys switch.
  3. The settlement account under `FOR KEY SHARE`.
  4. Hash, then refuse `key_in_use`.
  5. The two test calls and the same-account read, outside any transaction.
  6. In one transaction: cancel the company's unsent pending row; take the new row's id from `select uuidv7()` (still made by Postgres, 0012), so the key is sealed with its additional data before the insert; insert the row with the ciphertext, key id and hash; audit `finance.paystack.tested` (mode and last 4 only).
- `request.ts`: `requestOrRun` with `finance.paystack.connect`. The router sends the returned emails after commit.
- `connect-approval.ts`: the plug-in, with `subject` (`paystack_company`, entity id), `describe`, `excluded`, `execute`, `released` and `appliesTo` (the company).
  - **`describe`** gives the title "Connect Paystack" (or "Change Paystack's settlement account"), the company, mode, *Settles to*, "Same Paystack account" or "A different Paystack account: 210 buyers' accounts will be replaced", virtual accounts available or not, and the buyers expected.
  - **`execute`** follows rule 6, `ownStaleNote` "This connection changed after it was asked. Test it again." The approve label is **Approve connection**.
- `gateway-account.ts`: `ensureGateway(tx, ctx, company, lineage)`.
- `disconnect.ts`, `discard.ts`, `settlement.ts`.
- `read.ts`: `paystack.companies`, with the counts from `(org, entity, status)` grouped and `lastEventAt` from the events index. `webhookUrl` is `${WEB_ORIGIN}/api/webhooks/paystack/${accountRef}`. `webhookReachable` is false when the origin is `localhost`, so the card can say "Paystack can't reach a local address."

**Webhook (`integrations/paystack/webhook.ts`, PR 2):** a Hono route at `POST /api/webhooks/paystack/:accountRef`, mounted before Better Auth and before the cross-site check (Paystack sends no origin).
1. An address over its limit gets 429. The address limit (300 a minute) counts only its failures (400, 401, 404, 413), since Paystack delivers from a few fixed addresses (PR 2 review).
2. Check the UUID shape, else 404. Then the lineage limit (1,200 a minute), spent only once the address is under its own, so one address's junk can't use up the lineage Paystack delivers to.
3. `bodyLimit` of 256 KB, and the raw text read first.
4. Look up the lineage's `live`, `replaced` and `disconnected` connections, newest first (≤ 5), and its `pending` one. None means 404.
5. Compare HMAC-SHA512 hex of the raw body with each key and `timingSafeEqual` against `x-paystack-signature`. None match means 401, nothing stored, and a warning log with the lineage id only. Matched only by the pending key (tested, not yet approved): 503 "This connection is waiting for approval.", nothing stored, so Paystack retries once it is live (PR 2 review C1: a pending key verifies nothing).
6. Parse JSON. If it fails, return 400 (signed, but not JSON) and store nothing.
7. The event is `body.event`. The reference is `data.reference`, else `String(data.id)`, else the SHA-256 of the body. The mode comes from the key that matched.
8. Insert into `provider_events` with `on conflict do nothing`, under the matching connection and its lineage, any NUL character removed from the stored JSON.
9. Return 200 `{"received":true}`.

The route has no flag, sets no cookie and reads no session. Slice 12 adds the in-process verify after step 9. The payload holds buyers' names and emails, so it is never logged, and only slice 12's processor reads it.

**Virtual accounts (`modules/finance/paystack/virtual-accounts/`, PR 3):**
- `needed.ts`: `seedNeeded(tx, org)` is one `INSERT … SELECT DISTINCT` of rule 9's contacts, with `on conflict do nothing` on the partial unique. It also re-queues `failed` rows whose `missing_*` or `name_incomplete` reason no longer holds (one join to `contacts`).
- `runner.ts`: `startVirtualAccounts(db, org, entity)` follows the catch-up's model (`running` map, `yieldToLoop`, never rejects). `runVirtualAccounts`:
  - takes the company's runner lock (`pg_try_advisory_lock`, released in `finally`);
  - claims up to 25 due rows (`FOR UPDATE SKIP LOCKED`, sets `lease_until = now() + 2 min`, commits);
  - for each row, calls Paystack (rules 10–12) and writes the result in a short transaction `WHERE lease_until` is still its own;
  - stops at 100 rows or 45 s;
  - checks `availabilityForOrganization` first (0064).
- `outcome.ts` maps a gateway result to a row change and to the connection's flag.
- Audit: `finance.virtual_account.assigned` (target the contact, metadata the company and bank, never the number) and `finance.virtual_account.retired`, each in its row's transaction. Failures are shown and counted, not audited.
- `sale-account.ts`: `paystack.saleAccount` for the sale page (Sales view, rule 13's conditions).
- `retry.ts`: failed back to pending (`attempts = 0`, now). Re-checks `missing_*` first and refuses with words when it still holds ("Chidi Eze still has no phone number.").

**Documents (PR 3):**
- `paymentInstructions(tx, ctx, sub)` takes `sub.contactId` and adds the virtual account (one indexed read) ahead of `accounts`.
- `reminder-facts.ts`: `reminderAccount` takes a `Map<contactId, VirtualAccount>` prefetched for the batch with `inArray` (one query per batch).
- `letter-of-offer.tsx`, `statement.tsx`, `new-schedule.ts` and the reminder templates print a `kind: 'virtual'` account as "Your own account for payments" with "Transfers to it are matched to you.", and the bank accounts below it under "Or pay to".
- Snapshots stored before this slice render as today (a render test with a stored snapshot).

**Sweep (`platform/cli/finance.ts`, PR 3):** `finance paystack-sweep` runs every minute from cron. It:
- cancels pending rows never sent within 24 hours;
- runs `seedNeeded` per organization with a live connection and `finance.paystack`;
- runs each company's runner for up to 100 rows;
- prints counts only.

Slice 12 adds events to the same command, as 0064 names it.

**Checklist (PR 3):** *Connect Paystack for {company}* (`connect_paystack`, feature `finance.paystack`, visible to Finance edit). It is relevant when a company in scope has an open NGN sale, and done when every such company has a live connection ("Connected for 2 companies").

**Performance (budgets; measured in each PR):**

| Read or write | Budget | World |
|---|---|---|
| `paystack.companies` p95 | 100 ms | 20 companies, 30,000 virtual accounts, 200,000 events |
| `paystack.virtualAccounts` p95 | 100 ms | as above, failed filter |
| `seedNeeded` for one organization | 150 ms | 60,000 sales, 20,000 buyers, 5,000 needing one |
| A runner batch of 25 against the fake | 1 s DB time | |
| Webhook to 200 (verify, insert) p95 | 50 ms | 5 keys in the lineage |
| `paymentInstructions` with a virtual account | +5 ms | |
| Reminder batch of 500 | one extra query | |
| `prepare` | Paystack's time + 100 ms | the fake |

Assignment speed is bounded by Paystack: at 5 calls a second and two calls a buyer, 1,000 buyers take about 7 minutes.

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `paystack.companies`, `.virtualAccounts` | `finance.view` | Owner, Admin, Finance, Viewer | Company-level: the member's companies; a project-limited member sees none |
| `paystack.prepare`, `.request`, `.discard`, `.changeSettlement`, `.disconnect`, `.retryVirtualAccounts` | `finance.edit` | Owner, Admin, Finance | Company in scope; two-step (Finance above view already needs it) |
| *Connect or change Paystack* (approve) | `finance.approve`, in the rule, not the maker (sole owner may) | Owner (default rule) | The company in the approver's scope |
| `paystack.saleAccount` | `sales.view` | Every role with Sales view | The sale in scope (Sales' own rules, projects included) |
| Integrations settings section | shown with `finance.view` + `finance.paystack` | | Entity-limited members see their companies only |
| Checklist item | `finance.edit` | Owner, Admin, Finance | Companies in scope |
| Webhook route | none (public, signature) | | Organization from the connection |

- Nobody sees a secret key. Screens, outputs, the approval and audit show "key ••••a91c" and the mode only. The approval's description leaves out the last 4 (spec).
- Missing permission answers FORBIDDEN with the "Only … can" words. Another organization's or an out-of-scope company's connection, virtual account or sale answers NOT_FOUND.
- The procedure-guard, isolation and permissions-matrix walks gain the nine procedures. The webhook route goes in the public-route list with its own route test.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Integrations** (Paystack per company) | row 284 (changed) | SetIntegrations, IntegrationsMobile: connected card only | `/settings/integrations?entity=` |
| **Connect Paystack** sheet (also Change keys) | row 284 | none | `?sheet=connect&entity=<id>` |
| **Change settlement account** sheet | row 284 | none | `?sheet=settlement&connection=<id>` |
| **Buyers' accounts** panel | new row under 284 | none | `?panel=accounts&entity=<id>&status=failed` |
| Disconnect confirm | row 284 | none | dialog |
| Approval detail: *Connect Paystack* | Approvals inbox row | the inbox's | existing |
| Bank accounts: gateway row | J-FIN-09's row | the Bank accounts board's | existing |
| Sale page payments card: *Pay by transfer* line | subscription detail row | none for the line | existing |
| Letter, statement, reminder: *Your own account for payments* | the document rows | the letter and statement boards (layout kept) | PDF and email |

No approved design exists for the connect sheet, the pending and failure states, the buyers' accounts panel, or several companies on one page. The ui-designer reviews them before PR 4 opens.

**Reuse:**
- `settings-layout.tsx`, `sections.ts` (new section `integrations` after *Approval rules*, `can`: Finance view and the feature).
- `SheetFrame` and `StatusBadge` (`@vento/ui`).
- `features/approvals/send/send-for-approval-sheet.tsx`, `waiting-for-approval.tsx` and `approval-preview.ts`.
- The company picker of `features/finance/accounting/company-pick.tsx` (the location switcher).
- `features/finance/accounts/account-groups.tsx` (gateway chip, no menu).
- `features/finance/subscription/payments-card.tsx`.
- The copy button from the share-link sheet.
- `home-queue.tsx`'s checklist link.

**Integrations page:**
- **Header:** "Integrations" · "Services Vento Real Estate connects to. Keys are stored encrypted; you only ever see the last 4 characters."
- **One Paystack card per company** in scope ("Card and transfer payments from buyers" · company name), ordered by name. A single company shows one card. Each card shows one of these states:
  - **Not connected:** **Connect Paystack** (Finance edit). Viewers read "Not connected".
  - **Pending, not sent:** never shown; the sheet holds it until **Send for approval**.
  - **Waiting:** "Waiting for Olumide Bankole's approval" · Live · key ••••a91c · settles to Wema ··6789, then the webhook address with **Copy** and "Paste this into Paystack → Settings → API Keys & Webhooks → Live Webhook URL", then **Cancel request** (the maker or Finance edit).
  - **Connected** (the board's rows):
    - Mode "Live · key ••••a91c" (Test shows an amber "Test" badge).
    - *Webhooks* "Last event 2 min ago", "No events yet", or (rose, after 24 hours with buyers' accounts active) "No events from Paystack in 24 hours. Check the webhook address in Paystack."
    - *Settles to* "Wema ··6789".
    - *Webhook address* with **Copy**.
    - *Buyers' accounts* "210 of 212 have their own account · 2 need attention" (**Show**), or "Giving buyers their own accounts · 140 of 212", or the unavailable words.
    - Actions under ⋯: **Change keys**, **Change settlement account**, **Disconnect**.
  - **Flagged:** a rose banner on the card, with **Change keys** for `key_rejected` or **Try again** for `refusing`.
  - **Disconnected:** "Disconnected on 3 Jan 2027 by Aisha Bello", **Connect again**.
- **Empty:** a member with no company in scope sees "You don't have access to any company's settings here."
- **Loading** is a skeleton in the final layout. **Error** shows **Try again**.

**Connect Paystack sheet:**
- **Title** "Connect Paystack" · company.
- **Fields:**
  - *Secret key* (password field with show and hide, pasted; helper "Paystack → Settings → API Keys & Webhooks. Starts with sk_live_ or sk_test_.").
  - *Settles to* (the company's live NGN bank accounts, pre-filled when there's one; none: "Add the company's naira bank account first" with **Open Bank accounts**).
- **Test connection** (primary until it passes). "Checking with Paystack…" for up to 10 s.
- **The result** replaces the button row:
  - A green tick and "Live key ••••a91c works."
  - "Buyers can get their own accounts at Wema Bank. 212 buyers with open naira sales will get one.", or the unavailable words.
  - The over-limit note when it applies.
  - On a key change: "Same Paystack account: buyers keep their accounts.", or amber "A different Paystack account: 210 buyers' accounts will be replaced. Letters already sent show the old numbers."
- **Footer:** **Send for approval** (opens the shared sheet when a rule applies; with none, the engine's refusal words). Toast "Sent to Olumide Bankole for approval".
- **Errors** sit under the field: key format, rejected, in use for another company, live keys off. "Paystack didn't answer" sits beside **Try again**. Typed input is kept on failure.
- **The key is cleared from memory** when the sheet closes and is never put in the URL or the query cache. The form uses `autoComplete="off"`, and the field is excluded from any form persistence.

**Buyers' accounts panel:**
- **Chips:** *Need attention* · *Being set up* · *Have one*.
- **Rows:** buyer (link to the contact), status, reason words with their fix (**Add phone**, **Edit contact** to the contact's edit sheet; *Paystack refused* with Paystack's words), and for *Have one* the bank and number with **Copy**.
- **Actions:** **Try again** per row and **Try all again**. Paginated, 25 a page.

**Bank accounts:** the gateway row "Paystack · Victoria Gardens Dev. Ltd" with a "Paystack" chip, no number and no ⋯, and its balance once the books have started ("₦0.00" until slice 12).

**Sale page:** the payments card gains "Pay by transfer · Wema Bank 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO · **Copy**" when `saleAccount` returns one. Nothing shows otherwise, with no placeholder.

**Phones (375 px):** cards stack. The webhook address wraps with **Copy** under it. The sheet is full screen with a sticky footer. The panel's rows are stacked cards. Targets are 44 px.

**Departures from the boards (CHANGES):**
- One Paystack card per company, not "per entity" in one card.
- No **Test webhook** (Paystack's dashboard has one).
- The other integration cards (WhatsApp, e-signature, e-KYC, bank feeds, SMS) are left out until those integrations exist.
- *Webhooks* reads "Last event …" from stored events, not "Healthy".
- Added: the webhook address, *Buyers' accounts*, and the waiting, flagged and disconnected states.
- The subtitle says "you only ever see the last 4 characters" for everyone with Finance view, not "only admins".

**Budgets:** the Integrations route chunk ≤ 30 KB gzip, with the connect sheet and panel lazy (≤ 15 KB each). No new dependency.

## 8. Files

**packages/shared**
- `src/paystack/` (new): `paystack-schema.ts` (+test), `paystack-words.ts` (+test), `contract.ts`, `index.ts`.
- `src/payments/accounts-schema.ts` (`kind`, nullable number, `collectionAccountLabel` +test); `src/payments/statement-schema.ts`, `src/sales/letters-schema.ts`, `src/payments/reminder-words.ts` (optional `kind`/`virtual`).
- `src/ledger/enums.ts` (`BANK_PARENT_ROLE.gateway`); `src/approvals/catalog.ts` (`finance.paystack.connect`); `src/audit/labels.ts`, `actions.ts`; `src/common/errors.ts`; `src/contract.ts`; `src/index.ts`.

**apps/api**
- `drizzle/0118_collection_account_kind.sql`, `0119_gateway_guards.sql` (PR 1); `0120_paystack_connections.sql`, `0121_paystack_connections_guards.sql` (PR 2); `0122_virtual_accounts.sql`, `0123_virtual_accounts_guards.sql` (PR 3); meta.
- `src/db/schema/receipts.ts` (kind, checks); `src/db/schema/paystack.ts` (new: enums, three tables); `src/db/schema/index.ts`.
- `src/pii/integration-secrets.ts` (+test), `src/pii/rotation.ts`, `src/platform/cli/pii.ts` (counts).
- `src/integrations/paystack/` (new): `gateway.ts`, `http.ts` (+test with a stubbed `fetch`), `fake.ts` (+test), `scripted.ts` (tests), `client.ts`, `transport.ts`, `names.ts` (+test), `webhook.ts` (+ `webhook.routes.test.ts`), `fixtures/` (signed bodies).
- `src/modules/finance/paystack/` (new): `prepare.ts`, `request.ts`, `connect-approval.ts`, `gateway-account.ts`, `settlement.ts`, `disconnect.ts`, `discard.ts`, `read.ts`, `paystack.router.ts`, `paystack.test-world.ts`; `virtual-accounts/` `needed.ts`, `runner.ts`, `outcome.ts`, `retry.ts`, `list.ts`, `sale-account.ts`.
- §5's gateway readers (each file named there); `src/modules/ledger/bank-children.ts`; `src/modules/payments/payment-instructions.ts`, `reminders/reminder-facts.ts`, `statement/statement-snapshot.ts`; `src/modules/sales/letters.ts` (passes the contact).
- `src/documents/pdf/letter-of-offer.tsx`, `statement.tsx`; `src/email/templates/new-schedule.ts`, the reminder templates.
- `src/modules/audit/audit.service.ts` (redaction); `src/lib/errors.ts` (`providerUnavailable`, guard names).
- `src/app.ts` (route, deps); `src/env.ts`, `env.production.test.ts`; `.env.example` (`PAYSTACK_TRANSPORT`, `PAYSTACK_LIVE_KEYS`, no keys).
- `src/approvals/registry.ts`; `src/router.ts`; `src/modules/checklist/items.ts`; `src/platform/cli/finance.ts` (`paystack-sweep`).
- `src/test/setup-env.ts` (network guard); `factories.ts` (`connectPaystack`, `gatewayFor`); `e2e-paystack.ts` (fixture world); `module-boundaries.test.ts`; `isolation.test.ts`, `permissions-matrix.test.ts`, `procedure-guard.test.ts`.

**apps/web**
- `src/routes/_app/_shell/settings/integrations.tsx` (new).
- `src/features/integrations/paystack/` (new): `integrations-page.tsx` (+test), `paystack-card.tsx` (+test), `connect-sheet.tsx` (+test), `connect-lazy.tsx`, `settlement-sheet.tsx`, `disconnect-dialog.tsx`, `buyer-accounts-panel.tsx` (+test), `paystack-queries.ts`, `paystack-search.ts` (+test), `paystack.fixture.ts`.
- `src/features/settings/sections.ts` (+test), `section-copy.ts`; `src/features/finance/accounts/account-groups.tsx`, `account-menu.tsx`, `account-values.ts`; `src/features/finance/subscription/payments-card.tsx`; `src/features/approvals/` decide invalidation for `finance.paystack.connect`; ⌘K "Connect Paystack".
- `scripts/bundle-check.mjs` (the Integrations chunk).
- `e2e/finance/paystack-connect.spec.ts`, `paystack-click.spec.ts` (new).

**docs:** §11.

## 9. Tests

**No test calls Paystack:**
- `setup-env.ts` replaces `globalThis.fetch` with one that throws on any host other than `localhost` and `127.0.0.1` ("A test tried to reach api.paystack.co. Inject a fake PaystackGateway."). `http.test.ts` passes its own stubbed `fetch` to the transport.
- The API under e2e runs with `PAYSTACK_TRANSPORT=fake`. CI has no Paystack key at all.

**Shared:**
- The key format (prefixes, length, whitespace trimmed).
- `collectionAccountLabel` for both kinds.
- The words for every failure reason.
- Old snapshots (no `kind`) parse.

**Secrets (`integration-secrets.test.ts`, `pii.tamper.test.ts` additions):**
- Seal and open round-trip.
- A secret moved to another connection, organization or field fails.
- A secret can't be opened as a sealed value or an ID number, and those can't be opened as secrets.
- Rotation re-seals and re-hashes, and the old key retires.
- The boundary walk refuses `openIntegrationSecret` outside the two files.
- **The planted-key test:** prepare with `sk_test_PLANTEDsecret0000a91c` and run the whole flow (prepare, request, approve, disconnect, a refused prepare and a webhook). Then search every audit row, approval request payload and description, captured log line, error body and procedure output for `PLANTEDsecret` and `sk_test_`. None found.

**Client:**
- `http.test.ts`: each endpoint's success shape, 401 to `rejected`, 404 to `not_found`, 429 with `Retry-After` to `limited`, 5xx and abort to `unavailable`, and a 400 message cut to 200 characters.
- `fake.test.ts`: deterministic numbers and each key switch.
- `names.test.ts`: "Adaeze Okonkwo", "Adaeze Chioma Okonkwo" (first "Adaeze Chioma"), "Cher" (`name_incomplete`), a company, phone formatting.

**Gateway readers (PR 1, through the real services with a raw-inserted gateway):**
- Absent from Record receipt's accounts, the refund, bill payment and remittance pickers, and `paymentInstructions`.
- Refused by each service with the existing words.
- Refused by each trigger on a raw insert: `bill_payments`, `refund_payments`, `wht_remittances`, `receipts`.
- The database refuses a gateway that is foreign, *Show on letters*, numbered or has a bank code, and a bank account without a number. `kind` never changes.
- Accounts update and archive refuse a gateway.
- The bank-children test: a gateway under 1180, control, with its name.
- Every label reader shows "Paystack · …" without throwing.

**Connections (PR 2):**
- **Prepare:**
  - a bad format;
  - live off;
  - a rejected key (nothing stored);
  - Paystack down;
  - DVAs unavailable (stored as unavailable);
  - the over-limit flag;
  - same account found by a virtual account, by a customer, or by default;
  - a different account by a 404 and by mode;
  - `key_in_use` across companies;
  - testing again replaces the unsent row;
  - a settlement account that is foreign, archived, another company's or a gateway refused.
- **Approval** (`connect.approvals.test.ts`):
  - With no rule, the request is refused.
  - A rule waits and changes nothing.
  - The last approval makes it live, creates the gateway (and the ledger child with a chart, none without), and writes the audit.
  - A replacement on the same account keeps the gateway, `account_ref` and virtual accounts. A different account creates a gateway and retires them.
  - Reject, cancel and expiry leave it `cancelled` with the key wiped.
  - The maker is excluded, a sole owner may approve, and a row that changed gets the stale note.
  - The settlement change.
- **Disconnect:** live only, version, audit.
- **The 24-hour discard.**
- **Guards:** every illegal transition; changing the ciphertext without its key id; a second live or pending row; a delete.
- **Isolation:** another organization's ids are NOT_FOUND on every procedure. A member limited to company A sees only A's card.

**Webhook route (`webhook.routes.test.ts`, with fixtures signed by the test secret):**
- A valid event is stored once and gets 200. The same body again is a no-op.
- A bad signature or a tampered body gets 401, nothing stored, and a log line without the body.
- A key from another lineage gets 401. A rotated key in the same lineage verifies. A replaced or disconnected connection's key still verifies. A cancelled one gets 404.
- With `finance.paystack` off, events are still stored.
- An unknown or malformed id gets 404. Over 256 KB gets 413. A rate limit hit gets 429.
- No session is read and no cookie is set. The organization comes from the connection even when the body names another.
- Responses stay under 50 ms with 5 keys (perf).

**Virtual accounts (PR 3, with `scriptedGateway`):**
- **Seeding:**
  - only `offered` and `active` NGN sales count, not USD-only ones, lapsed or cancelled sales, or companies without a live connection or with DVAs unavailable;
  - running it twice inserts nothing new;
  - a re-queue happens once the phone is added.
- **Runner:**
  - customer, then DVA, then `active` with its audit;
  - a timeout after the customer call, then the next try adopts the existing DVA (one account);
  - a timeout on the DVA call, then the next try lists and adopts;
  - 429 respects `Retry-After`;
  - 5xx backs off and fails after 8 tries;
  - 401 flags the connection and stops;
  - five identical refusals flag `refusing` and stop;
  - a shared customer fails the second contact;
  - two runners never take the same row (lease);
  - an expired lease is retaken;
  - a result written after the lease was retaken is dropped;
  - feature off assigns nothing;
  - disconnected assigns nothing new.
- **Retry:** still missing is refused with words; otherwise back to pending.
- **Documents:**
  - a letter, statement, reminder and the new-schedule email show the virtual account first for an NGN sale with an active one;
  - none for USD, disconnected, retired, or pending;
  - test mode is shown with live keys off and never with them on;
  - an issued letter re-rendered is unchanged;
  - a stored pre-slice snapshot renders unchanged;
  - the reminder batch makes one virtual-account query (counting DB).
- **Sale page:** Sales view only, and NOT_FOUND across organizations.
- **CLI:** `paystack-sweep` counts, `--by` by hand, and the scheduled path.
- **Perf:** §5's table.

**Web (Vitest + Testing Library):**
- The card in each state.
- The connect sheet: format error, rejected, in use, unavailable, over limit, same and different account words, and **Send for approval** with and without a rule.
- The key is never in the URL or the query cache.
- The panel's chips and fixes; the settings section shown only with view and the feature; the gateway row without a menu; the sale page line.

**e2e (Playwright, `PAYSTACK_TRANSPORT=fake`):**
- **The world:** Harbour Close Homes (slice 8's), two companies, an Owner and a Finance member. Company A has 5 buyers with NGN sales (one with no phone) and 1 with a USD sale, and a Wema-like NGN account. Company B has no sales. All fictional.
- **`paystack-connect.spec.ts`** (J-FIN-02 step 1):
  1. Finance opens Integrations, **Connect Paystack** on A, pastes `sk_test_e2efake…a91c`, picks Wema, **Test connection**: "Test key ••••a91c works … 5 buyers".
  2. **Send for approval**, then the card shows "Waiting for …" and copies the webhook address.
  3. The Owner approves in the inbox.
  4. The card shows "4 of 5 have their own account · 1 needs attention", and **Show** reads "no phone number".
  5. The sale page shows "Pay by transfer · Test Bank …".
  6. The statement PDF's text has "Your own account for payments".
  7. Bank accounts shows "Paystack · …" without a menu, and Record receipt's *Into account* doesn't list it.
- **`paystack-click.spec.ts`:** every button on the new screens:
  - Copy, Cancel request, Discard, Change keys (same account words), Change settlement account (approval), Disconnect (confirm, then disconnected state, then the statement without the account), Try again, Try all again, the chips and the phone layout;
  - a rejected key (`…rejected…`) and an unavailable one (`…novas…`).
- **Not in e2e:** the webhook route (route tests with signed fixtures), a different Paystack account (service tests), 429 and timeouts (runner tests).

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test / with tests) |
|---|---|---|---|---|
| 1 | `feat/paystack-gateway-kind-api` | payments | Shared schema pieces (pushed first); 0118, 0119; `kind` and every reader and guard (§5); `collectionAccountLabel`; the secrets store with rotation, redaction and the boundary walk; the Paystack client (gateway, http, fake, scripted, names); env and the network guard; tests | ~900 / ~2,300 |
| 2 | `feat/paystack-connections-api` (on 1) | payments | 0120, 0121; prepare, request, the plug-in, gateway creation, settlement, disconnect, discard, read; the webhook route storing events; the catalog entry, audit labels, router; tests and perf | ~1,100 / ~2,800 |
| 3 | `feat/virtual-accounts-api` (on 2) | payments | 0122, 0123; seed, runner, outcome, retry, list, sale account; `paystack-sweep`; documents and reminders; the checklist item; tests and perf | ~900 / ~2,400 |
| 4 | `feat/paystack-web` (on 1's shared commit, then 2's and 3's) | frontend | Integrations page, sheets, panel, settings section, Bank accounts gateway row, sale page line, approval invalidation, ⌘K; web tests; budget | ~1,000 / ~1,900 |
| 5 | `feat/paystack-e2e` (on 4, after 3) | frontend | The e2e world, both specs, docs (§11) | ~400 + docs |

**Parallel:**
- PR 1 pushes `packages/shared` first. PR 4 builds against the shared contract (§4 is complete in PR 1's shared commit) while PRs 1–3 are reviewed.
- PR 2 starts in its own worktree and test database once PR 1's schema commit lands. PR 3 follows on PR 2's tables.
- Devops alongside PR 2: route `/api/webhooks/*` to the API in production and staging, set `PAYSTACK_TRANSPORT=http` on staging and production and `PAYSTACK_LIVE_KEYS=on` in production only, and optionally allow-list Paystack's webhook IPs at the proxy. Alongside PR 3: the cron line and a RUNBOOK row for `finance paystack-sweep`.
- One fix pass per PR by the same builder. The ui-designer reviews the Integrations page, the connect sheet and the panel before PR 4 opens.
- Migration numbers move if anything else takes 0118–0123 first, and decision numbers if anything takes 0087–0088.

**Staging and production:**
- Staging runs `http` against Paystack's test API with Vento's own test business. Its keys are typed on a staging connection, never into `.env` or the repo. Staging uses `test-bank` DVAs and Paystack's demo bank app for transfers, which fire `charge.success` to staging's webhook address and are stored for slice 12.
- Production takes live keys. A test-mode connection there works, but its accounts never print (rule 13).
- Local development uses the fake by default. A developer who wants the real test API sets `PAYSTACK_TRANSPORT=http` and types their own test key into the local app.

## 11. Docs at ship (PR 5)

- **SCREENS:**
  - Row 284 built for Paystack (the other integrations still todo), with the departures in CHANGES.
  - A new row "Buyers' virtual accounts (Integrations → Paystack)", built, no board.
  - The sale page line and the documents' *Your own account for payments* noted on their rows.
- **CHANGES:** §7's departures; the public key dropped if §13 Q2 is accepted.
- **DOMAIN.md:**
  - *Bank account kind* amended: "one per Paystack account", no longer *(Proposed.)*.
  - *Paystack connection* (pending, live, replaced, disconnected, cancelled; tested before approval; same account keeps the gateway, the accounts and the webhook address).
  - *Virtual account* (one per buyer per company; who gets one; shown on new documents only while it can receive money).
  - *Webhook address*; *Approvable action*: *Connect or change Paystack*.
- **Spec:** line 222's "secret and public keys" becomes "secret key" if Q2 is accepted. Line 224 gains "a new buyer's first letter of offer shows the company's accounts; the virtual account appears from the next document" (Q3). Line 84 and *Behind the scenes*: one gateway per Paystack account (0087).
- **Decisions:** 0087 and 0088 accepted with README rows; 0061 gains "Refined by 0087 (statuses, one gateway per Paystack account, the webhook key)".
- **Skill:** `.claude/skills/paystack/SKILL.md`: point "decision record 6" at 0061 and 0087. Record the client's layout as built (`integrations/paystack/`, `PaystackGateway`, the fake), the DVA flow used (create customer, then create DVA; not `/assign`), testing (no test calls Paystack; the fake; staging on the test API), and the webhook path `:accountRef`.
- **Journeys:** J-FIN-02 step 1 built as shipped: "*Settings → Integrations*: Victoria Gardens' Paystack card → **Connect Paystack** → paste the secret key, *Settles to* Wema ··6789 → **Test connection** (1) → **Send for approval** (2) → Olumide approves → the gateway account, and buyers with open naira sales get their own account within minutes, shown first on new letters, reminders and statements." The test is `e2e/finance/paystack-connect.spec.ts`, and the step's status is built. Steps 2–4 stay draft for slice 12. *Watch for* gains "a buyer without a phone or sharing an email (needs attention), Paystack's 1,000-account default, a key change to a different Paystack account (new numbers on new documents)". Update the journeys README row.
- **Help:** `finance/connect-paystack.md` (keys, test, approval, webhook address, changing keys, disconnecting) and `finance/buyer-virtual-accounts.md` (who gets one, where it shows, the fixes, Paystack's limit, what Paystack is sent). Each gets a `docs/help/README.md` row and a `HELP_CATALOG` entry (`finance.paystack`) with `help.test.ts` cases.
- **RUNBOOK:**
  - `finance paystack-sweep`: what happens if it stops (no new accounts; existing ones work).
  - `PAYSTACK_TRANSPORT` and `PAYSTACK_LIVE_KEYS`.
  - `/api/webhooks/*` routing and the optional IP allow-list.
  - KEK loss means reconnecting (0061).
- **CHANGELOG:** "Paystack (early access): connect each company's Paystack account with the Owner's approval. Buyers with naira sales get their own bank account for transfers, shown first on new letters, reminders and statements."

## 12. Risks

- **Virtual accounts before receipts.** A buyer can pay into one from the moment it exists, and slice 11 only stores the event. Hence the flag stays `internal` until slice 12, the webhook route ships now so no event is lost (Paystack retries for 72 hours in live mode, then stops), and slice 12 processes every stored `received` event. Internal organizations' test payments simply wait.
- **Slice 12 obligations:**
  - Replace `receipts_into_gateway` with "only Paystack's own receipts".
  - Process stored events from the oldest.
  - Verify each event's mode against its connection.
  - Read the gateway from the connection.
  - Add Requery for "I paid but no receipt".
  - Put the event step in `finance paystack-sweep`.
- **Paystack behaviour that isn't documented** (each *unverified*; the PR 3 builder confirms it against the test API and records it in the skill):
  - the error a business gets when DVAs aren't enabled or need BVN validation;
  - whether `POST /customer` with an existing email returns that customer;
  - rate limits;
  - foreign phone numbers;
  - company names as first and last names;
  - the shape of `GET /balance` for a business without transfers.
  
  Wrong guesses fail safe: a refusal is shown in Paystack's words and stops after five.
- **The 1,000-account default.** A developer with more buyers stalls at 1,000. The test warns before connecting, the refusal shows Paystack's words, and the help article says to ask Paystack support.
- **Shared emails.** Couples and families often share one, and the second buyer can't have an account until one email changes. The panel says so.
- **A different Paystack account** gives buyers new numbers on new documents, while issued letters keep the old ones. Those still work while the old Paystack account accepts money, and their events still verify. The approval says how many buyers it affects.
- **Old keys kept.** Replaced and disconnected connections keep their sealed key for late webhooks and settlements. A follow-up should wipe them, say 90 days after the last event.
- **The webhook address on localhost** is unreachable by Paystack. The card says so, and staging is where real webhooks are tried.
- **Reader audit.** Nine raw-SQL readers type `account_number` as `string`. Missing one shows "undefined" or throws on a gateway. PR 1 lists and tests every reader in §5, and `rg "account_number" apps/api/src` is in the PR description.
- **Lock order.** Prepare: the settlement account (key share), then the company's pending row. Approval: the organization, then the company's connections (`FOR UPDATE`), then the gateway, then the virtual accounts (retire), then the chart (bank children). The runner holds no lock across a call.
- **NDPA.** Buyers' names, emails and phones go to Paystack. This is the company's own Paystack account, so Paystack is the company's processor and Vento passes the data on its instruction. Paystack's docs ask for "express consent, not by default" before generating a DVA (§13 Q1).

## 13. Questions for the owner

Only real decisions are listed.

1. **Telling buyers before Paystack holds their details.** *Real decision* (NDPA 2023; Paystack's DVA guide says a DVA "should only be used with a customer's express consent, not by default").
   - **Recommend:** create accounts for every buyer with an open naira sale once the Owner approves the connection. The approval shows one line the Owner confirms: "Our buyers have been told their name, email and phone go to Paystack to give them their own payment account." It is audited with the approval. New letters and statements carry a short line under the account: "Paystack, our payment processor, holds your name, email and phone to run this account." A buyer who objects is handled by Finance asking Paystack to deactivate the account, until an in-app opt-out is built. Counsel confirms before the flag leaves `internal`.
   - **Why:** the account exists to perform the sale contract (the buyer must pay), the data shared is the minimum Paystack needs, and asking hundreds of existing buyers one by one would delay every company's switch-on by months. Asking for consent per buyer is the alternative: a *Buyer agreed* tick on the contact, with accounts only for those ticked.
2. **The public key.** *Real decision* (the spec asks for secret and public keys).
   - **Recommend:** ask only for the secret key.
   - **Why:** Vento calls Paystack from the server only. Card links in slice 12 use Initialize Transaction's authorization URL, which needs the secret key. A key Vento doesn't use is one more thing to store and leak. The public key can be added if an in-page checkout is ever built.
3. **A brand-new buyer's first letter of offer.** *Real decision* (the spec promises the account on new letters).
   - **Recommend:** the first letter shows the company's bank accounts, as today, because the letter is frozen in the sale's own transaction before Paystack can be asked. The buyer's own account appears on the sale page within about a minute, and on every later reminder, statement and letter version.
   - **Why:** the other ways cost more. Calling Paystack inside the sale's transaction risks a sale that fails or hangs because Paystack is slow. Creating accounts at reservation sends the details of people who may never buy to a processor. Holding the letter until the account exists changes how letters are issued across Sales.

## Sources and policies relied on

Checked 30 Dec 2026. Paystack's main docs site (paystack.com/docs) refused automated reads behind a bot check. The same pages were read from Paystack's own docs host, docs-v2.paystack.com, which may lag the main site. A builder confirms each point against the test API before relying on it.

- **Dedicated virtual accounts:** https://docs-v2.paystack.com/docs/payments/dedicated-virtual-accounts/ (canonical: https://paystack.com/docs/payments/dedicated-virtual-accounts/). Used here:
  - "only available to registered businesses in Nigeria that have successfully completed the go-live process";
  - the customer needs `email`, `first_name`, `last_name` and `phone`;
  - validation (BVN) is required for the Betting, Financial services and General services categories;
  - "should only be used with a customer's express consent, not by default";
  - supported banks are Wema Bank and Titan-Paystack (Fetch Providers);
  - "By default, you can generate up to 1000 dedicated bank accounts";
  - `test-bank` in test mode, and the demo bank app;
  - the events `dedicatedaccount.assign.success` and `.failed`, and `customeridentification.*`;
  - Requery once every ten minutes.
- **Dedicated Virtual Account API:** https://docs-v2.paystack.com/docs/api/dedicated-virtual-account/. Endpoints:
  - `POST /dedicated_account` (customer, preferred_bank; a synchronous response with the account);
  - `POST /dedicated_account/assign` (asynchronous);
  - `GET /dedicated_account` (filters `customer`, `active`);
  - `GET /dedicated_account/:id`;
  - `GET /dedicated_account/available_providers`;
  - `DELETE /dedicated_account/:id`;
  - Requery.
- **Customer API:** https://docs-v2.paystack.com/docs/api/customer/ (`POST /customer`: first name, last name and phone are optional except for DVA customers in the validated categories; metadata).
- **API reference index:** https://docs-v2.paystack.com/docs/api/ (`GET /balance` under Transfers Control).
- **Webhooks:** https://docs-v2.paystack.com/docs/payments/webhooks/:
  - `x-paystack-signature` is the HMAC-SHA512 of the body with the secret key;
  - "In live mode, we'll send webhooks every 3 minutes for the first 4 tries, then we switch to sending hourly for the next 72 hours"; in test mode, hourly for 72 hours;
  - IPs 52.31.139.75, 52.49.173.169 and 52.214.14.220, "applicable to both test and live environments".
- **NDPA 2023:** the lawful bases (consent; performance of a contract) and processors. Section numbers are not cited here. Counsel confirms Q1 before release.
- **Product rules, not statutory:** 24 hours for an unsent connection, 8 tries, 5 identical refusals, 5 calls a second, 100 rows per sweep run, 10 tests a minute. Each is named once in code.
