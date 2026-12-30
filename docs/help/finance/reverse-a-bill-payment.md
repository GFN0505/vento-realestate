# Reverse a bill payment

If a bill payment was recorded by mistake (paid twice, the wrong amount or the wrong bill), reverse it. A reversal always needs someone else's approval, and nothing is edited or deleted.

**Ask for the reversal**
1. On the bill's *Payments* card, open ⋯ beside the payment and choose **Reverse payment**. You need Finance edit.
2. The sheet "Reverse the 12 Dec 2026 payment?" says what reversing does and who approves it. Type the **Reason** and click **Send for approval**.
3. The payment shows "Reversal waiting for approval" with who asked and why, **See the request**, and **Cancel request** for you. Until it's approved, the payment still counts.

It can't be asked while today is in a locked month, or while an account on the payment's entry is switched off.

A payment whose WHT is remitted can't be reversed: **Reverse payment** is off and says why ("Its ₦392,000.00 WHT was remitted to the NRS on 15 Jan 2027 (ref NRS-WHT-2027-01-0048817) and WHT-CN-0001 was issued, so this payment can't be reversed. If the remittance is wrong, reverse the remittance first."). If the remittance is wrong, see [Reverse a WHT remittance](reverse-a-wht-remittance.md); once it's reversed, the payment can be. While a payment's reversal waits, its month's WHT can't be remitted to that tax office until the reversal is decided.

**Approve it**
Whoever approves sees **Review reversal** on the payment, or the request in **Approvals**. Neither the person who asked nor the person who recorded the payment can approve it ("You recorded this payment, so someone else approves its reversal."). By default anyone else with the Finance or Owner role approves (*Reverse a bill payment* in **Approval rules**). If nobody else can, nothing is sent.

On approval: "Payment on BILL-0001 reversed · JE-0231 reverses JE-0224". The opposite entry posts on the day of the approval, the payment shows struck through with who reversed it and why, and the bill is **Part paid** or **Approved** again. Record the right payment then.

**When a request ends without a reversal**
A rejected or expired request shows under the payment with who decided and their comment; ask again if it's still needed. A request expires if:
- the bill changes after it's asked ("BILL-0001 changed after this reversal was asked. Check the bill and ask again.");
- the day it's approved falls in a locked month;
- the asker no longer has the company;
- an account on the entry is switched off.

A bill can only be voided once every payment on it is reversed.

**Related**
- [Pay a bill and keep back WHT](pay-a-bill.md)
- [WHT on bill payments](wht-on-bill-payments.md)
- [Reverse a WHT remittance](reverse-a-wht-remittance.md)
- [Approve or reject a request](../getting-started/approve-or-reject-a-request.md)
