# Sales & CRM

- **Status:** approved by the owner, 7 Dec 2026: all sixteen open questions answered as recommended. On 8 Dec 2026 the owner added company branding and the availability and price sheet (slice 3) and the buyer application form with per-company form options (new slice 4; later slices renumbered 5–9); the owner accepted questions 17–18 as recommended the same day. Next: the architect's plan for slice 3
- **Module:** Sales & CRM (`sales`)
- **Journeys:** J-SAL-01 (changed: unit types, blocks are project areas, one price list per date, no phase floor), J-SAL-03 (changed: reserve, then an offer that holds the unit until the deposit and KYC are in; five steps; no e-signature), J-SAL-07 (allocation only, R1), J-SAL-10 (new, 8 Dec 2026: share availability and prices, slice 3), J-SAL-11 (new, 8 Dec 2026: buyer application form, slice 4), J-ONB-14 (new: brand your documents, slice 3), J-SAL-04 and J-SAL-06 (the Sales side; the money is payments'), J-ONB-03 (the sales register import), J-SAL-02 and J-SAL-08 (R2 slices). J-SAL-05 (reschedule) belongs to payments. See [Journeys](#journeys).
- **Screens:** see [Screens this spec touches](#screens-this-spec-touches)
- **Decisions:** builds on 0004 (money), 0006 and 0024 (one approvals engine), 0026 (`whenNoRule`), 0011 (audit), 0012 (UUID v7, same-organization keys), 0014 (company is a view filter), 0016 (availability in the contract), 0018 ("company" on screen), 0022 (always "Vento Real Estate"), 0025 (private files: KYC documents and signed contracts are new purposes), 0027 (the sales block is a rule: Sales calls `assertParcelsNotBlocked` on every sell path and keeps no copy), 0030 (project limits), 0033 (imports parsed in the browser), 0036 (one contacts table with roles: Sales adds `buyer`, later `lead` and `realtor`), 0037 (documents rendered on the server from a snapshot). **New records needed (architect):** (1) *Encrypted personal IDs*: how NIN and passport numbers are encrypted at rest, masked, and never logged (0036 deferred it); (2) *The Sales–payments seam*: the read model and the in-transaction callbacks in [Hand-off to payments](#hand-off-to-payments).
- **Release plan:** [§2](../release-plan.md#2-release-1-mvp-sell-collect-and-build) Release 1: units (bulk create), price lists with approval, availability grid, contacts and buyers, subscriptions in NGN or foreign currency, delinquency list and reminders, cancel or default (with approval), allocation letter, the sales register import. R2: leads, realtors and commissions. Later specs: unit transfer, estate layout, construction-linked plans, handover (R4).
- **Feature flags:** `sales` (slices 1–3 and 5–7), with `platform.import` for slice 5; `sales.applications` (slice 4, new: question 17); `sales.leads` (slice 8) and `sales.commissions` (slice 9), each starting at `internal`. Company branding is platform (no flag).

## Problem
Grace sells Victoria Gardens from an Excel sheet of units that three agents edit, and a WhatsApp group where they shout "A-14 is gone!". Twice this year two agents promised the same unit. Prices live in a PDF that nobody is sure is current, discounts are agreed on the phone, and the MD finds out at month end. A diaspora buyer in Manchester asks for a price in pounds and gets three different answers. Letters of offer are typed in Word, so the deposit date and the unit number are sometimes wrong, and nobody tracks whether the deposit ever came. When Ngozi records a caveat on the land, nothing stops an agent from selling the next plot. Vento Real Estate needs one inventory per project that shows, live, what can be sold and at what approved price; a way to hold a unit for a buyer and turn it into a sale with a correct letter of offer in minutes; KYC collected before the sale goes live; and a clean hand-off to finance, which tracks every naira and pound the buyer pays.

## Persona and job
| Who | Job | How often |
|---|---|---|
| **Sales manager** (Grace Umeh, `sales`) | Set up units and prices, reserve units, create subscriptions, send letters, chase offers and overdue buyers, issue allocation letters | Daily, desktop and phone |
| **Sales agent** (another `sales` member) | Check what's available, reserve a unit for a buyer, start a subscription | Several times a day, mostly on a phone at site inspections |
| **Finance manager** (Aisha Bello) | Approve price lists and cancellations; later, record the money (payments) | Weekly |
| **MD** (Olumide Bankole, owner) | Approve large discounts and cancellations; see units sold and value booked | Daily glance |
| **Land & legal** (Ngozi Adeyemi) | Verify buyers' KYC; keep each project's letter terms | Weekly |
| **Project manager, Facility, Viewer** | See the units on a project | Occasionally, read-only |

## Success looks like
- **60 units in under 3 minutes** (J-SAL-01): three bulk-create rows, preview, **Create 60 units**.
- **Reserve a unit in 2 clicks** from the grid on a phone: tile (1) → pick the buyer → **Reserve** (2).
- **A subscription in 6 clicks after the buyer exists**, under 3 minutes, with the letter of offer emailed in the same step (J-SAL-03).
- **No unit is ever sold twice:** two agents subscribing the same unit at the same moment get one subscription and one clear refusal (API test with concurrent requests).
- **No sale on blocked land:** every path that starts a sale (reserve, subscribe, discount approval's execute, a reservation turning into a subscription) refuses a unit whose parcel is blocked, tested at the API.
- **No discount above the limit and no price change without a second person**, tested at the API.
- **Every price a buyer is quoted comes from an approved price list**, and a later price list never changes a signed price.
- **Home stays light:** this brick adds nothing to Home's entry chunk beyond lazy-load references (195.3 of 199.8 KB today). Tiles, queue items, panels and every new page are separate chunks; the CI bundle check stays green.
- Usable at **375 px** (grid tiles, sheets full screen, 44 px targets, sticky primary action); **WCAG 2.2 AA** in light and dark; the grid of 200 units renders under 1 second on a repeat visit over slow 3G.

## Slices
Each slice ships behind its flag (still `internal`) and is useful on its own. Slices 1–7 are Release 1; 8–9 are R2 (release plan §9, owner's decision 5), so they come last even though the module lists leads early.

| Slice | Contents | Why this order | Builds (SCREENS rows) |
|---|---|---|---|
| **1 · Units and price lists** | Unit types; units (bulk create, edit, release or hold back, archive); **Units** tab on the project; Sales → **Units** (grid and list); unit sheet and unit detail; price lists (draft, send for approval, scheduled, current), **Schedule next phase**; the land block shown on units (read-only); Sales settings page (first setting: discount limit, used in slice 3); Land & legal tile gains units and value; setup checklist item; ⌘K. J-SAL-01. | Everything sold is a unit with an approved price. Useful alone: the inventory and price book the MD asks for. | Unit availability grid · Units list, unit detail · Add / bulk-create units, edit unit · Price lists · Units tab on project · Sales settings |
| **2 · Buyers and KYC** | `buyer` role and profile; **Contacts** directory (every role the viewer may see) and contact profile; Buyers list; add or edit a buyer with the duplicate check; KYC capture (ID encrypted and masked, ID scan, address, occupation, source of funds, PEP) and manual **Verify KYC** / **Flag**. | A sale needs a buyer with KYC (MLPPA 2022). Contacts already exist (0036). Useful alone: one clean buyer list. | Contacts directory and profile · Buyers list · Add buyer sheet · Buyer KYC (manual part) |
| **3 · Reserve and subscribe** | Reservations (hold, extend, release, expire); **New subscription** (unit, buyer, price and currency, plan, review); discount above the limit through approval; offer validity, lapse and **Extend offer**; letter of offer PDF (with the schedule) by email and **Share**; per-project letter terms; Subscriptions list and detail; activation from payments' seam; encumbrance email to sellers; Sales home tiles and queue; MD tile; **company branding** (Settings → Branding: logo, colours with automatic contrast, contact details, tagline; a company may override; owner, 8 Dec 2026), used by the letter of offer and the sheet; the **availability and price sheet** per project, a designed branded PDF with **Share** and **Download PDF**, and a live, revocable share link (owner, 8 Dec 2026). J-SAL-03, J-SAL-10, J-ONB-14. **Needs payments' plan templates and schedules (their first slice) and manual receipts (their second) in the same release.** | The core of the job. Comes after units and buyers because it needs both. Branding comes here because the sheet and the letter are the first branded outputs. | Reserve sheet · New subscription flow · Subscription detail · Subscriptions list · Extend offer sheet · Letter of offer PDF and email · Letter terms sheet · Sales home · Branding settings · Company branding override · Price sheet sheet · Price sheet PDF · Public price sheet page |
| **4 · Buyer application form** (`sales.applications`, owner, 8 Dec 2026) | **Send application form** to a prospect (single-use, expiring link by Share or Copy, or a printable branded PDF to fill in by hand); the prospect's branded form (their details, the KYC the rules require, ID upload, optional interest, the company's optional questions, declaration); **Applications** to review with the duplicate check; **Accept** (creates or updates the buyer, KYC `pending`) or **Decline** with a reason; **per-company form options** (optional questions, intro, declaration). Never reserves a unit or touches prices. **Needs a security review before it leaves `internal`** (public form with uploads and ID numbers). J-SAL-11. | Takes KYC typing off the agent and gets diaspora buyers' details before the sale. Needs buyers and KYC (2) and branding (3). | Send application form sheet · Public application form · Blank application form PDF · Applications list · Application review · Application form settings |
| **5 · Import existing sales** (`platform.import`) | One **sales register** import per project: one row per unit, buyer columns filled for sold units; creates units, buyers and `active` subscriptions; paid to date handed to payments. Undo for 7 days. J-ONB-03 (sales part). | Make-or-break for go-live (release plan §2): nobody re-keys 300 buyers. Needs slices 1–3's records. | Excel import: sales register kind |
| **6 · Allocation and signed contract** | **Ready for allocation** at the threshold; **Issue allocation letter** (PDF, email, Share); unit `allocated`; **Upload signed contract** of sale (versions). J-SAL-07 (allocation only). | Needs money in (payments' receipts) to know the % paid. | Allocation letter · Upload signed contract sheet · allocation email |
| **7 · Overdue buyers and ending a sale** | **Overdue buyers** list over payments' ageing, **Send reminder** (email, Share), **Log call** with promise-to-pay; **Cancel subscription** and **Mark as defaulted** with approval (refund from payments). J-SAL-04 and J-SAL-06 (Sales side). | Needs payments' ageing and refund quote. Monthly work in off-plan sales. | Delinquency list · Cancel / default a subscription · Log call sheet |
| **8 · Leads** (`sales.leads`, R2) | Lead role and profile; pipeline board and list; add lead with duplicate check; lead detail and timeline; site inspection date; **Start subscription** from a lead; **Mark lost**; follow-ups on Home. J-SAL-02. | R2. Builds on buyers (a lead is a contact) and the subscription flow. | Leads pipeline and list · Lead detail and add lead |
| **9 · Realtors and commissions** (`sales.commissions`, R2) | Realtor role and profile; realtor on a subscription with a rate; commission earned per cleared receipt (from payments); **Approve for payment**; paid by finance with WHT; realtor duplicates for a person to decide. Feeds the realtor portal brick (J-RLT-01). J-SAL-08. | R2. Needs receipts and the Finance payment run. | Commissions list and detail · Realtors list and detail |
| Later (not planned here) | Unit transfer (`sales.transfer`), estate layout (`sales.site_plan`), construction-linked plans (`sales.construction_linked_plans`, with J-PRJ-04), handover (R4), deed of assignment, e-signature (R3), e-KYC (R2), two-way WhatsApp, SMS | Release plan | – |

## How it works
**Unit type** (slice 1). A project's kinds of unit: name ("3-bed terrace"), kind (`plot`, `house`, `flat`, `shop`, `other`), bedrooms (optional), size in m². Unique name per project, up to 30. Price lists price types, so most projects need only three or four prices. Added inline while bulk-creating.

**Unit** (slice 1, open questions 2–3). Belongs to one project, so to its company. Number ("A-14", up to 12 letters, digits, `-` or `/`, unique per project ignoring case), block (one of the project's **areas**, optional; "Block A" is created as an area if new), type, size (from the type, editable), notes ("Corner piece"). **List price** = its own price on the current price list if it has one, else its type's; never typed on the unit. Status, stored and moved only by the events below:
- `not_released` ("Not released", slate): held back by the developer. **Release** / **Hold back** with Undo; a unit with a reservation or a sale can't be held back.
- `available` (violet outline): can be reserved or sold if it has a list price and its land isn't blocked. New units start here.
- `reserved` (amber): a reservation or an `offered` subscription holds it.
- `subscribed`, shown **"Sold"** (blue; emerald when fully paid, rose when overdue, from payments): an `active` or `completed` subscription.
- `allocated` ("Allocated", same money colours): the allocation letter is issued.
- `handed_over`: set by handover (R4), not here.
- **Blocked** is never stored (0027): an available unit on a blocked parcel shows a lock and "Blocked · caveat on Plot 22" (slate tile, rose line). Sold units on blocked land keep their colour; their subscriptions keep collecting.
- Archive (`archivedAt`) only while `available` or `not_released` with no reservation or subscription ever; restore with Undo. Never deleted.
- When a project has units, its *planned units* stop showing; the project header reads "Units 60 · 38 sold".

**Which units a block covers** (land spec question 3, open question 4). Every unit of every project linked to a blocked parcel. Selling needs the project to have at least one linked parcel (when Land & title is available to the organization). To stop the block being dodged, Projects refuses unlinking a blocked parcel from a project that has units: "Plot 22 has an active caveat. Clear it before unlinking it from a project with units."

**Price list** (slice 1, open question 7). Per project: name ("Phase 2 prices"), **effective from** (today or later, Lagos), a price per unit type, optional per-unit prices (premium plots), optional **charges** (open question 9: name, fixed ₦ or % of the price, due with the deposit or with the last instalment), and a note ("Roof slab complete; comparables up 9%"). All in NGN, `numeric(14,2)`.
- Status `draft → waiting_approval → approved`, or back to `draft` with the approver's comment. One draft per project. **Send for approval** goes through the engine (*Change a price list*). Approved lists never change.
- **Current** = the approved list with the latest effective date on or before today; later approved lists are **scheduled**; earlier ones **superseded**. Worked out from dates, never stored. Two approved lists can't share a date. A list approved after its date becomes current at approval.
- **Schedule next phase** copies the current list with **Raise by** (%) and **Round to** (₦100,000 or ₦1,000,000).
- A type left without a price warns in the draft: "4-bed terrace has no price. Its units can't be sold under this list."
- **A signed price never changes.** Subscriptions keep the price they were created with.

**Buyer** (slice 2, open questions 10–12, 14). A contact with the `buyer` role and a `buyer_profiles` row. Individual or company. Phone in E.164 with country code, email, **country of residence** (required). **Segment** is worked out from it, never typed: Nigeria `local`, United Kingdom `diaspora_uk`, United States `diaspora_us`, Canada `diaspora_ca`, United Arab Emirates `diaspora_uae`, anywhere else `other` ("Diaspora · other"). The buyer's local time shows beside their phone when they're abroad.
- **Duplicate check** as you type, on the normalised phone and the lowercased email, across every contact: "This phone number belongs to Chidi Eze (buyer since 12 Oct)." → **Use Chidi Eze** or **Create anyway** (asks why; audited). A vendor who buys becomes one contact with two roles. No merge tool in v1.
- **Archive** the buyer role only with no open reservation or subscription; KYC records stay for the legal retention period.

**KYC** (slice 2, open question 12). One KYC record per buyer, reused across their subscriptions:
- Individual: ID type (`nin`, `passport`, `drivers_licence`), ID number (encrypted at rest, shown masked "•••••3921", never in logs, audit or exports), ID expiry (passport and licence), a scan of the ID, residential address, occupation, **source of funds** (`employment`, `business`, `savings_investments`, `gift_inheritance`, `sale_of_property`, `other`) when the contract price reaches the threshold rule, and **PEP** ("Is the buyer, or a close relative or associate, in public office?").
- Company: RC number (on the contact), CAC certificate, and one director's ID as above.
- Status `not_collected` (imports only) → `pending` (details saved) → `verified` or `flagged` (with a note). **Verify KYC** needs Compliance edit and is refused to the subscription's sales agent ("You sold this unit, so someone else verifies the buyer."), unless nobody else in the company can (audited "No one else could verify"). A flagged buyer's sales can't go live until someone verifies them with a note.
- An expired ID puts KYC back to `pending` at the buyer's next subscription: "Chidi's passport expired on 3 Mar 2026. Add the new one."
- The threshold is the statutory rule `aml.source_of_funds_threshold` (rule zero; value for compliance to confirm, open question 12). Until it's confirmed, source of funds is asked on every sale.

**Reservation** (slice 3, open question 5). A hold on one available unit for one contact: buyer (picked or quick-added with name and phone), until (now + the organization's **hold**, default 72 hours), note. One per unit. Ends by becoming a subscription for the same buyer, **Release** (Sales edit, Undo), or expiry (a job every 15 minutes, and checked whenever the unit is read). **Extend** once, by up to one hold, with a reason. Another buyer can't be sold a reserved unit: "A-14 is reserved for Ifeoma Nnaji until 5 Dec, 14:00. Release it first." *Owner, 9 Dec 2026:* one agent may have at most the organization's **hold limit** of active holds at once (Settings → Sales, default 10; approval holds count): "You already have 10 units on hold, the most allowed. Release one or turn one into a sale first." A hold's maker releases it; anyone else's hold, or one waiting on a discount approval, is released by a sales manager (Sales edit and Sales approve), which also cancels the waiting request.

**Subscription** (slice 3, open question 6). A buyer's commitment to buy one unit, numbered `SUB-0001` per organization, in the project's company. Status:
- `offered`: created; the letter of offer is issued; the unit is `reserved`; **offer valid until** = today + the organization's offer period (default 7 days). The deposit is due by then.
- `active`: in the same transaction as whichever comes last of **deposit paid** (from payments) and **KYC verified**. Unit `subscribed`.
- `completed`: fully paid (from payments). Unit stays `subscribed` or `allocated`.
- `lapsed`: the offer ended with **nothing received**. Unit back to `available`; the letter reads "Lapsed".
- `cancelled` / `defaulted`: slice 7.
- An offer that ends with **part of the deposit received** doesn't lapse: Home shows "Offer ended · ₦10,000,000 of ₦25,500,000 deposit received" with **Extend offer** or **Cancel subscription**.
- An offer whose deposit is paid but whose KYC isn't verified doesn't lapse: "Deposit received · waiting for KYC".
- **Extend offer** (Sales edit): by up to one offer period, with a reason; the letter is re-issued as version 2 with the new date. In the same transaction payments moves the deposit's due date (and charges due with it) to the new date (`schedules.onOfferExtended`, payments question 13). An extension to or past the first instalment's date is refused: "The first instalment is due on 14 Jan 2027. Extend the offer to an earlier date."
- A receipt reversed after activation never moves a subscription back; Home shows "Deposit no longer covered on SUB-0142" for the sales manager and finance.

**Price and currency** (slice 3, open questions 8 and 10). The flow shows the unit's **list price** from the current list. **Discount** in % or ₦, with a reason (*Outright payment*, *Early bird*, *Repeat buyer*, *Staff*, *Other*), stored in ₦. Up to the organization's **discount limit** (default 5%) it applies at once; above it, **Send for approval** (*Give a discount above the limit*): the unit is reserved for the buyer while the request waits ("Discount waiting for approval by Olumide Bankole"), and on the last approval the subscription is created as below (re-checked: same price list, unit still held for this buyer, land not blocked; otherwise the request expires with the reason). A rejection releases the hold, except that *(owner, 9 Dec 2026)* when the discount was asked on the buyer's own earlier hold and that hold still has time left, the hold comes back with its original end. **FX rate check** *(owner, 9 Dec 2026)*: a foreign-currency sale whose rate is more than the organization's **FX tolerance** (Settings → Sales, default 5%) off the last rate it used for that currency goes through the same approval; with no earlier rate there is no check. A discount never takes the price above list; the only addition is the plan's price change below.
- **Plan price change** (payments question 4, accepted 8 Dec 2026): the chosen payment plan's % (−20 to +30, set by Owner or Admin on the plan) applies to the price after discount, rounded half away from zero to the naira (+₦500.50 → +₦501, −₦500.50 → −₦501, as Postgres `round(numeric, 0)` does), on its own line: "24-month plan · +12% · ₦9,520,000.00" or "Outright · 5% off · −₦4,250,000.00". **Contract price = list price − discount ± plan price change.** It's part of the plan, so it never needs the discount approval and doesn't count against the discount limit. The subscription stores the % and the amount.
- **Buyer pays in** NGN, USD, GBP or EUR, defaulted from the country (UK → GBP, Eurozone → EUR, US, Canada, UAE and other abroad → USD, Nigeria → NGN). For a foreign currency, the **FX rate** is today's CBN rate from Finance's rates (or typed with its source and date while Finance has none); changing it asks for a reason and tags it "Edited". Price in the currency = NGN price ÷ rate, rounded to the cent, then **fixed**: the schedule stays in that currency, with the NGN equivalent beside it.
- **Charges** are copied from the price list, never discounted.

**Payment plan** (slice 3). The buyer's plan is one of payments' **plan templates** offered on the project ([payments spec](payments-and-collections.md): organization-wide, deposit at least %, months up to, price change %, one default); the flow offers a deposit at or above the plan's (as % or amount), months up to the plan's, and a first instalment date (default one month after the deposit date). The plan's price change shows on the price step's total as soon as a plan is picked (the price step reads the default plan until the plan step changes it). The schedule preview and the rows themselves come from payments ([Hand-off](#hand-off-to-payments)). Construction-linked plans are R2.

**Letters** (slices 3 and 6, open question 13). Drawn on the server from a snapshot at issue (0037), on the company's letterhead (its **branding**: logo, colour, contact details, below), with the project's **letter terms** (plain text per project, kept by members with Documents edit; placeholder wording "for your lawyers to replace"):
- **Letter of offer** `LO-0001`: buyer, unit, project and location, the parcel's title stage from Land ("C of O granted"), price (currency and NGN equivalent), discount, plan price change, charges, deposit and **offer valid until**, plan with the schedule as an annex, payment instructions (from payments; "Payment details will follow from our finance team" until they exist), terms, issued by (name, no e-signature), buyer's acceptance block.
- **Allocation letter** `AL-0001`: the unit, the payments so far, "This letter does not transfer title", terms.
- **Signed contract of sale**: uploaded (the lawyer drafts it); versions kept. Generating it is the Documents brick (R3). Deed of assignment: later.
- Each is emailed to the buyer when chosen, and **Share** sends the PDF through the phone's share sheet (WhatsApp, as the PO does); **Download PDF** on desktop. A cancelled or lapsed subscription's letters show "Void".

**Company branding** (slice 3, owner, 8 Dec 2026). How the developer's documents and public pages look. **Settings → Branding**, kept by Owner and Admin (Settings edit with every company):
- **Logo** (PNG or JPG, at least 400 px wide, up to 2 MB; no SVG, which can carry scripts), **primary colour**, optional **accent colour**, **contact details** (phone, email, address, website; each optional) and an optional **tagline** (up to 80 characters). A live preview shows the price sheet's first page and the letter's heading as you change them.
- **Readable by itself.** Text on the primary colour is white or near-black, whichever reaches 4.5:1 (WCAG AA). If neither does (some mid-tones), the colour used is deepened step by step until white text reaches 4.5:1, the chosen colour is kept, and the sheet says so: "We'll use a slightly deeper shade so text stays readable." The accent is used only for rules, dots and small headings, and is deepened the same way until it reaches 3:1 on white.
- **Default** when nothing is set: the organization's name as a wordmark in the heading font, a deep neutral ink as the primary colour, and no contact block. Every branded output works without branding; the price sheet preview nudges "Add your logo, colours and contact details in Branding." for those who can.
- **Per company** (it fits the entity model: letters already carry the company's name, RC number and TIN): on a company's sheet in Settings → Companies, **Branding** is "Same as Vento Homes Ltd" by default or the company's own logo, colours and contact details (Settings edit with access to that company). An output uses its record's company: a project's price sheet and application form use the project's company; a letter uses the subscription's.
- **Used by:** the availability and price sheet (slice 3), the letter of offer (slice 3) and allocation letter (slice 6), and the application form and its PDF (slice 4). Receipts, statements and emails (payments) and the buyer portal adopt it as they ship. Branding never changes a document already issued: letters keep their snapshot (0037).
- Changes are audited (`platform.branding.updated`, `.company_override_set`), with before → after but never the logo bytes. A setup checklist item "Add your logo and colours" (owners and admins) is done once a logo is saved.

**Availability and price sheet** (slice 3, owner, 8 Dec 2026). The answer to "what's left and how much?", which agents today send as a screenshot of Excel, made beautiful enough to forward to a buyer abroad. Per project, from the Units page or the project's Units tab: **Price sheet**. It's a **designed, premium layout** in the company's branding (below), printed on A4 or read on a phone.
- **Header band** in the primary colour across the top of page 1: the logo on a white rounded plate (so any logo reads on any colour), the tagline, the project's name in the display size, its location ("Lekki, Lagos"), and "Available units and prices".
- **Project summary**, four facts under the band: "18 of 60 available", the unit types ("3-bed and 4-bed terraces"), "From ₦85,000,000", and the title ("C of O granted") only when the project's parcel has that stage granted (from Land; otherwise left out).
- **Units grouped by type**: one section per type with the type's name, bedrooms, size, price (or range when unit prices differ: "₦85,000,000 – ₦90,000,000") and "8 available", then its units in a compact grid: number · block · size · price, each marked "Available". A type's heading never sits alone at the bottom of a page.
- **Payment plans as cards** (two or three a row; one column on a phone): plan name, "30% deposit", "Up to 24 months", the price change as a badge ("+12%", "5% off"), and "From ₦80,750,000", the cheapest unit's price with the plan's change. The **charges** sit under the cards ("Legal fee · 5% of the price · with the deposit").
- **Contact block** from the company's branding: phone, email, address, website (tap to call or email on a phone); and, when a share link is live, a **QR code** with the short link: "Scan for today's availability".
- **Validity note** at the foot of the last page: "Prices and availability as at 8 Dec 2026, 14:05 (Lagos). They can change without notice; a unit is yours only once your letter of offer is issued. Prices in naira; ask us for USD, GBP or EUR." Footer on every page: company name and RC number, "Page 1 of 2".
- **Print and phone.** A4 portrait, 15 mm margins, fonts embedded. Colour is only in the band, badges and rules; all text is dark on white or on the band at 4.5:1 or more, so it reads in greyscale and light print, with no full-page backgrounds. Pages after the first carry a thin brand rule instead of the band. The phone page is the same content in one column, light in dark mode (customer-facing), with the band shorter and the summary as a 2 × 2 grid.
- **Which units:** only **sellable** units (available, priced, not on blocked land, project and company live). Units on blocked land are **left out, never marked**: a public sheet mustn't advertise an encumbrance, and they can't be sold anyway. Reserved, sold, not released and archived units never appear. The staff sheet says what was left out: "Left out: 24 blocked by the caveat on Plot 22 · 3 without a price."
- **Prices** come only from the **current** approved price list, through the shared list-price fragment (decision 0040); drafts, pending and scheduled lists never appear.
- **The PDF** is drawn on the server when asked (decision 0037), as laid out above, running onto more pages for big projects. **Share** on a phone sends the PDF through the share sheet (WhatsApp, as the PO does); **Download PDF** on desktop. Generating needs Sales view.
- **The share link** (Sales edit to create or turn off): one live link per project, `…/p/<random token>` (at least 128 bits, not the project's id, never guessable). **Create link** shows it with **Copy link** and **Share**; **Turn off link** kills it at once (Undo for the toast only: it brings back the same link). Creating again after turning off makes a new address; the old one stays dead. The page is the PDF's content, mobile-first and light, with **Download PDF**, read **live** on every view (so it's never stale), served with `noindex, nofollow` (header and meta), no cookies, no analytics, no caching beyond the request, and nothing else: no buyer, reservation, discount, approval, staff name or personal contact; the only contact is the company's own block from Branding. The logo is served through the link's own route, never a public bucket. Turned off automatically when the project or company is archived or `sales` stops being available.
- **Rate limits** (product configuration, not statutory): views per IP and per link (default 30 a minute per IP, 600 an hour per link); over it the page answers "Too many requests. Try again in a minute." (HTTP 429). PDF downloads from the link count double.

**Buyer application form** (slice 4, `sales.applications`, owner, 8 Dec 2026). A prospect fills in their own details and KYC, instead of an agent typing them from WhatsApp photos. It **never reserves a unit or changes a price**: it only brings a buyer in, ready for KYC verification.
- **Send** (Sales create): from Buyers → **Send application form**, a unit sheet's ⋯, or ⌘K. Pick the **project** (it sets the company, its branding and its form options), optionally the prospect's name and phone (pre-filled on the form; never trusted for matching), and optionally the unit or unit type and plan they're considering. **Create link** → **Share** (phone share sheet) or **Copy link**. Each link is for **one person, one submission**, and **expires after 14 days**; **Send again** makes a new link and withdraws the old. **Print form** gives the blank branded **PDF** to fill in by hand (no link, no personal data); a returned paper form is keyed through **Add buyer** and the KYC sheet as today.
- **The prospect's form**, branded like the price sheet, one column, about 5 minutes, works on a phone at 375 px and over 3G: the company's **intro**, then steps *About you* (person or company; name, phone with country code, email, country of residence, residential address; a company gives its RC number, CAC certificate and one director as below) · *Your ID* (type: NIN, passport with issuing country, or driver's licence; number; expiry for passport and licence; a photo or scan, JPEG or PDF up to 10 MB, re-encoded on the phone to drop camera metadata as in slice 2) · *Work and funds* (occupation; source of funds whenever the rules require it: always while `aml.source_of_funds_threshold` is unverified, afterwards when the chosen unit's list price reaches it or no unit was chosen) · *Public office* (PEP, as in slice 2) · *More about you* (only the questions the company turned on) · *What you're interested in* (optional: unit or type and plan, from what's sellable on that project; pre-filled when the link named one) · *Declaration* (the company's text, a tick "I confirm these details are true", and full name typed as a signature). **Submit application**. "Thank you, Adaeze. Vento Homes has your application and will be in touch." Nothing is kept in the browser between visits (ID numbers never touch local storage, 0041), so the form says "Have your ID ready."
- **Validation** as in slice 2 ("NIN has 11 digits. This one has 9."), on blur and on submit, never echoing an ID number. The ID number is encrypted on arrival and hashed for matching (0041).
- **Applications** (Sales → Buyers → **Applications**): `sent` → `submitted` → `accepted` / `declined`; `expired` (14 days, not submitted) and `withdrawn` (replaced or cancelled). Reference `APP-0001`. Home: "Application from Adaeze Okonkwo to review" → **Review**.
- **Review** (Sales view; KYC parts need Compliance view): everything submitted, ID masked, the scan through a 5-minute link, and the **duplicate check** on phone key, email, RC number and the ID number's hash: "This phone number belongs to Chidi Eze (buyer since 12 Oct)." / "This ID is already on Chidi Eze's KYC."
  - **Accept** (Sales create and Compliance edit): with no match, creates the contact with the `buyer` role and its KYC from the application as **`pending`** ("Pending verification"), the scan as its KYC document; with a match, **Use {name}** adds the buyer role if needed, fills only blanks (slice 2's rules) and saves the KYC exactly as a KYC sheet save would (verified details that change go back to `pending`; a flag stays). An ID already on another person's own KYC can't be accepted as a new buyer: "Use Chidi Eze, or decline." The optional answers show on the buyer's page under "From their application". Done panel: "Adaeze Okonkwo is a buyer. KYC is waiting for verification." → **Open buyer**, and **Reserve A-14** / **Start subscription** when they named a unit that's still sellable (a separate, normal action).
  - **Decline** (Sales edit): reason (*Incomplete*, *Duplicate*, *Not a fit*, *Asked us to stop*, *Other*) and a note. The prospect isn't told by Vento Real Estate. A declined application's personal data and files are erased after 90 days, keeping its status, dates, reason and reviewer (question 18).
  - Whoever accepts counts as having saved the KYC, so someone else verifies it (slice 2's rule).
- **Abuse protection**: a link's token is at least 128 random bits, stored only as a hash; single use; expiry; rate limits per IP and per link (default 20 page views and 5 submits a minute per IP); a hidden honeypot field; uploads checked by content on the server, at most 2 files; a link with 10 refused submits locks and tells its sender; at most 500 open links per organization. No third-party CAPTCHA (no new processor of buyers' data). Pages are `noindex`, cookie-free, analytics-free.
- **Security review**: the slice can't leave `internal` until the security audit has covered the public form, its uploads, the token route and the ID handling.

**Application form options** (slice 4, per company, owner, 8 Dec 2026). **Settings → Sales → Application form**, one per company (picker at the top), kept by people with Documents edit in that company (like letter terms):
- **Optional questions**, each off by default: *Next of kin* (name, relationship, phone), *Employer* (name, address), *Preferred contact method* (WhatsApp, call, email), *How did you hear about us?* (Instagram, Facebook, referral, realtor, website, webinar, walk-in, other), *Joint applicant* (name, relationship, phone, email; information only: never a second buyer, contact or KYC, and the form says "We'll contact you about the joint applicant's own checks.").
- **Intro** (up to 600 characters) and **declaration** (up to 3,000; placeholder "for your lawyers to replace"), with a preview of the form and the PDF.
- **KYC fields are fixed** and always asked when the rules require them; they can't be hidden, renamed or reordered. There's no free form builder.
- A link uses the options in force when it's opened; a submitted application keeps the questions and declaration it was answered under.

**Allocation** (slice 6). When an `active` subscription's % paid (payments) reaches the organization's **allocation threshold** (default 50%), Home shows "A-14 ready for allocation · 52% paid". **Issue allocation letter** (Sales edit; confirm "Allocate A-14 to Adaeze Okonkwo?") issues the letter and sets the unit `allocated`. Not before the threshold, and not while KYC isn't verified.

**Ending a sale** (slice 7, open question 15). From the subscription, **Cancel subscription** (the buyer asked, or an offer withdrawn) or **Mark as defaulted** (only while payments says it's overdue). Reason, effective date (on or before today, not before the subscription date). With **nothing received**, it ends at once (Sales edit, Undo for the toast). With money received, it goes through *Cancel or default a subscription*: the sheet and the approval show payments' **refund quote** (received, each deduction with its contract clause, refund due and currency). On the last approval, in one transaction: status `cancelled` or `defaulted`, unit `available`, letters void, and payments is told (unpaid instalments voided, refund due recorded). Paying the refund is Finance's.

**Overdue buyers** (slice 7). Sales' view of payments' ageing: buyer, unit, project, segment, overdue amount, oldest overdue, bucket (1–30, 31–60, 61–90, 90+), last contact; filters by bucket, project and segment; total at the top. **Send reminder** to the selected buyers by email (and Share on a phone), each previewed with their own amount, from payments' reminder wording. **Log call**: outcome (*Reached*, *No answer*, *Promised to pay*, *Disputes*), note, and a **promise-to-pay date** that pauses payments' automatic reminders until then. Reminders never shame and never go to anyone but the buyer.

**Sales register import** (slice 5). Through the platform import (0033): one sheet per project, one row per unit (number, block, type, size; for sold units: buyer name, phone, email, country, contract price, currency, FX rate with source and date, subscription date, plan, deposit %, tenure, first due date, amount paid to date and as-at date, allocated on). Nothing saves until **Import**. Creates units, buyers (matched by phone or email to existing contacts, shown in the preview) and subscriptions `active` with KYC `not_collected` unless verified columns are filled (owner's decision 12); paid to date goes to payments as the opening position. A row on blocked land imports with a note ("This records an existing sale; new sales stay blocked."). Undo within 7 days removes exactly what it added while nothing depends on it (no receipt, letter or reservation since). Automatic reminders stay off until finance confirms the balances (decision 11).

**Leads** (slice 8, R2, open question 11). A contact with the `lead` role: source (`walk_in`, `referral`, `instagram`, `facebook`, `website`, `webinar`, `realtor`, `other`), interest (project, unit type, budget), owner (a member), stage `new → contacted → site_inspection → negotiation → won / lost`, next follow-up date, site inspection date, **OK to send news and offers** (NDPA marketing consent, off by default). Board by stage (drag, or **Move to** on phones) and list. **Start subscription** opens J-SAL-03 with the lead; the lead becomes `won` when that subscription is created. **Mark lost** with a reason (`price`, `location`, `timing`, `competitor`, `no_response`, `other`). WhatsApp button opens a chat on the agent's phone (no provider).

**Realtors and commissions** (slice 9, R2, open question 16). A realtor is a contact with the `realtor` role and a default rate. A subscription may name one realtor and a rate (% of the contract price before charges, or a fixed ₦). Commission is **earned per cleared receipt**, pro rata (payments tells Sales), status `earned → approved → paid`; **Approve for payment** goes through *Approve a commission payment*; Finance pays it with WHT from the statutory rule. A cancelled subscription voids what isn't earned and flags anything paid for recovery. A realtor's lead that matches an existing contact is accepted and marked "Possible duplicate"; a person decides who owns it.

## Hand-off to payments
Sales never generates instalments, allocates receipts, ages debt, works out refunds or penalties, talks to Paystack or posts to the ledger. It records the sale and reads the money back through one seam (architect's record).

**What a subscription records** (Sales owns): organization, company (the project's), project, unit, buyer, sales agent (member), status and its dates, price list used, list price (NGN), discount (₦, reason, approval), plan price change (% and ₦), contract price (NGN, = list − discount ± plan price change), currency, contract price in that currency, FX rate with source and date (foreign only), charges (name, amount, when due), plan template and its chosen values (deposit %, tenure, first instalment date), offer valid until, KYC status (from the buyer), letters issued, realtor and rate (R2).

**Sales calls payments:**
| Touchpoint | When | Payments returns or does |
|---|---|---|
| `planTemplates.forProject(project)` | New subscription, price and plan steps | Templates offered on the project: deposit at least, months up to, **price change %**, default |
| `schedules.preview(input)` | Plan and review steps | Rows (label, due date, amount in currency and NGN), totals; also a shared function the browser runs |
| `schedules.onOfferExtended(tx, subscription)` | Extend offer, same transaction | Deposit due date (and charges due with it) moved; refused on or after the first instalment's date |
| `schedules.create(tx, subscription)` | In the create transaction | Instalments generated; virtual account requested if Paystack is on |
| `paymentInstructions(subscription)` | Letter of offer, reminders | Bank account or virtual account to print |
| `refunds.quote(subscription, effectiveOn)` | Cancel sheet and approval | Received, deductions with clauses, refund due, currency |
| `schedules.onSubscriptionEnded(tx, subscription, kind)` | Lapse, cancel, default, in the same transaction | Unpaid instalments voided; refund due recorded |
| `openingPositions.import(tx, rows)` | Sales register import | Paid to date as at a date |
| Promise-to-pay date, reminder sends | Overdue buyers | Automatic reminders paused until the date |

**Payments gives Sales:**
- `subscriptionMoney(tx, subscriptionIds)`, one batched read for lists, the grid, detail and Home: currency, contract total, received to date, balance, **credit** (paid beyond the total), % paid (received ÷ total including charges, rounded down), deposit paid (yes/no: the deposit row alone, charges due with it don't count), next due (date, amount), overdue (amount, oldest due date, days, bucket) or none, fully paid (yes/no). Seam changes accepted with payments' questions 4, 5 and 13 on 8 Dec 2026.
- `sales.onMoneyChanged(tx, subscriptionIds)`, called inside every receipt and reversal transaction: Sales moves `offered → active` (deposit paid and KYC verified) and `active → completed` (fully paid). Allocation readiness and grid colours are worked out on read.
- Until payments ships, the read says nothing is received: new subscriptions stay `offered` and lapse at their offer date (all at `internal`), while imported ones are `active`. Slice 3 therefore releases together with payments' first slice.
- Reschedules (J-SAL-05), receipts, AML cash flags, Paystack and the ledger are payments' and finance's specs.

## Permissions
From the default table: Sales & CRM is **Full** for Owner and Admin; **Edit** (view, create, edit, export) for Sales; **View + Approve** for Finance; **View** for Land & legal, PM, Facility and Viewer; none for HR. KYC uses the Compliance module (Sales and Land & legal have Edit, Finance and Viewer View). Custom roles follow their ticks.

| Action | Needs | Default roles |
|---|---|---|
| See units, prices, buyers, subscriptions, letters, overdue buyers | `sales.view` | Owner, Admin, Sales, Finance, Land & legal, PM, Facility, Viewer |
| Add units and types, reserve, add buyers, create subscriptions, issue letters, log calls, import | `sales.create` | Owner, Admin, Sales |
| Edit units, release or hold back, price list drafts and **Send for approval**, extend or release a reservation, extend an offer, issue allocation, upload a signed contract, send reminders, cancel with nothing received, request cancel or default | `sales.edit` | Owner, Admin, Sales |
| Archive or restore a unit or buyer role | `sales.delete` | Owner, Admin |
| Approve price lists, discounts, cancellations, commissions | `sales.approve`, and named in the rule's step | Owner, Admin, Finance (as rules name them) |
| See KYC details and files (masked ID); capture KYC | `compliance.view` / `compliance.edit` | Owner, Admin, Sales, Land & legal (edit); Finance, Viewer (view) |
| Verify or flag KYC | `compliance.edit`, not the sale's agent | Owner, Admin, Land & legal, Sales (another agent) |
| Edit a project's letter terms | `documents.edit` | Owner, Admin, Land & legal, Sales |
| Make a project's price sheet PDF (Share, Download) | `sales.view` with access to the project | Owner, Admin, Sales, Finance, Land & legal, PM, Facility, Viewer |
| Create or turn off a project's share link | `sales.edit` with access to the project | Owner, Admin, Sales |
| Open a share link | anyone with the address (no sign-in), rate-limited | – |
| Organization branding | `settings.edit` and every company | Owner, Admin |
| A company's own branding | `settings.edit` with access to that company | Owner, Admin |
| Send an application form, print the blank form | `sales.create` with access to the project | Owner, Admin, Sales |
| See applications | `sales.view` (KYC parts and scans: `compliance.view` / `compliance.edit`) | as for buyers and KYC |
| Accept an application | `sales.create` and `compliance.edit` | Owner, Admin, Sales |
| Decline, withdraw or send again | `sales.edit` | Owner, Admin, Sales |
| Application form options (per company) | `documents.edit` with access to that company | Owner, Admin, Land & legal, Sales |
| Fill in an application | anyone with a live link (no sign-in), once, rate-limited | – |
| Sales settings | `settings.edit` and every company | Owner, Admin |

Company and project limits apply everywhere: a member limited to Victoria Gardens Dev. Ltd sees its projects' units and subscriptions, and only buyers with a reservation or subscription there (or none yet). Another company's ids answer "not found". The buyer's balance and KYC are never shown to anyone without these rights, and never in Ask or exports beyond them.

## Approvals
Registered with the engine (decision 0024):

| Key | Label | Amount | Nobody else can approve | No rule matches | Default rule | Slice |
|---|---|---|---|---|---|---|
| `sales.price_list.approve` | Change a price list | No | `refuse` | `run` | Any: **Finance** | 1 |
| `sales.discount.approve` | Give a discount above the limit | The discount in ₦ | `refuse` | `run` | Any: **Owner** | 3 |
| `sales.subscription.end` | Cancel or default a subscription | Received to date, in ₦ | `refuse` | `refuse` (money goes back) | Any: **Finance**, then **Owner** | 7 |
| `sales.commission.approve` | Approve a commission payment | The commission in ₦ | `refuse` | `refuse` | Any: **Finance** | 9 |

- `describe` for a price list: the project, effective date, each type's price beside the current one ("3-bed terrace ₦85,000,000 → ₦92,000,000 · +8.2%"), how many available units it reprices. Button **Approve Phase 3 prices**.
- For a discount: buyer, unit, list price, discount (% and ₦), contract price, the reason. Button **Approve ₦5,040,000 discount**.
- For an ending: buyer, unit, received, refund quote with clauses. Button **Approve cancellation** / **Approve default**.
- The maker is excluded; `execute` re-checks the record is unchanged since the request, else it expires with the reason.

## User flows
**Add units and prices (J-SAL-01, slice 1): 3 clicks plus typing, under 3 minutes**
1. Project → **Units** tab → **Add units** (1), or ⌘K "Add units". *Add units* sheet: rows of block, from–to, type (or **New type**: name, kind, bedrooms, size), size.
2. **Preview** (2): "60 units will be created: A-01 to A-20, B-01 to B-20, C-01 to C-20". Clashes: "A-14 exists · skipped".
3. **Create 60 units** (3). Toast "60 units added to Victoria Gardens Phase 2".
4. **New price list** (or **Schedule next phase**) → name, effective from, price per type, per-unit prices → **Send for approval** → *Why?* → **Send for approval**. Aisha approves from Approvals (2 clicks). It's current on its date.

**Reserve a unit (slice 3): 2 taps**
Grid tile (1) → unit sheet → **Reserve** → buyer search (or **New buyer**: name, phone) → **Reserve for 72 hours** (2). Toast "A-14 reserved for Ifeoma Nnaji until 5 Dec, 14:00 · Undo".

**New subscription (J-SAL-03, slice 3): 6 clicks after the buyer exists, under 3 minutes**
1. Tile → **Start subscription** (1), the buyer's **Start subscription**, or ⌘K. Stepped sheet; *Unit* is filled.
2. *Buyer*: pick (2); KYC shows "Verified 12 Nov 2026", or the KYC fields (save now or **Add KYC later**). **Next** (3).
3. *Price*: list price, discount, buyer pays in, FX rate. **Next** (4).
4. *Plan*: template (project's default selected), deposit, tenure, first instalment; schedule preview. **Next** (5).
5. *Review*: everything with **Edit** per line; "Email the letter of offer to adaeze@…" (on). **Create subscription** (6), or **Send for approval** above the discount limit.
6. Done panel: "SUB-0142 created. A-14 is reserved for Adaeze Okonkwo until 12 Dec. The deposit of ₦25,500,000.00 is due by then." → **Open subscription**, **Share letter of offer**.
Pinned under every step: **Total**, **Deposit** (due by the offer date), **First instalment**.

**Share availability and prices (J-SAL-10, slice 3): 2 taps for the PDF, 3 for a link**
Units page (project picked) → **Price sheet** (1) → preview with "18 units available · prices as at 8 Dec 2026, 14:05" → **Share** on a phone or **Download PDF** on desktop (2). For a link: **Create link** (2) → **Copy link** or **Share** (3). Toast "Link created. Anyone with it sees available units and prices." Later **Turn off link** (2 from the Units page). ⌘K "Share price sheet".

**Brand your documents (J-ONB-14, slice 3): under 2 minutes**
Settings → **Branding** → upload logo (1), pick the primary colour (the preview updates; "We'll use a slightly deeper shade…" if needed), contact details, tagline → **Save branding** (2). A company's own: Settings → Companies → company → **Branding** → **Use its own branding** → **Save**.

**Send an application form (J-SAL-11, slice 4): 3 taps**
Buyers → **Send application form** (1) → project (remembered), prospect's name and phone (optional), unit or type and plan (optional) → **Create link** (2) → **Share** (3) on WhatsApp. Toast "Application link ready for Adaeze. It works once and expires on 22 Dec." The prospect submits; Home shows "Application from Adaeze Okonkwo to review" → **Review** (1) → **Accept** (2). Or **Print form** for a walk-in.

**Issue an allocation letter (J-SAL-07, slice 6): 2 clicks**
Home "A-14 ready for allocation · 52% paid" → **Issue allocation letter** (1) → confirm **Allocate A-14** (2). Toast "Allocation letter AL-0031 emailed to Adaeze Okonkwo".

**Cancel a subscription with money received (J-SAL-06, slice 7): 3 clicks**
Subscription ⋯ **Cancel subscription** (1) → reason, effective date, refund quote → **Send for approval** (2) → *Why?* → **Send for approval** (3). Aisha then Olumide approve.

## Acceptance criteria
**Units and price lists (slice 1)**
- **Given** `sales.create`, **when** I bulk-create 60 units, **then** they're created in one transaction as `available` with their block, type and size, `sales.units.created` is audited once with the count, and the project shows "Units 60".
- **Given** a number that already exists in the project (any case), **then** the preview marks it "Exists · skipped" and nothing existing changes; **given** more than 500 units in one run, **then** "Add up to 500 units at a time."
- **Given** a unit with a reservation or a sale, **when** I hold it back or archive it, **then** "A-14 has a sale. Only available units can be held back."
- **Given** a draft price list, **when** I send it, **then** nothing changes until the last approval; on approval it's `approved` and becomes current on its effective date; `sales.price_list.approved` names the approvers.
- **Given** an approved price list, **then** it can't be edited ("Approved prices don't change. Schedule the next phase instead.").
- **Given** an effective date already used by an approved list, **then** "Phase 2 prices already start on 1 Nov 2026. Pick another date."
- **Given** a past effective date, **then** "Pick today or a later date."
- **Given** a unit with no price on the current list, **then** its tile reads "No price" and it can't be reserved or sold.
- **Given** a project on a blocked parcel, **then** its available units show "Blocked · caveat on Plot 22" and the Units tab shows Land's banner; an API test proves Sales stores no block.
- **Given** a parcel blocks sales and the project has units, **when** someone unlinks it in Projects, **then** it's refused with "Plot 22 has an active caveat. Clear it before unlinking it from a project with units."
- **Given** any price, **then** it's `numeric(14,2)` with currency NGN and computed with the decimal library; **Raise by 8% · round to ₦1,000,000** gives ₦92,000,000 from ₦85,000,000.

**Buyers and KYC (slice 2)**
- **Given** a phone or email that matches a live contact, **then** the warning shows as I type (after the field is complete) with **Use {name}**; **Create anyway** asks why and audits it.
- **Given** a buyer abroad, **then** the segment is worked out from the country and their local time shows ("13:04 in Manchester").
- **Given** an ID number, **then** it's stored encrypted, shown masked, never returned whole by any procedure, and absent from the audit trail, logs and exports (test).
- **Given** NIN, **then** it must be 11 digits ("NIN has 11 digits. This one has 9.").
- **Given** I'm the sales agent on the buyer's subscription, **when** I verify, **then** "You sold this unit, so someone else verifies the buyer."; **given** nobody else in the company has Compliance edit, **then** it's allowed and audited "No one else could verify".
- **Given** a contract price at or above the source-of-funds threshold, **then** source of funds is required.
- **Given** a KYC file preview, **then** the server checks Compliance view and company access and issues a 5-minute link, audited (0025).

**Reserve and subscribe (slice 3)**
- **Given** two people reserve or subscribe the same unit at once, **then** one succeeds and the other gets "A-14 was just reserved by Grace Umeh. Pick another unit." (unit row locked; concurrent API test).
- **Given** a unit on a blocked parcel, **when** anyone reserves, subscribes, turns a reservation into a subscription, or a discount approval executes, **then** each is refused with CONFLICT `sales_blocked`: "Caveat on Plot 22 blocks new sales on Abuja Heights. Ask Land & legal." (API tests for every path).
- **Given** a project with no linked parcel (Land available), **then** "Link the land Victoria Gardens Phase 2 sits on before selling its units."
- **Given** an archived project or company, **then** nothing new can be sold on it.
- **Given** a reservation past its time, **then** it's expired and the unit `available` on the next read or within 15 minutes; **given** a second extension, **then** "This reservation was already extended once."
- **Given** the price list changed while the flow was open, **when** I create, **then** "Prices changed: A-14 is now ₦92,000,000. Check the price and create again." and my input stays.
- **Given** a discount within the limit, **then** the subscription is created at once with the reason; **above** the limit, **then** a request is sent, the unit is held for the buyer while it waits, and nothing else is created until the last approval.
- **Given** a foreign currency, **then** the rate, its source and date are stored; a changed rate needs a reason and is tagged "Edited"; the price in the currency is fixed to the cent.
- **Given** create, **then** in one transaction: subscription `offered`, payments' schedule created, unit `reserved`, the reservation converted, the letter's snapshot stored, `sales.subscription.created` audited; the email is sent after commit and a failed send shows "The letter wasn't emailed. Share it or try again." without undoing the sale.
- **Given** an `offered` subscription, **when** payments reports the deposit paid and KYC is verified (in either order), **then** it's `active` and the unit `subscribed` in that transaction.
- **Given** the offer date passes with nothing received, **then** it's `lapsed`, payments voids the schedule and the unit is `available`; **with part of the deposit**, **then** it stays `offered` with the Home item.
- **Given** a parcel becomes blocked while a subscription is `offered`, **then** it stays (existing sales keep collecting, 0027) with Land's banner on the subscription; a reservation on it can't become a subscription until it's cleared.
- **Given** the encumbrance email (land spec question 12), **then** it also goes to members who can create subscriptions in the parcel's company.
- **Given** a payment plan with a price change, **then** the price step shows it on its own line after the discount, the contract price is list − discount ± the change (rounded half away from zero to the naira), it doesn't count against the discount limit, and the subscription stores the % and amount (payments question 4).
- **Given** Extend offer on an offered subscription, **then** payments moves the deposit's due date in the same transaction; **given** a new date on or after the first instalment's, **then** "The first instalment is due on 14 Jan 2027. Extend the offer to an earlier date." (payments question 13).

**Availability and price sheet (slice 3)**
- **Given** Sales view on a project with a current price list, **when** I open **Price sheet**, **then** the preview and PDF list only sellable units with number, type, size, block, "Available" and list price from the current list (shared fragment, decision 0040), the current list's charges, and the payment plans offered on the project with deposit, months and price change; `sales.price_sheet.issued` is audited (no unit list in the event).
- **Given** a project with **no current price list** (none approved, or the first starts later), **then** **Share**, **Download PDF** and **Create link** are off with "Victoria Gardens Phase 2 has no current price list. Prices can be shared once one is approved."; an existing link shows "Prices for this project aren't available right now." and no units.
- **Given** a **scheduled list takes over** while a link is live, **then** the link shows the new prices from Lagos midnight on its effective date with no action ("Prices from 1 Feb 2027"); a PDF made earlier keeps its "as at" time and never changes; scheduled, draft and waiting lists never appear anywhere on the sheet.
- **Given** units on **blocked land**, **then** they're left out of the PDF and the link (never marked), and the staff preview counts them: "Left out: 24 blocked by the caveat on Plot 22"; when the block is cleared they appear on the next view.
- **Given** a project where **every unit is sold** or none is sellable, **then** the staff sheet says "No units are available to share." with Share and Download off, and a live link shows "All units in Victoria Gardens Phase 2 are taken. Contact the developer about the next phase."
- **Given** a unit is reserved or sold while a link is open, **then** it's gone on the next view.
- **Given** a **turned-off** link (or an archived project or company, or `sales` unavailable), **then** its address answers 404 with "This price sheet is no longer shared. Contact the developer for current prices." and reveals no names; **given** Undo within the toast, **then** the same address works again.
- **Given** more than 30 views a minute from one IP or 600 an hour on one link, **then** "Too many requests. Try again in a minute." (429), checked before any database read beyond the token.
- **Given** a link page, **then** it has `X-Robots-Tag: noindex, nofollow` and the meta tag, sets no cookies, loads no analytics, and its response contains no buyer, reservation, discount, staff or approval data (API test that searches the payload for the seeded buyers' names, SUB numbers and staff names).
- **Given** a guessed or another organization's token, **then** the same 404 as a turned-off link, after the same rate limit.
- **Given** a member without Sales edit, **then** **Create link** and **Turn off link** are absent and the procedures refuse ("Only sales staff can share price links. Ask your organization owner.").
- **Given** a phone at 375 px, **then** the public page is a single column of unit cards (number, type, size, block, price) with the plans below, under 100 KB of JavaScript, readable on 3G.
- **Given** the PDF, **then** page 1 has the header band, the summary, the type sections, the plan cards, the contact block and the validity note; type headings never end a page; a greyscale render keeps every text at 4.5:1 or more (visual test on the seeded sheet); a 300-unit project paginates with "Page n of N".
- **Given** a live link, **then** the PDF carries its QR code and short link; **given** none, **then** neither appears.
- **Given** the parcel's C of O is granted, **then** the summary shows "C of O granted"; otherwise no title fact.

**Company branding (slice 3)**
- **Given** Owner or Admin with every company, **when** they upload a logo and pick a colour, **then** the preview shows the sheet and the letter heading, and **Save branding** stores it, audited; others see it read-only.
- **Given** an SVG, a file over 2 MB or under 400 px wide, **then** "Use a PNG or JPG logo, at least 400 px wide and up to 2 MB."
- **Given** a primary colour where neither white nor near-black text reaches 4.5:1, **then** the colour used is deepened until white does, the chosen one is kept, and "We'll use a slightly deeper shade so text stays readable." shows with both swatches (unit test over the full colour range: every output pair ≥ 4.5:1).
- **Given** no branding, **then** every output uses the name wordmark and the default colour, with no contact block.
- **Given** a company with its own branding, **then** its projects' sheets, application forms and its letters use it; other companies keep the organization's.
- **Given** an issued letter, **when** branding changes, **then** the letter stays as issued (snapshot).

**Buyer application form (slice 4)**
- **Given** Sales create, **when** I send a form for Victoria Gardens Phase 2 to Adaeze, **then** `APP-0031` is `sent`, the link works once and expires in 14 days, and the toast says so.
- **Given** the prospect opens the link, **then** the form shows the company's branding, intro, the fixed KYC steps, only the optional questions that company turned on, the interest step with sellable units and offered plans, and the declaration.
- **Given** the source-of-funds rule is unverified, **then** source of funds is required; **given** it's verified and the chosen unit's list price is below it, **then** it's not asked.
- **Given** a wrong NIN length, a missing scan, an expired passport or a file that isn't JPEG or PDF, **then** the field says what's needed and the rest of the input stays.
- **Given** submit, **then** in one transaction: the application `submitted`, the ID number encrypted and hashed (0041), the scan attached, the link used; the prospect sees the thank-you; `sales.application.submitted` is audited without values; Home shows the review item.
- **Given** the link again after submitting, or after expiry or withdrawal, **then** "This application link has already been used or has expired. Ask {company} for a new one." with no personal data.
- **Given** two submits at once on one link, **then** one is saved and the other gets the used-link page.
- **Given** a review whose phone, email, RC number or ID hash matches a contact, **then** the match shows with **Use {name}**; **given** the ID matches another person's KYC, **then** accepting as a new buyer is refused.
- **Given** **Accept**, **then** in one transaction the buyer exists (or gains the role), KYC is `pending` with the scan, the optional answers are on the buyer's page, no unit is reserved and no price changes; the accepter can't verify that KYC.
- **Given** **Decline** with a reason, **then** it's `declined`; after 90 days its personal data and files are erased, keeping status, dates, reason and reviewer (question 18).
- **Given** more than 5 submits a minute from one IP, 10 refused submits on one link, or a filled honeypot, **then** the submit is refused (429, locked link with the sender told, or silently dropped), and an API test proves none of them stores data.
- **Given** an ID number anywhere outside the encrypted column (logs, audit, errors, the thank-you page, emails), **then** the planted-number test from 0041 fails the build.
- **Given** Documents edit in a company, **when** I turn on *Next of kin* and edit the declaration, **then** new forms for that company's projects ask it; applications already submitted keep the text they were answered under; KYC fields can't be turned off.
- **Given** a joint applicant's details, **then** they're shown on the application and buyer page only, never as a contact, buyer or KYC.
- **Given** `sales.applications` isn't available, **then** Send, Applications, the settings page and every link answer "not found" (the link shows the used-link page).
- **Given** **Print form**, **then** the PDF has the branding, intro, every field the online form has (the company's optional questions included) with writing space, boxes for the ID number, the declaration, signature and date, and no personal data.

**Import (slice 5)**
- **Given** a sales register, **then** nothing saves until **Import**; rows that match an existing buyer by phone or email show "Matches Chidi Eze"; money like "85m" or "₦85,000,000" is read or flagged; undo within 7 days removes exactly what it added unless a receipt, letter or reservation depends on it.
- **Given** an imported sale, **then** it's `active` with KYC "Not collected", and the buyer's next new sale needs KYC.

**Allocation and contract (slice 6)**
- **Given** an active subscription below the threshold or with KYC not verified, **then** **Issue allocation letter** is off with the reason ("38% paid · allocation from 50%").
- **Given** issue, **then** the letter snapshot, `allocated` unit and `sales.allocation.issued` are in one transaction.
- **Given** a signed contract upload, **then** PDF only, one per subscription with versions, preview through a signed link.

**Overdue and ending (slice 7)**
- **Given** an end with nothing received, **then** it runs at once; **with money received**, **then** it waits for approval and, with no matching rule, is refused before saving: "Cancelling a subscription needs an approval rule for Victoria Gardens Dev. Ltd. Ask an owner to add one in Approval rules."
- **Given** the last approval, **then** status, unit, letters and payments' `onSubscriptionEnded` change in one transaction, audited with the approvers.
- **Given** **Mark as defaulted** on a subscription that isn't overdue, **then** "Only overdue subscriptions can be marked as defaulted."
- **Given** a promise-to-pay date, **then** payments' automatic reminders skip that buyer until the day after it.

**Everywhere**
- **Given** a flag isn't available, **then** its screens, tabs, tiles, queue items, ⌘K entries and procedures are absent ("not found"); `sales` off hides the Units tab on projects too.
- **Given** another organization's id for any new table, **then** "not found" (isolation test extended).
- **Given** 375 px, **then** the grid shows four tiles a row with number and status label, the unit sheet and every flow are full screen, and the primary action is sticky.

## Behind the scenes
- **Tables** (organization-scoped, composite keys, `createdAt` / `updatedAt`): `unit_types`, `units` (project, area, type, number, size, status, notes, `archivedAt`), `price_lists`, `price_list_prices` (type or unit), `price_list_charges`, `reservations`, `subscriptions`, `subscription_charges`, `buyer_profiles` (country, KYC status, ID type, encrypted ID and last 4, expiry, address, occupation, source of funds, PEP, verified by and at), `sales_documents` (kind, reference, version, snapshot, file, status issued or void), `project_letter_terms`, `sales_settings` (hold hours, offer days, discount limit %, allocation threshold %), `sales_calls`, `price_sheet_links` (project, token hash, created by and at, turned off by and at; one live per project), `sales_applications` (number, project, company, token hash, expires, status and dates, prefill, interest, applicant details, encrypted ID, ID hash and last 4, answers, declaration text answered under, reviewer, decline reason, erased at), `application_form_options` (per company: questions on, intro, declaration); platform: `branding` (organization; logo file, primary, accent, contact details, tagline) with an optional per-company override; R2: `lead_profiles`, `realtor_profiles`, `commissions`. Contact roles gain `buyer`, `lead`, `realtor` (0036).
- **File purposes** (0025): `kyc_document` (Compliance edit), `sales_contract` (Sales edit), and generated-only `letter_of_offer_pdf`, `allocation_letter_pdf`. The price sheet PDF is drawn on demand and not stored. New: `brand_logo` (PNG or JPG, 2 MB, Settings edit; served to public pages only through their token routes) and `application_document` (the prospect's ID scan or CAC certificate, JPEG or PDF, 10 MB, uploaded through the application token, deleted after 24 hours if not submitted, becomes a `kyc_document` on Accept).
- **Public application route** (slice 4): the second unauthenticated Sales surface, with the price sheet's rules (token hash only, rate limits, `noindex`, no cookies or analytics) plus single use, expiry, honeypot, upload checks, ID encryption on arrival and the 10-refusal lock. Covered by the security audit before `sales.applications` leaves `internal`.
- **Jobs:** daily, expire application links past 14 days and erase declined applications' personal data and files after 90 days.
- **Public price sheet route** (slice 3): the one unauthenticated Sales read, outside the organization guard, resolving the organization only from the token's hash; rate-limited per IP and per link (product configuration); `noindex`; no cookies, analytics or caching; it reads through the same list-price fragment and sellable rule as the grid and returns only the fields listed under *Availability and price sheet*. The security audit covers it before `sales` leaves `internal`.
- **Reads:** Land's `assertParcelsNotBlocked` and `blockedParcels`, parcel title stage; Projects' project, company, areas, status, parcel links. **Changes elsewhere:** Projects refuses unlinking a blocked parcel from a project with units; Land's encumbrance email adds sellers; Land & legal's tile adds units and value.
- **Statutory rule:** `aml.source_of_funds_threshold` (NGN), value for compliance to confirm against the MLPPA 2022 and SCUML guidance before `sales` leaves `internal`.
- **Jobs:** every 15 minutes, expire reservations and lapse offers (also checked on read, so a missed run never sells a held unit).
- **Audit actions:** `sales.unit_type.created`, `.updated`; `sales.units.created`; `sales.unit.updated`, `.released`, `.held_back`, `.archived`, `.restored`; `sales.price_list.created`, `.sent`, `.approved`, `.rejected`; `sales.buyer.created`, `.updated`, `.duplicate_overridden`; `sales.kyc.saved`, `.verified`, `.flagged`; `sales.reservation.created`, `.extended`, `.released`, `.expired`, `.converted`; `sales.subscription.created`, `.offer_extended`, `.activated`, `.completed`, `.lapsed`, `.cancelled`, `.defaulted`; `sales.discount.requested`; `sales.document.issued`, `.emailed`, `.voided`, `.uploaded`; `sales.allocation.issued`; `sales.import.imported`, `.undone`; `sales.reminder.sent`, `sales.call.logged`; `sales.price_sheet.issued`, `sales.price_sheet_link.created`, `.turned_off`, `.restored`; `sales.application.sent`, `.submitted`, `.accepted`, `.declined`, `.withdrawn`, `.expired`, `.erased`, `.link_locked`; `sales.application_form.updated`; `platform.branding.updated`, `.company_override_set`; `sales.file.link_issued` (audit log only). Never an ID number, KYC value or a buyer's contact details as values.
- **Email:** letter of offer and allocation letter to the buyer (from the company's name, PDF attached, amount and date first). Approval emails come from the engine.
- **⌘K:** "Go to Units", "Add units", "New price list", "Go to Buyers", "Add buyer", "Reserve a unit", "New subscription", "Go to Subscriptions", "Go to Overdue buyers", "Share price sheet", "Send application form", "Go to Applications", "Go to Branding"; searches for units ("A-14 · Victoria Gardens"), buyers and SUB numbers (up to 5 each, on the server).
- **Performance:** the grid, flows, PDFs and settings are route chunks loaded on demand; Home's Sales tiles, queue items and panels are lazy chunks after the shell, read by one Home query.
- **No AI.** Default-risk badges (SubscriptionDetailAI), drafted reminders and Ask are the AI add-on; the manual screens here are their manual paths.

## Role homes
| Home | Adds | Slice |
|---|---|---|
| **Sales** tile 1 | **Sold this month**: ₦ booked and count ("₦263m · 3 units") | 3 |
| **Sales** tile 2 | **Units available**: count and ₦ at list prices ("31 · ₦2.7bn"; "Victoria Gardens 18 · Lekki Pearl 13") | 1 |
| **Sales** tile 3 | **Offers waiting**: count; "2 for deposit · 1 for KYC" | 3 |
| **Sales** tile 4 | **Overdue**: ₦ and buyers ("₦9.8m · 4 buyers"), placeholder until slice 7 | 7 |
| **Sales** queue | "Reservation on C-05 for Ifeoma Nnaji ends in 31 h" → **Start subscription** · "Offer to Chidi Eze ends tomorrow · deposit not received" → **Open subscription** · "Offer ended · ₦10,000,000 of ₦25,500,000 deposit received" → **Open subscription** · "KYC to verify · Chidi Eze" → **Verify KYC** (those who can) · "Phase 3 prices rejected by Aisha Bello" → **Open price list** · "Caveat on Plot 22 blocks sales on Abuja Heights" → **View parcel** · *(4)* "Application from Adaeze Okonkwo to review" → **Review** · *(6)* "A-14 ready for allocation · 52% paid" → **Issue allocation letter** · *(7)* "Tunde Bakare promised to pay today" → **Open buyer** · *(8)* follow-ups due | 3, 4, 6–8 |
| **Sales** panels | **Availability** per project (available, reserved, sold bar, counts) · **Ending soon** (reservations and offers by end time); slice 7 swaps the second for **Overdue buyers** (top 5) | 1, 3, 7 |
| **Sales** phone | Tabs **Home · Units · Subscriptions · Buyers** (+ More); sticky **New subscription** | 3 |
| **MD** tile | **Sales booked**: ₦ this year and "412 of 640 units sold" (in place of a placeholder KPI) | 3 |
| **Land & legal** tile | *Encumbrances blocking sales* adds "48 units · ₦4.1bn" | 1 |

## UI copy
| Where | Copy |
|---|---|
| Units page | Title "Units" · subtitle "Victoria Gardens Phase 2 · 60 units · 38 sold · 6 reserved · 16 available" · **Add units** · view toggle "Grid", "List" · chips "Type", "Status" · legend "Available · 16", "Reserved · 6", "Sold · 38", "Not released", "Blocked" |
| Empty | "No units yet. Units are what you sell: plots, houses, flats or shops, each with a price." → **Add units** |
| Filtered empty | "No units match these filters." → **Clear filters** |
| Add units | "Add units" · "Block", "From", "To", "Type", "Size (m²)" · **Add row** · **New type** · "Nothing is created until you confirm." · **Preview** · "60 units will be created" · "Exists · skipped" · **Create 60 units** |
| Unit sheet | "Unit A-14 · Available" · "3-bed terrace · 180 m² · Block A" · "List price ₦85,000,000.00" · "≈ $54,487 at ₦1,560/$, CBN" · **Start subscription** · **Reserve** · "Reserved for Ifeoma Nnaji · ends in 31 h" · **Release** · "Not released" · **Release for sale** · "No price on Phase 2 prices" · "Blocked · caveat on Plot 22. New sales are refused until it's cleared." → **View parcel** |
| Price list | "Price lists" · "Phase 2 prices · current from 1 Nov 2026" · "Phase 3 prices · from 1 Feb 2027 · waiting for approval by Finance" · **New price list** · **Schedule next phase** · "Raise by", "Round to" · "A signed price never changes." · "Charges" · "Legal fee · 5% · with the deposit" · **Send for approval** |
| Buyer | "Add buyer" · "Full name", "Phone (WhatsApp)", "Email", "Country of residence", "Diaspora · UK" · "This phone number belongs to Chidi Eze (buyer since 12 Oct)." · **Use Chidi Eze** · **Create anyway** |
| KYC | "KYC" · "ID type", "ID number", "ID expires", "Photo or scan of the ID", "Residential address", "Occupation", "Source of funds", "Is the buyer, or a close relative or associate, in public office?" · **Save KYC** · **Verify KYC** · **Flag** · "Verified by Ngozi Adeyemi, 12 Nov 2026" · "Pending verification" · "Not collected" |
| Reserve | "Reserve A-14" · "For", "Note" · "Held until 5 Dec 2026, 14:00" · **Reserve for 72 hours** · **Extend by 72 hours** · "Why?" |
| New subscription | Steps "Unit", "Buyer", "Price", "Plan", "Review" · "List price", "Discount", "Why the discount?", "Buyer pays in", "FX rate · 1 GBP =", "CBN · 7 Dec 2026", "Changing it asks for a reason." · "Up to 5% needs no approval." · "24-month plan · +12% · ₦9,520,000.00" · "Instalments stay fixed in GBP." · "Plan", "Deposit", "Months", "First instalment" · "Email the letter of offer to {email}" · **Create subscription** / **Send for approval** · pinned "Total", "Deposit · due by 14 Dec 2026", "First instalment" |
| Price sheet (staff) | Button **Price sheet** · title "Availability and price sheet" · "Victoria Gardens Phase 2 · 18 units available · prices as at 8 Dec 2026, 14:05" · "From Phase 2 prices, current since 1 Nov 2026" · "Left out: 24 blocked by the caveat on Plot 22 · 3 without a price" · **Share** · **Download PDF** · section "Share link" · "Anyone with the link sees available units, prices and payment plans. Nothing about buyers." · **Create link** · **Copy link** · **Turn off link** · "Victoria Gardens Phase 2 has no current price list. Prices can be shared once one is approved." · "No units are available to share." |
| Price sheet (PDF and public page) | Heading "{Organization} · Victoria Gardens Phase 2" · "Lekki, Lagos" · "Available units and prices as at 8 Dec 2026, 14:05" · columns Unit · Type · Size · Block · Status · Price · "Available" · "Charges: Legal fee · 5% · with the deposit" · "Payment plans" · "Outright · pay in full · 5% off" · "24 months · 30% deposit · up to 24 months · +12%" · "Plan prices are the list price with the plan's change applied. Your letter of offer confirms your price." · "Prices in naira. Ask us for prices in USD, GBP or EUR." · public page **Download PDF** · "All units in Victoria Gardens Phase 2 are taken. Contact the developer about the next phase." · "Prices for this project aren't available right now." · "This price sheet is no longer shared. Contact the developer for current prices." · "Too many requests. Try again in a minute." |
| Price sheet toasts | "Link created. Anyone with it sees available units and prices." · "Link copied" · "Link turned off · Undo" |
| Price sheet (layout) | Band "Available units and prices" · summary "18 of 60 available", "3-bed and 4-bed terraces", "From ₦85,000,000", "C of O granted" · type heading "3-bed terrace · 3 bedrooms · 180 m² · ₦85,000,000 – ₦90,000,000 · 8 available" · plan card "24 months", "30% deposit", "Up to 24 months", badge "+12%", "From ₦95,200,000" · "Scan for today's availability" · footer "Victoria Gardens Dev. Ltd · RC 1234567 · Page 1 of 2" · nudge "Add your logo, colours and contact details in Branding." |
| Branding | Title "Branding" · "How your letters, price sheets and forms look to buyers." · "Logo", "Primary colour", "Accent colour", "Phone", "Email", "Address", "Website", "Tagline" · "We'll use a slightly deeper shade so text stays readable." · "Use a PNG or JPG logo, at least 400 px wide and up to 2 MB." · **Save branding** · toast "Branding saved. New documents use it." · company sheet "Branding", "Same as Vento Homes Ltd", **Use its own branding** |
| Send application form | Title "Send application form" · "Project", "Their name (optional)", "Their phone (optional)", "Interested in (optional)", "Plan (optional)" · "The link works once and expires in 14 days." · **Create link** · **Share** · **Copy link** · **Print form** · toast "Application link ready for Adaeze. It works once and expires on 22 Dec." · **Send again** · **Withdraw link** |
| Application form (prospect) | "{Company} · Application to buy" · intro text · steps "About you", "Your ID", "Work and funds", "Public office", "More about you", "What you're interested in", "Declaration" · "Have your ID ready. This takes about 5 minutes." · "Photo or scan of your ID (JPEG or PDF)" · "I confirm these details are true" · "Type your full name" · **Submit application** · "Thank you, Adaeze. Vento Homes has your application and will be in touch." · "This application link has already been used or has expired. Ask Vento Homes for a new one." · "We'll contact you about the joint applicant's own checks." |
| Applications | Tab "Applications" · chips "To review", "Sent", "Accepted", "Declined", "Expired" · columns Applicant · Project · Interest · Sent · Status · empty "No applications yet. Send a form and buyers fill in their own details and KYC." → **Send application form** |
| Application review | "APP-0031 · Adaeze Okonkwo · submitted 9 Dec 2026, 21:14" · "This ID is already on Chidi Eze's KYC." · **Accept** · **Use Chidi Eze** · **Decline** · "Why are you declining?" · "Incomplete", "Duplicate", "Not a fit", "Asked us to stop", "Other" · done "Adaeze Okonkwo is a buyer. KYC is waiting for verification." · **Open buyer** · **Reserve A-14** · "From their application" |
| Application form settings | Title "Application form" · "Company" · "Optional questions": "Next of kin", "Employer", "Preferred contact method", "How did you hear about us?", "Joint applicant (for information only)" · "Intro", "Declaration", "for your lawyers to replace" · "ID, address, occupation, source of funds and public office are always asked when the rules require them." · **Save form** · **Preview** |
| Done | "SUB-0142 created" · "A-14 is reserved for Adaeze Okonkwo until 14 Dec. The deposit of ₦25,500,000.00 is due by then." · **Open subscription** · **Share letter of offer** |
| Subscription | Statuses "Offered" (amber), "Active" (blue), "Completed" (emerald), "Lapsed" (slate), "Cancelled" (rose), "Defaulted" (rose) · checklist "Deposit received", "KYC verified" · **Extend offer** · **Share letter of offer** · **Issue allocation letter** · **Upload signed contract** · ⋯ **Cancel subscription**, **Mark as defaulted** |
| Subscriptions list | Title "Subscriptions" · columns Buyer · Unit · Project · Price · Paid · Status · chips "All", "Offered", "Active", "Overdue", "Completed", "Ended" · empty "No subscriptions yet. A subscription records a buyer's unit, price and payment plan." → **New subscription** |
| Overdue buyers | Title "Overdue buyers" · "₦9,800,000 overdue · 4 buyers" · "4 instalments overdue · ₦9,800,000 · 61–90 days" · **Send reminder** · **Log call** · "Promised to pay on 20 Dec 2026" |
| Cancel | "Cancel subscription" / "Mark as defaulted" · "Reason", "Takes effect on" · "Received ₦28,000,000.00 · refund due ₦23,800,000.00 (clause 9.2: 15% deduction)" · **Send for approval** · nothing received: **Cancel subscription** |
| Toasts | "60 units added to Victoria Gardens Phase 2" · "A-14 released for sale · Undo" · "A-14 reserved for Ifeoma Nnaji · Undo" · "Reservation released · Undo" · "SUB-0142 created" · "Sent to Olumide Bankole for approval" · "Offer extended to 21 Dec" · "Allocation letter AL-0031 emailed" · "Reminder sent to 4 buyers" · "Call logged" · "Subscription cancelled · Undo" |
| Errors | "A-14 was just reserved by Grace Umeh. Pick another unit." · "Caveat on Plot 22 blocks new sales on Abuja Heights. Ask Land & legal." · "Prices changed: A-14 is now ₦92,000,000. Check the price and create again." · "Enter the FX rate and its source." · "NIN has 11 digits. This one has 9." · "Pick today or a later date." · "Add up to 500 units at a time." · "The letter wasn't emailed. Share it or try again." |
| Permission | "Only sales staff can reserve units. Ask your organization owner." · "You sold this unit, so someone else verifies the buyer." |
| Email (letter of offer) | Subject "Vento Homes: your letter of offer for Unit A-14, Victoria Gardens Phase 2" · first line "Your deposit of ₦25,500,000.00 is due by 14 Dec 2026." · "Your letter of offer is attached." · footer with Vento Homes Ltd's name and contact details, no Vento Real Estate mark (decision 0045) |
| Approval (engine) | "Phase 3 prices · Victoria Gardens Phase 2" **Approve Phase 3 prices** · "7% discount · Lekki Pearl C-11 · Bola Ade" **Approve ₦5,040,000 discount** · "Cancel SUB-0098 · Tunde Bakare" **Approve cancellation** |

## Seed data (golden thread)
Figures follow the golden thread where it differs from the boards.
- **Victoria Gardens Phase 2**: 60 units, Blocks A–C as the project's areas: A-01–A-20 and B-01–B-20 *3-bed terrace* (180 m²), C-01–C-20 *4-bed terrace* (220 m²). **Phase 2 prices** from 1 Nov 2026, approved by Aisha: 3-bed ₦85,000,000, 4-bed ₦98,000,000, A-01 corner ₦90,000,000; charges: legal fee 5% with the deposit. **Phase 3 prices** from 1 Feb 2027 (+8%, rounded to ₦1m: ₦92,000,000 and ₦106,000,000) waiting for Aisha.
- **Adaeze Okonkwo** (Lagos, `local`, NIN verified by Ngozi): **A-14** for ₦85,000,000, 24 months, 30% deposit ₦25,500,000; `offered` until payments seeds her deposit, then `active`.
- **Chidi Eze** (Manchester, `diaspora_uk`, passport verified, source of funds given): **Parkview B-02**, *3-bed flat* at ₦82,320,000 = **£42,000.00** at ₦1,960/£ (CBN), 12 months, 30% deposit.
- **Ifeoma Nnaji** (UK): reservation on **C-05** ending in 31 hours (as on the boards).
- **Tunde Bakare**: **Lekki Pearl C-09**, *3-bed semi-detached* ₦72,000,000, 12 months (his arrears come with payments' seed). Lekki Pearl's caveat on P-0012 is cleared, so its units sell.
- **Abuja Heights** on P-0018 (active caveat): 24 *plots* (600 m², ₦25,000,000), all showing "Blocked · caveat".
- A 7% discount (₦5,040,000) on Lekki Pearl C-11 for repeat buyer Bola Ade, waiting for Olumide.
- **Branding** (slice 3): Vento Homes Ltd's fictional logo, a deep green primary colour, contact details and the tagline "Homes built to last"; Parkview Residences SPV Ltd uses its own logo and colour. A live price sheet link for Victoria Gardens Phase 2.
- **Applications** (slice 4): Victoria Gardens Dev. Ltd asks next of kin and how they heard about us; one application from **Emeka Obi** submitted for review (interested in C-07, 12 months), one sent and unopened, one expired.

## Departures from the approved designs
| Screen | Change | Why |
|---|---|---|
| Sales | **Lead pipeline** tab hidden until slice 8; "Hold for 48 hours" becomes **Reserve** with the organization's hold (72 h); no floor plan or photos; foreign prices shown only when Finance has a rate; "Send deposit reminder on WhatsApp" becomes **Share** | Leads are R2; one hold rule; no unit media in v1; no WhatsApp provider in R1 for Starter |
| NewSubscription | Five steps (Documents folds into Review: the letter of offer includes the schedule; no subscription form or KYC checklist PDFs); no construction-linked option (R2); "Allocation letter issues automatically once 40% is paid" becomes offered at 50% (question 13); deposit due by the offer date (7 days, not 72 h); no next of kin; no e-signature | Fewer documents; R2; owner questions 6, 12, 13; e-signature is R3 |
| PriceList | No "phase floor" or MD approval below it; no "CBN + 2%" foreign rule; discount limit lives in Sales settings | One discount rule through the engine (question 8); rate from Finance (question 10) |
| UnitDetail | **Open on site plan** and **Transfer to another buyer** hidden (R2); **Record receipt** appears with payments | Later features |
| SubscriptionDetail | No default-risk card (AI add-on); agent and commission line only with commissions (R2); **Record receipt** and **Send reminder** come with payments and slice 7 | Release plan |
| SetBranding | Branding is logo, primary and accent colour, contact details and tagline, with the automatic contrast adjustment and a per-company override; the price sheet is the first preview | Owner, 8 Dec 2026 |
| NewSubscription | The board's "subscription form" PDF is replaced by the buyer application form (slice 4), which comes before the sale and never reserves | Owner, 8 Dec 2026 |
| DocOffer, DocAllocation | References `LO-0001`, `AL-0001` per organization, not "VG2/OF/0142"; issued by name, not e-signed | One numbering style like PO-0007; e-signature is R3 |
| ContactProfile | Relationships show only roles the viewer may see (a vendor's POs need Projects view) | Access rules |
| HomeSales | Tiles *Sold this month*, *Units available*, *Offers waiting*, *Overdue* (follow-ups and commission are R2); queue items leave when the record changes (no tick-off) | R1 scope; Land and Projects precedent |
| Onboarding | No units step; a setup checklist item "Add units to {project}" instead | Onboarding stays short (question 2) |

## Screens this spec touches
| Screen | Board | Slice | What changes |
|---|---|---|---|
| Unit availability grid (Sales → Units, Grid) and unit sheet | Sales, SalesMobile | 1, 3 | New |
| Units list, unit detail | Units, UnitDetail (+Mobile) | 1 | New |
| Add / bulk-create units, edit unit, new type | BulkCreateUnits (+Mobile), Main (edit sheet) | 1 | New |
| Price lists, schedule next phase | PriceList (+Mobile) | 1 | New |
| Units tab on project detail | – | 1 | New row, `pattern` |
| Sales settings (hold, offer period, discount limit, allocation threshold) | – | 1, 3, 6 | Replaces "Fee and sales defaults, grace periods" (grace periods are payments') |
| Contacts directory and contact profile | ContactProfile (+Mobile) | 2 | New |
| Buyers list; add / edit buyer with duplicate check | AddLead (duplicate panel only) | 2 | New rows, `pattern` |
| Buyer KYC capture and verify | BuyerProfile (KYC part), NewSubscription (KYC fields) | 2 | New (manual; e-KYC R2) |
| Reserve sheet (reserve, extend, release) | Sales (aside) | 3 | New row, `pattern` |
| New subscription flow | NewSubscription (+Mobile) | 3 | New |
| Subscriptions list | – | 3 | New row, `pattern` |
| Subscription detail | SubscriptionDetail (+Mobile) | 3, 6, 7 | New |
| Extend offer sheet | – | 3 | New row, `pattern` |
| Letter terms sheet (per project) | – | 3 | New row, `pattern` |
| Letter of offer PDF and email | DocOffer, EmailReceipt (layout) | 3 | New |
| Price sheet sheet (staff: preview, Share, Download PDF, share link) | – | 3 | New row, `pattern` |
| Availability and price sheet PDF | – (DocOffer letterhead) | 3 | New row |
| Public price sheet page (share link), with no-prices, all-taken, turned-off and too-many-requests states | – | 3 | New row |
| Branding settings (logo, colours with contrast adjustment, contact details, tagline, preview) | SetBranding | 3 | Changed (existing row) |
| Company sheet: branding override | – | 3 | Changed (existing row) |
| Send application form sheet (link, Share, Copy, Print form) | – | 4 | New row, `pattern` |
| Public application form (steps, uploads, thank-you, used-or-expired page) | – | 4 | New row |
| Blank application form PDF | – | 4 | New row |
| Applications list (tab on Buyers) and application review (Accept, Use existing, Decline) | AddLead (duplicate panel only) | 4 | New rows |
| Application form settings (per company) | – | 4 | New row, `pattern` |
| Approval details: price list, discount, ending | Approvals | 1, 3, 7 | Changed (new actions) |
| Sales home, MD tile, Land & legal tile line | HomeSales (+Mobile), ExecutiveHome, HomeLand | 1, 3, 4, 7 | Tiles, queue, panels |
| Excel import: sales register kind | ImportWizard, ImportMobile | 5 | Changed (new kind) |
| Allocation letter PDF and email | DocAllocation | 6 | New |
| Upload signed contract sheet | – | 6 | New row, `pattern` |
| Delinquency list (Overdue buyers) with reminders | HomeSales (queue only) | 7 | New |
| Log call sheet (outcome, promise to pay) | – | 7 | New row, `pattern` |
| Cancel / default a subscription | CancelSubscription (+Mobile) | 7 | New |
| Leads pipeline and list; lead detail, add lead | Sales (leads), LeadDetail, AddLead | 8 | New (R2) |
| Commissions list and detail; realtors list and detail | Commissions, CommissionDetail | 9 | New (R2) |
| Estate layout, transfer, plan templates and builder, reschedule, handover, WhatsApp conversation | SitePlan, TransferUnit, PlanTemplates, PlanBuilder, ReschedulePlan, Handover | – | Unchanged; later specs or payments |

## Journeys
- **J-SAL-01** · Unit types per project; blocks are the project's areas; one approved price list per effective date, current by date; approval by Finance from the default rule; no phase floor; units placed on the layout later (R2). Test `e2e/sales/units-and-prices.spec.ts`.
- **J-SAL-03** · Reserve first if needed; five steps; the subscription is `offered` (unit reserved) until the deposit (payments) and KYC are both in, then `active`; discount above the limit goes for approval with the unit held; letter of offer by email and Share; virtual account and schedule are payments'. Test `e2e/sales/new-subscription.spec.ts`.
- **J-SAL-10** (new, owner 8 Dec 2026) · Share availability and prices: a designed, branded PDF by Share or Download, a live revocable link. Test `e2e/sales/price-sheet.spec.ts`.
- **J-SAL-11** (new, owner 8 Dec 2026) · Buyer application form: send, the prospect fills in, review, accept or decline; per-company options. Test `e2e/sales/application-form.spec.ts`.
- **J-ONB-14** (new) · Brand your documents: logo, colours, contact details; a company's own. Test `e2e/settings/branding.spec.ts`.
- **J-SAL-04** · Sales side: list over payments' ageing, manual reminders by email or Share, call log with promise to pay. Automatic schedule and WhatsApp templates are payments' and `platform.whatsapp`.
- **J-SAL-06** · Ending with nothing received needs no approval; with money received, Finance then Owner; refund quote and payment are payments' and finance's.
- **J-SAL-07** · R1 is allocation only, offered at the threshold (default 50%), needs KYC verified, no approval.
- **J-ONB-03** · The sales part is one sales register per project, one row per unit.
- **Golden thread** · Step 9: "Letters of offer go out on WhatsApp" becomes "by email, and Grace shares Chidi's on WhatsApp from her phone". Step 11: the contract of sale is uploaded signed in R1; generating and e-signing it is R3 (J-DOC-01).

## Domain changes (`docs/DOMAIN.md`)
Applied to `DOMAIN.md` on 7 Dec 2026 with the owner's answers.

- **Unit:** statuses `not_released`, `available`, `reserved`, `subscribed` (shown "Sold"), `allocated`, `handed_over`; drop `blocked` as a stored status (the sales block is computed, 0027); number unique per project; block is a project area; has a unit type; list price from the current price list.
- **Unit type** (new): name, kind (`plot`, `house`, `flat`, `shop`, `other`), bedrooms, size; per project.
- **Price list:** status `draft → waiting_approval → approved`; current, scheduled and superseded from dates; approved lists never change; per type with per-unit prices; charges.
- **Reservation** (new): a hold on one unit for one contact until a time; ends converted, released or expired; extended once.
- **Subscription:** status `offered → active → completed`, `offered → lapsed`, `offered | active → cancelled`, `active → defaulted` (replaces `pending_kyc`); reference `SUB-0001`; offer valid until; records list price, discount, contract price, currency and FX, charges, plan template and values.
- **Discount** (new): below the organization's limit at once; above it, *Give a discount above the limit*.
- **Buyer (subscriber):** contact with the `buyer` role; segment worked out from country of residence; local time shown.
- **KYC / CDD:** status `not_collected` (imports) → `pending` → `verified` / `flagged`; fields as in this spec; verifier isn't the sale's agent.
- **Sales documents:** R1 issues letter of offer `LO-0001` and allocation letter `AL-0001`; contract of sale uploaded signed; deed of assignment later.
- **Allocation threshold** (new): % paid from which the allocation letter can be issued (default 50%).
- **Lead:** add next follow-up, site inspection date, marketing consent, lost reasons; won when its contact's subscription is created.
- **Commission:** % of the contract price before charges or fixed; earned per cleared receipt, pro rata; `earned → approved → paid`.
- **Approvable action:** add the four in [Approvals](#approvals). **Approval rule:** their default rules.
- **Land parcel:** drop `sold_out` (not stored; the parcel can show "60 of 60 units sold" from Sales). It is in the shipped parcel status enum (`packages/shared/src/land/status.ts`, migration 0020), so its removal is a code change for the architect; DOMAIN notes it as pending.
- **Statutory rule:** add `aml.source_of_funds_threshold`.
- **Price sheet** (new, 8 Dec 2026): a project's available units and prices from the current list, with its payment plans; PDF and one live, revocable, `noindex` share link per project; sellable units only (blocked land left out). Applied to `DOMAIN.md` on 8 Dec 2026.
- **Subscription:** records the plan's price change; contract price = list − discount ± plan price change; Extend offer moves the deposit's due date (payments questions 4 and 13). Applied on 8 Dec 2026.
- **Branding** (new, 8 Dec 2026): logo, primary and accent colour (adjusted for contrast), contact details, tagline; organization-wide with a per-company override; used by branded outputs. Applied on 8 Dec 2026.
- **Buyer application** (new, 8 Dec 2026): `APP-0001`; `sent → submitted → accepted / declined`, `expired`, `withdrawn`; single-use link for 14 days; Accept makes a buyer with KYC `pending`; never reserves. **Application form options** (new): per company, optional questions, intro and declaration; KYC fixed. Applied on 8 Dec 2026, with the 90-day erasure of declined applications (question 18).

## Out of scope / later
- Instalment generation, receipts and their allocation, delinquency maths, reminder schedules and templates, reschedules (J-SAL-05), refunds and penalties, Paystack, AML cash flags, ledger postings, VAT treatment of sales (payments and finance specs).
- Unit transfer, estate layout, construction-linked plans (their own specs; R2). Handover checklist and certificate (R4). Deed of assignment, contract generation, template editor, e-signature (Documents, R3). e-KYC (R2).
- WhatsApp templates sent by Vento Real Estate (`platform.whatsapp`, with payments' messages), SMS, two-way WhatsApp, the daily digest (R2).
- Joint buyers on one subscription; subscribing to a unit type without a numbered unit; unit photos and floor plans; brochures beyond the availability and price sheet (slice 3 covers units, prices and plans only: no photos, floor plans, amenities or marketing copy); a duplicate-merge tool; per-project sales settings; staff (non-realtor) commissions.
- On the price sheet: prices in foreign currency, future (scheduled) prices, an enquiry form, staff names or numbers (only the company's contact block), view counts, more than one link per project, expiring links.
- On the application form: an open link posted publicly (Instagram, website: leads are R2), saving part-way and returning, applicants uploading more than the ID and CAC certificate, a free form builder, reading paper forms automatically (AI add-on), e-signature (R3).
- Realtor portal screens (their own brick, J-RLT-01); buyer portal (its own brick).
- Exports (the sales register export is Reports'); AI risk scores, drafting and Ask (AI add-on).

## Open questions (decided)
The owner accepted every recommendation on 7 Dec 2026 (questions 1–16) and 8 Dec 2026 (questions 17–18).

1. **Slices and release split.** *Recommended:* units and prices → buyers and KYC → reserve and subscribe → import → allocation → overdue and ending; leads and commissions last (R2). *Why:* release plan puts leads and commissions in R2; each slice needs the one before.
2. **Where units are made.** *Recommended:* in Sales (project's Units tab and Sales → Units), with unit types per project, blocks as the project's areas, and a setup checklist item instead of an onboarding step. *Why:* prices and sales hang off units; Projects already has areas.
3. **Unit statuses.** *Recommended:* `not_released`, `available`, `reserved`, `subscribed` shown "Sold", `allocated`, `handed_over`; the land block computed, never stored. *Why:* decision 0027; "Sold" is what developers say.
4. **Land before selling.** *Recommended:* selling needs a linked parcel; a block covers every unit of every project on the parcel; Projects refuses unlinking a blocked parcel from a project with units. *Why:* otherwise the block can be dodged.
5. **Reservations.** *Recommended:* one per unit, 72 hours (organization setting), extend once with a reason, any sales member can release (audited), expire automatically. *Why:* stops double promises without a heavy form.
6. **Subscription lifecycle.** *Recommended:* replace `pending_kyc` with `offered`: offer valid 7 days; `active` once deposit and KYC are both in; lapses only if nothing was received. *Why:* matches how offers work; never drops a buyer who paid.
7. **Price lists.** *Recommended:* every new list needs Finance's approval; approved lists never change; no phase floor. *Why:* one clear rule; the floor duplicates the discount approval.
8. **Discounts.** *Recommended:* up to 5% (organization setting) at once with a reason; above it the Owner approves, unit held meanwhile; no price above list. *Why:* the boards' rule, through the one approvals engine.
9. **Charges (legal fee, survey, development levy).** *Recommended:* yes, a short list on the price list (fixed or %, due with deposit or last instalment), never discounted. *Why:* almost every Nigerian offer has them; leaving them out makes the letter wrong.
10. **Currency and diaspora.** *Recommended:* NGN, USD, GBP, EUR; default from country; CBN rate from Finance, edited with a reason; price fixed in that currency; segment worked out from country (no separate field). *Why:* one input, no mismatch.
11. **Duplicates.** *Recommended:* exact match on normalised phone or email across all contacts; **Use existing** or **Create anyway** with a reason; no merge in v1. *Why:* catches the common case simply.
12. **KYC.** *Recommended:* built in this brick, manual: ID (NIN, passport, licence), scan, address, occupation, PEP, source of funds above a threshold rule compliance confirms; no next of kin; company buyers give RC, CAC and one director's ID; verifier isn't the selling agent; one buyer per subscription. *Why:* sales can't go live without it; NDPA minimum.
13. **Documents and allocation.** *Recommended:* v1 issues the letter of offer (schedule annexed) and allocation letter, uploads the signed contract; allocation offered at 50% paid (organization setting), KYC verified, no approval. *Why:* release plan R1; boards say 40%, journeys 50%.
14. **Messages in R1.** *Recommended:* email plus **Share** (agent's own WhatsApp); WhatsApp templates with payments when `platform.whatsapp` ships; SMS and two-way R2. *Why:* works for every plan without a provider.
15. **Ending a sale.** *Recommended:* nothing received: no approval; money received: Finance then Owner, refused when no rule matches; unit back to available at once. *Why:* money goes back only on two people's say.
16. **Commission basis (R2).** *Recommended:* external realtors only; % of contract price before charges (or fixed); earned pro rata per cleared receipt; Finance approves and pays with WHT. *Why:* the boards' rule; no commission on money not received.

## Open questions (8 Dec 2026 additions, waiting for the owner)
17. **A flag of its own for the application form.** *Recommended:* add `sales.applications` to the catalog (requires `sales`), starting at `internal`. *Why:* the public form with ID uploads must pass its security review; its own flag lets Sales slices 3 and 5–7 go out without waiting for it.
18. **Declined applications.** *Recommended:* erase a declined application's personal data, ID number and files 90 days after the decision, keeping its status, dates, reason and reviewer; accepted ones become the buyer's KYC and follow its retention. *Why:* a declined prospect isn't a customer, so the NDPA says keep no more than needed; 90 days covers a change of mind or a complaint.
