# 0036 · One contacts table with roles; each role's details in its own table

- **Date:** 2026-12-02
- **Status:** accepted (owner, 2 Dec 2026: Projects & site slice 4 plan). Built in Projects slice 4 PR 2.

## Context
DOMAIN says every external person or company (buyer, lead, contractor, vendor, surveyor, valuer,
JV partner, agent, resident) is a *contact* in one table with roles. Vendors and contractors are
the first contacts (Projects slice 4). Sales adds buyers and leads, Realtors add agents, Facility
adds residents. One company is often several of these (a contractor who also buys a unit; a buyer
who refers others). Each role brings its own fields and rules: KYC with encrypted IDs for buyers,
registrations and scorecards for contractors, bank details for Finance, and NDPA duties on all of
them.

## Decision
- **`contacts`** holds the identity shared by every role: kind (`company`, `individual`), name,
  phone, email, address, RC number, TIN, VAT registered, `roles contact_role[]` (a Postgres enum
  that only grows), version, archive pair. Organization-wide: a contact isn't owned by a company;
  the records about it (POs, subscriptions, bills) are.
- **One table per role for that role's details**, keyed by `(organization_id, contact_id)` and
  holding its own archive pair: `vendor_profiles` now (trades, default payment terms); Sales adds
  `buyer_profiles`, Finance bank details in its own table. Other tables reference the role table,
  so a PO can only name a contact that is a vendor (composite FK).
- **Roles are added by the module that needs them** and removed only when that role's table has
  no history. Archiving a role (a vendor) doesn't archive the contact; archiving the contact (a
  later Contacts screen) needs every role archived.
- **Duplicates:** RC number unique among non-archived contacts; exact name matches within a role
  are refused with "Open it".
- **Personal data:** only what a role needs (NDPA); never BVN; KYC IDs live encrypted in Sales'
  table, bank details in Finance's; contacts are archived, never deleted, while any record holds
  them.

## Consequences
- Sales extends the enum and adds its table without touching vendors; a buyer who is a contractor
  is one contact with two roles.
- Every module filters by role (GIN index on `roles`); a shared *Contacts* screen arrives with Sales.
- Merging duplicates is a later tool; the RC rule prevents the common case.

## Alternatives considered
- A `vendors` table now, `buyers` later: simplest today, but one company becomes two records and
  merging later rewrites every reference.
- One wide `contacts` table with every role's columns: nullable sprawl, and KYC and bank data
  beside a vendor's phone number.
- Role details as JSONB on contacts: no constraints, no foreign keys.

## As built (Projects slice 4 PR 2, 6 Dec 2026)
- Tables `contacts`, `vendor_profiles` (one per contact with the `vendor` or `contractor` role;
  `unique (organization_id, contact_id)` is what rates and, from PR 4, POs reference) and
  `vendor_registrations` (migration 0040). A vendor's id everywhere is its contact's id.
- Guards (0041): contacts and vendor profiles are never deleted or moved; `contacts_roles_kept`
  keeps the vendor or contractor role on a contact while its vendor profile exists (and refuses a
  profile for a contact without the role); registrations are append-only (removed once, with a
  reason) and their certificate must be a `vendor_certificate` upload.
- The live-vendor name rule can't be an index (the name is on the contact, the archive on the
  profile), so every write that sets a vendor's name takes a per-organization advisory lock and
  then checks. The RC rule is the partial unique index `contacts_org_rc_unique`, on the normalised
  "RC 1234567" form.

### Notes from the PR 2 reviews (6 Dec 2026)
- **Who sees what (NDPA).** A vendor's contact details and registration certificates are visible
  to everyone who can view Projects: they are business contacts the site needs (who to call about
  a delivery, whether a contractor is registered). An individual's TIN isn't stored: since the
  Nigeria Tax Administration Act 2025 a person's tax ID is their NIN, and ID numbers must be
  encrypted at rest, so `tin` is refused for `kind = 'individual'` (the form, the service and the
  check `contacts_tin_company_only`) until an encrypted ID store exists. Contact details (phone,
  email, address, TIN) are never copied into the audit trail: it records that one was added,
  changed or removed, not its value. Name, RC number, kind, roles, trades, terms and VAT are kept
  as values.
- **Other modules editing a shared contact.** Vendor writes take `lockVendorNames` and check
  `assertVendorNameFree`, and an edit sheet's version is the vendor profile's. A module that
  later edits a contact's shared fields (Sales' buyers, a Contacts screen) must take the same
  lock and check when it changes the name of a contact that is a vendor, and bump the vendor
  profile's version too, or the version moves onto `contacts` for every role at that point.
- **Documents and exports.** Vendor names (and every other contact field) are typed by people:
  PR 4's PO PDF and any CSV export must escape them (PDF text, and formula injection in CSV).
