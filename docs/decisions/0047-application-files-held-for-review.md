# 0047 · Application files are held for review where they can be erased; the ID number is re-sealed on Accept

- **Date:** 2026-12-14
- **Status:** accepted (owner, 14 Dec 2026, Sales slice 4 plan question 1); amends 0025 and 0041. Built: the `review/` prefix, the null uploader, release and the sweep (slice 4 PR 1); sealing on submit (PR 2); Accept's copy and re-seal, rotation of applications' numbers and the 90-day erasure (PR 3). Release still waits on the malware scan and counsel (below).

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
- **On Accept** the file becomes a new `kyc_document`, uploaded by the person who accepted, marked
  as copied from the application (`copied_from_file_id`) and so always signed as a download, even
  from the KYC sheet. `kept/` is written only for an Accept that committed: the row is recorded
  `copying` in the Accept's transaction, the bucket copy is made after commit (or by the files
  sweep, if that is interrupted), and only then does the row settle `ready` and the review copy go
  (a guard holds it until its copy is made). A refused or lost Accept writes nothing under
  `kept/`, where nothing can be deleted. On erasure the file is released.
- **ID numbers on applications** are sealed with `sealed-values` (additional data names the
  application and the field) and hashed with the same keyed hash as KYC, so the duplicate check
  compares them directly. On Accept, `pii/application-ids.ts#resealForContact` opens the number
  and seals it for the buyer's contact in one function; the plaintext never leaves `pii/`, is
  never returned, logged or stored elsewhere, and the application's copy is cleared in the same
  transaction. Key rotation covers waiting applications.

- **Erasure** (*Asked us to stop* at once; 90 days after a decline; 90 days after a submission
  nobody reviewed was submitted, owner 14 Dec 2026; the prefill of a link 90 days after it
  expired or was withdrawn) clears the application's prefill and note, deletes its details row
  (with the sealed number), blanks the file's display name and releases its files, and stores why
  it was erased. *Asked us to stop* does this for every earlier link it replaced through Send
  again too, in one transaction; the rest is the sales sweep, as System. A submission erased
  unreviewed stays `submitted` ("Not reviewed in time") and can't be accepted or declined: no
  decision is made by the timer. A file is released only once no application's details name it
  (a guard), so the sweep never removes what a waiting application still shows.
- **Public office (security review M2):** erasing at once an applicant who declared public office
  needs Compliance edit as well as Sales edit. Before `sales.applications` is released, counsel
  must confirm what the MLPPA 2022 and the SCUML rules require a developer to keep about a
  declined applicant (a declared PEP above all), and how long; until then a compliance officer
  makes that call. The 90-day erasure of declined applications is subject to the same answer.
- **The real erasure window:** the database row and file record go in the erasing transaction.
  The bucket object goes at the next daily `files sweep` (at most a day), and on S3 its
  non-current version a day after that (the `review/` lifecycle rule in the RUNBOOK); R2 keeps no
  versions. Database backups still hold the erased row until the last backup taken before the
  erasure ages out, so the backup retention the RUNBOOK sets is part of the window and the
  privacy notice's "deleted after 90 days" is read as "removed from use after 90 days, from
  backups when they expire". `review/` is never copied to the out-of-account backup (5a copies
  `kept/` only).
- **Privacy notice (NDPA s.27, security review M4):** the fixed notice says who holds the data,
  why (processing the application and the AML/KYC duty), how long, that it's stored in the EU,
  the rights to access, correct, delete and object, and the NDPC complaint route, with the
  company's contact. Counsel signs off its wording before release.

## Consequences
- Declined applications can be erased as the owner decided; kept files stay undeletable.
- One more place holds sealed ID numbers until review; rotation and the planted-number test cover it.
- `files` allows a null uploader for this purpose only, and its key-layout check gains one branch.
- Files from outside the organization are not malware-scanned yet (0025). That is a release
  condition for `sales.applications` (slice 4 plan, question 3; RUNBOOK §14): the scan must check a
  `review/` file before it can be opened **and before Accept copies it to `kept/`** (a file that
  can't be deleted must never be one that failed a scan). Until then they are signed as downloads
  only, never shown inline, and the feature stays `internal`.
- Rotation re-seals every application still holding a number (waiting for review, or declined and
  not yet erased), under the same lock as KYC saves, submits and Accept.

## Alternatives considered
- Keep application files under `incoming/` with a hold flag: muddles "incoming" (the sweep's
  domain) and needs a second link path for unattached files.
- Attach them under `kept/` and never erase: breaks owner question 18 and the NDPA's minimisation.
- Ask the prospect for nothing sealed and have staff retype the number on Accept: defeats the form.
- Seal for a placeholder contact id at submit: the additional data would lie, and Use existing
  picks a different contact anyway.
