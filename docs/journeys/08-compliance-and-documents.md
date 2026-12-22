# Compliance and documents

## J-CMP-01 · Verify a buyer's KYC
**Who / how often:** Sales records it with the buyer (often at the site office); Land & legal (or anyone else with Compliance edit) verifies, weekly.
**Starts from:** a buyer's page (*Sales → Buyers* → the buyer, or *Contacts*); the verifier's queue is *Sales → Buyers* → **Pending verification** until Home's arrives with slice 3.

**Steps** (manual path, per [the Sales spec](../specs/sales-and-crm.md) slice 2, as built)
1. Grace: the buyer's **KYC** card → **Add KYC** (1). The sheet says why the details are kept ("The law asks us to keep these details. Only people who handle KYC can see them."). **ID type** (NIN, Passport, Driver's licence), **ID number** (checked by its rules: "NIN has 11 digits. This one has 9."), **Issuing country** for a passport (Nigeria first), **ID expires** for a passport or licence, **Photo or scan of the ID** (take it with the phone's camera or pick a PDF or photo; photos are written again on the phone without their location, HEIC converted), **Residential address**, **Occupation**, **Source of funds** ("We ask every buyer for now."), and "Is the buyer, or a close relative or associate, in public office?" (Yes asks which role and the checks done). A company gives one director's name and ID, the CAC certificate, and its RC number from Edit buyer.
2. **Save KYC** (2). Partial details save ("KYC saved · 2 details to add", the card lists what's still needed); complete ones read **Pending verification**. Once saved, the number shows only as "•••••3921", with **Replace number**.
3. Grace sees no **Verify KYC**, only "You entered these details, so someone else verifies them."
4. Ngozi: **Pending verification** chip → the buyer → **View** opens the scan through a 5-minute link → **Verify KYC** (1): the checklist of what she checked and a note (needed when the record was flagged or the buyer holds public office) → **Verify KYC** (2). The card reads "Verified by Ngozi Adeyemi, 12 Nov 2026".
5. Or **Flag** with what needs checking ("Passport photo page is blurred. Asked for a new scan."). Clearing a flag is **Verify KYC** with a note.

**Behind the scenes:** ID numbers are encrypted with a key per organization and never returned whole, logged or audited (decision 0041); the ID number is read from its field only when saving and never kept on the device; every verify and flag is kept as a review (AML evidence); changing verified details sends KYC back to pending; an expired ID can be saved but not verified.
**Watch for:** nobody else in the company has Compliance edit: the person who entered the details may verify, and the card says "No one else could verify, so the person who entered the details did."; the sale's agent can't verify (slice 3, with subscriptions); scans open only for Compliance edit; no e-KYC provider, proof-of-address upload, UBO list or consent step in this release (legal obligation is the basis).
**Test:** `e2e/compliance/kyc.spec.ts` **Status:** built (manual, slice 2)

## J-CMP-02 · Review an AML flag
**Who / how often:** Compliance officer, as flags arise.
**Starts from:** *AML review queue*.

**Steps**
1. *Case detail:* why it was flagged (rule and threshold version), the buyer, the transaction(s), KYC status, history.
2. Decide: `cleared` with notes, or `escalated` → record the NFIU report reference in *SCUML / NFIU filing records* once filed outside the app.

**Watch for:** the thresholds are configuration with effective dates; tipping-off risk (the buyer never sees flags).
**Until the queue ships (payments slice 2):** cash held for AML review is cleared from the receipt or the subscription's *Payments* card: **Clear** → a note → **Clear and send receipt**, by someone with Compliance edit who didn't record it and didn't make the sale (see [Clear held cash](../help/finance/clear-held-cash.md); tested in `e2e/finance/record-receipt.spec.ts`).
**Test:** `e2e/compliance/aml-review.spec.ts` **Status:** draft

## J-CMP-03 · Renew an expiring permit
**Who / how often:** Land & legal, as alerts arrive (60/30/7 days before expiry).
**Starts from:** Notification or *Permit tracker*.

**Steps**
1. *Permit detail:* expiry, documents, history. "Record renewal": new dates, reference, document.

**Test:** `e2e/compliance/permit-renewal.spec.ts` **Status:** draft

## J-DOC-01 · Generate, approve and e-sign a contract of sale
**Who / how often:** Sales generates, legal approves; per subscription.
**Starts from:** *Subscription detail* → Documents → "Generate contract of sale".

**Steps**
1. *Generate document from a record:* template picked by type; merge fields filled from the subscription (buyer, unit, price, plan, entity, parcel title); preview.
2. Edit permitted clauses if the template allows. "Submit for approval".
3. Legal approves → "Send for e-signature" → buyer signs → developer's signatory signs.
4. Signed PDF stored; contract `signed` → `active`.

**Behind the scenes:** template version recorded; changes from the template highlighted for the approver; e-signature envelope id stored; buyer portal shows the signed copy.
**Watch for:** buyer details changed after generation (regenerate prompt); signature declined (back to draft with reason).
**Test:** `e2e/documents/contract-of-sale.spec.ts` **Status:** draft
