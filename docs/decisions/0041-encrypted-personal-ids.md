# 0041 · Encrypted personal IDs

- **Date:** 2026-12-07
- **Status:** accepted (owner, 7 Dec 2026: Sales & CRM slice 2 plan, question 1). **Built** in Sales slice 2 PR 1 (8 Dec 2026): `apps/api/src/pii/` (keyring, crypto, ID numbers, rotation), `pnpm pii rewrap` and `pnpm pii rotate-data-key`, migration 0049's `organization_data_keys` and `buyer_kyc` columns, the `redact()` backstop and `kyc.redaction.test.ts`. RUNBOOK §12 has the key handling. Amended by [0061](0061-integration-secrets-and-paystack-per-company.md) for integration secrets only (opened at runtime, in their own domain).
- **Amended by:** [0047](0047-application-files-held-for-review.md): ID numbers on applications are sealed for the application and re-sealed for the contact on Accept.

## Context
Buyers' KYC needs an ID number (NIN, passport or driver's licence) under the MLPPA 2022, and the
NDPA 2023 requires appropriate security for it. A NIN is also a person's tax ID (Nigeria Tax
Administration Act 2025), which is why contacts refuse an individual's TIN until an encrypted
store exists (0036). The repository is public (0008), the database is backed up, and people with
the audit log, exports, logs or error reports must never see a whole number. We still need to
spot the same ID on two buyers without decrypting everything.

## Decision
- **What is encrypted:** ID numbers only (KYC `id_number`; later, an individual's TIN and any
  other government ID). Names, phones and addresses stay plain text with the access rules they
  have today. Scans live in private storage (0025), encrypted at rest by the bucket, reached only
  through 5-minute links.
- **How:** envelope encryption with Node's built-in `crypto`, no new dependency.
  - A **key-encryption key (KEK)**: 32 random bytes from the environment, `PII_KEKS`
    ("k2:<base64>,k1:<base64>", the first is current). Never in the repository, the database
    or a log. Outside production a fixed local placeholder is used, and the API refuses it in
    production (the `LOCAL_S3` pattern); tests use their own.
  - One **data key (DEK) per organization**: 32 random bytes, stored in
    `organization_data_keys` wrapped with AES-256-GCM under the KEK, with the KEK's id.
  - Each value: AES-256-GCM under the organization's DEK, a fresh 96-bit IV, and additional data
    `vento:pii:v1|<organization_id>|<contact_id>|<field>`, so a ciphertext copied to another row
    or organization fails to decrypt. Stored as `iv ‖ ciphertext ‖ tag` (`bytea`) with the DEK's
    id.
- **Masking:** only the last four characters are kept in the clear (`id_number_last4`) and shown
  as "•••••3921", always five dots whatever the length. The mask needs Compliance view. **No
  procedure ever returns a whole number, and no screen reveals one** in v1. The scan is the
  evidence, and the plaintext is decrypted only by the key-rotation commands. A future audited
  "Reveal" (for an NFIU filing) needs a new record.
- **Matching without decrypting:** `id_number_hash` = HMAC-SHA256 of `"<type>:<country>:<normalised
  number>"` under a key derived from the organization's DEK with HKDF ("vento:pii:id-hash:v1").
  It is exact match only, per organization (the same NIN in two organizations gives different
  hashes, so no cross-customer correlation), and indexed.
- **Never in logs, audit, errors, analytics or exports:**
  - ID numbers travel only in POST bodies, never in a URL, a query key, a search parameter,
    local storage or a toast.
  - Validation messages describe the number ("NIN has 11 digits. This one has 9."), never echo
    it.
  - Request logs carry the path, and database errors are logged by code and constraint only.
  - The audit trail records that a KYC field was added, changed or removed, never its value.
    `redact()` also drops any key matching `/idnumber|passport|licen[cs]e|ciphertext/i`, or with
    `nin` as a word of the key (`nin`, `directorNin`, `nin_last4`), as a backstop. (Built: `nin` is
    matched as a word so ordinary keys such as `remaining` or `planning` stay.)
  - No export includes KYC values.
  - A test plants a known number and searches every audit row, captured log line, error body,
    procedure output and the audit CSV for it.
- **Rotation:**
  - *KEK:* add the new key first in `PII_KEKS` → `pnpm pii rewrap` rewraps every DEK → remove the
    old key. No row data changes.
  - *DEK* (suspected exposure): `pnpm pii rotate-data-key --organization <id>` makes a new active
    DEK, re-encrypts and re-hashes every value in batches, retires the old DEK, and records a
    platform audit row.
  - Both are platform CLI commands with `--by` and `--reason` (decision 0015). They have no console
    twin, so they are not in the break-glass parity registry (`change-commands.ts`); like `files
    sweep`, they need an active super-admin's `--by`.
- **Retention and erasure (NDPA, MLPPA):** KYC records, scans and reviews are kept while the
  buyer has any sale and for the legally required period after the relationship ends, even after
  the buyer role is archived. That period becomes a statutory rule when the erasure tool ships.
  Erasure then nulls the ciphertext, hash and last four, deletes the scans' objects, keeps the
  status, the dates and who reviewed, and writes `sales.kyc.erased`. When an organization leaves
  Vento and its data is to be destroyed, deleting its DEK makes every stored ID unreadable at
  once.
- **Backups:** the KEK is kept in the host's secret store and backed up separately from database
  backups. Losing it loses every stored ID number (the scans remain). RUNBOOK covers both.

## Consequences
- A database or backup leak exposes no ID numbers without the KEK. A leaked KEK alone exposes
  nothing without the database.
- Search by ID number is exact match only, and only through the hash.
- Every new kind of government ID goes through `apps/api/src/pii/` and this record's rules. The
  contacts' TIN rule (0036) can be lifted by storing individuals' TINs the same way.
- Production refuses to start without a real `PII_KEKS`.

## Alternatives considered
- Postgres `pgcrypto`: keys would travel in SQL statements and could reach query logs.
- One KEK encrypting every value directly: rotation re-encrypts every row, and an organization
  can't be crypto-erased on its own.
- A cloud KMS now: a new dependency and a network call per request for a pre-pilot product. The
  keyring in `pii/keyring.ts` is the seam for adding one later.
- Plain hash (no key) for matching: NINs are 11 digits, so an unkeyed hash is brute-forced in
  minutes.
- Tokenisation by a third party: a new processor of Nigerian ID data (NDPA transfer duties) for
  no gain at this size.
