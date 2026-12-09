# Design: availability and price sheet (PDF and public page)

- **Status:** drafted by the ui-designer, 8 Dec 2026, for Sales slice 3 PR 2; **revised the same day after the owner's sample price list from an Abuja developer: section 7 adds the combined sheet and the project card, and overrides anything above that it contradicts.** No Claude Design board exists; this document is the design of record. Log departures in `CHANGES.md`.
- **Reads:** `docs/specs/sales-and-crm.md` (Availability and price sheet; Company branding), `docs/plans/sales-and-crm-slice-3.md`, decisions 0037 (PDF on the server) and 0044 (public page, plain HTML).
- **Visual reference:** `docs/design/claude-design/price-sheet-mock.html`. Open it at 375 px and 1280 px. Its public-page markup and CSS are meant to be lifted into the API template; its A4 section shows pages 1 and 2 of the PDF in pt. The mock uses specimen brand values (Vento Homes: deep green `#1F5C45`, gold `#B8862B`); real values come from `brandFor`.
- **Feel:** a property brochure, not a spreadsheet. Brand colour in one confident band, generous white, one hairline per row, small details in the accent. Everything else is ink on white.
- **Specimen:** Victoria Gardens Phase 2, Lekki, Lagos; Victoria Gardens Dev. Ltd, RC 1234567; 18 of 60 available (8 three-bed, 10 four-bed); 3-bed ₦85,000,000 to ₦90,000,000; unit A-14 (still available because the sheet is dated before golden-thread step 9, when Adaeze subscribes to it).

---

## 1. One model, two renderers, one palette

Both renderers read `price-sheet-model.ts` plus the resolved brand (`brandFor`). This document fixes what each draws; it does not change what the model contains.

**Resolved brand** (computed once by `packages/shared/src/brand/contrast.ts` and passed to both renderers; renderers never do colour maths):

| Field | Rule | Used for |
|---|---|---|
| `band` | Primary, or its deepened shade when neither white nor ink reaches 4.5:1 (spec rule, kept) | Band fill, running rule on pages 2+, sticky bar |
| `bandText` | `#FFFFFF` if ≥ 4.5:1 on `band`, else `#15172B` if ≥ 4.5:1 | All text and the Download button outline on the band |
| `accent` | Accent (or primary if none), deepened in OKLCH 2% steps until ≥ 3:1 on white | Rules, dots, the stripe under the band, plan-card top edge, small bars above headings. **Never text** |
| `accentText` | `accent` deepened until ≥ 4.5:1 on white and on `tint1` | Optional, only if accent-coloured text is ever wanted; this design uses none |
| `tint1` / `tint2` / `tint3` | `band` mixed with white in sRGB at 6% / 12% / 22% | `tint1`: panels and type headers. `tint2`: chips, dividers inside panels. `tint3`: card and panel borders |
| `ink` `#15172B`, `muted` `#5E6387`, `mutedOnTint` `#4A4F6E`, `rule` `#E3E5F3` | Fixed | All text and hairlines |

Why the tints are safe: ink on the darkest possible `tint3` (22% of black, `#C7C7C7`) is about 10:1, and `mutedOnTint` on `tint2` is at least 6:1 for any brand colour. So **text on a tint is always `ink` or `mutedOnTint`, never `muted`, never brand colour.**

**Default brand** (nothing saved): `band` `#1E2235`, `bandText` `#FFFFFF` (about 15:1), accent a fixed `#7B84A8` (≥ 3:1 on white), tints derived as above, the organization name as a **wordmark** instead of a logo, no contact block.

**Very light primary** (band under 1.3:1 against white, such as white or cream): add a 1 pt `rule` line along the band's bottom edge and keep the accent stripe. Text on it is ink by the usual rule.

**Greyscale and light print:** the only solid fill is the band (at most about 170 pt tall). Tints are at most 22%. Meaning is never carried by colour alone: "Available" is a word; the plan change is "+12%" or "5% off". On a laser printer the band becomes dark grey with white text and nothing else changes.

---

## 2. A4 PDF (`documents/pdf/price-sheet.tsx`)

