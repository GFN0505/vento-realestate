# 0087 · A Paystack connection is tested before approval, and a key change on the same account keeps its gateway and webhook address

- **Date:** 2026-12-30
- **Status:** accepted 30 Dec 2026 by the owner ([Finance slice 11 plan](../plans/finance-slice-11.md)); built in Finance slice 11 (30 Dec 2026). Refines [0061](0061-integration-secrets-and-paystack-per-company.md) (connection statuses, "one gateway per connection", the webhook key); builds on 0024, 0026, 0041 and 0064.
- **Amended by [0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md)** (bank account first; Paystack connections of kind `own` or `vento`).

## Context
0061 settled where Paystack keys live and that connecting needs the Owner's approval. Building it raises four things 0061 left open:
- When the keys are checked.
- What happens to a request that is rejected, cancelled or expires.
- What a key change does to the gateway account, the buyers' virtual accounts and the webhook address the company pasted into Paystack.
- How a deployment that must never take real money (local, CI, staging) is kept from doing so.

Paystack keys rotate within the same account. A company can also move from test to live, or switch to a different Paystack business. Paystack signs each webhook with the account's current secret key and sends it to the one URL set on its dashboard. If that URL named a connection holding the old key, every event after a rotation would fail its signature check and be lost after Paystack's retries end. Separately, a holding company could paste one Paystack key into two of its companies. A buyer with sales in both would then have one Paystack customer and one virtual account, with no way to tell which company the money belongs to.

## Decision
- **Statuses:** `pending → live → replaced | disconnected`, and `pending → cancelled`. `cancelled` is new. The plug-in's `released` hook sets it when the request is rejected, cancelled or expires, or when a pending row is never sent within 24 hours. It also wipes the sealed key, keeping only the last 4 characters. A trigger enforces the transitions. The sealed key changes only through rotation (ciphertext and key id together) or the wipe on `cancelled`.
- **Tested before it is stored.** *Test connection* calls Paystack with the typed secret key before anything is saved: `GET /balance` checks the key, and `GET /dedicated_account/available_providers` checks whether virtual accounts are available. Only a key Paystack accepts is sealed onto a pending row, together with what the test found: the mode (from the prefix), whether virtual accounts are available and with which bank, and whether this is the same Paystack account as the company's last connection. The approval carries only the row's id. `execute` makes no call to Paystack.
- **Same account or not.** Same account means the new key can read one of the company's existing virtual accounts or Paystack customers. A different mode is always a different account. With no virtual account or customer to read, a key in the same mode counts as the same account.
  - **Same account:** the new connection inherits the old one's `account_ref`, gateway account and virtual accounts.
  - **Different account:** the new connection starts a new `account_ref` and gets a new gateway. Its approval retires the old virtual accounts in the same transaction, and new ones are assigned. The approver sees which case applies and how many buyers it affects.
- **One gateway account per Paystack account, not per connection.** This refines 0061. `paystack_connections.gateway_account_id` points at a `kind = 'gateway'` collection account of the same company. At most one live connection names a given gateway. A key rotation therefore never splits Paystack clearing across two ledger accounts.
- **Webhook address per account.** The address shown is `/api/webhooks/paystack/<account_ref>`, which is the id of the first connection on that account (0061's route shape is unchanged). The verifier tries the secret key of each non-cancelled connection with that `account_ref`, newest first, with a timing-safe compare. A rotation needs no change on Paystack's dashboard.
- **One Paystack account per company.** A keyed hash of the secret key (HMAC under a key derived from the organization's data key, re-hashed on rotation) refuses the same key on a second company in the organization while either connection is pending or live.
- **Which deployments take live keys.** `PAYSTACK_LIVE_KEYS=on` is set only in production. Everywhere else a `sk_live_` key is refused before any call. `PAYSTACK_TRANSPORT=fake` (an in-process stand-in for Paystack) is the default outside production and refused in production. Tests inject their own fake, and the test setup fails any real request to `api.paystack.co`.

## Consequences
- A key change on the same account changes nothing buyers have been given: their virtual account numbers, the webhook address and the gateway's ledger account all stay. Moving to a different account (or from test to live) gives buyers new numbers on new documents. The old numbers keep working for as long as the old Paystack account accepts money, and those events are still verified.
- Replaced and disconnected connections keep their sealed key, so late webhooks and slice 13's settlement pulls for money already on its way still verify. Forgetting old keys is a follow-up.
- Slices 12 and 13 read the gateway from the connection, never by searching collection accounts.
- Losing the KEK still loses every connection (0061).

## Alternatives considered
- Check the keys inside `execute`: a network call inside the approving transaction, and an Owner approving keys nobody had checked.
- One gateway per connection, as 0061 first said: every rotation would split clearing across accounts, and settlements would land on a gateway that no longer receives money.
- The webhook URL per connection, with the company told to update Paystack after every rotation: events would be lost between the change and the update.
- Compare plain keys across companies: needs an opener outside the client and verifier, against 0061.
- One env switch for "fake Paystack" in every environment: staging would never meet the real test API.
