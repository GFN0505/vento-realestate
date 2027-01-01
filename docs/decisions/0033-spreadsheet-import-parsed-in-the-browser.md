# 0033 · Spreadsheet import: parsed in the browser, staged and checked on the server, saved only on Import, undone by job

- **Date:** 2026-12-01
- **Status:** accepted (owner, 1 Dec 2026: Projects & site slice 3 plan, questions 3, 4, 12, 18 and 19). The server side is built in slice 3 PR 2; the browser side (the parser worker and the import page) in PR 4.
- **Superseded in part by [0094](0094-bank-statement-lines-are-imported-unposted-matched-by-exact-rules-and-wait-in-unmatched-money-in.md):** statement import doesn't need `platform.import` (owner, Finance slice 14 plan §13 Q5); it rides `finance.bank_import` alone.

## Context
Customers arrive with Excel: the QS's BoQ (Projects slice 3), and later buyers, units, payments
to date, parcels and staff (the ImportWizard board's kinds). The product promise (DESIGN-NOTES):
nothing saves until Import, errors are fixed in the preview, and Undo removes exactly what an
import added for 7 days. Home's first load sits at 197.7 of 200 KB, the RPC body limit is 1 MiB,
and the API has no background job runner yet. Parsing .xlsx means unzipping and reading XML from
an untrusted file.

## Decision
- **The browser reads the file.** `.xlsx` with `read-excel-file` (MIT, about 17 KB gzipped,
  loaded only after a file is chosen on an import page, inside a module worker); `.csv` with a
  small hand-written RFC 4180 reader (UTF-8, falling back to Windows-1252). Up to 10 MB and
  5,000 rows. The browser picks the sheet and heading row and suggests the column mapping; the
  person confirms it.
- **The server never receives the file**, only the mapped cells as text, in batches of up to 500
  rows (`start`, `addRows`), and treats them as untrusted input: every value is parsed and
  checked on the server with the shared rules (`packages/shared/src/projects/boq-import.ts`),
  never trusted from the browser's preview. A replayed batch replaces what it sent before.
- **Staging:** `import_jobs` (kind, target, file name, sheet, heading row, size, SHA-256, mapping,
  status `staged → imported → undone`, or `discarded`) and `import_job_rows` (the text, what a
  person chose in the preview, the values worked out, status `ready | needs_fix | skipped`,
  problems). Fixes in the preview are server calls on one row or one section. Nothing touches the
  target tables until **Import**. A staged job is its creator's alone.
- **Import** checks every row again against the target as it is then, writes every row, the
  target's derived numbers and one audit event in one transaction, and stamps each created record
  with the job id. **Undo** deletes exactly the records carrying that job id, edited ones
  included, within 7 days, in one transaction, unless something depends on them (restrict FKs
  answer that, not a copy of the rule). Records the import created elsewhere (materials) stay.
- **Kinds plug in:** each brick adds an enum value, its fields and mapping hints, a row checker
  and a writer. The step indicator, upload, mapping, preview, summary and history are shared web
  components (`features/import/`); the job helpers are `modules/imports/import-jobs.ts`.
- **Feature:** the import procedures need `platform.import` as well as the target's feature.
- **Cleanup:** staged jobs unused for 24 hours are discarded (lazily on the next start, and by a
  daily `pnpm imports sweep`); their rows are deleted. Discarded jobs are deleted after 7 days.
  Imported and undone jobs keep their rows (the history and the summary).

## Consequences
- The import page carries a parser chunk (about 17 KB plus the worker), never Home.
- Every number crosses the wire as text, so floats from Excel are turned into the shortest
  decimal that reads back the same (what Excel shows), then rounded by the field's rule.
- The original file isn't kept (name, sheet, size and a SHA-256 are); keeping source files waits
  for the Documents brick.
- Large imports are bounded by rows, not by time: 5,000 rows commit in one transaction (about
  1 s measured in PR 2, undo about 0.15 s); larger ones wait for a job runner.
- Migrations `0036_imports` and `0037_imports_guards` keep the job's flow, its rows' staging and
  each item's job in the database too.

## Alternatives considered
- SheetJS Community Edition: broad format support, but the npm release (0.18.5) is stale with
  published advisories, current builds come only from the SheetJS CDN, and it is about 140 KB
  gzipped.
- Parse on the server (exceljs or read-excel-file/node from an uploaded file): keeps the file and
  avoids batching, but parses untrusted zips in the API process with no job runner, and adds an
  upload purpose and storage for a file we then discard.
- Save rows straight into the target as drafts: no staging tables, but every target would need a
  draft state and every list a filter.
