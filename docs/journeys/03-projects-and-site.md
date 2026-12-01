# Projects and site

Spec: [projects-and-site](../specs/projects-and-site.md). Slice 1 (projects, phases, milestones, progress, the project filter and the home parts) is built behind the `projects` feature (internal); slice 2 (the site diary, issues, the offline queue and project access limits) is built behind `projects.site_diary` (internal); the BoQ, material rates and budget vs actual are slice 3 behind `projects.costs` (internal: the screens in PR 3, the Excel import in PR 4), procurement slice 4.

## J-PRJ-01 · Create a project with phases (budget and BoQ in slice 3)
**Who / how often:** Project manager (Kunle Ojo), per new project.
**Starts from:** *Projects list* → **New project**, ⌘K **New project**, the *Project progress* tile's "Create your first project" on Home, or a parcel's ⋯ **Start a project on this parcel** (also in ⌘K on the parcel's page), which opens New project with that parcel chosen, its state, LGA and area filled in and its company picked (`/projects?sheet=new&parcel=…`); Cancel returns to the parcel.

**Steps**
1. Projects → **New project** (1). *New project* opens as a side sheet (full screen on phones), held in the address (`?sheet=new`), so Back closes it. Step 1 of 2: **Project name** ("Victoria Gardens Phase 2"; a name already used shows "There's already a project called … Open it"), **Company** (the switcher's, else the only one), **Type** (Residential estate by default), **Parcels** (optional: search by name or reference; each shows its notes, "Held by Victoria Gardens Dev. Ltd, not Lekki Pearl Estates Ltd.", "Isn't acquired yet.", "Encumbered · blocks new sales", "Already on Parkview Residences"; the first one fills an empty location), **State**, **LGA**, **Area or town**, **Planned start**, **Planned handover** (both can wait while the project is in planning). *More options:* **Planned units**, **Areas** ("Areas are places on site you'll log work against, like Block A or Zone 1."), **Project manager** (you by default).
2. **Next** (2). Step 2 of 2: the eight phases from Site preparation to Handover, with dates suggested across the plan by each phase's usual share of the work; untick any that don't apply, change dates, or **Suggest dates** again.
3. **Create project** (3). The project opens on *Plan & milestones*. Toast "Victoria Gardens Phase 2 created". If a linked parcel has a blocking claim, the rose banner shows at once.
4. *(Slice 3.)* The project's **BoQ** tab: "No BoQ yet…" → **Add item** (on phones the sticky **Add item**; also ⌘K **Add BoQ item** on the project's page). *Add BoQ item* opens as a side sheet (`?tab=boq&item=new`): **Phase**, **Description**, **Unit**, **Quantity**, **Rate per bag** with the amount worked out as you type ("18,400 × ₦8,600 = ₦158,240,000"), optional **Material** (searched in the item's unit, or **Create material** inline) and **Area**; **Save item**, or **Save and add another**, which keeps the phase and bill section. Toast "Item added". The summary reads "₦158,240,000 · 1 item", each phase's chip carries its total, and the project's **Budget** fact and % follow. *(PR 4: **Import BoQ** from the QS's Excel file: Upload · Map columns · Preview & fix · Import, with Undo for 7 days.)*

**Behind the scenes:** status `planning`; the phases kept, with planned dates inside the project's dates; slice 3: each BoQ write recomputes its phase's budget (the sum of its items, checked at commit) and the project's stored % in the same transaction, without making an open progress sheet stale, and is audited with before → after (`projects.boq.item_changed`); a new material rate never changes an item; **Start construction** with a BoQ above ₦0 keeps the phase budgets as the original budget in the same transaction; parcels linked as rows (the parcel's own status isn't changed; its page shows "In development · Victoria Gardens Phase 2" beside the status, linking to the project, for open projects only (planning, approved, in construction); projects in companies the viewer can't see are counted, never named: "and 1 more in a company you can't see"); `projects.project.created` audited; the plan's project limit checked.
**Watch for:** a phase date outside the project's dates ("Keep phase dates between the planned start and handover"); a name already used; the plan's limit; a parcel in another company or not yet acquired links with its note; an encumbered parcel links and the banner comes from Land's rule, and goes when Land clears it.
**Watch for (slice 3):** an item whose unit is "tonne" linked to a material priced per bag ("Cement 42.5R is priced per bag; this item is in tonne.", the units as typed); quantity × rate too large to store ("Quantity × rate is too large. Check both."); someone saved the item first ("Kunle Ojo changed this item a moment ago…" with **Check the latest**, input kept); a removed item comes back with **Undo**, without its material if that was archived meanwhile ("Item restored without Cement 42.5R: it's archived.") or without its area if that was removed ("Item restored without Block D: that area was removed."); Undo adds it back as a new item (new id, at the end of its phase, no longer part of an import, Activity shows it removed then added).
**Target:** 3 clicks plus typing, under 2 minutes. **Test:** `e2e/projects/create-project.spec.ts`, `e2e/land/start-project.spec.ts`, `e2e/projects/boq.spec.ts` (step 4 by hand), `e2e/projects/budget.spec.ts` (tester) **Status:** built (slice 1; step 4 by hand in slice 3 PR 3; the import with PR 4)