### Page and fonts
- **A4 portrait**, 595.28 × 841.89 pt. **Margins 42.5 pt (15 mm)** left and right; bottom 60 pt (footer zone); top 0 on page 1 (full-bleed band), 40 pt on pages 2+ (running header).
- **Fonts: Inter Regular (400) and Inter SemiBold (600) only**, the two files already embedded (`DOCUMENT_FONT`). No bold, no italic, no Geist (not embedded). Display = Inter SemiBold with `letterSpacing: -0.26` at 26 pt. ₦ prints (0037).
- Right-align every amount in a fixed-width column so commas line up (Inter's default figures are proportional).
- **Metadata:** `title` "Victoria Gardens Phase 2 · Available units and prices", `author` the company name, `subject` "Prices as at 8 Dec 2026, 14:05 (Lagos)".

### Type scale (pt; line height in brackets)
| Role | Size / weight | Notes |
|---|---|---|
| Project name | 26 / 600 (1.15) | Shrinks for long names, below |
| Eyebrow "Available units and prices" | 9 / 600, upper-case, letterSpacing 0.8 | On the band |
| Location | 11 / 400 (1.3) | |
| Prices as at | 9 / 400 (1.3) | On the band |
| Organization name (with logo) | 11 / 600; tagline 9 / 400 | Beside the plate |
| Wordmark (no logo) | 18 / 600 | Replaces the plate; tagline stays |
| Summary value | 16 / 600 (1.2); text values 11.5 / 600 | |
| Summary label | 7.5 / 600 upper-case, letterSpacing 0.6, `mutedOnTint` | |
| Section heading | 13 / 600 (1.25), 24 × 3 pt accent bar above | |
| Type heading | 12 / 600; meta 9 / 400 `mutedOnTint` | |
| Table | 9 / 400; unit and price 9 / 600; column headers 7.5 / 600 upper-case | |
| Plan name | 11 / 600; lines 9; "From" amount 14 / 600; "From" label 7.5 / 600 upper-case | |
| Notes, validity | 8.5 / 400 `muted` (1.4) | |
| Footer | 8 / 400 `muted` | |

### Spacing and rules
- 4 pt grid: 4, 8, 12, 16, 24, 32, 40. Sections 24 pt apart; panel padding 12 to 14.
- 0.75 pt `tint3` border on cards and the summary strip; 0.5 pt `rule` between table rows; no vertical rules in tables; radius 10 (cards, strip), 8 (type header top corners), pill for chips. No zebra striping, no shadows.

### Structure, top to bottom
1. **Band** (full-bleed, `band` fill, `bandText` text, 4 pt accent stripe along its bottom edge). Padding 28 pt top, 46 pt bottom (the extra 18 pt is where the summary overlaps).
   - Row: **logo plate** (white, radius 8, padding 6 × 10, min height 44; the logo is contained in a 150 × 44 box, never stretched or cropped) and to its right the organization name (11 / 600) over the tagline (9; omitted when empty).
   - 22 pt gap, then eyebrow, project name, location, "Prices as at 8 Dec 2026, 14:05 (Lagos)".
   - **No logo:** no plate; the organization name is the wordmark (18 / 600) with the tagline under it.
   - **Long project name:** up to 28 characters 26 pt; 29 to 48 characters 21 pt; over 48 characters 18 pt with `maxLines: 2` and an ellipsis. The full name is always in the metadata title and the running header. A long organization name wraps to two lines.
2. **Summary strip**, overlapping the band by 26 pt (`marginTop: -26`), white, `tint3` border, radius 10, four equal cells separated by 0.5 pt `tint2` lines, padding 10 × 12:
   - AVAILABLE · **18 of 60** · "units available"
   - HOMES · **3-bed and 4-bed terraces** (11.5, up to two lines)
   - PRICE · **From ₦85,000,000** · "up to ₦98,000,000" (second line only when the maximum differs)
   - TITLE · accent dot · **C of O granted**. Left out when not granted; the other three then share the width.
   - When there are over 40 units, one 8.5 pt line under the strip: "Jump to: Payment plans · Contact" as internal links (`#plans`, `#contact`). No page numbers: they are unknown until layout.
3. **At a glance card** (section 7.2), then the **"Unit numbers"** heading (with "Every unit listed is available.") and one **type section** per unit type, ordered by bedrooms then name:
   - **Type header** (`tint1`, 0.75 pt `tint2` border, rounded top): left, type name (12 / 600) over "3 bedrooms · 180 m²"; right, the price or range ("₦85,000,000 – ₦90,000,000", 12 / 600; one price when all are equal) over a chip "8 available" (`tint2`, ink, 8.5 / 600).
   - **Columns (normal mode):** Unit 22% · Block 16% · Size 16% · Status 20% · Price 26% (right-aligned). Status is a 5 pt accent dot and the word "Available". The spec's Type column is dropped because the header carries it (log in `CHANGES.md`).
   - Row height about 22 pt (9 pt text, 5 pt vertical padding). Units ordered by block then **natural number order** (A-2 before A-10).
   - **Compact mode, over 12 units in a type:** two units a row (row-major: A-03, A-07 on the first row), each half Unit · Block · Size · Price, no Status column; the table header reads "● Available" once, with the word. This halves the length: 300 units run to about 4 pages instead of 7.
4. **"Payment plans"** (`id="plans"`): cards **three a row**, 12 pt gaps, equal width (a short last row leaves empty slots; cards never stretch). Card: 0.75 pt `tint3` border, 3 pt accent top edge, radius 10, padding 12.
   - Top line: plan name (11 / 600, up to 2 lines) left; **change badge** right ("+12%", "5% off"; `tint2` pill, ink; omitted at 0%).
   - "30% deposit" and "Up to 24 months" (9 pt, the second in `muted`). An outright plan (100% deposit or no months) reads "Pay in full" and "One payment".
   - 0.5 pt `tint2` rule, then FROM label and **₦95,200,000** (14 / 600): the cheapest unit's price with the plan's change.
   - Under the cards, 8.5 pt: "Charges: Legal fee · 5% of the price · with the deposit" (one line per charge) and "Plan prices are the list price with the plan's change applied. Your letter of offer confirms your price."
5. **Contact block** (`id="contact"`), `tint1` panel, `tint2` border, radius 10, padding 14, two columns:
   - Left: "Talk to us" (11 / 600), then WhatsApp, phone, email, address, website and social handles at 9.5 pt, line height 1.6; phone, email and website are links (`tel:`, `mailto:`). Empty lines are left out.
   - Right: **QR code** 72 × 72 pt (25 mm) on a white plate with a 1 pt `tint3` border, caption "Scan for today's availability" (8.5 / 600) and the link `host/p/Xk3…` (8 pt `muted`, wraps). Vector squares in `ink` (never the brand colour, for scanning), error correction M, quiet zone 4 modules, module at least 2 pt. No live link: no QR. No contact and no QR: no panel at all.
6. **Validity note**, 8.5 pt `muted`, after the contact block, the spec's wording. Then the **contact pill** (section 7.4) closes the last page.
7. **Footer, every page**, fixed 22 pt from the bottom: 0.5 pt `rule` above; left "Victoria Gardens Dev. Ltd · RC 1234567" (one line, ellipsis; RC left out when empty); right "Page 1 of 2" (`render` with `pageNumber` and `totalPages`).
8. **Pages 2 and later:** no band. A fixed running header: a 3 pt `band` rule across the full width, then 14 pt below it an 8 pt `muted` line, project name left and "as at 8 Dec 2026" right. Page 1 renders nothing for this fixed element; if the renderer still reserves its height there, give the band `marginTop: -40` on page 1 instead. Check this in the first render: it is the one layout detail the renderer may force.

### How it breaks across pages
- `wrap={false}` on the summary strip, each plan-card row, and the contact block together with the validity note.
- **Tables are chunked by the template, not left to the renderer.** Rows go in `wrap={false}` groups of 8 (16 units in compact mode). A chunk that starts a new page begins with a slim header ("3-bed terrace, continued", 9 / 600 on `tint1`, then the column header row), so a table that spans pages always has its heading and columns. The first chunk includes the type header and uses `minPresenceAhead` so a header never sits alone at the foot of a page.
- A type that fits in the space left on the current page is kept whole (one `wrap={false}` group); otherwise it is chunked.
- The "Payment plans" heading stays with its first card row (`minPresenceAhead`).
- Keep 60 pt free at the foot of every page for the footer.

### 300 units
Compact mode, repeated headers, jump line; about 4 pages of units and a final page of plans, contact and note. "Page n of N" correct on all.

### What the PDF never shows
Left-out units, why a unit is left out, reservations, buyers, discounts, staff names, internal ids. Blocked units simply do not exist in the document (spec).

---

## 3. Public page (`GET /p/<token>`, rendered by the API)

Same content as one HTML document: **inline CSS under a nonce, no JavaScript, no cookies, no external requests**. The mock is the reference; copy its structure and CSS.

### Document
- `<html lang="en-NG">`; `<title>` "Victoria Gardens Phase 2 · Available units and prices · Vento Homes" (organization name).
- `<meta name="robots" content="noindex,nofollow">`, `<meta name="color-scheme" content="only light">` plus `color-scheme: light` in CSS (so Android forced dark leaves the brand alone), viewport, `<meta name="theme-color">` = `band`.
- **Recommended:** `og:title` and `og:description` ("18 units available · From ₦85,000,000"), no `og:image`, so a link pasted into WhatsApp previews well. They repeat words already on the page; the owner can drop them.
- Brand enters only as validated `#RRGGBB` values in `:root` custom properties (`--band`, `--band-text`, `--accent`, `--t1`, `--t2`, `--t3`).
- **Fonts:** system stack `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`. No web fonts (decision 0044). `font-variant-numeric: tabular-nums` on amounts.

### Landmarks and accessibility
- `<header>` (band), summary `<dl>`, `<nav aria-label="On this page">` (type names, Payment plans, Contact; plain anchors, shown when there is more than one type or over 40 units), `<main>` with `<h2>` "Available units" and one `<section aria-labelledby>` per type (`<h3>`), the plans `<ul>`, the contact `<section>` with `<address>`, the validity `<p>`, `<footer>`. One `<h1>`: the project name.
- Each type is a real `<table>` with a visually hidden `<caption>` and `th scope`. On phones the rows become grid cards and the header row is hidden **visually** (clip, not `display:none`), as in the mock; add explicit `role="table|row|cell|columnheader|rowheader"` if testing shows a screen reader losing the table.
- QR (if shown) is an inline SVG with `role="img"` and an `aria-label`. The logo `<img>` has `alt=""` because the name sits beside it as text, and `width`/`height` attributes so nothing shifts.
- Focus: 3 px solid `ink` outline, 2 px offset; on the band and sticky bar use `bandText`. Contrast of every pair as in section 1. No motion.

### Layout
| | 375 px | 640 px and up | 960 px and up |
|---|---|---|---|
| Container | Full width, 16 px padding | 32 px padding | Content max 1040 px, centred |
| Band | Logo plate and name, eyebrow, h1 28 / 600 (1.15), location 16, as-at 14; padding 20 / 16 / 56; no Download in the band | h1 40; **Download PDF** top right (white pill, ink label, 48 px high) | same |
| Summary | 2 × 2, overlaps the band by 36 px | overlap 40 px | 4 across, overlap 44 px, max 976 px |
| Units | Card rows: unit number (16 / 600) left, price (16 / 600) right; second line "Block A · 180 m² · ● Available" (14, `mutedOnTint`) | Table: Unit · Block · Size · Status · Price | same |
| Plans | One column | Two columns | Three columns |
| Contact | Stacked | Two columns | same |
| Download | **Sticky bottom bar**, `band` fill, full-width white pill, safe-area padding | In the band; bar hidden | same |

**QR on the page:** the mock shows it for parity with the PDF; drop it in the template, because a QR for the page you are already on adds nothing.

### Type and touch
Body 16 px (1.5); unit and price 16 / 600; secondary 14; labels 11 / 600 upper-case, 0.08 em; no other text under 13 px. Download pill, jump chips, and the tel, mailto and website lines are all at least 44 px high.
`@media print`: hide the sticky bar and button, `print-color-adjust: exact` on the band.
`content-visibility: auto; contain-intrinsic-size: auto 600px` on each type section keeps a 300-unit page quick. Target about 70 KB uncompressed HTML for 300 units; nothing else loads but the logo.

### States of the public page
None names a buyer, a reason a unit is missing or any internal state.
| State | Status | Page |
|---|---|---|
| Normal | 200 | As above |
| No current price list | 200 | Band without the summary strip or Download; a centred panel on `tint1`: "Prices for this project aren't available right now."; the contact block under it when the brand has contact details |
| All taken (nothing sellable) | 200 | Band without summary; panel: "All units in Victoria Gardens Phase 2 are taken. Contact the developer about the next phase."; contact block. No Download, no plans |
| Turned off, project or company archived, `sales` unavailable, unknown or malformed token | 404 | **Neutral, unbranded**, identical for every cause (0044): white page, 24 px link-off icon (inline SVG, `aria-hidden`), "This price sheet is no longer shared. Contact the developer for current prices." at 18 px ink, 16 px padding, vertically centred, `noindex`. No company name |
| Rate limited | 429 + `Retry-After: 60` | Same neutral layout: "Too many requests. Try again in a minute." |
| PDF fails | 500-class | Neutral page "We couldn't make the PDF. Try again." with a **Try again** link back to the sheet |

The Download PDF button is a plain link to `/p/<token>/pdf` with the `download` attribute; the response streams, so no JavaScript spinner is needed.

### Missing and extreme data
- **No logo:** wordmark, as in the PDF. A logo that no longer resolves is dropped by the server before rendering (no broken image).
- **No contact and no QR:** no contact panel; the validity note's "ask us" then has no route, which the staff preview's nudge ("Add your logo, colours and contact details in Branding.") already addresses. Do not invent a contact.
- **Very long project name:** `overflow-wrap: anywhere`, no clamping on the web.
- **One plan:** one card at single-column width, not stretched. **No plans:** leave out the plans section, charges and the plan note.
- **Missing size on a unit:** leave the size out of the line (do not print "0 m²"). A missing price never occurs: unpriced units are never sellable.

---

## 4. Staff preview
The staff sheet embeds the **same HTML** in the sandboxed iframe (plan section 5). Its surroundings (subtitle, left-out line, Share, Download PDF, share-link section) are the app's own design (`pattern`, SCREENS row 151), in app tokens. The left-out line and the Branding nudge never appear inside the sheet.

## 5. Acceptance for the backend
1. PDF page 1 at 100% zoom shows the band, the summary strip overlapping it, and the first type with at least three rows; no heading alone at a page foot.
2. Brand checks: `#2E9E6B` (white 3.5:1, ink 5.2:1) gives ink band text; `#777777` (neither passes) gives a deepened band and the Branding note; `#FFD400` gives ink text and a deepened accent.
3. A 300-unit fixture: compact mode, repeated headers, jump line, correct footer on every page.
4. No logo, no tagline, no contact, no accent: renders with the default palette and no empty gaps.
5. A search of PDF text and HTML finds none of "blocked", "caveat", "reserved", buyer or staff names, ids.
6. Public page: axe clean, no horizontal scroll at 375 px, no JavaScript, headers per 0044, the 404 page identical for every failure.

## 6. Open points
- **Accent text:** the spec allows accent in "small headings" at 3:1, which fails AA for small text. This design uses accent only for rules, dots and bars. If accent headings are wanted, add `accentText` (4.5:1) to `contrast.ts`.
- **200 for "no prices" and "all taken":** recommended so the link keeps working when prices return; 404 only for dead links.
- **Open Graph tags:** recommended, owner to confirm.
- **Departures from the spec to log in `CHANGES.md`:** no Type column (the type header carries it); compact two-up mode over 12 units; no QR on the web page; a fixed default accent.

---

## 7. Revision: the sample price list (combined sheet, project card, contact pill)

The owner's sample is one sheet for several projects: a compact card per project, a dark pill with the project's name, a four-column table (type, price with finish, count left, plan), "Sold out" in red, a dark header row on a warm tint, rounded corners, a footer pill with the handles. We keep its spirit and our quality bar. **Nothing on either sheet or the public page carries a Vento Real Estate mark** (7.7).

### 7.1 Two sheets, one visual language
| | Single-project sheet | Combined sheet |
|---|---|---|
| Page | A4 **portrait**, as sections 2 and 3 | A4 **landscape** (841.89 × 595.28 pt), margins 42.5 pt, so two cards sit side by side at about 371 pt each |
| Band | Project name large, as before | Shorter band (about 80 pt): logo plate left, title **"Available units · December 2026"** (month of "as at", Lagos), "Prices as at 8 Dec 2026, 14:05 (Lagos)" |
| Body | Summary strip, **at a glance card**, unit numbers by type, plan cards, contact panel, pill | **One card per project** (two across, row-major), contact pill |
| Public page | Yes (`/p/<token>`), also gets the at a glance card | **No public page in v1**: PDF and phone share only. Links stay one per project (0044, spec). A combined link is an owner decision for later |
| Staff entry | Units page → **Price sheet** → "This project" | **Price sheet** → "All projects" or "Choose projects"; one company at a time (it carries one brand); projects with no current price list are left out and the staff panel says so ("Left out: Parkview, no current price list") |

A combined sheet needs at least two projects; with one it is the single-project sheet. Cards flow in pairs (`wrap={false}`); a card taller than a page splits by rows with a "Victoria Gardens Phase 2, continued" pill and a repeated header row. Odd project count: the last card sits left, the right slot empty. Projects ordered by name. Footer and page numbers as section 2.

### 7.2 The project card (shared by both sheets)
- **Pill** straddling the card's top edge: `band` fill, `bandText`, 9.5 / 600, radius full, padding 4 × 14; "Victoria Gardens Phase 2" left and "18 available" right in 8.5 / 400, in the same pill when it fits, else the name alone. Long names: two lines, radius 12.
- **Body:** `tint1` fill ("the warm tint" of the sample, but in the developer's brand), `tint3` 0.75 pt border, radius 10, padding 0, overflow clipped.
- **Header row:** `band` fill, `bandText`, 7.5 / 600 upper-case, letterSpacing 0.6, height 22: **Home type** · **Price** · **Units left**.
- **Rows:** 9 pt, vertical padding 6, 0.5 pt `tint3` between rows, no verticals.
  - **Home type:** name (9 / 600, up to 2 lines; names such as "4-bedroom terrace with BQ (corner piece)" wrap) over "4 bedrooms · 240 m²" (8, `mutedOnTint`).
  - **Price:** "₦95,000,000 – ₦98,000,000" (9 / 600, right-aligned, single price when equal) with the **finish state** on the line under it in 8 / 400 `mutedOnTint`: "Semi finished", "Finished", "Carcass". Nothing is printed when the type has none.
  - **Units left:** the **count** (9 / 600, centred); "Sold out" in the status rose (`#BE123C`, 5.9:1 on `tint1`, always the word, never colour alone) in 9 / 600. A sold-out type shows its price in `mutedOnTint`.
  - **Unit numbers do not appear on the card.** The single-project sheet lists them below ("Unit numbers", section 2); the combined sheet never does.
- **Plans, condensed, as one merged column** on the card's right (about 30% of the width, `tint2` fill, full height): "PAYMENT PLANS" label, then up to three lines, one per plan offered on the project, in the order Outright, then ascending months: "Outright · 5% off", "12 months · +6%", "24 months · +12%". More than three: the first two and "+2 more plans" (the single-project sheet's plan cards list them all). Why merged: plans belong to the project, not to a type, so the sample's per-row plan cell would repeat the same words on every row. If plans ever attach to types, the same column becomes a per-row cell.
- **Under the table**, 8 pt `muted`: charges in one line ("Legal fee 5% · with the deposit"). One note at the foot of the sheet: "Plan prices apply the plan's change to the list price. Your letter of offer confirms your price."
- A project whose types are all sold out still gets its card, all rows "Sold out"; that is the honest answer and reads as demand. Types with no units at all, archived types, and types whose only remaining units are blocked or unpriced: the last two print "Sold out" too (the sheet never hints at a blocked parcel).

### 7.3 Unit types need a finish state (data)
Unit types today have name, bedrooms, size and nothing for finish (`unit_types` in `apps/api/src/db/schema/sales.ts`). Needed, optional:
- `unit_types.finish_state` nullable enum **`carcass` | `semi_finished` | `finished`**, labels "Carcass", "Semi finished", "Finished". Set in the unit type's sheet in Units with a plain select ("Finish", default "Not stated"). Added with a default of null: safe while running. Shared zod enum, in the model as `finishState: null | …`. Owner to confirm the wording; "Carcass" is the usual Nigerian term for a shell.
- It is a property of the type, not of the price, so it also shows on the unit sheet and the new-subscription review ("Semi finished").

### 7.4 Contact pill and social fields (branding)
- **Pill:** the last element of every sheet. `band` fill, `bandText`, full width, height 28, radius full, 8.5 pt, centred, one line, `label value` pairs separated by "·": **WhatsApp** +234 801 234 5678 · **Instagram** @ventohomes · **Facebook** ventohomes · ventohomes.example. Labels 600, values 400. Empty fields are left out; when it will not fit on one line it wraps to two centred lines (radius 14). No fields: no pill. Handles print as text (the embedded font has no brand icons); on the public page they are links, 44 px high.
- **Branding gains fields** (all optional, in Settings → Branding under "Contact details", one group "Social and WhatsApp"): `whatsapp` (phone, E.164; links to `wa.me`), `instagram`, `facebook`, `x_handle`, `tiktok`. Handles are stored without "@", `^[A-Za-z0-9._]{1,30}$`; Facebook accepts the page name. Show at most three socials in the pill in that order: WhatsApp first, then the website, then socials. Audit and per-company override as for the other fields. The single-project contact panel lists all of them.
- Branding's live preview gains the pill.

### 7.5 Colour on the card
`band` = pill and header row; `tint1` = body; `tint2` = plan column and chips; `tint3` = borders; accent = a 3 pt stripe under the band and dots, as before. The contrast rule is unchanged (section 1): header text is `bandText`, body text is `ink` or `mutedOnTint`, "Sold out" is the fixed status rose. A very light primary gets a 1 pt `rule` outline on the pill and header row.

### 7.6 Background or cover photo: recommendation, not scope
**Do not add it in v1.** Reasons: the spec keeps photos out of v1; text over a photo breaks the 4.5:1 rule unless an overlay hides most of the photo; files are heavy for 3G and for WhatsApp; the developer needs image rights and a consistent photo per company; and the band already gives the premium feel with one confident colour. If the owner wants it later: one optional `cover_file_id` per branding (purpose `brand_cover`, JPEG, 1,600 px wide, up to 1 MB), used **only inside the band** with the `band` colour laid over it at 85% or more, never behind tables or cards, so all contrast maths stay valid; the sample's blurred full-page photo is the pattern to avoid.

### 7.7 No Vento Real Estate mark
Nothing on the PDFs or the public page names or shows Vento Real Estate: no logo, no "Powered by", no footer credit, in the 404 and 429 pages too. The only brand is the developer's. PDF metadata `creator` and `producer` are the company name, not the renderer's default. The page `<title>` and footers use the developer's name (in the specimen, "Vento Homes", a fictional developer). Add a test that the rendered output contains no "Vento Real Estate". The staff app chrome around the preview is Vento's own and is outside the sheet.

### 7.8 Backend changes this revision needs
1. `unit_types.finish_state` (7.3) and its edit control.
2. Branding: `whatsapp`, `instagram`, `facebook`, `x_handle`, `tiktok` (7.4).
3. Model: `PriceSheetModel` with `scope: 'project' | 'combined'`; per type `availableCount`, `soldOut`, `finishState`; per project the condensed plan list; unit numbers only in the single-project scope; combined input `{ projectIds }` within one company; the staff left-out list names projects skipped.
4. Combined PDF in landscape; no public combined route in v1.

---

## 8. Revision 2: what buyers see is simple (overrides sections 2, 3 and 7 wherever they differ)

Owner, 8 Dec 2026: "why unit number, why size, why block, why does it look like there are tabs". Detail stays inside the platform (Units page, unit sheet, staff preview panel). The sheet and the public page are **one calm, static document**. The mock is the reference for all three outputs.

### 8.1 What is removed from every buyer-facing output (public page, single-project PDF, combined PDF)
Unit numbers and the "Unit numbers" list, sizes, blocks, bedrooms line, the status column and "Available" dots, the summary strip, the title-stage fact, the jump navigation, every chip and pill, the plan cards, the charges lines, the QR code, the type headers with counts, and the sticky bar. Nothing is clickable except the Download PDF button, the phone, WhatsApp and website links. No tab-like shapes: **no pills, no segmented controls, no chips anywhere**; the project name is plain heading text.

### 8.2 What stays, in this order
1. **Band**: logo on a white plate (or the name as a wordmark), organization name, tagline; then the title. Single project: project name (h1), location on one line, "Prices as at 8 Dec 2026" (date only; the time stays in the staff panel and the validity note). Combined: title "Available units · December 2026" and the as-at line.
2. **Per project**: name (h2 on the combined sheet; on a single-project sheet the band's h1 plays that part and the section heading reads "Available homes"), one location line in muted text, then **one table card**.
3. **Table card** (`tint1` body, `tint3` border, radius 14, no shadow). Per row only: **Home type**, **Price** (a range when it differs) with the **finish state** on the line under it (omitted when not set), **Units left** (the count, or "Sold out" in the status rose `#BE123C`), and **Payment plan** as a plain text line of the plan names the project offers: "Outright · 12 months · 24 months" (names only, no percentages; more than three: first two then "+2 more"). The header row is **light**: 11 px upper-case muted text on the card tint with a hairline, no dark fill, so it cannot read as a tab strip. Rows are separated by one hairline; type name 16 / 600, price 16 / 600, everything else 14 / 400 muted.
4. **Download PDF** (public page only): one full-width button on phones, content-width from 640 px, below the last card.
5. **Validity note**, 13 px muted, the spec's wording shortened to "Prices and availability as at 8 Dec 2026, 14:05 (Lagos). They can change without notice; a unit is yours only once your letter of offer is issued. Prices in naira."
6. **Contact footer**: one rounded bar (radius 14, `band` fill, `bandText`) with WhatsApp, Instagram, Facebook, website as in 7.4: stacked on a phone, one row from 640 px. Left out when branding has none. Company name and RC beneath it on the page; on the PDF the footer line with page numbers.

### 8.3 Layout and spacing
- **Public page**: single column, content width 760 px (880 px from 640 px), 20 px side padding (32 px from 640 px). Space between projects 48 px; heading to card 16 px; row padding 16 × 18.
- **Phone row** (375 px): line 1 home type; line 2 price (left) and "8 left" (right); finish under the price; line 3 payment plan. **From 640 px**: four columns, Home type · Price (right-aligned) · Units left (centred) · Payment plan.
- **PDFs**: both A4 **portrait** (the combined sheet is no longer landscape; projects are stacked full width, which gives the four columns room). Margins 42.5 pt, band 28 pt title for the combined sheet, project name 15 pt, row text 9.5 pt, padding 9 × 12; the contact bar sits at the foot of the last page (50 pt above the page bottom), the footer rule and page numbers below it as before. A project card never splits mid-row; a card taller than the page splits between rows with the header row repeated and "continued" in the muted location line. A single-project sheet is usually one page with generous white space; that is intended.
- Fonts, tints, contrast rule, default brand and the no-Vento-Real-Estate-mark rule are unchanged (sections 1 and 7.7). The single-project and combined sheets differ only in the band title and the number of projects.

### 8.4 States (unchanged in meaning, simpler in form)
- **No current price list / all taken / turned off / too many requests:** as section 3, with the band and one message; no card.
- **Types:** only types with at least one unit appear; "Sold out" rows stay (price muted).
- **Missing logo or contact:** wordmark; no contact bar.
- **Long names:** type and project names wrap, no clamping on the page; the PDF clamps a project name at two lines.

### 8.5 Data impact of this revision
Smaller than before: the public and PDF models no longer carry unit numbers, sizes, blocks, charges, title stage, plan percentages or QR links. The unit numbers list, size, block and title stage stay available to the **staff preview panel** if the app wants them there (outside the sheet). The `finish_state` and branding social fields in 7.3 and 7.4 still apply. `og:description` becomes "18 units available" (no price).
