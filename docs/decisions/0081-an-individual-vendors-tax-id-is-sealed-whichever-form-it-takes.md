# 0081 · An individual vendor's tax ID is sealed whichever form it takes

- **Date:** 2026-12-28
- **Status:** accepted 28 Dec 2026 (Finance slice 8 plan, owner question 14). Refines 0062; follows 0041.

## Context
0062 stores an individual's TIN sealed through `apps/api/src/pii/` because "an individual's TIN is their NIN" (NTAA 2025). Checked on 28 Dec 2026, the sources disagree about what that number is. In December 2025 the FIRS said a person's NIN "automatically serves as" their Tax ID and a company's CAC RC number is used. Reporting from November 2026 says the NRS and the Joint Revenue Board issue a separate 13-digit Tax ID, which a person retrieves with their NIN and a company with its CAC number, and that the NIN doesn't appear in the Act's registration sections (ss.4, 7, 8). Vendors will give Grace one or the other.

## Decision
- **For a vendor whose contact is an individual**, Vento accepts either form: a NIN (11 digits) or a Tax ID (13 digits). The form is stored beside it.
- **Both are sealed the same way** under the organization's data key, with the additional data 0062 named (`vento:pii:v1|<org>|<contact>|tin`), a keyed hash and the last 4. No procedure returns the whole number; screens, the credit note and the schedule export show "NIN ••••3921" or "Tax ID ••••0417". 0041's rules (never in URLs, logs, audit, errors or exports; validation words never echo the number; the planted-number test; key rotation) apply to it.
- **A company's TIN stays plain on its contact**, as today, whichever format it has (the old `12345678-0001` or a 13-digit Tax ID).
- A contact with a sealed tax ID can't become a company until the ID is removed.

## Consequences
- Whatever the NRS settles on, the stored value is protected, and the accountant can still match it on the portal from the last 4 and the form.
- The credit note (slice 10) prints the form and last 4. If the accountant decides only one form is valid on a credit note, slice 10 refuses the other with words, not a migration.
- Key rotation must re-seal `vendor_profiles.tax_id_*` with the other sealed values.

## Alternatives considered
- Accept only the NIN (0062 as written): refuses the 13-digit Tax ID people are now being given.
- Store the 13-digit Tax ID in plain text because it isn't a NIN: it is issued against the NIN and identifies a person, so the NDPA's care applies to it too.
- One plain TIN column for everyone: 0036 and 0041 refuse a person's tax ID in plain text.
