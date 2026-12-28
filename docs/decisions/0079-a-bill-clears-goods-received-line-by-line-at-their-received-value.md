# 0079 · A bill clears goods received line by line at their received value

- **Date:** 2026-12-28
- **Status:** accepted 28 Dec 2026 (Finance slice 8 plan, owner questions 4 and 5). Builds on 0045, 0056, 0059 and 0062.

## Context
Each goods-received line posts Dr 1420 / Cr 2120 *Goods received not billed* at `round(accepted × PO rate, 2)`, rounded per delivery line. A vendor's invoice bills quantities, often across several deliveries, sometimes in parts, and sometimes at a price other than the PO's. If a bill cleared 2120 at `round(billed quantity × PO rate, 2)`, part billing would leave kobo on 2120 that never clears, and the close checklist's 2120 check would stay open. Projects already refuses to reverse a billed delivery (`goods_billed`), so it needs to know which deliveries a bill used. The spec also says more than the unbilled quantity is refused.

## Decision
- **A bill's PO line takes its quantity from that PO line's live deliveries, oldest received first.** Each take is a row in `vendor_bill_receipt_lines`: the bill line, the goods-received line, the quantity.
- **Draft and waiting bills hold what they take.** A void bill, or a line removed from a draft, frees it. The database refuses takes that add up to more than a delivery line's accepted quantity, and takes from a reversed delivery.
- **On approval each take gets the 2120 value it clears:** `round(quantity × PO rate, 2)`, except the take that finishes a delivery line, which clears exactly what is left of that line's value. Only approved, non-void bills count towards "what is left". So 2120 per vendor and project is exactly nil when everything received is billed.
- **The bill posts** Dr 2120 [vendor, project] with the cleared value and puts any difference between the bill line's amount and the cleared value on 1420 [project, phase, vendor]: a debit when the vendor charged more, a credit when less. VAT and the credit to 2100 follow 0062.
- **A delivery any non-void bill takes can't be reversed** (`isBilled`, and a trigger on `goods_receipts.reversed_at`). Voiding the bill frees it.
- **Lock order:** bill, then PO, then the deliveries' lines, then the books (inside posting). Drafts, approvals and reversals on a PO queue on its row.

## Consequences
- 2120 can be reconciled per vendor and project to the kobo, and the checklist's records side subtracts each approved bill's cleared values from the day its entry is dated.
- A price difference lands in the project's cost in the ledger, not in Projects' actual cost, which stays at the PO rate until a follow-up (plan Q12).
- The last part of a delivery can carry a kobo of price difference (₦9,999.99 of goods billed as ₦5,000.00 + ₦5,000.00 puts ₦0.01 on 1420). That is the true cost difference.
- A bill takes at most one PO. Several POs on one invoice are several bills.

## Alternatives considered
- Clear at `round(billed quantity × PO rate, 2)` per bill line: leaves kobo on 2120 after part billing.
- Match per PO line, not per delivery: can't tell which delivery is billed, so a billed delivery could be reversed.
- Price differences to an expense account (purchase price variance): the price paid is the cost of the property under IAS 2.10–11; expensing it would understate the project's cost.
- Hold nothing until approval: two people could bill the same goods and only one would find out, at approval.
