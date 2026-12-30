# Reverse a WHT remittance

If a WHT remittance was recorded wrongly (the wrong reference, day, account or company), reverse it, then record the right one. A reversal always needs someone else's approval, and it cancels the remittance's credit notes. Nothing is edited or deleted.

**Ask for the reversal**
1. On **Finance → Taxes**, open ⋯ beside the remittance and choose **Reverse remittance**. You need Finance edit.
2. The sheet "Reverse the 15 Jan 2027 remittance?" says what happens: "Nothing changes until someone else approves.", "Then ₦892,000.00 goes back on WHT owed to the NRS and JE-0240 is reversed that day.", and which credit notes are cancelled and whether their vendors are told. It also says who approves it.
3. Type the **Reason** (such as "Wrong reference") and click **Send for approval**.
4. The remittance shows "Reversal waiting for approval by …" with who asked and why, **See the request**, and **Cancel request** for you. Until it's approved, the remittance and its credit notes stand.

It can't be asked while today is in a locked month, while an account on the remittance's entry is archived or switched off ("Wema Bank ··6789 is archived or switched off for Victoria Gardens Dev. Ltd, so this remittance can't be reversed. Switch it back on, then ask again."), or while another reversal of it is waiting.

**Approve it**
Whoever approves sees **Review reversal** on the remittance, or the request in **Approvals** (chip *Taxes*), with the vendors and amounts and the credit notes it cancels. Neither the person who asked nor the person who recorded the remittance can approve it ("You recorded this remittance, so someone else approves its reversal."). By default anyone else with the Finance or Owner role approves (*Reverse a WHT remittance* in **Approval rules**). If nobody else can, nothing is sent.

On **Approve reversal of ₦892,000.00**: "December WHT to the NRS reversed · JE-0251 reverses JE-0240 · 2 credit notes cancelled". Then:
- the opposite entry posts on the day of the approval, and the WHT is owed to the tax office again;
- the remittance reads "Reversed 20 Jan 2027 by Olumide Bankole · “Wrong reference” · JE-0251";
- its payments are left to remit again, so the card offers **Record remittance**;
- its credit notes are cancelled: they read *Cancelled*, can't be emailed, and download as the cancelled copy;
- each vendor who was emailed a note gets a short email saying it's cancelled. If a vendor's email address has been removed since, the toast says how many couldn't be told.

Record the right remittance then: it issues new credit notes with new numbers. If a payment was what was wrong, you can now reverse it on its bill (see [Reverse a bill payment](reverse-a-bill-payment.md)).

**When a request ends without a reversal**
A rejected or expired request shows under the remittance ("Reversal rejected by Olumide Bankole · “The NRS receipt is right.”", "Reversal request expired"); ask again if it's still needed. A request expires if:
- the remittance changes after it's asked ("Reversal request out of date: the remittance changed since it was asked");
- the day it's approved falls in a locked month;
- the asker no longer has the company ("You no longer have Victoria Gardens Dev. Ltd, so this reversal can't run. Ask someone who does.");
- an account on the entry is switched off.

While a reversal waits, Month locking lists it, and the company can't be archived.

**Related**
- [Record a WHT remittance](remit-wht.md)
- [Email and download WHT credit notes](wht-credit-notes.md)
- [Reverse a bill payment](reverse-a-bill-payment.md)
- [Approve or reject a request](../getting-started/approve-or-reject-a-request.md)
