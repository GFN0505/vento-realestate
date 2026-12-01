# Projects & site

- **Status:** in build (slice 1: PR 1 API, PR 2 web; approved by the owner, 30 Nov 2026: all sixteen open questions answered as recommended, with the slice 1 plan's fourteen questions and the architect's spec changes)
- **Module:** Projects & construction (`projects`)
- **Journeys:** J-PRJ-01 (changed: a parcel is optional, the parcel's status isn't overwritten, the BoQ arrives in slice 3), J-PRJ-02 (changed: delay reasons, total workers, time lost, issues, no "Share with buyers" yet, voice is the AI add-on), J-PRJ-03 (changed: requests need no approval, PO approval comes from amount rules, no "Mark as ordered", no over-receipt, the bill is Finance's). J-PRJ-04 stays R2. Golden thread steps 4–6 change (see [Journeys](#journeys)). See [Journeys](#journeys).
- **Screens:** see [Screens this spec touches](#screens-this-spec-touches)
- **Decisions:** builds on 0003 (organizations and entities; permissions can be limited to projects), 0006 and 0024 (one approvals engine), 0026 (`whenNoRule`), 0011 (append-only audit), 0012 (UUID v7, same-organization keys), 0014 (company is a view filter; the project filter copies it), 0016 (availability in the contract), 0018 ("company" on screen), 0022 (always "Vento Real Estate"), 0025 (private file storage: site photos, milestone evidence and delivery notes are new purposes), 0027 (the sales block is a rule; Projects calls `blockedParcels` and keeps no copy). **New records needed (architect):** (1) "Offline queue for site work": what is cached on the phone, how queued entries and photos are stored, synced once and kept per person, and what a service worker caches; (2) "Project access limits": how a limit to projects sits beside company limits.
- **Release plan:** [§2](../release-plan.md#2-release-1-mvp-sell-collect-and-build) Release 1: projects on parcels, phases and milestones, BoQ with dated material rates and budget vs actual per phase, contractors and vendors with scorecards, material request → PO (with approval) → goods received, site diary with geo-tagged photos, delays and the offline queue. Construction-linked plans are R2. [§8](../release-plan.md#8-build-order): the brick after Land; adds the project filter beside the Company filter, and its numbers, queue items and panels to the project manager, site and MD homes.
- **Feature flags:** `projects` (slice 1), `projects.site_diary` (slice 2), `projects.costs` (slice 3), `projects.procurement` (slice 4), all already in the catalog. Each starts at `internal`; in every plan, Starter included (release plan §9.2). Catalog change: `projects.procurement` also requires `projects.costs` (a PO line costs against a BoQ item).

## Problem
Kunle runs three sites from WhatsApp groups, a QS's Excel BoQ and a notebook of what was ordered. Halima, his site engineer, sends photos to a group that nobody can find a week later, from a site where the signal comes and goes. When Olumide asks "how far is Victoria Gardens, and are we over budget?", Kunle rebuilds the answer by hand, and nobody can say what was ordered, approved, delivered or is still owed by the cement supplier. Vento Real Estate needs one record per project that shows progress against plan, what has been spent and committed against the BoQ per phase, a purchase trail from site request to approved order to delivery, and a daily site diary that a site engineer can fill in under 30 seconds on a phone with no signal, without losing a word or a photo.

## Persona and job
| Who | Job | How often |
|---|---|---|
| **Project manager** (Kunle Ojo) | Set up projects, phases and milestones; keep progress current; hold the BoQ and budget; raise POs; watch delays, issues and deliveries across his projects | Daily, on desktop and phone |
| **Site engineer** (Halima Yusuf: `project_manager` limited to Victoria Gardens Phase 2) | Log the site diary with photos, record delays and issues, request materials, receive deliveries | Several times a day, on a mid-range Android phone, often offline |
| **Finance manager** (Aisha Bello) | Approve POs over the first limit; later bill and pay from goods received (Finance brick) | Weekly |
| **MD / owner** (Olumide Bankole) | See progress and budget variance per project; approve large POs | Daily glance; approvals weekly |
| **Land & legal, Sales, Facility, Viewer** | Check a project's progress, parcels and blocks before promising a buyer anything | Weekly, read-only |

## Success looks like
- **A project with its eight phases in under 2 minutes** (slice 1); **with the QS's Excel BoQ in under 10 minutes** (slice 3, J-PRJ-01).
- **A site diary entry in under 30 seconds** on a phone: Diary tab (1) → the form opens pre-filled (project, area, today, yesterday's worker count) → type or tap a phrase, take photos → **Save entry** (2).
- **Nothing typed or photographed on site is ever lost:** an entry saved offline survives closing the app, a phone restart and an expired session, and reaches the server exactly once (e2e with the network off, and an API test that a retried sync doesn't duplicate).
- **Update progress in 2 clicks:** **Update progress** (1) → set phase percentages and tick milestones in one sheet → **Save progress** (2).
- **From request to approved PO in 3 clicks** for the PM: open the request (1) → **Raise purchase order** (prices and vendor pre-filled) (2) → **Send for approval** or **Issue PO** (3).
- **Receive goods in 3 taps plus the quantities** on a phone, and the phase's actual cost moves in the same transaction.
- **No PO over the rule's amount is approved by one person:** tested at the API, not only in the UI.
- **Budget vs actual reconciles:** per phase, budget = BoQ total, committed = approved and not yet received, actual = received value; the project totals equal the sum of phases to the kobo (decimal arithmetic, never floats).
- **Isolation and limits:** another organization's records answer "not found"; Halima sees only Victoria Gardens Phase 2 in every list, ⌘K, Home and the filter, and any other project's id answers "not found".
- **Home stays light:** this brick adds nothing to Home's entry chunk (199.6 of 200 KB today) beyond the lazy-load references (under 0.2 KB). Its tiles, queue items, panels and the project filter load as separate chunks after the shell renders, and the CI bundle check stays green.
- Usable at **375 px** with no sideways scroll, 44 px targets; **WCAG 2.2 AA** in light and dark; a project page under 1 second on a repeat visit over slow 3G.

## Slices
Each slice ships behind its flag (still `internal`) and is useful on its own.

| Slice | Contents | Why this order |
|---|---|---|
| **1 · Projects and plan** (`projects`, smallest useful piece) | Projects list; create, edit, archive and restore a project; link parcels (with the land block and warnings); phases from the catalog with planned and actual dates and % complete; milestones with evidence; **Update progress** sheet; project activity; ⌘K; the **project filter** in the top bar; plan limit; onboarding step 3 (first project, without units); PM home: *Project progress* tile, *Milestones next 30 days* panel, milestone and land queue items; MD home: delayed-milestone item. J-PRJ-01 without the BoQ. | Everything else hangs off a project. Small and shippable in one PR pair. |
| **2 · Site diary and offline queue** (`projects.site_diary`) | Phone quick entry and desktop entry; geo-tagged, compressed photos; delays with reasons and time lost; issues (raise and resolve); project diary feed and the cross-project **Site diary** page; the **offline queue** (cached app, outbox, sync chip, per-person queue); **project access limits** in Team (invite and member access); PM home: *On site today* and *Open issues* tiles, *Today on site* panel, diary and issue queue items; PM phone tabs. J-PRJ-02. | The owner's priority, and it needs only a project. Project limits arrive here because the site engineer is the first person who needs one. |
| **3 · BoQ, rates and budget** (`projects.costs`) | Material rates library (dated rates, quotes); BoQ editor; BoQ import from Excel with undo; phase budgets from the BoQ; original budget kept at construction start; **Budget vs actual** tab (budget, committed, actual, remaining); MD home: *Budget variance* panel; *Project completion* weighted by budget. J-PRJ-01 complete. | POs cost against a BoQ line and a phase, so the BoQ comes first. Useful alone: the MD sees the budget per phase. |
| **4 · Vendors and procurement** (`projects.procurement`) | Vendors and contractors (list, profile, registration with expiry, scorecard); material request → purchase order (with approval) → goods received; PO PDF (download and share); rates updated from POs; actual cost into budget vs actual; goods received in the offline queue; PM home: *POs in approval* tile and procurement queue items; MD: nothing new (PO approvals already reach *Needs attention* through the approvals engine). J-PRJ-03. | Needs vendors, the BoQ and the approvals engine. Finance's vendor bills then start from its goods received. |
| Later (not planned here) | Construction-linked milestones that bill buyers (R2, J-PRJ-04); progress photos in the buyer portal (Buyer portal brick); attendance by trade for site-worker pay (HR, R4); voice diary and overrun predictions (AI add-on); contract register (Documents, R3) | Release plan |

## How it works
**Project** (slice 1). A development under one company: an estate, a phase of one, or a block of flats. Name (unique among the organization's active projects), company, type (`residential_estate`, `apartments`, `mixed_use`, `commercial`), parcels (none or more, open question 4), location (state, LGA, area or town; pre-filled from the first parcel linked, else typed), planned start and planned handover dates, **planned units** (an optional count until Sales creates units), **areas** (optional short names such as "Block A", "Zone 1"; "Site-wide" always exists; Sales can reuse them as blocks), project manager (a member, default the creator). Status `planning → approved → in_construction → completed → handed_over`, moved by a person from the header (**Start construction**, **Mark completed**, …), forward or back, each change audited. *Approved* means cleared to start (board and permits); it is a label, nothing waits on it.
- **Company** can change only while the project has no purchase orders (they belong to the company's books). Moving needs access to both companies.
- **Plan limit:** the plan's `projects` limit counts active projects: not archived and not handed over (open question 15). At the limit, create is refused with the existing plan-limit message. Restoring a project and moving one back from handed over check the limit too.
- **Open project:** not archived and in `planning`, `approved` or `in_construction`. Land's archive rule, the PM queue and the MD's late-milestone items use open projects; the plan limit uses active projects.
- **Dates:** planned start and planned handover are optional while a project is in `planning` (onboarding step 3 creates one without them), and both are needed to move it on.
- **Archive** (`archivedAt`) is refused while a PO is open (approved and not fully received or closed) or waiting for approval: "Close or cancel PO-0007 before archiving this project." Archived projects leave the list, stay readable by link, keep their diary and evidence, and can be restored within the plan limit. Never deleted.

**Parcels** (slice 1, open questions 4–6). A project links to parcels in Land & title (`apps/api/src/modules/land/`), never to boundaries or maps: nothing here reads boundaries, so it doesn't wait on Land slice 3.
- Offered: non-archived parcels in companies the member can see, searched by name or reference. A parcel in another company than the project's is allowed (land is often held by the holding company) with a note: "Plot 22 is held by Victoria Gardens Dev. Ltd, not Lekki Pearl Estates Ltd."
- **Not yet acquired** (`prospect`, `under_acquisition`): allowed, amber note "Plot 22 isn't acquired yet." on the project's Parcels card.
- **Encumbered:** allowed. Building work isn't stopped by an encumbrance; new sales are. The project reads Land's `blockedParcels` (decision 0027), keeps no copy, and shows a rose banner while any linked parcel is blocked: "Court order on Plot 22, Folu Ayo · new sales on this project's units are blocked until it's cleared. Building work isn't affected." → **View parcel**. A non-blocking mortgage shows amber "Plot 22 is mortgaged · sales aren't blocked" (no lender named: DOMAIN shows the holder only to Land & title editors).
- **Archived:** an archived parcel can't be linked. Land's archive of a parcel linked to an open project is refused: "Victoria Gardens Phase 2 is built on this parcel. Unlink it or complete the project before archiving." A parcel stays linked to a completed, handed-over or archived project; it shows muted "Archived".
- **Parcel status is not overwritten.** Land's `in_development` is not stored; the parcel page shows "In development · Victoria Gardens Phase 2" from the link (open question 5).
- **Unlink** has Undo and is audited. Sales (later) decides what unlinking means for units already sold.
- **Units:** Projects owns only *planned units* and *areas*. Units, their blocks, prices and the units tab arrive with Sales, which replaces the planned count with the real one.

**Phases** (slice 1, open questions 2–3). Picked from a fixed catalog, shown in catalog order: Site preparation (`site_prep`) → Substructure (`substructure`) → Superstructure (`superstructure`) → Roofing (`roofing`) → MEP (`mep`) → Finishing (`finishing`) → External works (`external_works`) → Handover (`handover`). A new project starts with all eight, planned dates spread across the project's dates by default weights; **Edit phases** removes one that doesn't apply (only while it has 0% and nothing costed against it) or adds it back. Each phase: planned start and end, actual start (set the day its % first moves above 0, editable), actual end (the day it reaches 100%), **% complete** in 5% steps set by the PM, and later its budget (slice 3).
- **Project % complete** = phases' % weighted by their budgets once a BoQ exists, else by default weights (site prep 5, substructure 15, superstructure 30, roofing 10, MEP 15, finishing 15, external works 7, handover 3). Planned % by today assumes each phase moves evenly between its planned dates.
- **Behind schedule:** any milestone not done past its planned date, or the project 10 points or more below its planned % by today. Days behind = the most overdue milestone's days.

**Milestones** (slice 1). A dated checkpoint inside a phase: name, phase, **planned date** (the baseline, editable only while the project is in planning), **forecast date** (editable any time, defaults to planned). Status worked out, never stored: `scheduled`, `due_soon` (within 7 days), `late` (forecast or today past planned, not done), `done`. **Mark done** records the date (on or before today) and optional evidence (photos or a PDF certificate, e.g. LASBCA stage certificate). Undo within 2 minutes by its author; un-marking later needs *What happened*. Late shows "30 Nov → 12 Dec · 12 days late".

**Site diary entry** (slice 2, open questions 12–13). Project (last used), date (today; up to 7 days back, shown "Logged on 2 Dec for 30 Nov"), area (chips from the project's areas, default last used), **work done** (text, with phrase chips from the organization's most used phrases, starting with "Concrete pour", "Blockwork", "Materials delivered", "Inspection passed"), **workers on site** (one total, pre-filled with yesterday's count for that area), **delay** (`weather`, `materials`, `labour`, `power`, `funding`, `approvals`, `other`; time lost 1 h, 2 h, half day (4 h), full day (8 h) or hours typed in halves up to 24; a note for *other*), **photos** (up to 10), and an optional **issue**. The entry records who, when it was saved on the phone and when it reached the server, and the phone's location at save.
- **Photos** are compressed on the phone before they're queued (long edge 1,600 px, JPEG), keep their own GPS and time when the camera recorded them and the phone's otherwise, and lose every other photo detail. A photo without location is saved with "No location" (it isn't refused). There is no "on site" check: that needs a boundary, which Projects doesn't use.
- **Several entries a day** are allowed and grouped by date. *Workers on site today* for a project = the sum, over areas, of each area's latest entry that day.
- **Dates and corrections:** "up to 7 days back" counts from the day the entry was saved on the phone, so a week offline doesn't refuse real entries. The author can edit or archive an entry for 24 hours from when it reaches Vento (archive has Undo); after that it's read-only and a correction is a new entry. A diary is evidence for delay claims, so nothing is deleted.
- **Issue:** type `safety`, `quality` or `other`, what's wrong, optional photo; `open → resolved` with who and when (resolve has Undo). Open issues show on the project's Issues tab and Home.
- **Share with buyers** is not in this brick: the Buyer portal brick adds it with the PM's review.

**Offline queue** (slice 2; goods received join it in slice 4). The app shell, the member's projects, areas, phrases, open POs (slice 4) and yesterday's counts are kept on the phone, so the diary opens with no signal. Saving offline puts the entry and its photos in the phone's **outbox** with "Saved on phone · will sync when online". The outbox sends entries in order as soon as there's a connection while the app is open (on start, on reconnect and every 2 minutes; syncing while the app is closed is a follow-up), photos one by one, each resumed from the phone (a compressed photo fits in one part), then the entry with its photos in one save; each entry carries an id made on the phone, so a retry never creates a second entry. The top bar shows a chip "2 queued" (amber) or nothing when synced; it opens the queue (what, when, size, **Try again** on a failure with the reason).
- The outbox belongs to the person who saved it. If the session expires, entries wait and sync after sign-in. Another person signing in on the same phone neither sees nor sends them. **Sign out** with queued entries asks: "2 entries haven't synced. If you sign out, they stay on this phone until you sign in again." → **Sign out anyway**.
- An entry the server refuses on sync (project archived, access removed) stays in the outbox with the reason and **Copy text**, never silently dropped.
- Money going out and approvals never queue offline (DESIGN-NOTES): they're disabled with "You're offline. …".

**Project access limit** (slice 2, open question 7). A member's access is one kind at a time: all companies, some companies, or some projects. A member limited to projects can't create new projects. In Projects they see only those projects and their diary, requests, POs and deliveries; in other modules the limit acts as a limit to those projects' companies. Organization-wide project data (vendors, material rates) is visible to them, but only figures for their projects. The project filter shows their one project as a fixed label. Set on the invitation and in the member's access sheet; a granter can only grant projects within their own access (DOMAIN *Access rules*).

**Project filter** (slice 1). Beside the Company filter in the top bar, on Home (only for roles whose Home has project parts: PM, owner, admin, viewer), Site diary and every page about one project; hidden on organization-wide pages (vendors, material rates, settings). "All projects" or one project, offered from the chosen company's projects within the member's access. A view filter in the page address (`?project=`) like decision 0014: never access, intersected with project limits on the server, remembered per organization on the device. On a project page, picking another project opens the same tab on that project. Hidden when the organization has no project. Loaded lazily, after the shell.

**Material rates** (slice 3). An organization-wide library of materials (name, unit, group: cement and concrete, steel, blocks and masonry, aggregates, roofing, finishes, MEP, fuel, labour, other) and their **rates**: a dated price in NGN, its source (`po`, `quote`, `manual`), the vendor if any, and who entered it. *Latest* = the newest rate. Approving a PO adds its line rates (slice 4); **Add quote** records a vendor's quoted price. Rates are reference data: a new rate never changes a BoQ or a PO.

**BoQ** (slice 3, open questions 9–10). Items per phase: description, specification, unit, quantity, **BoQ rate** (₦), amount = quantity × rate, an optional material link and an optional area. A phase's **budget** = its items' total; the project budget = the phases' total. All before VAT. The BoQ shows each linked item's latest rate beside its BoQ rate ("₦9,800 · ↑ 14.0% since BoQ") and the effect "At today's rates: +₦38,400,000", but never applies it on its own.
- **Import from Excel** (the QS's file) through the platform import steps: upload, map columns (description, unit, quantity, rate, phase or bill section), preview with errors fixed in place, **Import**; nothing saves until then. Rows whose phase can't be read pick one in the preview. Undo removes exactly what the import added, for 7 days, while nothing is costed against it.
- **Original budget:** when the project moves to `in_construction`, the phase budgets are kept as the original. The BoQ stays editable (every change audited); budget vs actual shows "Revised from ₦3,050,000,000" when it differs.

**Budget vs actual** (slices 3–4). Per phase and in total: **budget** (BoQ), **committed** (approved PO lines not yet received, at PO rate before VAT), **actual** (received value: quantity accepted × PO rate before VAT), **remaining** = budget − committed − actual, and variance %. Over budget is rose with the budget marker on the bar. Actual comes only from goods received in this release; Finance later adds costs billed without a PO and decides whether irrecoverable input VAT counts as cost (open question 10).

**Vendor and contractor** (slice 4, open questions 14–15). A company the developer buys from or contracts with, kept in the shared contacts table with roles `vendor` and/or `contractor`: name, trades, RC number, TIN, VAT registered (yes/no), phone, email, address, default payment terms. **Registration** (optional): body (`coren`, `corbon`, `arcon`, `other` named), number, expiry date and certificate file. From 30 days before expiry, amber "CORBON registration expires on 12 Dec 2026"; once expired, new POs to that vendor are refused until a renewed certificate is uploaded; POs already approved continue. Bank details and payments belong to Finance. **Scorecard**, worked out from POs and deliveries: *on time* (share of deliveries on or before the deliver-by date), *price* (average PO rate against the material's latest library rate at the time), *quality* (share of delivered quantity accepted); shown with how many POs it's based on, and "Not enough history" under 3 POs. Archive (no open POs) and restore.

**Material request** (slice 4, open question 8). From site: project, items (from the BoQ, with BoQ rate and quantity left; or typed), quantities, needed-by date, area, a note. Reference `MR-0001` per organization. Status `open → ordered` (every line on a PO) or `cancelled` (with a reason; by the requester or a PM). **A request needs no approval**: it goes straight to the PMs of that project; its estimate at BoQ rates is shown so the PM sees what approval the PO will need. A request can be converted in parts (cement now, rebar Friday).

**Purchase order** (slice 4, open question 11). Reference `PO-0001` per organization; belongs to the project's company. Vendor, lines (BoQ item or typed description, phase (required), quantity, unit, rate), deliver to (project and area, with a site contact), deliver-by date, payment terms, VAT (on when the vendor is VAT registered; rate from the statutory VAT rule effective on the PO date), subtotal, VAT and total, all `numeric(14,2)` in NGN with the currency stored. Rates are pre-filled from the vendor's latest rate, then the material's latest, then the BoQ rate; a line above its BoQ rate shows the difference. A line not in the BoQ is allowed with "Not in the BoQ".
- Status `draft → approved → partially_received → received → closed`, or `cancelled`. **Send for approval** (or **Issue PO** when no rule applies) runs the approvals engine; while a request waits the PO stays `draft` with "Waiting for approval by Finance". On the last approval it is `approved`, its rates enter the library, and the PDF is ready to download or share (WhatsApp from the phone share sheet). There is no separate *ordered* step.
- **Approved POs don't change.** To order more, raise another PO. **Close PO** ends what's left with a reason (e.g. "10 torn bags not replaced"), releasing it from committed. **Cancel** is allowed only before anything is received, with a reason.
- **Contractor work** uses the same order (open question 13): a work line (e.g. "Roofing works, Blocks A–C", unit `item` or a measured unit), received as *work certified* by quantity or %.

**Goods received** (slice 4, open question 11). Reference `GRN-0001` per organization, against one PO: per line quantity accepted and quantity rejected (with a reason: damaged, wrong item, short), delivery note number, at least one photo of the delivery note, signed for by (a name, default the member). Received on or before today. **More than ordered is refused**: "Only 400 bags are left on PO-0007. Raise another PO for the extra." The PO becomes `partially_received` or `received`; the phase's actual cost, committed cost, the vendor scorecard and the material's "used" share move in the same transaction. **Reverse** (wrong quantities) needs a reason and is refused once Finance has billed against it. Queued offline like a diary entry; on sync the server re-checks what's left on the PO and refuses with the reason if it changed.

## Permissions
From the default table: Projects is **Full** for Owner, Admin and Project manager; **View** for Land & legal, Sales, Facility and Viewer; none for HR. **Finance changes from View to View + Approve** (open question 8), so it can approve POs. Custom roles follow their ticks.

| Action | Needs | Default roles |
|---|---|---|
| See projects, phases, milestones, parcels links, diary, issues, BoQ, budget, rates, vendors, requests, POs, deliveries, activity; preview and download photos and evidence | `projects.view` | Owner, Admin, PM, Land & legal, Sales, Finance, Facility, Viewer |
| Add a project, a diary entry, an issue, a material request, a vendor, a rate or quote, a BoQ item or import; draft a PO; receive goods | `projects.create` | Owner, Admin, PM |
| Edit a project, link parcels, move status, update progress, edit phases and milestones, edit the BoQ, resolve an issue, send a PO for approval or issue it, close or cancel a PO, edit a vendor | `projects.edit` | Owner, Admin, PM |
| Archive or restore a project or vendor; reverse goods received; archive someone else's diary entry | `projects.delete` | Owner, Admin, PM |
| Approve a purchase order | `projects.approve`, and named in the rule's step | Owner, Admin, PM, Finance (as the rules name them) |

The author of a diary entry edits or archives it for 24 hours with `projects.create`. Linking a parcel also needs `land.view` and access to the parcel's company. All checked on the server; company and project limits apply to everything.

## Approvals
One new approvable action (slice 4), registered with the engine (decision 0024):

| Key | Label | Amount | When nobody else can approve | When no rule matches | Excluded |
|---|---|---|---|---|---|
| `projects.po.approve` | Approve a purchase order | Yes: the PO total including VAT, in NGN | `refuse` (money going out) | `run` (small orders are issued at once) | The maker |

- `describe`: title "PO-0007 · Cement, 2,000 bags · BUA Distributors Ltd", the project and company, the lines, VAT and total, the BoQ budget left on each phase after it ("Substructure: ₦18,400,000 left after this PO"), and the vendor's scorecard. Approve button: **Approve ₦21,070,000 PO**.
- `execute` re-checks the PO is still a `draft` and unchanged since the request, and the vendor's registration hasn't expired; otherwise the request expires ("PO-0007 changed after this was asked").
- **Default rules**, written for every organization when slice 4 ships and at sign-up: *Over ₦5,000,000* · step 1 **Finance**; *Over ₦20,000,000* · step 1 **Finance** → step 2 **Owner**; all companies. Under ₦5,000,000 no rule matches, so the PO is issued at once (the PM's "₦5m limit" in the boards is this rule, not a role limit: roles hold no limits, DOMAIN *Approval rule*). Owners can edit them in Approval rules.
- **Nothing else in this brick needs approval** (open question 9): requests, receipts of goods, progress, diary and BoQ changes are reversible or evidential and all in the activity; budget revisions keep the original budget beside the current one.

## User flows
**Create a project (J-PRJ-01, slice 1): 3 clicks plus typing**
1. Projects → **New project** (1), ⌘K "New project", or a parcel's **Start a project on this parcel**. A side sheet opens.
2. Name, company (default: the switcher's, or the only one), type, parcels (optional; location fills from the first), planned start and handover. *More options:* planned units, areas, project manager.
3. **Next** (2): the eight phases with suggested dates; remove any that don't apply.
4. **Create project** (3). The project opens on *Plan & milestones*. Toast "Victoria Gardens Phase 2 created". If a parcel is blocked, the rose banner shows at once.

**Update progress (slice 1): 2 clicks**
Project → **Update progress** (1) → each phase's % (steppers in 5s), tick milestones done (date today, add evidence) → **Save progress** (2). Toast "Progress saved · Superstructure 75% · Undo".

**Log the site diary from a phone (J-PRJ-02, slice 2): 2 taps plus the content**
1. Bottom tab **Diary** (1). *New diary entry* opens with project, area, date and yesterday's worker count filled in; GPS line "Location · 6.4698° N, 3.5852° E · 08:14".
2. Type or tap phrases, adjust workers (−/+), pick a delay if any, **Camera** for photos.
3. **Save entry** (2), or **Save entry (offline)**. Toast "Entry saved" or "Saved on phone · will sync when online · Undo".

**Request materials (J-PRJ-03, slice 4): 3 taps plus quantities**
Phone: Home's **Request materials** or the project's ⋯ (1) → pick BoQ items (quantity left shown), quantities, needed by (2) → **Send request** (3). The sheet says "Goes to Kunle Ojo to order. Estimate at BoQ rates: ₦19,600,000." Toast "MR-0012 sent to Kunle Ojo".

**Raise and approve a PO (J-PRJ-03, slice 4): 3 clicks for the PM, 2 for each approver**
1. Home queue "MR-0012 waiting for a PO" → **Raise PO** (1). *New purchase order* is pre-filled from the request; vendor picked from recent prices for that material (scorecard and last price beside each).
2. Check rates and deliver-by → **Send for approval** (2) → *Why?* → **Send for approval** (3). Or **Issue PO** when under every rule.
3. Approvers approve from Approvals or Home's *Needs attention* (2 clicks each). On the last, the PO is approved and **Download PDF** / **Share** appear.

**Receive goods (J-PRJ-03, slice 4): 3 taps plus quantities**
Home *Today on site* "Delivery due: PO-0007" or the PO → **Receive goods** (1) → accepted and rejected per line (pre-filled with what's left), delivery note number → **Photo of delivery note** (2) → **Save delivery** (3). Toast "GRN-0003 saved · PO-0007 partly received (1,200 of 2,000 bags)".

## Acceptance criteria
**Projects (slice 1)**
- **Given** `projects.create`, **when** I save a project with name, company and dates, **then** it's `planning`, has the eight phases with planned dates inside the project's dates, and `projects.project.created` is audited.
- **Given** a name already used by an active project, **then** "There's already a project called Victoria Gardens Phase 2. Open it" and save is refused.
- **Given** the plan's active-project limit is reached, **then** create is refused with the plan-limit message, and restoring an archived project is refused the same way.
- **Given** a phase or milestone *planned* date outside the project's planned dates, **then** "Pick a date between 5 Jan 2026 and 30 Jun 2027, or change the project's dates."
- **Given** a *forecast* date after the planned handover, **then** it's saved with an amber note "Forecast is after the planned handover (30 Jun 2027)". Refusing it would hide slippage.
- **Given** a project in `planning` without planned dates, **then** it saves; moving it to `approved` asks for both dates.
- **Given** a parcel with an active blocking encumbrance, **when** I link it, **then** it links, and the project shows the rose banner from Land's rule; **given** it's cleared, **then** the banner goes with no change in Projects. An API test proves Projects stores no block.
- **Given** an archived parcel, **then** it isn't offered and linking it by id is refused; **given** Land archives a parcel linked to an open project, **then** it's refused with "Victoria Gardens Phase 2 is built on this parcel. Unlink it or complete the project before archiving."
- **Given** a parcel I can't see (its company is outside my access), **then** the project shows "1 parcel in a company you can't see", never its name.
- **Given** a project with a PO, **when** I change its company, **then** "Projects with purchase orders stay in their company."
- **Given** an open or waiting PO, **when** I archive, **then** "Close or cancel PO-0007 before archiving this project."
- **Given** a member limited to Victoria Gardens Dev. Ltd, **then** lists, detail, ⌘K, Home and the filter show only that company's projects; another company's project id answers "not found".

**Progress and milestones (slice 1)**
- **Given** Update progress, **then** % moves only in 5% steps from 0 to 100; the first move above 0 sets actual start to today; reaching 100 sets actual end; all in one transaction, audited per phase.
- **Given** a milestone marked done with a date in the future, **then** "Enter a date on or before today."
- **Given** a milestone past its planned date and not done, **then** it reads "12 days late", the project reads "Behind · 12 days", and the PM's queue has it.
- **Given** the project is no longer in planning, **then** a milestone's planned date is read-only ("Move the forecast date instead") and moving the forecast keeps the planned date.
- **Given** someone else saved progress since I opened the sheet, **then** save is refused, my input stays: "Kunle Ojo updated progress a moment ago. Check the latest, then save again."

**Site diary and offline (slice 2)**
- **Given** `projects.create` on the project, **when** I save an entry, **then** it's in the project's diary with author, area, workers, delay, photos and location, and `projects.diary.created` is audited.
- **Given** no signal, **when** I save, **then** the entry and photos go to the outbox, the chip reads "1 queued", and closing the app, restarting the phone or the session expiring loses nothing.
- **Given** the connection returns, **then** queued entries sync in order; **given** a sync is retried after a timeout, **then** the server keeps one entry (same phone-made id).
- **Given** another member signs in on the same phone, **then** they see no queued entries of mine and nothing of mine is sent as them.
- **Given** the server refuses a queued entry (project archived, access removed), **then** it stays in the outbox with "Victoria Gardens Phase 2 was archived. Copy your text before removing this entry." and **Copy text**.
- **Given** a photo with no location, **then** it's saved with "No location"; **given** more than 10 photos, **then** "Add up to 10 photos to one entry."
- **Given** a delay reason *Other* without a note, **then** "Say what caused the delay."
- **Given** a date more than 7 days back or in the future, **then** "Pick today or a day in the last week."
- **Given** I'm the author within 24 hours, **then** I can edit or archive (Undo); after 24 hours "This entry is over a day old. Add a new entry to correct it."
- **Given** an issue, **then** it's open until resolved; resolving has Undo and is audited.
- **Given** a member limited to Victoria Gardens Phase 2, **then** the diary, ⌘K, Home and the filter show only it, the filter is a fixed label, and another project's id answers "not found"; a granter can't give a project outside their own access.

**BoQ and budget (slice 3)**
- **Given** an Excel BoQ, **when** I import, **then** nothing saves until **Import**; rows with errors are fixed in the preview; unknown materials can be created or left unlinked; phase budgets equal the imported totals.
- **Given** Undo within 7 days and nothing costed against the import, **then** exactly its rows go; otherwise "Some of these items are on purchase orders, so this import can't be undone."
- **Given** any amount, **then** it's stored `numeric(14,2)` with currency `NGN`, computed with the decimal library; a test sums 600 lines and the phase and project totals match to the kobo.
- **Given** the project moves to `in_construction`, **then** the phase budgets are saved as the original in the same transaction; later changes show "Revised from …" and are audited with before → after.
- **Given** a rate change in the library, **then** no BoQ amount changes; the BoQ shows the difference and "At today's rates".

**Procurement (slice 4)**
- **Given** a material request, **then** no approval is asked; it appears in every project manager's queue for that project, with its estimate at BoQ rates.
- **Given** a PO total (including VAT) over a rule's amount, **when** I send it, **then** the PO stays `draft` until the last approval, in the same transaction becomes `approved`, and `projects.po.approved` is audited with the approvers; **given** a rejection or expiry, **then** it's a draft again with the comment shown.
- **Given** a total under every rule, **then** **Issue PO** approves it at once, audited "No approval needed under ₦5,000,000".
- **Given** nobody but the maker can approve a step, **then** sending is refused before saving: "Nobody else can approve this in Victoria Gardens Dev. Ltd. Ask an owner to add an approver to the rule."
- **Given** an API call that sets a PO `approved` other than through the engine's `execute`, **then** it's refused (test).
- **Given** a vendor whose registration expired, **then** a new PO to them is refused: "Ikeja Piling's COREN registration expired on 1 Oct 2026. Upload the renewed certificate to raise a PO."; from 30 days before, an amber warning only.
- **Given** a vendor without a TIN, **then** the PO shows amber "No TIN for BUA Distributors Ltd. Finance will deduct WHT at the higher rate unless one is added." and isn't blocked.
- **Given** VAT, **then** the rate is the statutory rule effective on the PO date (never a constant), shown with the rate on the PO and PDF.
- **Given** goods received with more than is left, **then** refused: "Only 400 bags are left on PO-0007. Raise another PO for the extra."; rejected quantity needs a reason; at least one delivery-note photo is required.
- **Given** goods received, **then** in one transaction the PO status, the phase's actual and committed cost, and the vendor's scorecard inputs update; `projects.goods.received` is audited.
- **Given** a goods-received reversal after Finance billed it (when Finance ships), **then** "Finance has billed this delivery. Ask finance to reverse the bill first."
- **Given** Close PO with a reason, **then** what's left leaves committed and the PO is `closed`; **given** Cancel after a receipt, **then** "Part of this order has arrived. Close it instead."

**Everywhere**
- **Given** a flag isn't available, **then** its screens, tabs, tiles, queue items, ⌘K entries and procedures are absent ("not found"); `projects` off hides the module, the filter and the land banner on projects.
- **Given** another organization's project, phase, milestone, entry, photo, issue, material, rate, BoQ item, vendor, request, PO or delivery id, **then** "not found" (isolation test extended to every new table).
- **Given** a photo, evidence or certificate preview or download, **then** the server checks `projects.view` and company and project access, then issues a 5-minute link (decision 0025), audited, never cached.
- **Given** 375 px, **then** lists become cards with a chip row and a sticky primary action; sheets are full screen; targets are 44 px.

## Behind the scenes
- **Tables** (organization-scoped, composite keys, `createdAt` / `updatedAt`): `projects` (entity, name, type, status, location, dates, planned units, manager, `archivedAt`), `project_parcels`, `project_areas`, `project_phases` (catalog key, dates, %, budget, original budget), `project_milestones`; `diary_entries` (phone-made id unique per organization, date, area, work, workers, delay reason and minutes lost, location, saved-on-phone and received times, `archivedAt`), `diary_photos` (file and a phone-made thumbnail, taken at, location or none; metadata stripped on the phone; hidden with a reason, never deleted, decision 0032), `project_issues`; `materials`, `material_rates`; `boq_items`; `contacts` with roles (first used here for vendors and contractors; Sales extends it for buyers, architect to confirm) and `vendor_registrations`; `material_requests` and lines; `purchase_orders` and lines; `goods_receipts` and lines; member and invitation project limits. Import jobs for the BoQ (the platform's import framework; this may be its first user).
- **File purposes** (decision 0025): one purpose per use, so each follows its own permission: `milestone_evidence` (slice 1, edit), `site_photo` (slice 2, create), `delivery_note` and `vendor_certificate` (slice 4, create); file types and sizes are set in the plans.
- **Reads from Land:** `blockedParcels` for the banner and Home; parcel name, reference, status and company for the Parcels card. **Change to Land:** its archive procedure calls a Projects check ("linked to an open project").
- **Statutory rule:** `vat.standard_rate` read by effective date from the statutory rules configuration (rule zero). Seed value 7.5% must be confirmed by finance against the Nigeria Tax Act 2025 before `projects.procurement` leaves `internal`. If the rules table doesn't exist yet, this brick creates it with that one rule.
- **Hand-off to Finance** (nothing posted here; no ledger in this brick): each PO's company, vendor (TIN, VAT registered), lines, VAT, total and payment terms; each delivery's accepted quantities and value (Finance's bill is checked against it: "the bill will be checked against 1,990 bags"); actual cost per phase; vendor registration expiry (Finance blocks large payments to expired contractors). The four-step indicator shows "Bill and pay" muted until Finance ships.
- **Audit actions:** `projects.project.created`, `.updated`, `.status_changed`, `.archived`, `.restored`, `.parcel_linked`, `.parcel_unlinked`; `projects.phases.changed`, `projects.progress.updated`, `projects.milestone.created`, `.updated`, `.done`, `.undone`; `projects.diary.created`, `.updated`, `.archived`, `.restored`; `projects.issue.raised`, `.resolved`, `.reopened`; `projects.material.created`, `projects.rate.added`; `projects.boq.imported`, `.import_undone`, `.item_changed`, `projects.budget.baselined`; `projects.vendor.created`, `.updated`, `.archived`, `.registration_changed`; `projects.request.created`, `.cancelled`; `projects.po.created`, `.sent`, `.approved` (with `approvedBy`), `.closed`, `.cancelled`; `projects.goods.received`, `.reversed`; `projects.file.link_issued` (audit log only). Each with a plain-words label and field labels. The project's **Activity** is a TimelineItem side column read from the audit trail.
- **Email:** none new. Approval emails come from the engine. The PO PDF is downloaded or shared, not emailed (vendor email can follow with the Documents brick).
- **PO PDF:** the DocPO layout on the company's letterhead (DocumentLetterhead), with the fixed terms from the board until the Documents brick adds per-project terms text.
- **⌘K:** "New project", "Go to Projects", project search by name; slice 2 "Add diary entry", "Go to Site diary"; slice 3 "Go to Material rates", "Import BoQ"; slice 4 "Request materials", "New purchase order", "Receive goods", PO and vendor search by reference or name.
- **Performance:** Home's project tiles, queue items, panels and the top-bar project filter are lazy chunks, loaded after the shell; their reads are one Home query per slice. The diary form is a small route chunk cached on the phone.
- **No AI.** Voice diary (`ai.site_diary_voice`), overrun warnings (ProjectDetailAI) and price anomaly flags are the AI add-on; the manual forms here are their manual paths.

## Role homes (release plan §8)
Everything follows the company and project filters: *All projects* shows the member's projects with a per-project line in tiles; one project shows only it. Queue items aren't ticked off; they leave when the record changes (as in Land).

| Home | Adds | Slice |
|---|---|---|
| **PM** tile 1 | **Project progress**: the chosen project's % ("46% · Plan 52% · 12 days behind"); with several, the furthest behind ("Victoria Gardens Ph 2 · 46%") and "1 of 3 behind plan". Before any project: "Create your first project". | 1 |
| **PM** tile 2 | **On site today**: workers from today's entries; "Yesterday 38 · 2 delays this week"; none yet: "No diary yet today" → **Add diary entry** | 2 |
| **PM** tile 3 | **POs in approval**: total waiting ("₦21.1M"); "PO-0007 with Olumide Bankole" | 4 |
| **PM** tile 4 | **Open issues**: count; "1 safety, 2 quality" | 2 |
| **PM** queue | "Roof slab · Block C is 12 days late" → **Update progress** (planned date) · "Practical completion due in 5 days" → **Update progress** · "Court order on Plot 22 blocks new sales on Lekki Pearl" (blocker) → **View parcel** · *(slice 2)* "No diary yesterday on Victoria Gardens Ph 2" → **Add diary entry** · "Safety issue open 3 days · scaffold, Block B" → **Open issue** · *(slice 4)* "MR-0012 waiting for a PO · needed by 1 Dec" → **Raise PO** · "Delivery due today · PO-0007, 2,000 bags cement" → **Receive goods** · "PO-0007 rejected by Aisha Bello" → **Open PO** · "Ikeja Piling's COREN expires in 17 days" → **Open vendor** | 1, 2, 4 |
| **PM** panels | **Milestones next 30 days** (milestone, project, date, late in amber). **Today on site**: today's diary entries and deliveries due, per project (slice 4 adds deliveries). | 1, 2, 4 |
| **PM** phone | Tabs **Home · Diary · Projects · Documents** (+ More); sticky **Add diary entry**; **Request materials** (slice 4); the outbox chip | 2, 4 |
| **Site engineer** (Halima) | The PM home, filtered to her one project (fixed label) | 2 |
| **MD** tile | **Project completion**: budget-weighted % across active projects; "5 active · 2 behind plan" (open question 16) | 1 (default weights), 3 (budget weights) |
| **MD** Needs attention | "Roof slab · Victoria Gardens Block C · 12 days late" (delayed milestone, over 7 days late) → **Open project**. PO approvals arrive through the approvals engine, as every approval does. | 1 |
| **MD** panel | **Budget variance**: per project, actual + committed against budget, rose when over | 3 |

## UI copy
| Where | Copy |
|---|---|
| List | Title "Projects" · subtitle "4 active · 1 in planning · 1 behind schedule" · **New project** · chips "All", "In construction", "Behind", "Planning", "Completed", "Archived" · search "Search projects" · columns Project · Company · Phase · progress · Budget (slice 3) · Next milestone · PM |
| Empty | "No projects yet. A project holds a development's phases, progress, site diary and purchases." → **New project** |
| Filtered empty | "No projects match these filters." → **Clear filters** |
| Create / edit | "New project" / "Edit project" · "Project name", "Company", "Type", "Parcels", "Location", "Planned start", "Planned handover", "More options", "Planned units", "Areas", "Project manager" · "Areas are places on site you'll log work against, like Block A or Zone 1." · **Next** · **Create project** · **Save project** |
| Status labels | "Planning" (slate) · "Approved" (blue) · "In construction" (blue) · "Completed" (emerald) · "Handed over" (slate) · "Archived" (slate) · schedule "On track" (blue) · "Behind · 12 days" (amber) |
| Detail | Tabs "Plan & milestones", "Site diary", "Issues", "BoQ", "Budget vs actual", "Purchases" · header **Update progress**, ⋯ **Add diary entry**, **Raise PO**, **Edit project**, **Edit phases**, **Start construction**, **Archive** · facts "Progress", "Budget used", "Committed", "Planned units", "Handover" |
| Parcels card | "Built on Plot 22, Folu Ayo · P-0012 · Titled" · **Link parcel** · "No parcel linked. Link the land this project sits on." · "Plot 22 isn't acquired yet." |
| Banner | "Court order on Plot 22, Folu Ayo · new sales on this project's units are blocked until it's cleared. Building work isn't affected." → **View parcel** · amber "Plot 22 is mortgaged · sales aren't blocked" (no lender named: DOMAIN shows the holder only to Land & title editors) |
| Progress | "Update progress" · "Victoria Gardens Phase 2 · each change is added to the project's history" · "Superstructure · 75% · planned 80% by today" · "Mark done", "Done on", "Evidence" · **Save progress** |
| Milestones | "Roof slab · Block C · 30 Nov → 12 Dec · 12 days late" · "Done 28 May 2026" · **Add milestone** · "Forecast date" |
| Diary (phone) | "New diary entry" · "Where", "Work done", "Workers on site", "Yesterday: 38", "Any delays?", "None", "Weather", "Materials", "Labour", "Power", "Funding", "Approvals", "Other", "Time lost", "Photos", "Camera", "Report an issue" · "Location · 6.4698° N, 3.5852° E · 08:14" / "Location not available" · "Photos are compressed to save data." · **Save entry** / **Save entry (offline)** |
| Offline | Banner "No signal. Entries save on this phone and sync when you're back online." · chip "2 queued" · queue sheet "Waiting to sync" · "Diary · Block C · 2 photos · 3.1 MB" · **Try again** · sign-out dialog "2 entries haven't synced" "If you sign out, they stay on this phone until you sign in again." **Sign out anyway** |
| Diary feed | "Today, 07:42 · Halima Yusuf · Block C" · "42 workers" · "Delay: materials · full day" · "Saved offline · synced 18:02" · "Logged on 2 Dec for 30 Nov" |
| Issues | "Open issues" · "Safety", "Quality", "Other" · **Resolve** · "Resolved by Kunle Ojo, 1 Dec 2026" · empty "No open issues on this project." |
| BoQ (slice 3) | **Import BoQ** · **Add item** · columns Item · Unit · Qty · Rate · Used · Amount · "₦9,800 · ↑ 14.0% since BoQ" · "At today's rates: +₦38,400,000" · empty "No BoQ yet. Import the QS's Excel file or add items." → **Import BoQ** |
| Budget (slice 3) | "Budget", "Committed", "Actual", "Remaining" · "₦2,100,000,000 of ₦3,100,000,000 · ₦186,000,000 committed" · "Revised from ₦3,050,000,000" |
| Rates (slice 3) | Title "Material rates" · subtitle "Latest price paid or quoted against each BoQ rate." · **Add quote** · columns Material · Unit · Latest · BoQ rate · vs BoQ · Source |
| Vendors (slice 4) | Title "Vendors and contractors" · subtitle "18 vendors · 2 registrations expire in 30 days" · **Add vendor** · columns Vendor · Trade · Registration · Score · Open POs · Status · "Registration expires 12 Dec 2026" · "Not enough history" |
| Request (slice 4) | "Request materials" · "Needed on site by" · "Goes to Kunle Ojo to order. Estimate at BoQ rates: ₦19,600,000." · **Send request** · "Waiting for a PO" · **Raise PO** · **Cancel request** |
| PO (slice 4) | "New purchase order" · "Vendor", "Deliver to", "Deliver by", "Payment terms", "VAT 7.5%" · "Over ₦20,000,000: Finance, then Owner approve." / "Under ₦5,000,000: issued at once." · **Send for approval** / **Issue PO** · "Waiting for approval by Finance" · **Download PDF** · **Share** · **Receive goods** · **Close PO** · **Cancel PO** · steps "Material request", "Purchase order", "Goods received", "Bill and pay" |
| Goods received (slice 4) | "Receive goods · PO-0007" · "Accepted", "Rejected", "Why rejected", "Delivery note number", "Photo of delivery note", "Signed for by" · **Save delivery** |
| Toasts | "Victoria Gardens Phase 2 created" · "Progress saved · Undo" · "Roof slab marked done · Undo" · "Entry saved" · "Saved on phone · will sync when online · Undo" · "2 entries synced" · "Issue resolved · Undo" · "BoQ imported · 612 items · Undo" · "MR-0012 sent to Kunle Ojo" · "Sent to Aisha Bello for approval" · "PO-0007 issued" · "GRN-0003 saved" · "Project archived · Undo" |
| Errors | "Pick a date between 5 Jan 2026 and 30 Jun 2027, or change the project's dates." · "Say what caused the delay." · "Add up to 10 photos to one entry." · "Pick today or a day in the last week." · "Only 400 bags are left on PO-0007. Raise another PO for the extra." · "Add a photo of the delivery note." · "Close or cancel PO-0007 before archiving this project." · "Upload paused. It will continue when you're back online." |
| Permission | "Only project managers can update progress. Ask your organization owner." |
| Approval (engine) | Title "PO-0007 · Cement, 2,000 bags · BUA Distributors Ltd" · "Substructure: ₦18,400,000 left after this PO" · **Approve ₦21,070,000 PO** |

## Seed data (golden thread)
Organization Vento Homes Ltd; figures follow the golden thread where it differs from the boards (owner's constraint):
- **Victoria Gardens Phase 2** · Victoria Gardens Dev. Ltd · on **P-0009 Victoria Gardens tract** (titled) · Ajah, Eti-Osa, Lagos · residential estate · planned units 60 (Blocks A–C as areas) · PM Kunle Ojo · `in_construction` · eight phases `site_prep` to `handover` · BoQ imported from the QS's Excel (about 600 items) totalling **₦3,100,000,000** · site prep 100%, substructure 100%, superstructure 75% · roof slab milestone Block C 12 days late.
- **Kunle Ojo**: his seeded limit to Parkview is lifted, so he is PM of all four projects (tests that relied on it move to Funmi Akande).
- **Halima Yusuf**: `project_manager` limited to Victoria Gardens Phase 2. Diary entries for the past two weeks, two logged offline and synced; a **two-day delay** with reason `materials` (two entries, each a full day lost); one open safety issue.
- **MR-0012**: Halima requests **2,000 bags of cement** (no approval needed). **PO-0007** to BUA Distributors Ltd at ₦9,800 a bag: ₦19,600,000 + VAT ₦1,470,000 = **₦21,070,000**, over ₦20m, so Aisha approves step 1 and Olumide step 2. Received in **two deliveries** (GRN-0003: 1,200 bags; GRN-0004: 800 bags); PO `received`; substructure actual moves by ₦19,600,000.
- **Parkview Residences** · Parkview Residences SPV Ltd · on P-0015 (mortgaged to Sterling Bank, not blocking: amber note) · finishing.
- **Lekki Pearl** · Lekki Pearl Estates Ltd · on P-0012 (caveat cleared: no banner) · substructure.
- **Abuja Heights** · Victoria Gardens Dev. Ltd · on P-0018 Idu family land (active caveat: rose banner) · `planning`.
- Vendors: BUA Distributors Ltd, African Steel Mills, Lekki Building Supplies, Lagos Roofing Co. (COREN, valid), Bayo Finishes Ltd (CORBON, expiring), Ikeja Piling Services (COREN, expired). Material rates for cement, Y12 rebar, sharp sand, granite, blocks, roofing sheets and diesel with six months of history.

## Departures from the approved designs
| Screen | Change | Why |
|---|---|---|
| Projects, ProjectDetail | Eight phases named from DOMAIN (Substructure, External works added); budget ₦3.1bn in seed; "Company" not "Entity"; no *Sales* (units sold) column until Sales; no saved views or column chooser | DOMAIN and golden thread; decision 0018; nothing extra |
| ProjectDetail | Tabs Plan & milestones, Site diary, Issues, BoQ, Budget vs actual, Purchases; no units, permits or documents tabs (Sales, Compliance, Documents add them); milestone "triggers stage payments" column hidden (R2); header primary **Update progress** (not "Update milestone"); no AI warning (add-on) | Release plan; one sheet for phases and milestones |
| ProjectDetail (BoQ) | No **Apply new rates**: the BoQ shows "At today's rates" only | A new rate must never change the budget silently |
| ProjectDetail (Contractors & POs) | No contract value, paid or retention: Purchases lists POs and deliveries | Payments and retention are Finance's; contracts are Documents (R3) |
| ContractorProfile, Contractors | One *Vendors and contractors* list; no CAC "verified", insurance, bank account, payments, WHT or contracts; scorecard is on time, price and quality worked out from POs (no safety or paperwork reviews); no **Request renewal** or **Contact** | Finance owns bank, WHT and payments; no verification provider; computed scorecard (open question 15) |
| MaterialRequest | No **Reject** (the PM cancels with a reason); estimate shown at BoQ rates | Requests need no approval (open question 8) |
| POCreate | Quote comparison comes from the rates library (latest per vendor), no separate quotes record; "Your limit (PM)" becomes the rule that applies ("Over ₦20,000,000: Finance, then Owner approve.") | Roles hold no limits; one source of approvers (0024) |
| PODetail | Status "Approved" (no *ordered*); *Billed* and *Paid* tiles muted until Finance | Open question 11; Finance brick |
| GoodsReceived | "Signed for by" is a name, the record is by the member; no automatic short-delivery note to the vendor | No storekeeper role; the vendor note is Finance's |
| DocPO | Payment terms line has no "less WHT 2%" until Finance shows WHT | WHT is Finance's rule |
| SiteDiaryMobile | Delay chips add Weather (for Rain), Funding and Approvals; time lost as chips; issue in the entry; phone tabs Home · Diary · Projects · Documents | PRODUCT and J-PRJ-02 reasons; four tabs per role (DESIGN-NOTES) |
| HomePM | Second panel *Today on site* (not *Material use vs BoQ*, which moves into the BoQ's *Used* column); queue items leave when the record changes (no tick-off); "waiting to sync" is the outbox chip, not a queue row; no valuation or permit items (Finance, Compliance) | Release plan §8; Land's precedent; queue holds server data |
| ExecutiveHome | Project completion tile (open question 16); budget variance includes committed | Owner's decision needed; committed is what the MD can still stop |
| Shell | Project filter shown on Home too | Release plan §8 overrides the designer's note that Home shows the company filter alone |

## Screens this spec touches
Rows in `docs/design/SCREENS.md` (Design `–` where none, Status `todo`) to add or update when built:

| Screen | Board | Slice | What changes |
|---|---|---|---|
| Projects list | Projects, ProjectsMobile | 1 | New; columns per this spec |
| Project detail (tabs per this spec, activity column) | ProjectDetail, ProjectDetailMobile | 1–4 | New; tabs arrive by slice |
| Create / edit project (two steps: details, phases) | – | 1 | New, `pattern` (stepped sheet) |
| Link parcel sheet and project banner | – | 1 | New, `pattern` |
| Update progress sheet (phases and milestones) | – | 1 | New, `pattern` |
| Milestone sheet (add, edit, mark done with evidence) | – | 1 | New, `pattern` |
| Edit phases sheet | – | 1 | New, `pattern` |
| Project filter (top bar) | – | 1 | New, `pattern`; changes the App shell row |
| Onboarding step 3: first project (without units until Sales) | Onboarding | 1 | Changed |
| Parcel detail: "In development · {project}" and **Start a project on this parcel** | ParcelDetail | 1 | Changed (Land row) |
| Site diary quick entry (phone, offline) | SiteDiaryMobile | 2 | New |
| Site diary entry (one page, `/diary/new`, on phone and desktop; entry details in a sheet over the feed) and feed on the project | ProjectDetail (feed only) | 2 | New |
| Site diary page (all my projects) | – | 2 | New row, `pattern` |
| Offline outbox chip and queue sheet; sign-out warning | OfflineBanner | 2 | New, `pattern` |
| Issues tab and issue sheet | – | 2 | New row, `pattern` |
| Team: invite and member access with projects | – | 2 | Changed (Team rows) |
| Material rates library, Add quote sheet | MaterialRates, MaterialRatesMobile | 3 | New |
| BoQ editor and import (ImportSteps) | ProjectDetail (BoQ table only) | 3 | New |
| Budget vs actual tab | ProjectDetail | 3 | New |
| Vendors and contractors list, vendor profile, vendor sheet | Contractors, ContractorProfile (+Mobile) | 4 | New; replaces the "Vendors list and scorecard" row |
| Material request (phone sheet and detail) | MaterialRequest, MaterialRequestMobile | 4 | New |
| New purchase order, PO detail | POCreate, PODetail (+Mobile) | 4 | New |
| Goods received (phone and desktop) | GoodsReceived, GoodsReceivedMobile | 4 | New |
| Purchase order PDF | DocPO | 4 | New |
| Approval detail for a PO (engine's describe) | Approvals | 4 | Changed (new action) |
| Role homes: Project manager, site engineer, MD | HomePM, HomePMMobile, ExecutiveHome | 1–4 | Tiles, queue items, panels |
| ⌘K | – | 1–4 | Projects, diary, rates, procurement entries and search |
| Construction progress gallery, milestone billing, voice diary, overrun warnings | BuyerPortalMobile, VoiceDiaryMobile, ProjectDetailAI | – | Unchanged; later bricks |

## Journeys
- **J-PRJ-01** · Parcels are optional; the parcel's status isn't set (the parcel shows "In development" from the link); phases are the eight from the catalog; BoQ import and phase budgets are slice 3; a blocked parcel shows the banner, a non-acquired one a note. Test `e2e/projects/create-project.spec.ts`.
- **J-PRJ-02** · Delay reasons weather, materials, labour, power, funding, approvals, other; one worker total (trades with HR, R4); time lost as chips; issues inside the entry; "Share with buyers" moves to the Buyer portal brick; voice is the AI add-on; edits by the author for 24 hours; the outbox is per person and survives restarts; attendance feeding pay is R4. Test `e2e/projects/site-diary-offline.spec.ts`.
- **J-PRJ-03** · A request needs no approval and goes to the project's PMs; PO approval comes from amount rules (over ₦5m Finance; over ₦20m Finance then Owner); no "Mark as ordered": approved is issued, PDF downloaded or shared; over-receipt is refused; the vendor bill is J-FIN-06; price anomaly flags are AI. Test `e2e/projects/purchase-order.spec.ts`.
- **J-PRJ-04** · Unchanged, R2.
- **Golden thread** · Step 5: "A two-day delay is logged with reason `materials`" becomes two entries, each a full day lost. Step 6: replace "under Kunle's ₦5m limit, so it goes straight to purchasing" with "requests need no approval, so it goes straight to Kunle. His PO is ₦21,070,000 with VAT, so Aisha then Olumide approve it." (2,000 bags at ₦8,600–₦9,800 is ₦17m–₦21m, never under ₦5m.)
- **J-ONB-02** (invite) · Access can be limited to projects (slice 2).

## Domain changes (`docs/DOMAIN.md`)
- **Project:** add: always under one company, changeable only before its first PO; parcels optional; location, planned units, areas, project manager; status moved by a person, forward or back; *behind schedule* as defined here; **active** (for the plan limit) = not archived and not handed over; archive refused while a PO is open or waiting.
- **Phase:** fixed catalog of eight in order with labels; removable only at 0% with nothing costed; % in 5% steps set by the PM; actual start and end from %; default weights; project % weighted by budget once a BoQ exists.
- **Milestone:** replace "can trigger buyer instalments" with "(R2) can trigger …"; add planned (baseline) and forecast dates, worked-out status `scheduled`, `due_soon`, `late`, `done`; evidence optional.
- **BoQ:** amounts before VAT; original budget kept at construction start; import with 7-day undo.
- **Material rate:** organization-wide; sources `po`, `quote`, `manual`; never changes a BoQ or PO.
- **Contractor / vendor:** one contact with roles `vendor`, `contractor`; optional registration (`coren`, `corbon`, `arcon`, `other`) with expiry; expired refuses new POs, warning 30 days before; bank details and payments are Finance's.
- **Vendor scorecard:** replace with "worked out from POs and deliveries: on time, price against the rates library, quality (share accepted); shown from 3 POs".
- **Material request:** new detail: reference `MR-0001`; `open → ordered / cancelled`; no approval.
- **Purchase order:** status `draft → approved → partially_received → received → closed`, or `cancelled` (drop `ordered`); reference `PO-0001`; belongs to the project's company; VAT from the statutory rule; approved POs don't change; over-receipt refused.
- **Goods received** (new term): reference `GRN-0001`; accepted and rejected quantities, delivery-note photo; moves actual and committed cost; reversal refused once billed.
- **Committed cost / actual cost** (new terms): as defined in *Budget vs actual*.
- **Site diary entry:** delay reasons `weather`, `materials`, `labour`, `power`, `funding`, `approvals`, `other` with time lost; one worker total; dated up to 7 days back; author edits for 24 hours; photos keep only GPS and time.
- **Issue** (new term): `safety`, `quality`, `other`; `open → resolved`.
- **Offline queue / outbox** (new term): per person, survives restarts, each entry synced once.
- **Land parcel:** `in_development` is shown from a project link, not stored; archiving refused while linked to an open project.
- **Access limit:** "The entities or projects a member is limited to"; a project limit acts as a limit to those projects' companies outside Projects.
- **Approvable action:** add *Approve a purchase order* (amount, refuses when nobody else can approve, runs when no rule matches). **Approval rule:** add the two default PO rules.
- **Permission defaults:** Finance gets Approve in Projects.

## Out of scope
- Construction-linked plans and milestone billing (R2, J-PRJ-04); IFRS 15 progress inputs (R3).
- Vendor bills, WHT, retention, payments, vendor bank accounts and the ledger (Finance, J-FIN-06).
- Units, blocks as sales inventory, prices and the units tab (Sales).
- Permits per project (Compliance); contract register, e-signature and per-project PO terms (Documents).
- Progress photos in the buyer portal and "Share with buyers" (Buyer portal brick).
- Site workers, attendance by trade and daily-rate pay (HR, R4).
- Boundaries, maps, geofencing photos to the site (Land slice 3 and later).
- Foreign-currency POs (imports); quotes as their own records; email to vendors.
- Voice diary, overrun predictions, price anomaly flags (AI add-on).
- Exports (budget vs actual is a Reports export); Gantt editing by drag.

## Open questions (decided)
The owner accepted every recommendation on 30 Nov 2026. The slice 1 plan's own questions were accepted with them.

1. **Slice order.** *Recommended:* projects and plan → **site diary with the offline queue** → BoQ, rates and budget → vendors and procurement. The diary needs only a project, so it comes second, as the owner asked; procurement is last because a PO costs against a BoQ line and a phase and needs vendors. Each slice is useful alone.
2. **Phases.** The boards show seven (Site preparation, Foundation, Superstructure, Roofing, MEP, Finishing, Handover); DOMAIN and the golden thread have eight with Substructure and External works. *Recommended:* the **eight from DOMAIN** as a fixed catalog ("Substructure" covers foundations), any can be removed, no custom phases in v1 (milestones carry the detail).
3. **How % complete is measured.** *Recommended:* the PM sets each phase's % in 5% steps (one sheet, 2 clicks); the project % is weighted by phase budgets once a BoQ exists, else by default weights (site prep 5, substructure 15, superstructure 30, roofing 10, MEP 15, finishing 15, external works 7, handover 3). No milestone weights.
4. **Can a project exist without a parcel?** Onboarding's first project has none, and PMs often start before Land is entered. *Recommended:* **yes**, with "No parcel linked" on the project; the Sales spec decides whether selling needs one (the sales block can only bite through a parcel).
5. **Parcel status `in_development`.** Storing it would overwrite *Titled*, which Land sets automatically. *Recommended:* **don't store it**; the parcel shows "In development · {project}" from the link (DOMAIN change).
6. **Archived and encumbered parcels.** *Recommended:* archived parcels can't be linked, and Land refuses archiving a parcel linked to an open project; encumbered parcels can be linked, the project shows Land's banner (sales blocked, building not), and nothing is copied (0027).
7. **Project access limits.** The golden thread limits Halima "to Victoria Gardens", but access limits today are by company only. *Recommended:* add **limits to projects** in slice 2 (invite and member access); outside Projects a project limit acts as a limit to those projects' companies; the filter shows her project as a fixed label. Architect writes the decision record.
8. **Who approves what in procurement.** The boards and golden thread speak of "Kunle's ₦5m limit", but roles hold no limits and 2,000 bags of cement cost ₦17m–₦21m. *Recommended:* **requests need no approval**; POs use amount rules: **over ₦5m Finance; over ₦20m Finance then Owner**; under ₦5m issued at once; Finance gets **Approve in Projects**; the golden thread's step 6 is corrected as in *Journeys*.
9. **Budget revisions.** The board shows a budget change "Approved by Aisha Bello"; the release plan's list of approvals doesn't include it. *Recommended:* **no approval in R1**: the original budget is kept at construction start, every change is audited and the page shows "Revised from …". Add an approval later if banks or customers ask.
10. **VAT on POs and costs.** *Recommended:* VAT from the statutory rule (seed 7.5%, finance confirms against the Nigeria Tax Act 2025 before procurement leaves `internal`), on per PO from the vendor's VAT registration; the approval amount includes VAT; budget and actual are compared **before VAT**, and Finance decides later whether irrecoverable input VAT is cost.
11. **PO lifecycle.** *Recommended:* drop *ordered* (approved means issued; the PDF is downloaded or shared, no vendor email yet); approved POs don't change (raise another PO, or **Close PO** with a reason); **over-receipt is refused** (J-PRJ-03 said warn) because it would spend more than was approved; goods received can be queued offline in slice 4 and are re-checked on sync.
12. **Delay reasons and time lost.** The board shows None, Rain, Materials, Power, Labour, Other; J-PRJ-02 and PRODUCT name weather, funding and approvals. *Recommended:* **weather, materials, labour, power, funding, approvals, other**, with time lost as 1 h, 2 h, half day, full day or hours typed.
13. **Diary details.** *Recommended:* one worker total (trades come with HR); dated today or up to 7 days back; the author edits or archives for 24 hours, then corrections are new entries; issues live inside the diary; **Share with buyers** waits for the Buyer portal brick; contractor work uses the PO flow with work lines received as "work certified" (the contract register stays R3).
14. **Contractor registration.** *Recommended:* optional, any of COREN, CORBON, ARCON or other; amber from 30 days before expiry; once expired, **new POs to that vendor are refused** until a renewed certificate is uploaded; blocking large payments is Finance's rule using the same expiry.
15. **Scorecard and plan limit.** *Recommended:* the scorecard is **worked out only** (on time, price against the rates library, share accepted), from 3 POs, with no manual site reviews in v1; for the plan limit, an **active project** is one not archived and not handed over.
16. **Navigation and Home.** *Recommended:* PM phone tabs **Home · Diary · Projects · Documents** with a new *Site diary* nav entry (the board's five tabs break the four-tab rule); the project filter shows on Home, Site diary and project pages, hidden on organization-wide pages, loaded lazily; the MD's tiles take **Project completion** in place of *Cash across companies*, because the *Cash by entity* panel already shows cash with its breakdown (as on the board); onboarding step 3 asks only the first project's name and location (with **Skip for now**), and Sales adds unit types to it.
