# 0037 · Documents are rendered to PDF on the server from a snapshot taken at issue, stored once, served by short link

- **Date:** 2026-12-02
- **Status:** accepted (owner, 2 Dec 2026: Projects & site slice 4 plan, question 7). Built in Projects slice 4 PR 4 (the purchase order PDF).

## Context
The purchase order PDF is the first document Vento produces. Offer and allocation letters,
receipts, statements, WHT notes and board packs follow, all on the developer's letterhead
(DESIGN-NOTES *Legal documents*). A document must read the same for everyone who opens it and
stay as it was issued even after the company's address or a vendor's name changes. Home's first
load is at 199.2 of 199.8 KB, site phones are mid-range Android on weak networks, and files are
private with 5-minute links (decision 0025).

## Decision
- **Rendered on the server** with `@react-pdf/renderer` (MIT, version pinned) in
  `apps/api/src/documents/pdf/`: shared letterhead, theme and number formats, and one component
  per document. Inter Regular and SemiBold (TTF, SIL OFL) are embedded from the repo
  (`apps/api/src/documents/fonts/`, copied beside the build), so ₦ and Yoruba diacritics print
  everywhere. The web never bundles a PDF library. `.tsx` lives only in `src/documents`.
- **From a snapshot frozen at issue** (for a PO: at approval, in the approving transaction, in
  `purchase_orders.issued_snapshot`): company name, RC, TIN and group name; vendor name, address,
  RC and TIN; delivery details; lines; VAT; requesters and approvers. Rendering reads only the
  snapshot (validated by its zod schema, which carries a `version` for later templates).
- **Stored once:** the first download renders inside the request, with the record row locked
  (`FOR UPDATE`) so two clicks render once, stores the file in private storage under a
  generated-only purpose (`purchase_order_pdf`, `uploadable: false`, written by
  `files.storeGenerated`, never through an upload) and records its id on the record. Every
  download after that signs the stored file through the usual 5-minute link, audited
  (`projects.file.link_issued`). Template changes affect only documents issued later.
- **A render failure** answers CONFLICT `pdf_failed` ("We couldn't make the PDF. Try again.") and
  changes nothing; approval never waits on a PDF.
- **Heavy documents** (statements, board packs) move to a background job once a job runner
  exists; this decision covers how they're drawn, not when.

## Consequences
- `react` and `@react-pdf/renderer` are API dependencies (server only); the fonts live in the repo
  (about 690 KB). Biome's React hook rules now apply to the API, so no API function is named
  `use…` unless it is a hook.
- Measured in PR 4 (Node 24, laptop): a one-page PO renders in about 125 ms cold and 22 ms warm
  (p95 25 ms); a 100-line PO (two pages) in about 195 ms; the first render adds about 56 MB of
  resident memory (fonts and layout engine), later renders little.
- Issued documents are immutable files; "verify this document" (Documents brick) can hash them.
- Snapshots must be written wherever a document is issued.
- The entity record has no address or contact line yet, so the letterhead prints the company's
  name, RC and TIN under the group's name until Settings stores them.

## Alternatives considered
- In the browser (react-pdf or jsPDF on a lazy chunk): no API work, but 200 KB+ on phones, output
  differs by device, and nothing to hand a vendor or keep as issued.
- Headless Chromium (HTML → PDF): best HTML fidelity, but a ~300 MB image, high memory per render,
  cold starts and a browser to patch in the API.
- pdfkit: proven and smaller, but imperative layout means much more code per document type.
- pdf-lib: no text layout.
