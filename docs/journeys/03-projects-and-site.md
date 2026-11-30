# Projects and site

Spec: [projects-and-site](../specs/projects-and-site.md). Slice 1 (projects, phases, milestones, progress, the project filter and the home parts) is built behind the `projects` feature (internal); the diary is slice 2, the BoQ and budget slice 3, procurement slice 4.

## J-PRJ-01 · Create a project with phases (budget and BoQ in slice 3)
**Who / how often:** Project manager (Kunle Ojo), per new project.
**Starts from:** *Projects list* → **New project**, ⌘K **New project**, the *Project progress* tile's "Create your first project" on Home, or a parcel's ⋯ **Start a project on this parcel** (also in ⌘K on the parcel's page), which opens New project with that parcel chosen, its state, LGA and area filled in and its company picked (`/projects?sheet=new&parcel=…`); Cancel returns to the parcel.

**Steps**
1. Projects → **New project** (1). *New project* opens as a side sheet (full screen on phones), held in the address (`?sheet=new`), so Back closes it. Step 1 of 2: **Project name** ("Victoria Gardens Phase 2"; a name already used shows "There's already a project called … Open it"), **Company** (the switcher's, else the only one), **Type** (Residential estate by default), **Parcels** (optional: search by name or reference; each shows its notes, "Held by Victoria Gardens Dev. Ltd, not Lekki Pearl Estates Ltd.", "Isn't acquired yet.", "Encumbered · blocks new sales", "Already on Parkview Residences"; the first one fills an empty location), **State**, **LGA**, **Area or town**, **Planned start**, **Planned handover** (both can wait while the project is in planning). *More options:* **Planned units**, **Areas** ("Areas are places on site you'll log work against, like Block A or Zone 1."), **Project manager** (you by default).
2. **Next** (2). Step 2 of 2: the eight phases from Site preparation to Handover, with dates suggested across the plan by each phase's usual share of the work; untick any that don't apply, change dates, or **Suggest dates** again.
3. **Create project** (3). The project opens on *Plan & milestones*. Toast "Victoria Gardens Phase 2 created". If a linked parcel has a blocking claim, the rose banner shows at once.
4. *(Slice 3.)* BoQ import and phase budgets.

**Behind the scenes:** status `planning`; the phases kept, with planned dates inside the project's dates; parcels linked as rows (the parcel's own status isn't changed; its page shows "In development · Victoria Gardens Phase 2" beside the status, linking to the project, for open projects only (planning, approved, in construction); projects in companies the viewer can't see are counted, never named: "and 1 more in a company you can't see"); `projects.project.created` audited; the plan's project limit checked.
**Watch for:** a phase date outside the project's dates ("Keep phase dates between the planned start and handover"); a name already used; the plan's limit; a parcel in another company or not yet acquired links with its note; an encumbered parcel links and the banner comes from Land's rule, and goes when Land clears it.
**Target:** 3 clicks plus typing, under 2 minutes. **Test:** `e2e/projects/create-project.spec.ts`, `e2e/land/start-project.spec.ts` (tester) **Status:** built (slice 1, without the BoQ)

## J-PRJ-05 · Keep a project's progress current
**Who / how often:** Project manager (Kunle Ojo), weekly per project.
**Starts from:** the project's **Update progress** (sticky on phones), ⌘K **Update progress** on the project's page, or a late or due milestone in Home's queue.

**Steps**
1. **Update progress** (1). The sheet reads "Victoria Gardens Phase 2 · each change is added to the project's history". Each phase shows "Superstructure · 75% · planned 70% by today" with − and + in 5% steps; its milestones not yet done can be ticked **Mark done** with **Done on** (today) and **Evidence** (photos or PDFs, uploaded as dropped).
2. **Save progress** (2). Toast "Progress saved · Superstructure 80% · Undo" for 2 minutes.

**Behind the scenes:** one transaction: phase %, actual start (first move above 0) and end (100%), the project % (weighted by the default weights), milestones done with their evidence; one audit event per change under one save id. **Undo** by the same person within 2 minutes, before anyone else changes the plan, restores exactly that save.
**Watch for:** someone else saved first: "Kunle Ojo updated progress a moment ago. Check the latest, then save again." with **Check the latest**, and what you entered stays; a done date in the future: "Enter a date on or before today."; offline: **Save progress** is off with "You're offline…"; a milestone done by mistake is reopened from its sheet with *What happened*.
**Target:** 2 clicks. **Test:** `e2e/projects/update-progress.spec.ts` (tester) **Status:** built (slice 1)

## J-PRJ-02 · Log a site diary entry from site
**Who / how often:** Site engineer, daily, on a phone, often with no signal.
**Starts from:** Mobile bottom nav "Diary", or the Site home.

**Steps**
1. *Site diary quick entry:* project pre-selected (last used), date today. Work done (text or voice), workers on site (count by trade), issues.
2. "Delay today?" toggle → reason (`weather`, `materials`, `funding`, `approvals`, `labour`, `other`) and hours lost.
3. Add photos from the camera; GPS and time captured automatically.
4. "Save entry". If offline: saved to the outbox with a "Will sync when online" badge.

**Behind the scenes:** photos compressed on the device before upload; entry appears in the project feed and, if marked "Share with buyers", in the buyer portal's progress gallery; attendance feeds site-worker pay.
**Done when:** the entry is in the project's diary feed.
**Watch for:** photos without GPS (allowed, flagged); two entries for the same day (allowed, grouped); sync conflict (keep both).
**Target:** under 30 seconds: location, yesterday's worker count and common phrases are pre-filled; every target ≥ 44px. **Test:** `e2e/projects/site-diary-offline.spec.ts` **Status:** draft

## J-PRJ-03 · Request materials, raise and receive a PO
**Who / how often:** Site engineer requests; PM orders; weekly.

**Steps**
1. Site engineer: *Material request:* items and quantities from the BoQ, needed-by date. Submit. Requests under the PM's limit (default ₦5m) go straight to purchasing, and the sheet says so before sending.
2. PM: opens the request, "Create purchase order", picks a vendor (scorecard shown), prices pre-filled from material rates. Submit for approval.
3. Approver (per approval rules and amount): approves from the *Approvals inbox*. PO status `approved` → "Mark as ordered" → PO PDF sent to the vendor.
4. On delivery: *Goods received:* quantities received per line, photo of the waybill. PO becomes `partially_received` or `received`.

**Behind the scenes:** received value updates the phase's actual cost and budget variance; vendor scorecard updates (timeliness, price vs library); a vendor bill can be created from the PO (J-FIN-06); price far above the library rate raises an anomaly flag.
**Watch for:** over-receipt (warn); cancelled PO after partial receipt; PO for a vendor with missing TIN (WHT warning); a contractor whose COREN/CORBON registration has expired can't get new contracts or large payments (warning from 30 days before). The same four-step indicator (request → order → receive → bill) shows on each screen.
**Test:** `e2e/projects/purchase-order.spec.ts` **Status:** draft

## J-PRJ-04 · Complete a milestone that bills buyers
**Who / how often:** PM, at each construction-linked milestone.
**Starts from:** *Project detail* → phases timeline.

**Steps**
1. Milestone → "Mark complete": date, evidence (photos, engineer's certificate).
2. If construction-linked plans depend on it, the dialog shows "This makes 23 instalments due (₦412,500,000). Buyers are notified." Confirm.

**Behind the scenes:** linked instalments move to `due` with due date = completion date + plan terms; buyer notifications sent; phase % complete updated; revenue recognition input updated.
**Watch for:** un-completing a milestone after instalments were paid (blocked; needs a correction flow with approval).
**Test:** `e2e/projects/milestone-billing.spec.ts` **Status:** draft
