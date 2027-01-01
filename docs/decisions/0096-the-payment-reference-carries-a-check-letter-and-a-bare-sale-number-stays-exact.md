# 0096 · The payment reference carries a check letter, and a bare sale number stays an exact match

- **Date:** 2027-01-01
- **Status:** accepted 1 Jan 2027 by the owner ([Three ways to get paid](../plans/three-ways-to-get-paid.md), *Reconciled 1 Jan 2027*, answer 1); built in B1. Refines [0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md) (the payment reference) and [0094](0094-bank-statement-lines-are-imported-unposted-matched-by-exact-rules-and-wait-in-unmatched-money-in.md) (exact rule 3). Builds on 0037.

## Context
0091 gives every buyer a payment reference, `SUB0142G`, so a mistyped sale number can't land on
another buyer, and expected statement matching to treat only that reference as exact. Slice 14
(0094) was built first and treats a narration naming one sale number (`SUB-0142`, `SUB0142`, …)
with the amount due as exact. Every letter and statement issued so far says "Use SUB-0142 as the
narration", so demoting the bare number would push most buyers' transfers out of the one-click
confirm. Its pattern also read `SUB0142G` as 142 and ignored the letter.

## Decision
- The reference is `SUB` + the sale number padded to at least four digits + one check letter: the
  number's remainder on 23 looked up in `TRWAGMYFPDXBNJZSQVHLCKE`. Worked out, never stored. 23 is
  prime and above 9, so every single wrong digit and every swap of two neighbouring digits changes
  the letter (tested over 20,000 numbers). The letter table never changes: it is printed on letters
  that must keep matching for the life of a sale.
- Statement rule (3): a single letter after the digits, touching them or after one separator
  (space, `-`, `/` or `.`), with no letter after it, is the check letter ("SUB0142G", "SUB0142 G",
  "SUB-0142-G"). The right letter reads as the sale; a **wrong** letter makes the line a *Check*,
  never Exact, with no sale proposed (the person picks it); digits that name no sale leave the line
  in Unmatched money in. The first letter of a word ("SUB0142 GARBA") is no check letter: the
  line reads as the bare sale number, which **stays Exact** as 0094 built it.
- **The limit:** a letter a bank runs into the next word can't be checked. "SUB0124GADAEZE" (a
  neighbour's digits, then the letter and the buyer's name with no space) reads as the bare
  SUB-0124 and can be Exact on that sale when the amount fits, as any bare number can today.
- The amount to send printed on documents and the amount rule (3) calls exact are one shared
  function (`amountToSend` / `dueBy`): everything due on or before the day, else the next row's
  balance.
- Snapshots (0037): B1's letter and statement snapshots gain optional `reference` and
  `amountToSend`, and list the buyer's own account after the bank accounts. Snapshots stored
  before list it first and draw exactly as issued; the order in the stored list decides the layout.
  Reminders gain optional `reference`, `amountToSend` and `own`; one without `reference` reads as
  sent.

## Consequences
- A buyer who copies the reference and sends the amount to send is always an exact match; a
  neighbour's number typed by mistake (`SUB0124G` for `SUB0142G`) is stopped for a person.
- A bare sale number can still be a neighbour's. Tightening it to a suggestion is a later, separate
  change once the old letters are paid off.

## Alternatives considered
- **Only the reference is exact** (0091's text): safest, but most current buyers' transfers would
  need a click each. Deferred, not rejected.
- **A two-digit checksum or a Luhn digit:** longer, and a digit can be mistaken for part of the
  number.
