# 0047 · Application files are held for review where they can be erased; the ID number is re-sealed on Accept

- **Date:** 2026-12-14
- **Status:** accepted (owner, 14 Dec 2026, Sales slice 4 plan question 1); amends 0025 and 0041. The `review/` prefix, the null uploader, release and the sweep are built by slice 4 PR 1; sealing and Accept by PR 2 and PR 3.

## Context
A prospect's ID scan and CAC certificate arrive with no signed-in uploader, and a declined
application's files must be erased after 90 days (owner question 18). Under 0025 a file a record
holds lives under `kept/`, which nothing may delete (guards, driver, R2 bucket lock). Under 0041
an ID number is sealed with additional data naming its contact, which a prospect doesn't have yet,
and the plaintext is opened only by key rotation.

## Decision
- **Held for review:** a new key prefix `review/org/{organizationId}/{fileId}` for files a record
  holds pending a decision. Only purpose `application_document` uses it; the server writes it
  directly (sniffed, JPEG metadata stripped), with no uploader. These files are attached (served
  by 5-minute links like any other) but deletable: released files go `deleting` and `files sweep`
  removes object and row. The API's and the sweep's credentials may delete under `review/`; the
  bucket lock stays on `kept/` only.
- **On Accept** the file is copied to `kept/` as a new `kyc_document`, uploaded by the person who
  accepted, and the review copy is released. On erasure it is released.
- **ID numbers on applications** are sealed with `sealed-values` (additional data names the
  application and the field) and hashed with the same keyed hash as KYC, so the duplicate check
  compares them directly. On Accept, `pii/application-ids.ts#resealForContact` opens the number
  and seals it for the buyer's contact in one function; the plaintext never leaves `pii/`, is
  never returned, logged or stored elsewhere, and the application's copy is cleared in the same
  transaction. Key rotation covers waiting applications.

## Consequences
- Declined applications can be erased as the owner decided; kept files stay undeletable.
- One more place holds sealed ID numbers until review; rotation and the planted-number test cover it.
- `files` allows a null uploader for this purpose only, and its key-layout check gains one branch.
- Files from outside the organization are not malware-scanned yet (0025); see the slice 4 plan,
  question 3.

## Alternatives considered
- Keep application files under `incoming/` with a hold flag: muddles "incoming" (the sweep's
  domain) and needs a second link path for unattached files.
- Attach them under `kept/` and never erase: breaks owner question 18 and the NDPA's minimisation.
- Ask the prospect for nothing sealed and have staff retype the number on Accept: defeats the form.
- Seal for a placeholder contact id at submit: the additional data would lie, and Use existing
  picks a different contact anyway.
