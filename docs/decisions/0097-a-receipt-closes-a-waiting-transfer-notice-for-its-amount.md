# 0097 · A receipt by transfer closes a waiting transfer notice for its amount, and its reversal reopens it

- **Date:** 2027-01-01
- **Status:** accepted 1 Jan 2027 with the plan's reconciliation ([Three ways to get paid](../plans/three-ways-to-get-paid.md), *Reconciled 1 Jan 2027*, B3a) and the coordinator's B3a decisions of the same day; built in B3a. Refines [0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md) (rule 7, "Only Finance confirms"). Follows [0093](0093-matching-unmatched-money-issues-a-normal-receipt-from-suspense-and-a-reversal-reopens-it.md) (a reversal reopens what the receipt answered) and touches [0094](0094-bank-statement-lines-are-imported-unposted-matched-by-exact-rules-and-wait-in-unmatched-money-in.md).

## Context
A buyer's "I've sent it" (a transfer notice) waits for Finance. 0091 has Finance record the
receipt from the notice, the notice changing in the same transaction. Since slices 13 and 14 the
same money can also become a receipt without anyone opening the notice: a bank statement line's
**Confirm** or **Match**. If those left the notice waiting, Finance would see "1 transfer to
check" for money already receipted, and could record it a second time. A receipt can also be
reversed after it answered a notice, and the buyer can mistype the amount they sent.

## Decision
- **From the notice:** `receipts.record` takes `transferNoticeId` with the tick `seenInBank: true`
  (one without the other is refused), and only with `finance.payment_page` (else NOT_FOUND). The
  notice is locked and checked right after the sale's money lock, before anything is written: on
  this sale (else NOT_FOUND), and *waiting* or *not seen* (money found later); one another receipt
  already answered is `CONFLICT notice_closed`, and no receipt is written. The amount may differ
  from what the buyer typed (they may have mistyped): the tick names the amount recorded, and the
  audit keeps both (`noticeAmount`, `receiptAmount`).
- **Any other receipt by transfer** (`bank_transfer`, `foreign_transfer`: Record receipt, a
  statement line's Confirm or Match) closes the **oldest waiting** notice on that sale with **the
  same amount**, in the receipt's transaction. Nothing else is guessed: another amount, another
  sale, the same buyer's other sale, a notice marked not in the bank, leave it as it is.
- **Cash, POS, cheques and Paystack's money close none.** The buyer said they sent a transfer to
  the company's bank. A verified Paystack payment, a buyer's virtual-account transfer and
  Unmatched money in's **Match and issue receipt** all arrived through Paystack, not the bank:
  closing a notice from them would hide money sent twice, which B3b's *Paid twice?* is for.
- A notice someone holds (Finance marking it "Not in the bank", or recording from it) is skipped
  (`for update skip locked`): a receipt never waits on it. Of a receipt from the notice and "Not in
  the bank" racing, the receipt always stands: the close either commits first (the receipt then
  finds the money) or reads the notice already closed (`CONFLICT already_closed`).
- **A reversal reopens it** (as 0093 reopens Unmatched money in): in the reversal's approving
  transaction the notice is held after the receipt's statement line (lock order sale → receipt →
  Paystack row → line → notice) and goes back to *waiting*, receipt and closing cleared, when the
  reason says the money is still to be placed (the wrong sale, the wrong amount, other). Recalled
  by the bank, recorded twice and AML review leave it *received*. A waiting twin (the buyer told
  us the same amount and day again since) keeps it *received*, with a note in the audit.
- The database holds the flow (0138): what the buyer said never changes; a notice is never
  removed; the moves are waiting → received | not seen, not seen → received, and received →
  waiting only while its receipt is reversed; how a notice was closed never changes except by a
  move. One redaction is allowed for a future retention job: a closed notice's bank reference,
  Finance's note and the masked network, set to null together.

## Consequences
- The same transfer is never receipted twice because a notice was still waiting, whichever screen
  recorded it. Finance's list and home count only notices nobody has answered.
- Two notices for the same amount on one sale (split transfers of equal size) close one per
  receipt, oldest first.
- A reversed receipt's notice is back in *Transfers to check*, so the buyer's word isn't lost with
  the wrong receipt.