## J-PRJ-05 · Keep a project's progress current
**Who / how often:** Project manager (Kunle Ojo), weekly per project.
**Starts from:** the project's **Update progress** (sticky on phones), ⌘K **Update progress** on the project's page, or a late or due milestone in Home's queue.

**Steps**
1. **Update progress** (1). The sheet reads "Victoria Gardens Phase 2 · each change is added to the project's history". Each phase shows "Superstructure · 75% · planned 70% by today" with − and + in 5% steps; its milestones not yet done can be ticked **Mark done** with **Done on** (today) and **Evidence** (photos or PDFs, uploaded as dropped).
2. **Save progress** (2). Toast "Progress saved · Superstructure 80% · Undo" for 2 minutes.

**Behind the scenes:** one transaction: phase %, actual start (first move above 0) and end (100%), the project % (weighted by phase budgets once the project's BoQ total is above ₦0, a phase with no BoQ items weighing nothing, as *Plan & milestones* says under the timeline; the default weights before there's a BoQ; decision 0034), milestones done with their evidence; one audit event per change under one save id. **Undo** by the same person within 2 minutes, before anyone else changes the plan, restores exactly that save.
**Watch for:** someone else saved first: "Kunle Ojo updated progress a moment ago. Check the latest, then save again." with **Check the latest**, and what you entered stays; a done date in the future: "Enter a date on or before today."; offline: **Save progress** is off with "You're offline…"; a milestone done by mistake is reopened from its sheet with *What happened*.
**Target:** 2 clicks. **Test:** `e2e/projects/update-progress.spec.ts` (tester) **Status:** built (slice 1); changed (slice 3: budget weights)

## J-PRJ-02 · Log a site diary entry from site (and read the diary)
**Who / how often:** Site engineer (Halima Yusuf, `project_manager` limited to Victoria Gardens Phase 2), several times a day on a mid-range Android phone, often with no signal. The project manager (Kunle Ojo) reads it daily.
**Starts from:** the phone's **Diary** tab (Home · Diary · Projects · Documents), which opens *New diary entry*; Home's sticky **Add diary entry** (phones) or *On site today* "No diary yet today" → **Add diary entry**; a "No diary yesterday on …" queue item; the project's ⋯ **Add diary entry** or its *Site diary* tab; the *Site diary* page; ⌘K **Add diary entry**. With no signal after a restart, the app opens straight to the form as the last person signed in on the phone.

