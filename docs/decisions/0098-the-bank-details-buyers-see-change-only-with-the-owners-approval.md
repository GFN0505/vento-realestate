# 0098 · The bank details buyers see change only with the Owner's approval

- **Date:** 2027-01-02
- **Status:** accepted 1 Jan 2027 (owner, [Three ways to get paid](../plans/three-ways-to-get-paid.md) §13 Q6 and *Reconciled 1 Jan 2027*, answer 3) and the coordinator's B7 answers of 2 Jan 2027 (no rule refuses; a rejected new account stays hidden; restoring a shown account needs the Owner; full numbers in the app, masked by email); built in B7 with its review fixes. Applies [0024](0024-one-approvals-engine-request-approve-execute.md) and [0026](0026-an-approvable-action-can-require-a-rule.md); modelled on `finance.paystack.connect` ([0061](0061-integration-secrets-and-paystack-per-company.md), [0087](0087-a-paystack-connection-is-tested-before-approval-and-a-key-change-keeps-its-account.md)). Keeps B1's owner emails ([0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md)) and fits them to the approval.

## Context
Since 0091 every letter, statement, reminder and the payment page tell buyers to pay into the
company's bank account first. Until now anyone with Finance edit could add or change that account
alone; B1 emailed the owners afterwards. One person (or a stolen session) could send buyers'
money to another account for as long as it took an owner to read the email. The owner chose
approval (plan §13 Q6), and counted turning *Show on letters* on as a change (reconciled, answer 3).

## Decision
- **A new approval kind, `finance.bank_account.show`** (*Change the bank details buyers see*):
  module Finance, company level, the Owner by default (migration 0141 writes the rule for every
  organization; sign-up from the catalog), **refused with no rule**, never the asker, and the
  organization's only owner goes ahead at once (`sole_owner`, audited `noApprover`, the engine's
  rule for Connect). One request waits per bank account.
- **What needs it** is exactly what buyers would see change (`shownChange`, shared by the sheet and
  the server): a new account shown on letters, a shown account's bank, number, name or currency,
  turning *Show on letters* on, and **restoring an archived account that was shown** (coordinator
  answer 3: it comes back hidden, `restored`, and asks with a Why?).
- **What stays instant:** turning *Show on letters* off, any edit to a hidden account, archive,
  restoring a hidden account and the statement import's saved column map (it never bumps the
  version). An archived account can't be edited (`CONFLICT account_archived`: restore first). An
  instant save on an account with a request waiting ends that request ("The account was
  changed…"); archiving ends it too. Taking a company's **last** shown account in a currency off
  letters (off or archived) emails its owners at once, "buyers … see no bank account now"
  (security M2).
- **What buyers last saw** (security M1): each bank account keeps `last_shown_*` (bank, name,
  number, currency, when), equal to the row while shown and frozen when it stops. Showing it again
  (`shown`, `restored`) is compared with that, not with a hidden account's edits: the Owner's rows
  show what moved since, with "The number changed since this account last showed on letters on
  3 Jan 2027." So hide → edit → show can't slip a new number past the Owner.
- **The database holds it too** (security L3, 0141): the trigger `collection_accounts_shown_guard`
  refuses an update that starts showing a bank account or moves a field buyers see on a shown
  one, unless the transaction set `vento.bank_show_request` to that account's id. Only the
  approval's execute (and so the only owner's at-once path) and the seed set it, for the one write,
  and clear it after. Inserts aren't guarded: the service adds every account hidden.
- **Only an owner goes ahead alone** (security L1): `sole_owner` now also needs the asker to be an
  active owner, for every `sole_owner` action, so a member can't go ahead when no owner is active.
- **Nothing buyers see moves while it waits.** A new shown account is added **hidden** and the
  request asks to show it; a shown account keeps its fields. The request stores the account's
  version and exactly the fields to write. Approval re-reads the row under its lock and writes
  those fields only if the version is unchanged, else the request expires as stale ("The account
  changed after this was asked. Ask again."). A number already live at the company, or a
  receipt that froze the number meanwhile, is stale too. Decline, expiry and cancel change
  nothing: a new account stays hidden (it's in the list and the audit as *Not on letters*).
- **What the Owner sees:** Field · Before · After with the **full** account numbers (as Finance
  sees them), a callout "Buyers will pay into" with the whole account above Approve, and one
  confirm, "Change where buyers pay Victoria Gardens Dev. Ltd?" (a confirm in the app, not an
  attestation: nothing extra is sent or audited). The approval email carries the last four digits
  only (`emailed` on a change row, and `emailNote`); two numbers ending alike read "changed (ends
  6789 both times — check it in the app)" (security L2). A rejected new or restored account's
  email, row and sheet say "The account is saved but stays off letters."
- **Emails, once per owner per stage:** asked — the approvers get the approval email, and any
  owner of the company it doesn't reach (the asker when an owner) gets B1's "waiting for approval"
  email; approved — the owners who neither asked nor approved (approvers found in this
  organization's decisions only) get "… approved it: …", the asker the decision's email; at once
  (the only owner) — B1's email as before.
- Lock order: the organization, then the account, as deciding takes them.

## Consequences
- One person can no longer redirect buyers' money; Finance waits for the Owner for a new account
  buyers should see, and tells the Owner why.
- An organization whose owner deletes the rule can't show any new bank details until one is added
  back (the refusal says so), as with Paystack.
- The golden-thread seed and the e2e fixtures start with their accounts already shown (the seed
  sets `vento.bank_show_request` for its own write).
- Organizations created between 0141 running and the B7 code serving get no rule from the old
  code's catalog: the release step runs 0141 again once the new code serves (RUNBOOK).
- Hidden accounts may be added freely and used for receipts and statements; only what buyers are
  told to pay into is guarded.