**Steps**
1. *New diary entry* (`/diary/new`, one page on every screen) opens filled in: her one project (a fixed line), the area she used last, today's date, her last worker count for that area ("Yesterday: 38") and her location ("Location · 6.4698° N, 3.5852° E · 08:14", or "Location not available"). With no signal a thin strip says "No signal. Entries save on this phone and sync when you're back online."
2. She taps the phrase "Concrete pour" (it's added to **Work done**), sets **Workers on site** to 42 with − and +, picks **Any delays?** *Materials* and **Time lost** *Full day* (1 h, 2 h, Half day = 4 h, Full day = 8 h, or Hours in halves; *Other* needs a note), and adds 3 photos with **Camera** or **Gallery** ("Photograph the work; avoid faces where you can. Photos are compressed to save data."). Optionally **Report an issue**: Safety, Quality or Other, what's wrong, and one of the entry's photos. **Date** is "Today" with **Change** (up to 7 days back).
3. **Save entry** (2). Online: "Entry saved". Offline: **Save entry (offline)** → "Saved on phone · will sync when online · Undo", and the top bar shows "1 queued". Back online: "1 entry synced".
4. Reading it: the entry shows on the project's **Site diary** tab and on the **Site diary** page, grouped by day ("Today", "Yesterday", "Fri 28 Nov"): "07:42 · Halima Yusuf · Block C", the work in two lines, up to three thumbnails, "42 workers", "Delay: materials · full day", "Saved offline · synced 18:02", and "Logged on 2 Dec for 30 Nov" when it's for an earlier day. Chips All · Delays · Issues · Mine. Tapping an entry opens its sheet (`?entry=`), titled with the area and the day it's for: the full text, workers, the delay (if any), the phone's location (if it gave one), when it was saved on the phone and, if it waited offline, when it reached Vento Real Estate, its photos (tap for full size; dated, with a place only when the photo has one) and its issue. An entry past its 24 hours says so under the sheet's heading.
5. Corrections: the author has **Edit entry** for 24 hours after it reaches Vento Real Estate (online only); after that "This entry is over a day old. Add a new entry to correct it." **Archive entry** runs at once: "Site diary entry archived · Undo". **Hide** on a photo asks for a reason ("Photo hidden · Undo"); a hidden photo shows "Photo hidden · {reason}" with **Restore** and is never shown or linked to anyone.

**Behind the scenes:** every save goes through the phone's outbox (per person, in IndexedDB) with an id made on the phone, so a retried sync never makes a second entry; photos are resized on the phone (1,600 px and a 400 px thumbnail, JPEG) and keep only their time and location, in fields beside the file; the entry records who, when it was saved on the phone, when it reached Vento Real Estate and the phone's location at save; `projects.diary.created` (and `.updated`, `.archived`, `.restored`) and `projects.issue.raised` audited; diary and issue events stay out of the project's Activity. Thumbnails are 5-minute links, refreshed while the page is open. Home's *On site today* (each area's latest count today, summed), *Today on site* and *Open issues* update.
**Watch for:** photos without location (saved, "No location"); several entries a day (allowed, grouped by day; workers today count each area's latest); a retried sync keeps one entry; an entry refused on sync (project archived, access removed) stays in the queue with the reason and **Copy text**; signing out with queued entries asks first and keeps them on the phone for the same person; edits, archive, hide and resolve are off offline ("You're offline. Changes to an entry need a connection."); Share with buyers and voice aren't here (Buyer portal brick, AI add-on).
**Target:** under 30 seconds, 3 taps plus typing. **Test:** `e2e/projects/site-diary-offline.spec.ts`, `e2e/projects/site-diary-photos.spec.ts`, `e2e/projects/site-diary-feed.spec.ts` (tester) **Status:** built (slice 2)

## J-PRJ-06 · Resolve a site issue
**Who / how often:** Project manager (Kunle Ojo), as issues are raised.
**Starts from:** Home's *Open issues* tile ("3 · 1 safety, 2 quality"; with one project in view it opens that project's **Issues** tab, otherwise the **Site diary** page on **Issues**), a queue item "Safety issue open 3 days · scaffold, Block B" → **Open issue**, the project's **Issues** tab, ⌘K **Open issues**, or the issue card in a diary entry.

**Steps**
1. The project's **Issues** tab lists "Open issues" (chips Open · Resolved · All, and a kind): each row shows its kind in words and colour (Safety rose, Quality amber, Other slate), what's wrong, the area, "Open 3 days" and who raised it.
2. Tapping one opens its sheet (`?issue=`, shareable): what's wrong, its photo, who raised it and when; the footer has **Resolve** (or **Reopen**) as its one primary button, and **Open entry**.
3. **Resolve** (1): "Issue resolved · Undo" (Undo works with the sheet still open). A resolved issue reads "Resolved by Kunle Ojo, 1 Dec 2026" with **Reopen**.

**Behind the scenes:** issues are raised only inside a diary entry (one per entry); `open → resolved` and back, each move audited (`projects.issue.resolved`, `.reopened`); an issue on an archived entry leaves every list and returns with it; needs Projects edit.
**Watch for:** the entry archived meanwhile (refused, with the reason); offline (Resolve is off).
**Target:** 2 clicks from Home. **Test:** `e2e/projects/issues.spec.ts` (tester) **Status:** built (slice 2)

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
