# Screen inventory

The single list of every screen, sheet, dialog, document and message the product needs, derived from `docs/PRODUCT.md`, `docs/DOMAIN.md` and `docs/journeys/`, not from the design. Keep it current: when a feature adds, changes or removes a screen, update this file in the same change.

**Design** — links to the approved board(s) in [`claude-design/`](claude-design/README.md) (desktop file shown; mobile and dark variants sit beside it, see the index). A note in brackets means the board covers only part of the row. `–` means no design: build it from the design-system archetypes.
**Status** — `todo` · `pattern` (built from design-system patterns, no bespoke design) · `built` (matches its board) · `needs-design` (flagged for the next design pass)

Every list screen implies its empty, filtered-empty, loading and error states (designed once on [States](claude-design/States.dc.html)); every form implies validation, saving and error states. Those aren't listed separately. Product rules the designs set are in [DESIGN-NOTES.md](DESIGN-NOTES.md).
**Coverage:** 218 rows · 142 designed (26 of them partly) · 76 without a design.



## 0. Foundation and account
| Screen | Design | Status |
|---|---|---|
| Sign in, two-factor challenge (brick 3d: **Sign in with a passkey**, passkeys offered in the email field's suggestions, passkey errors, new lost-phone line) | [SignIn](claude-design/SignIn.dc.html), [SignIn2FA](claude-design/SignIn2FA.dc.html) | built (passkey sign-in todo, brick 3d) |
| Sign up, verify email | [SignUp](claude-design/SignUp.dc.html), [VerifyEmail](claude-design/VerifyEmail.dc.html) | built |
| Forgot / reset password | [ForgotPassword](claude-design/ForgotPassword.dc.html), [ResetPassword](claude-design/ResetPassword.dc.html) | built |
| Accept invitation | [AcceptInvite](claude-design/AcceptInvite.dc.html) | built |
| Set up two-step (forced at sign-in, after accepting an invitation, or when the organization requires it for everyone; brick 3d: also opened as a sheet from My security) and backup codes | [SecuritySettings](claude-design/SecuritySettings.dc.html) (two-factor panel only) | pattern |
| Onboarding: organization → first entity → first project and units (steps 1–2 in brick 2a; step 3, first project's name and location with **Skip for now**, in Projects slice 1 when the organization has Projects; units with Sales) | [Onboarding](claude-design/Onboarding.dc.html) | built (steps 1–3, units with Sales) |
| Setup checklist on Home (brick 3b: owners and admins; items derived from data and shown only for available features; hide per person, back from ⌘K; brick 3c: "Add your first company" and "Add your other companies (SPVs)" with "We only have one company") | [Onboarding](claude-design/Onboarding.dc.html) (checklist), [DSAdditions](claude-design/DSAdditions.dc.html) (ChecklistRow) | built |
| App shell: sidebar by role, top bar, entity switcher, organization switcher, user menu (theme, preview as role; brick 3d: **My security** for everyone, also in More and ⌘K), mobile bottom tabs and More sheet (brick 3a; project filter (Projects slice 1, `pattern`): a native select "Project · All projects" beside the company switcher on Home (roles whose Home has project parts) and on a project's page, a compact second control in the phone header, in the address as `?project=` and remembered per organization; Projects slice 2: a member limited to one project sees it as a fixed label with no menu; the outbox chip in the top bar; Projects slice 3: **Material rates** under Projects in the sidebar (in More on phones) with BoQ and budget; the project manager's phone tabs Home · Diary · Projects · Documents (Diary opens a new entry for those who add them, else the Site diary page); **Site diary** in the sidebar opens the Site diary page; ⌘K **Add diary entry**, **Open issues**, **Go to Site diary**; feature-flags spec: only available features, "Early access" tag, owner-only "Available on …" rows in ⌘K; brick 3c: switcher labelled "Company", "+ Add company" for owners and admins, "No company" state; admin console: the **Vento console** entries were removed in slice 1b, see §15; brick 4: **Approvals** in the sidebar and top bar with a waiting count, owner/admin phone tab, ⌘K entries) | [ExecutiveHome](claude-design/ExecutiveHome.dc.html), [ExecutiveHomeMobile](claude-design/ExecutiveHomeMobile.dc.html), role homes (sidebars and tabs), [Main](claude-design/Main.dc.html) (bottom nav) | built |
| ⌘K command palette (brick 3a: pages and actions; record search added per module; Projects: **New project**, **Update progress** and **Add milestone** on a project's page, and a projects search; slice 3: **Go to Material rates**, **Add quote**, and **Add BoQ item** on a project's page (Projects create, BoQ and budget); **Import BoQ** on a project's page (with Excel import); Land & title: **New parcel**, **Upload document** and a Parcels group searched on the server by name, area, LGA or reference; slice 2: **Add encumbrance** on a parcel's page, and **Add encumbrance…** from any other page, which opens the parcels list to pick one) | [ExecutiveHome](claude-design/ExecutiveHome.dc.html) (palette), [Main](claude-design/Main.dc.html) (component), [AskVento](claude-design/AskVento.dc.html) | built (pages and actions; parcels) |
| Module placeholder ("Coming soon", until each module ships; only in Vento Real Estate's internal organizations once feature flags ship) | – | pattern |
| Plan limit message (inline where a create is refused; owner version with **Talk to Vento** (**Talk to Vento Real Estate** from admin-console 1b), member version naming whom to ask) (feature flags) | – | pattern (component built; first used in 3b) |
| Trial ending: line on Home and email to owners (feature flags) | – | pattern |
| Notifications panel and notification preferences (not in brick 4: with the second notification source) | [Notifications](claude-design/Notifications.dc.html), [NotificationPrefs](claude-design/NotificationPrefs.dc.html) | todo |
| Approvals inbox (brick 4): tabs Waiting for me · My requests · Decided; list with type chip, amount, maker and reason; detail with Field · Before · After (a side empty on every row isn't drawn), steps chain, comment, Approve (names the effect) and Reject; own request shows Cancel only; follows the company switcher; a waiting BoQ import's request has **See the rows →** (slice 4 PR 1) | [Approvals](claude-design/Approvals.dc.html), [ApprovalsMobile](claude-design/ApprovalsMobile.dc.html) | built |
| Send for approval sheet (change summary, who approves, **Why?**) and the "Waiting for approval by …" record status with **Cancel request** (brick 4; shared pattern, first on the role page and Team's Make owner) | [Approvals](claude-design/Approvals.dc.html) (requester view) | built |
| Global search results page | – | todo |
| Keyboard shortcuts help (`?`) (brick 3a) | – | pattern |
| My security, every member, `/settings/security` (brick 3d): name edited in place; *Sign-in* card (password, two-step on/off and what requires it, backup codes left); *Passkeys* card (add, rename, remove, last used); *Where you're signed in* (device and browser, approximate place, masked IP, last active, This device, sign out one or all others). Phone, photo and email change out of scope. Admin console slice 1: a super-admin's two-step showed "Required because you're a Vento super-admin"; removed in slice 1b (staff accounts have no workspace; their sign-in is on My account in the console, §15) | [SecuritySettings](claude-design/SecuritySettings.dc.html), [SecurityMobile](claude-design/SecurityMobile.dc.html) (two-step and sessions only; one page instead of tabs; passkeys, name and password not designed) | built |
| My security dialogs (brick 3d): Confirm it's you (password), Change password, Turn off two-step (password and code), New backup codes, Remove passkey, Sign out other devices | – | pattern |
| Passkey offer after a password sign-in, once per device (brick 3d) | – | pattern |
| Two-step required banner: "{Organization} now requires two-step sign-in" with **Set up two-step** (brick 3d; members without two-step when the organization requires it for everyone) | – | pattern |
| 403 no access, 404 not found, 500 error, offline banner and page (brick 3a; Request access in brick 4) | [Error403](claude-design/Error403.dc.html), [Error404](claude-design/Error404.dc.html), [Error500](claude-design/Error500.dc.html), [OfflineBanner](claude-design/OfflineBanner.dc.html), [OfflinePage](claude-design/OfflinePage.dc.html) | built (Request access in brick 4) |
| Maintenance page | – | todo |
| Session expired / signed out elsewhere (brick 3d: **Sign in with a passkey**) | [SessionExpired](claude-design/SessionExpired.dc.html) | built (passkey built, brick 3d) |
| Design system, screen states, new components | [Main](claude-design/Main.dc.html), [States](claude-design/States.dc.html), [DSExtensions](claude-design/DSExtensions.dc.html), [DSAdditions](claude-design/DSAdditions.dc.html) | built (tokens, fonts, form components) |

## 1. Home and analytics
| Screen | Design | Status |
|---|---|---|
| Executive home | [ExecutiveHome](claude-design/ExecutiveHome.dc.html) | built (shell Home: hero, KPI placeholders, workspace; data arrives per module. Projects slice 1: *Project completion* replaces *Cash across companies*; slice 3: the tile is weighted by each project's budget, and owners, admins and viewers get *Budget variance* after *Needs attention*: up to six projects, "₦0 of ₦3,100,000,000 spent · Revised from ₦3,050,000,000", a bar rose when over, **View all**, the purchasing line; empty "No budgets yet…" → **Go to Projects**) |
| Role homes: Land & legal, Project manager, Sales, Finance, HR, Facility | [HomeLand](claude-design/HomeLand.dc.html), [HomePM](claude-design/HomePM.dc.html), [HomeSales](claude-design/HomeSales.dc.html), [HomeFinance](claude-design/HomeFinance.dc.html), [HomeHR](claude-design/HomeHR.dc.html), [HomeFM](claude-design/HomeFM.dc.html) | built (role KPI sets; queues arrive per module. Land & legal: Titles tile, queue, Title pipeline; slice 2: *Encumbrances blocking sales* tile ("Blocking sales" on phones), *Encumbrances* panel, next-date (hearing) queue items. Project manager (Projects slice 1): *Project progress* tile, queue of late and due milestones and blocked parcels, *Milestones next 30 days* panel; slice 2: *On site today* ("84 workers · Yesterday 79 · 2 delays this week", or "No diary yet today" → Add diary entry) and *Open issues* ("3 · 1 safety, 2 quality") tiles, *Today on site* panel under *Milestones next 30 days*, "No diary yesterday on …" and "Safety issue open 3 days · …" queue items merged by due date then impact, sticky **Add diary entry** on phones) |
| Executive *Needs attention*, land blockers and late milestones (Projects slice 1: milestones over 7 days late, "Roof slab · Block C · Victoria Gardens Phase 2", **Open project**, merged by date with land's items and following the project filter; land slice 2: owners and admins; one item per parcel whose sales are blocked, "Court order blocks sales on Plot 22, Folu Ayo", Blocker, "Since 4 Nov", **Review** to the Encumbrances tab; spans the row; empty "Nothing needs you right now.") | [ExecutiveHome](claude-design/ExecutiveHome.dc.html) (Needs attention) | pattern |
| Daily digest (WhatsApp and email) | [MorningDigest](claude-design/MorningDigest.dc.html), [EmailDigest](claude-design/EmailDigest.dc.html) | todo |
| Dashboards: collections, delinquency, project progress, cash by entity, budget variance (Projects slice 3: *Budget variance* ships as the executive home's panel, see Executive home) | [ExecutiveHome](claude-design/ExecutiveHome.dc.html) (as home cards) | todo |
| Project IRR / ROI calculator | – | todo |
| Land bank valuation tracker | – | todo |
| Board pack builder (pick period, sections) | – | todo |
| Board pack PDF output | [BoardPack](claude-design/BoardPack.dc.html), [BoardPack2](claude-design/BoardPack2.dc.html), [BoardPack3](claude-design/BoardPack3.dc.html), [BoardPack4](claude-design/BoardPack4.dc.html), [BoardPack5](claude-design/BoardPack5.dc.html), [BoardPack6](claude-design/BoardPack6.dc.html) | todo |
| Report library: list, filters, run, export (PDF/Excel/CSV) | – | todo |

## 2. Land & title
| Screen | Design | Status |
|---|---|---|
| Parcels list and map view (slice 1: columns Parcel · Location · Size · Title stage · Status; chips All, Titled, In progress, Archived; cards and sticky **Add parcel** on phones. Slice 2: **Encumbrance** column (rose "Court order" / "Caveat + 1", amber "Mortgaged", muted "None"), chips **Encumbered** and **Blocking sales**, subtitle "… · 1 blocked by encumbrances", the badge on phone cards. Slice 3: **List \| Map** toggle in the header (`?view=map`; phones: **Map** / **List** beside **Add parcel** in the sticky bar); Leaflet map of parcels with a boundary coloured Titled / In progress / Blocking sales (dashed) / Not started with a legend (a **Key** button on phones), dots below zoom 13 with 44 px targets; the first view fits the biggest group with a chip for parcels elsewhere; *Selected parcel* panel (name and status in words, area and LGA, size, title stage, encumbrance, **Open parcel**, plus a **Parcel** picker for keyboard and screen readers; `?sel=`); on phones a short card (picker and **Open**, one facts line) over the map, or under it on short screens; "4 of 6 parcels have a boundary…" and the 200-parcel cap line; plain grid with "Street map didn't load…" without tiles) | [LandTitle](claude-design/LandTitle.dc.html), [LandTitleMobile](claude-design/LandTitleMobile.dc.html) | built |
| Parcel detail (overview, title stage tracker, documents, encumbrances, activity; header **Update {stage}** with ⋯ Edit parcel, Edit stages, Upload document, Archive; activity a side column from 1024 px, a tab below) | [ParcelDetail](claude-design/ParcelDetail.dc.html) | built (slice 2: encumbrance banner, *Encumbered* / *Mortgaged* badge, Encumbrances tab, ⋯ **Add encumbrance**, Archive off with "Clear the caveat first" while one is active. Slice 3: **Boundary** tab after Encumbrances, header fact "Boundary 4.18 ha", ⋯ **Edit boundary** / **Add boundary**. Projects slice 1: "In development · {project}" beside the status, linking to each open project, hidden ones counted ("and 1 more in a company you can't see"); ⋯ **Start a project on this parcel** for people who can create projects, not on an archived parcel, opening New project with the parcel and its location filled in) |
| Add / edit parcel (slice 3: Add parcel's **Boundary (optional)** under Size, collapsed, opening on a pasted beacon table; the same fields as Edit boundary, without the map) | [ParcelEditor](claude-design/ParcelEditor.dc.html) | built |
| Edit / add boundary sheet (slice 3, `?sheet=boundary`: wide side sheet, map preview beside the fields from 1024 px, under them on phones (240 px); **Coordinate system** with the state's default and its note, **Beacons** grid Beacon · Easting (m) · Northing (m) · Side (m) · remove with Enter moving down and a closing-side line (cards below 640 px; Side gives way in the 480 px Add parcel sheet), **Paste from Excel**, **Area on survey plan** (ha \| m²), the area check line, amber overlap / outside-the-state / area-of-use warnings with **Open it** and **Swap easting and northing**; **Save boundary**, **Remove boundary**) | [ParcelEditor](claude-design/ParcelEditor.dc.html), [ParcelEditorMobile](claude-design/ParcelEditorMobile.dc.html) (adapted) | built |
| Paste beacons dialog (slice 3: a text area for the copied table, "5 beacons found" or each row's problem, **Use these beacons**; "Replace the 5 beacons you have?" over a filled grid) | – | pattern |
| Boundary tab (slice 3: map fitted to the polygon with beacon dots and labels from zoom 17 outside the land with a halo, the quiet line bottom-left, "Minna / UTM zone 31N · shown on the map to within about 15 m; the beacons are the legal boundary", the area check, overlap warnings, the beacons read-only with sides (cards below 640 px) and the closing side, "Set by … · date", **Edit boundary**; empty "No boundary yet…" → **Add boundary** (outline; the page's primary stays **Update {stage}**), viewers "No boundary recorded yet.") | – | pattern, needs-design |
| Remove boundary dialog (slice 3: "Remove this boundary?", what comes off the map and what stays, **Remove boundary**) | – | pattern |
| Title stage update (stage, status, date, reference, issued by, what happened, follow up by, documents; side sheet, full screen on phones) | [TitleStageUpdate](claude-design/TitleStageUpdate.dc.html) | built |
| Edit stages sheet (catalog checklist; a started stage or one with a document stays; at least one stays) | – | pattern |
| Document vault: upload, versions, preview, download (columns Document · Version · Updated · actions) | [ParcelDetail](claude-design/ParcelDetail.dc.html) (documents tab) | built |
| Remove version dialog (reason required; Undo toast) | – | pattern |
| Upload document from the parcel page (one file, its type, number and issue date; "Upload as v2" for a type already there) | – | pattern |
| Upload document on a phone, from Home (parcel remembered, type guessed, **Take photo** or **Choose file**, **Upload**; also ⌘K) | – | pattern |
| Add / clear encumbrance (slice 2: side sheet, full screen on phones. Add: **Type** with no default, Claimant or holder, Date served or lodged, Reference, Evidence (required), Lawyer, Next date (*Hearing* for a court order), More options › Notes, **Block sales on this parcel's units** (locked on except for a mortgage); **Record** until a type is picked, then **Record and block sales** / **Record mortgage**. Clear: what's cleared, Cleared on, Evidence of clearance, Note with a "Recorded in error" chip, who approves, **Send for approval** → shared Send for approval sheet with *Why?*) | [EncumbranceAdd](claude-design/EncumbranceAdd.dc.html), [EncumbranceClear](claude-design/EncumbranceClear.dc.html), [EncumbranceMobile](claude-design/EncumbranceMobile.dc.html) | built |
| Edit encumbrance sheet (slice 2: the Add fields without Type, Block sales or Evidence; evidence read-only with "Upload a better copy in Documents."; locked while clearing waits) | – | pattern |
| Encumbrance banner (slice 2: between the header and the title tracker; rose for the most serious blocking claim with **Clear**, "and N more" to the tab; amber "Mortgaged to … · sales aren't blocked" with no Clear; waiting state "Clearing waiting for approval by … · sales stay blocked until it's approved" with **Cancel request**, shown on the Documents tab, the card shows it on the Encumbrances tab) | [ParcelDetail](claude-design/ParcelDetail.dc.html) (banner only) | pattern |
| Encumbrances tab (slice 2: a card per claim, active first: type badge, reference, "Blocks sales" / "Sales aren't blocked", dates, claimant, lawyer, notes, evidence with Preview and Download, **Edit** and **Clear**; cleared ones below with "Cleared … · approved by …"; viewers without edit or approve see type, reference, dates and the block, with "Claimant, lawyer and files are shown to Land & legal and approvers."; empty "No claims recorded on this parcel." → **Add encumbrance**) | [ParcelDetail](claude-design/ParcelDetail.dc.html) (encumbrances tab) | pattern |
| Assign survey / record survey result | – | todo |
| Record valuation | – | todo |

## 3. Projects & construction
| Screen | Design | Status |
|---|---|---|
| Projects list (slice 1: subtitle from counts, chips All · In construction · Behind · Planning · Completed · Archived, search, Project · Company · Progress · Next milestone · PM · Status; cards and sticky **New project** on phones; slice 3: **Budget** column after Progress ("₦3.1bn", "—" without a BoQ, the full figure in its title; absent without BoQ and budget), and the compact budget first on the phone card's company line; no Sales column until Sales) | [Projects](claude-design/Projects.dc.html), [ProjectsMobile](claude-design/ProjectsMobile.dc.html) | built (slices 1, 3) |
| Project detail (slice 1: header with status and schedule chip, a primary action that follows the status (**Mark approved**, **Start construction**, **Update progress**), ⋯ Edit project, Edit phases, Add milestone, status moves, Archive / Restore; facts Progress, Planned units, Handover; Land's banners; *Plan & milestones* with a CSS Gantt-lite and milestones by phase; Parcels card; Activity column, a tab below 1024 px; read-only when archived. slice 2: *Site diary* and *Issues* tabs (with the site diary) and ⋯ **Add diary entry**; on phones the Site diary tab's sticky action is **Add diary entry**, and on the Site diary and Issues tabs the facts are one line. slice 3: *BoQ* and *Budget vs actual* tabs (with BoQ and budget, each its own chunk, preloaded on hover); fact **Budget** "₦3.1bn" with "Revised from ₦3.05bn", "Original budget" or "From the BoQ" (four facts from 640 px, Progress beside Budget on phones); *Plan & milestones* says which phases have no BoQ items and so don't count towards progress; on phones the BoQ tab's sticky action is **Add item**. Purchases tab arrives with slice 4) | [ProjectDetail](claude-design/ProjectDetail.dc.html), [ProjectDetailMobile](claude-design/ProjectDetailMobile.dc.html) | built (slices 1–3) |
| Create / edit project (two steps: details, then the eight phases with suggested dates; parcels picker with notes; More options: planned units, areas, project manager; Edit is one step) | – | pattern |
| Link parcel sheet and project banners (rose blocked, amber mortgaged or encumbered, "a parcel in a company you can't see"; notes for another company, not acquired, already on a project) | – | pattern |
| Update progress sheet (phase % in 5% steps against planned-by-today, milestones ticked done with date and evidence, **Save progress**, Undo for 2 minutes, stale "Check the latest") | – | pattern, needs-design |
| Milestone sheet (add, edit, planned date locked after planning, forecast with "after the planned handover" note, Mark done with evidence, Reopen with *What happened*, Remove while planning) | – | pattern |
| Edit phases sheet (eight catalog phases present or removed, removal refused in place with the reason, planned dates in planning, **Suggest dates**) | – | pattern |
| BoQ tab (slice 3 PR 3: summary strip "₦3,100,000,000 · 612 items", "Revised from ₦3,050,000,000", amber "At today's rates: +₦38,400,000" with **Why?** opening the phases it comes from in place; **Add item**; phase chips with totals and "Search items" in the address; Item (description, then specification, ref, area and material) · Unit · Qty · Rate (with "₦9,800 · ↑ 14.0% since BoQ") · Amount, a header row per phase with its total, server pages of 50; cards on phones; read-only without Projects create/edit or when archived; empty "No BoQ yet. Import the QS's Excel file or add items." → **Import BoQ** and **Add item**; PR 4: **Import BoQ** as the strip's primary action (with Excel import and Projects create) and ⋯ **Import history**; slice 4 PR 1 (decision 0038): an item with a change waiting shows "Change waiting for approval by Olumide Bankole" (or "Removal…") with **Cancel request** for the maker, on its row and phone card; changes not on a row of the page (adds, items on other pages) list in an amber "2 changes waiting for approval" strip under their phase, and imports, Undos and other phases in one above the table, each with "With …", **See the request** and **Cancel request**; past the 50 the BoQ lists, "and 12 more · Open Approvals") | [ProjectDetail](claude-design/ProjectDetail.dc.html) (BoQ table only) | built (departures in CHANGES) |
| BoQ item sheet (`?item=<id>|new`; slice 3: Phase, Description, Unit (common units suggested), Quantity, Rate with the amount worked out live "18,400 × ₦8,600 = ₦158,240,000", Material (search the library in the item's unit, or **Create material** inline), Area chips (Site-wide default), Specification; Item ref and Bill section behind a link; **Save item**, **Save and add another** (keeps phase and section), **Remove item** with Undo; stale save keeps input with **Check the latest**; unsaved changes ask; writes off offline; slice 4 PR 1: on a project whose original budget is kept, a save or removal that moves money opens the shared *Send for approval* sheet ("This project's original budget is kept, so this change needs approval.", what changes, the budget before → after, the rule's chain, **Why?**) and the toast names the approver; wording-only edits save at once; an item with a change waiting opens frozen with the amber note and **Cancel request**) | – | pattern |
| Material rates page `/material-rates` (slice 3: "Latest price paid or quoted against each BoQ rate."; **Add quote** (sticky on phones); chips All, the ten groups, Archived; "Search materials"; Material · Unit · Latest · BoQ rate · vs BoQ ("↑ 14.0%" rose, "↓ 5.3%" emerald, with words for screen readers) · 6 months (inline SVG, the trend in words for screen readers; from 1280 px) · Source ("BUA Distributors", "Entered") · Updated ("25 Nov 2026"); cards on phones; organization-wide, so no company or project filter) | [MaterialRates](claude-design/MaterialRates.dc.html), [MaterialRatesMobile](claude-design/MaterialRatesMobile.dc.html) | built (departures in CHANGES) |
| Material sheet (`?material=`; slice 3: latest price, source and vs BoQ, the 6-month line, *Price history* (10 a page, withdrawn rates struck through with who and why, **Withdraw** with a reason and Undo, **Restore**), *Effect on projects* (open projects in the viewer's view, "₦22,080,000 over BoQ at today's rate"), **Add quote** in the footer; ⋯ **Edit material** (inline), **Archive** with Undo / **Restore**: Edit, Archive and Withdraw only for members without company or project limits (decision B)) | [MaterialRates](claude-design/MaterialRates.dc.html) (price history, effect on projects) | pattern (the board shows them under the table; a sheet here) |
| Add quote sheet (`?sheet=quote`, preset from a material's sheet; slice 3: Material with **Create material …** inline (name, unit, group), Rate per unit, Date (today, never later), Supplier ("Leave blank for a price you've checked yourself"), Note; **Save quote** → "Quote saved · Cement 42.5R ₦9,800") | – | pattern |
| Budget vs actual tab (slice 3: facts Budget · Committed · Actual · Remaining, "₦0 of ₦3,100,000,000 · ₦0 committed", "Revised from …" and who kept the original when; per phase a bar of spent against the budget marker, rose with "₦28,000,000 over · +5.1%" once over, original, committed, actual, left; the purchasing line while costs come from nowhere; the "started construction before it had a BoQ" banner with **Keep as original budget** for owners and admins (confirm states the figure), "Ask an owner or admin…" for others; empty → **Go to BoQ**; slice 4 PR 1: *Original budget* card listing every version newest first ("v2 · ₦3,100,000,000" · "Superseded 3 Dec 2026 by Olumide Bankole · “QS re-measured the frame”", the current one marked), shown with two or more versions or to owners, whose ⋯ offers **Supersede original budget** (`?supersede=1`: confirm titled with the figure, reason 10–300 characters with a counter, "The current original budget stays in the history.", each phase's budget listed, a moved BoQ shows its new figures ("was ₦…" on a phase that moved) and keeps the reason, nothing left to supersede closes it saying so, typed reason asks before it's discarded)) | [ProjectDetail](claude-design/ProjectDetail.dc.html) (budget bars) | built (departures in CHANGES) |
| Contractors list, contractor profile (registration, scorecard, contracts, payments) | [Contractors](claude-design/Contractors.dc.html), [ContractorProfile](claude-design/ContractorProfile.dc.html) | todo |
| Material request → purchase order → goods received, PO detail | [MaterialRequest](claude-design/MaterialRequest.dc.html), [POCreate](claude-design/POCreate.dc.html), [GoodsReceived](claude-design/GoodsReceived.dc.html), [PODetail](claude-design/PODetail.dc.html) | todo |
| Vendors list and scorecard | – | todo |
| Site diary feed on the project's *Site diary* tab (slice 2 PR 4: grouped by day, All · Delays · Issues · Mine, "07:42 · Halima Yusuf · Block C", up to 3 thumbnails, "42 workers", "Delay: materials · full day", "Saved offline · synced 18:02", "Logged on 2 Dec for 30 Nov", issue badge; server-paginated, 20 a page) | [ProjectDetail](claude-design/ProjectDetail.dc.html) (feed only) | built (departures in CHANGES) |
| Site diary page `/diary` (slice 2 PR 4: the same feed across the member's projects, naming each entry's project; follows the company switcher and the project filter; **Add diary entry**, sticky on phones) | – (from the ProjectDetail feed) | pattern |
| Diary entry sheet (`?entry=`; slice 2 PR 4: full text, facts (a delay, the phone's location and the arrival time only when they say something), photo grid with **Hide** (reason dialog) and hidden-photo placeholders with **Restore**, the issue card; **Edit entry** for the author within 24 h, **Archive entry** with Undo; archived entries read-only with **Restore entry**) | – | pattern |
| Issues tab and issue sheet (`?issue=`; slice 2 PR 4: "Open issues" with Open · Resolved · All and a kind, rows with the kind in words and colour, "Open 3 days"; sheet with the photo, **Resolve** with Undo or **Reopen** as the footer's primary button, "Resolved by Kunle Ojo, 1 Dec 2026", **Open entry**; a shared link reads the one issue) | – | pattern |
| Site diary quick entry (`/diary/new`, one page on phone and desktop, a 640 px column on desktop; works offline; slice 2 PR 3) | [SiteDiaryMobile](claude-design/SiteDiaryMobile.dc.html), [SiteDiaryMobileDark](claude-design/SiteDiaryMobileDark.dc.html) | built (departures in CHANGES) |
| Outbox chip ("2 queued", "Sign in to sync") and queue sheet "Waiting to sync" (Try again, Copy text, Remove, Send without this photo, Remove from this phone); sign-out warning "2 entries haven't synced" (with Remove from this phone) (slice 2 PR 3) | [SiteDiaryMobile](claude-design/SiteDiaryMobile.dc.html) (sheet), [OfflineBanner](claude-design/OfflineBanner.dc.html) | pattern (sign-out warning: ConfirmDialog) |
| Construction progress photo gallery (shared with buyer portal) | [BuyerPortalMobile](claude-design/BuyerPortalMobile.dc.html) (buyer side only) | todo |

## 4. Sales & CRM
| Screen | Design | Status |
|---|---|---|
| Unit availability grid | [Sales](claude-design/Sales.dc.html) | todo |
| Interactive estate layout and layout setup | [SitePlan](claude-design/SitePlan.dc.html), [SitePlanSetup](claude-design/SitePlanSetup.dc.html), [SitePlanTablet](claude-design/SitePlanTablet.dc.html) | todo |
| Units list, unit detail (history, buyer, payments, documents) | [Units](claude-design/Units.dc.html), [UnitDetail](claude-design/UnitDetail.dc.html) | todo |
| Add / bulk-create units, edit unit | [BulkCreateUnits](claude-design/BulkCreateUnits.dc.html), [Main](claude-design/Main.dc.html) (edit unit side sheet) | todo |
| Price lists (by phase, effective dates) | [PriceList](claude-design/PriceList.dc.html) | todo |
| Leads pipeline board and leads list | [Sales](claude-design/Sales.dc.html) | todo |
| Lead detail and add lead (with duplicate warning) | [LeadDetail](claude-design/LeadDetail.dc.html), [AddLead](claude-design/AddLead.dc.html) | todo |
| Contacts directory and contact profile (all roles, timeline) | [ContactProfile](claude-design/ContactProfile.dc.html) (profile only; directory not designed) | todo |
| New subscription flow | [NewSubscription](claude-design/NewSubscription.dc.html) | todo |
| Subscription detail | [SubscriptionDetail](claude-design/SubscriptionDetail.dc.html) | todo |
| Payment plan templates and builder | [PlanTemplates](claude-design/PlanTemplates.dc.html), [PlanBuilder](claude-design/PlanBuilder.dc.html) | todo |
| Reschedule / restructure a payment plan (with approval) | [ReschedulePlan](claude-design/ReschedulePlan.dc.html) | todo |
| Cancel / default a subscription and refund calculation (with approval) | [CancelSubscription](claude-design/CancelSubscription.dc.html) | todo |
| Transfer a unit to another buyer | [TransferUnit](claude-design/TransferUnit.dc.html) | todo |
| Delinquency list with ageing and bulk reminders | [HomeSales](claude-design/HomeSales.dc.html) (queue only) | todo |
| Allocation: issue allocation letter | [DocAllocation](claude-design/DocAllocation.dc.html) | todo |
| Handover checklist and handover certificate | [Handover](claude-design/Handover.dc.html), [HandoverCert](claude-design/HandoverCert.dc.html) | todo |
| Commissions list, commission detail, approve and pay | [Commissions](claude-design/Commissions.dc.html), [CommissionDetail](claude-design/CommissionDetail.dc.html) | todo |
| Realtors list and realtor detail | – | todo |
| WhatsApp conversation on contact | [BuyerProfile](claude-design/BuyerProfile.dc.html) | todo |
| Buyer KYC and e-KYC verification | [BuyerProfile](claude-design/BuyerProfile.dc.html) | todo |

## 5. Finance
| Screen | Design | Status |
|---|---|---|
| Finance overview (per entity) | [Finance](claude-design/Finance.dc.html) | todo |
| Record receipt dialog | [RecordReceipt](claude-design/RecordReceipt.dc.html) | todo |
| Receipts list and receipt detail; reverse receipt (with approval) | [Receipts](claude-design/Receipts.dc.html), [ReceiptDetail](claude-design/ReceiptDetail.dc.html), [ReceiptReverse](claude-design/ReceiptReverse.dc.html) | todo |
| Bank statement import and matching (manual and AI) | [PaymentMatching](claude-design/PaymentMatching.dc.html) | todo |
| Unmatched receipts queue | [UnmatchedReceipts](claude-design/UnmatchedReceipts.dc.html) | todo |
| Chart of accounts | – | todo |
| Journal entries list, entry detail, manual journal (with approval) | [Finance](claude-design/Finance.dc.html) (list only) | todo |
| Intercompany entries | [Finance](claude-design/Finance.dc.html) (summary only) | todo |
| Bank accounts and balances | [Finance](claude-design/Finance.dc.html), [FinanceMobile](claude-design/FinanceMobile.dc.html) | todo |
| FX rates (daily rates, sources) | [FXRates](claude-design/FXRates.dc.html) | todo |
| Construction facilities and drawdowns | [Finance](claude-design/Finance.dc.html) (summary only) | todo |
| Vendor bills and payments (with WHT deduction) | [VendorBill](claude-design/VendorBill.dc.html) | todo |
| Revenue recognition run per project | [Finance](claude-design/Finance.dc.html) (summary only) | todo |
| Tax summary (VAT, WHT, CIT, PAYE) and WHT credit notes | [Finance](claude-design/Finance.dc.html), [WHTCreditNote](claude-design/WHTCreditNote.dc.html) | todo |
| Period close and lock | [PeriodClose](claude-design/PeriodClose.dc.html) | todo |
| Financial statements: trial balance, P&L, balance sheet, cash flow | [Statements](claude-design/Statements.dc.html) | todo |
| Entities list and entity detail (RC, TIN, VAT, bank accounts, UBO) | [EntityDetail](claude-design/EntityDetail.dc.html) (detail only) | todo |

## 6. Facility & estate
| Screen | Design | Status |
|---|---|---|
| Estates list and estate detail | [Estate](claude-design/Estate.dc.html) | todo |
| Residents directory | – | todo |
| Service charge setup, billing run, invoices and arrears | [Estate](claude-design/Estate.dc.html) | todo |
| Utilities and diesel/running-cost log | [Estate](claude-design/Estate.dc.html) | todo |
| Maintenance board and request detail | [Estate](claude-design/Estate.dc.html), [HomeFM](claude-design/HomeFM.dc.html) | todo |
| Preventive schedules and work orders | [Estate](claude-design/Estate.dc.html) | todo |
| Common-area asset register | [Estate](claude-design/Estate.dc.html) | todo |

## 7. HR & payroll
| Screen | Design | Status |
|---|---|---|
| Employees list, employee profile, add/edit employee | [HRPayroll](claude-design/HRPayroll.dc.html) (list only) | todo |
| Site workers and daily attendance | [HRPayroll](claude-design/HRPayroll.dc.html) | todo |
| Pay components and payroll settings (rules with effective dates) | – | todo |
| Payroll run: draft → review → approve → paid | [HRPayroll](claude-design/HRPayroll.dc.html) | todo |
| Payslip (web and PDF) | [HRPayroll](claude-design/HRPayroll.dc.html) | todo |
| Statutory remittance schedules (PAYE, pension, NHF, NSITF, ITF) | [HRPayroll](claude-design/HRPayroll.dc.html) (summary only) | todo |
| Leave requests, approvals, calendar | [HRPayroll](claude-design/HRPayroll.dc.html) | todo |
| Appraisals | – | todo |
| Professional memberships and renewals | [HRPayroll](claude-design/HRPayroll.dc.html) | todo |

## 8. Compliance
| Screen | Design | Status |
|---|---|---|
| Permit tracker and permit detail | [Compliance](claude-design/Compliance.dc.html) | todo |
| KYC status list | [Compliance](claude-design/Compliance.dc.html) | todo |
| AML review queue and case detail | [Compliance](claude-design/Compliance.dc.html) | todo |
| SCUML / NFIU filing records | – | todo |
| UBO register | [Compliance](claude-design/Compliance.dc.html) | todo |
| Statutory rules admin (rates, thresholds, effective dates, sources) | [SetStatutory](claude-design/SetStatutory.dc.html) | todo |

## 9. Documents & contracts
| Screen | Design | Status |
|---|---|---|
| Template library and template editor (merge fields, preview) | [Documents](claude-design/Documents.dc.html) (library only) | todo |
| Contracts list and contract detail (approvals, e-signature) | [Documents](claude-design/Documents.dc.html) | todo |
| Generate document from a record | – | todo |
| Approval workflow settings (built as **Approval rules**, brick 4: see Settings) | [SetApprovalRules](claude-design/SetApprovalRules.dc.html) | built |
| Expiring contracts | [Documents](claude-design/Documents.dc.html) | todo |

## 10. Buyer portal
| Screen | Design | Status |
|---|---|---|
| Portal sign in (one-time code) / invite | [BuyerSignIn](claude-design/BuyerSignIn.dc.html), [BuyerSignInCodeMobile](claude-design/BuyerSignInCodeMobile.dc.html) | todo |
| My units and payment progress | [BuyerPortalMobile](claude-design/BuyerPortalMobile.dc.html) | todo |
| Pay now (Paystack) and payment result | [BuyerPortalMobile](claude-design/BuyerPortalMobile.dc.html) | todo |
| Statement of account and receipts | [BuyerPortalMobile](claude-design/BuyerPortalMobile.dc.html) | todo |
| Construction progress photos | [BuyerPortalMobile](claude-design/BuyerPortalMobile.dc.html) | todo |
| Documents: download, request a document | [BuyerPortalMobile](claude-design/BuyerPortalMobile.dc.html) | todo |
| Refer a friend | [BuyerPortalMobile](claude-design/BuyerPortalMobile.dc.html) | todo |
| My profile and KYC | – | todo |
| Buyer portal on desktop | – | todo |

## 11. Realtor portal
| Screen | Design | Status |
|---|---|---|
| Realtor sign up / sign in | [RealtorSignIn](claude-design/RealtorSignIn.dc.html) | todo |
| Register a lead | [RealtorPortal](claude-design/RealtorPortal.dc.html) | todo |
| My deals and commissions | [RealtorPortal](claude-design/RealtorPortal.dc.html) | todo |

## 12. Settings and admin
| Screen | Design | Status |
|---|---|---|
| Settings layout with left sub-navigation (brick 3b: only built sections the member can view; no sub-navigation while there's one section; Settings in the sidebar footer, user menu and More; brick 3d: **My security** last after a divider, and `/settings` opens it for people without settings access) | [SetOrg](claude-design/SetOrg.dc.html), [DSAdditions](claude-design/DSAdditions.dc.html) (settings nav), [SettingsMobile](claude-design/SettingsMobile.dc.html) | built (My security entry todo, brick 3d) |
| Organization profile: name, head office state, financial year; base currency shown (brick 3c; organization-wide, no company switcher). Brick 3d: *Security* card with **Require two-step sign-in for everyone** (owners only; read-only for others), people-with-two-step count, turn-on and turn-off confirms | [SetOrg](claude-design/SetOrg.dc.html) (Company and Defaults cards, partly) | built (Security card todo, brick 3d) |
| Companies (entities): Active and Archived chips, owner's plan usage line, edit, archive with Undo or a confirm naming people who'd lose access, restore (brick 3c; organization-wide) | [SetOrg](claude-design/SetOrg.dc.html) (entities table, partly) | built |
| Add company / Company sheet: name, type, RC number, TIN, VAT registered, "create a project instead" line; archived read-only with Restore; owner's plan message at the limit (brick 3c; opens from Settings, the company switcher, the Home checklist and ⌘K) | – | pattern |
| Branding: logo and colours on documents, emails and portals (proposed: with the first customer-facing document) | [SetBranding](claude-design/SetBranding.dc.html) | todo |
| Team: one list of members and open invitations (role in place, access (companies, or "Victoria Gardens Phase 2" / "2 projects" with "and 1 other" for names outside the viewer's access; Projects slice 2, `pattern`), two-step, last active, invitation and delivery state), search, role filter, Invited and Removed chips, owner's plan usage line, confirms for remove, reset two-step and make owner (brick 3b; brick 4: make owner goes through approval, row reads "Owner · waiting for approval", **View history** on the member sheet) | [RolesSettings](claude-design/RolesSettings.dc.html) (users tab) | built |
| Invite people sheet: up to 20 emails, role for everyone or per row, access, row problems, plan places (brick 3b; also opens from the Home checklist and ⌘K; follows the entity switcher; Projects slice 2: **Access** radio All companies · Some companies · Some projects, a searchable project tick list, "Access: Victoria Gardens Phase 2 · Change"; an inviter limited to projects gives only projects) | – | pattern |
| Member sheet: role, access with Save changes (Projects slice 2: the same Access radio with Some projects, `pattern`; untouched access is kept, so a role change never widens it), two-step, reset two-step, make owner, remove; invitation sheet for open invitations (brick 3b; brick 3d: "2 passkeys" fact, Reset two-step also offered when someone has passkeys, confirm says their passkeys are removed) | [RolesSettings](claude-design/RolesSettings.dc.html) (users tab) | built (passkey changes todo, brick 3d) |
| Member and invitation sheets: facts, change role and access, reset two-step, remove; resend, withdraw (brick 3b; the invitation sheet's *Access* names projects, Projects slice 2) | – | todo |
| Roles & permissions list: built-in and custom roles, people and invited counts (link to Team), two-step, row menu (brick 3c) | [SetPermissions](claude-design/SetPermissions.dc.html) (partly) | built |
| Role page: module × action grid (read-only for built-in roles, editable for custom), two-step switch with lock, save bar, Duplicate role, Preview this role, Delete role (brick 3c; brick 3d: roles list reads "Required" and the switch is locked on with its reason while the organization requires two-step for everyone; brick 4: **Send for approval** when a rule applies, waiting state, "Approves:" line linking to Approval rules, **View history**) | [SetPermissions](claude-design/SetPermissions.dc.html), [PermissionsMobile](claude-design/PermissionsMobile.dc.html) | built (organization lock todo, brick 3d) |
| New role dialog (name, start from) and delete role confirm (brick 3c) | – | pattern |
| Approval rules (brick 4; owners edit, others read-only; organization-wide): rules grouped by action with When (Any / Over ₦), Approved by (1–3 steps of roles), Companies, fixed extra condition, "no approval needed" line, amber "nobody can approve" warning; rule sheet; delete confirm | [SetApprovalRules](claude-design/SetApprovalRules.dc.html), [ApprovalRulesMobile](claude-design/ApprovalRulesMobile.dc.html) | built |
| Fee and sales defaults, grace periods | – | todo |
| Numbering (receipts, invoices, documents) | – | todo |
| Message templates (WhatsApp, SMS, email) and reminder schedules | – | todo |
| Integrations (Paystack, WhatsApp provider, e-signature, e-KYC) | [SetIntegrations](claude-design/SetIntegrations.dc.html) | todo |
| Excel import wizard and import history (Projects slice 3 PR 4, the BoQ kind: `/projects/<id>/import-boq`, steps Upload · Map columns · Preview & fix · Import · Summary, "Step 3 of 5" on phones; the file read in the browser in a worker and never kept; sheet and heading row found, **Change**; **Download template**; columns matched from their headings, **Don't import**; preview with counts, "Show only rows that need fixing", outlined cells fixed in place, quick fixes (pick a phase for one row or every row under its bill heading, Create material, Leave unlinked, Leave blank, Skip row, Mark as item, Mark as subtotal), each phase's total and the file's total beside the imported one; **Import 612 items**; summary with **View BoQ** and **Undo import** for 7 days, the confirm naming items changed since; leaving mid-way asks; Import off offline. The import history is a sheet on the BoQ tab (`?imports=1`) with Undo, and Continue or Cancel for your own waiting import, plus your waiting imports on other projects; it also opens over the import page (`?imports=1`) from "3 imports waiting", and the ⋯ shows on the empty BoQ too. Slice 4 PR 1: on a project whose original budget is kept, step 4 says "This project's original budget is kept, so this import needs approval first." with the rule's chain, the button is **Send for approval** (shared sheet, **Why?**), and the summary reads *Waiting for approval* with who decides it, **See the request** and **Cancel request**; **Undo import** asks *Why?* in the same sheet when a rule applies, and history rows show "Waiting for approval" / "Undo waiting for approval by …" with Cancel request; an approver reads a waiting import's rows read-only from its request (`?review=<request>&job=<import>`, `pattern`). Other kinds and the Settings → *Imports* hub come with their bricks) | [ImportWizard](claude-design/ImportWizard.dc.html), [ImportMobile](claude-design/ImportMobile.dc.html) | built (BoQ kind; departures in CHANGES) |
| Data export and NDPA requests (export / delete contact data) | [SetDataProtection](claude-design/SetDataProtection.dc.html) | todo |
| Audit log (organization-wide search; brick 4: Settings edit plus every company; search, module, person, company and date filters in the address; plain-words What and Before → after; entry sheet with approvers and record link; Export CSV up to 50,000 rows; View history from the role page and member sheet) | [AuditLog](claude-design/AuditLog.dc.html), [AuditLogMobile](claude-design/AuditLogMobile.dc.html) | built |
| Billing and plan (owner only: plan, limits with use, add-ons, trial end; uses the entitlement model in the feature-flags spec) | – | todo |

## 13. AI add-on
| Screen | Design | Status |
|---|---|---|
| Settings → AI, usage meter, budget states (lists only AI features available to the organization; hidden if none) | [AISettings](claude-design/AISettings.dc.html) | todo |
| Document reading review | [DocReader](claude-design/DocReader.dc.html) | todo |
| AI payment matching | [PaymentMatching](claude-design/PaymentMatching.dc.html) | todo |
| Ask answers (was "Ask Vento"; decision 0022) | [AskVento](claude-design/AskVento.dc.html) | todo |
| Draft with AI | [Drafting](claude-design/Drafting.dc.html) | todo |
| Voice site diary | [VoiceDiaryMobile](claude-design/VoiceDiaryMobile.dc.html) | todo |
| Risk badges, cash-flow forecast, overrun warnings | [ExecutiveHomeAI](claude-design/ExecutiveHomeAI.dc.html), [ProjectDetailAI](claude-design/ProjectDetailAI.dc.html), [SubscriptionDetailAI](claude-design/SubscriptionDetailAI.dc.html) | todo |
| Anomaly review queue | [AnomalyQueue](claude-design/AnomalyQueue.dc.html) | todo |

## 14. Documents, PDFs and messages (non-screen outputs)
| Screen | Design | Status |
|---|---|---|
| Receipt (PDF + WhatsApp image) | [Receipt](claude-design/Receipt.dc.html), [WAReceipt](claude-design/WAReceipt.dc.html) | todo |
| Statement of account | – | todo |
| Letter of offer, contract of sale, allocation letter, deed of assignment | [DocOffer](claude-design/DocOffer.dc.html), [DocContract](claude-design/DocContract.dc.html), [DocAllocation](claude-design/DocAllocation.dc.html), [DocDeed](claude-design/DocDeed.dc.html) | todo |
| Handover certificate | [HandoverCert](claude-design/HandoverCert.dc.html) | todo |
| Payslip PDF | – | todo |
| Board pack PDF | [BoardPack](claude-design/BoardPack.dc.html) | todo |
| Service charge invoice | [DocServiceInvoice](claude-design/DocServiceInvoice.dc.html) | todo |
| Purchase order PDF | [DocPO](claude-design/DocPO.dc.html) | todo |
| WHT credit note | [WHTCreditNote](claude-design/WHTCreditNote.dc.html) | todo |
| Emails: invite, verify, reset, receipt, reminder, approval request (brick 4, with "request decided" to the maker and "approval rule changed" to other owners), digest | [EmailInvite](claude-design/EmailInvite.dc.html), [EmailVerify](claude-design/EmailVerify.dc.html), [EmailReset](claude-design/EmailReset.dc.html), [EmailReceipt](claude-design/EmailReceipt.dc.html), [EmailReminder](claude-design/EmailReminder.dc.html), [EmailApproval](claude-design/EmailApproval.dc.html), [EmailDigest](claude-design/EmailDigest.dc.html) | built for approval needed, request decided and approval rule changed; the rest todo |
| Email: encumbrance recorded (Land & title slice 2; to owners whose companies include the parcel's: "Caveat recorded on Plot 22, Folu Ayo · blocks new sales" or "· Sales aren't blocked.", who recorded it and when it was served, **Open parcel**; never the claimant, lawyer or notes) | – (EmailApproval layout) | pattern |
| Email: security alert (sign-in locked, password changed, two-step reset, backup code used; brick 3b adds "someone is now an owner"; brick 3d adds new sign-in from an unrecognised browser, passkey added, passkey removed, and "two-step no longer required for everyone" to owners) | – | pattern, needs-design (3d alerts todo) |
| WhatsApp templates: reminder, overdue, receipt, construction update | [WAReminder](claude-design/WAReminder.dc.html), [WAOverdue](claude-design/WAOverdue.dc.html), [WAReceipt](claude-design/WAReceipt.dc.html), [WAConstruction](claude-design/WAConstruction.dc.html) | todo |
| SMS templates | – | todo |

## 15. Super-admin (Vento staff only)
| Screen | Design | Status |
|---|---|---|
| Vento console shell (`/console`): navy sidebar with the amber "Vento staff · all customers" label, Organizations · Releases · Plans · Activity · Super-admins, top bar with the label below lg, bottom tabs (Organizations, Releases, Plans, More), user menu with **Back to {organization}**, theme and Sign out; 404 inside the console. Slice 1b: "Vento Real Estate staff · all customers", **Dashboard** first, tabs Dashboard · Organizations · Releases · More (Plans into More), user menu **My account** instead of **Back to {organization}**, tab titles "{page} · Vento Real Estate console"; phone top bar: lockup and "Staff · all customers" | [AdminOrgs](claude-design/AdminOrgs.dc.html) (sidebar) | built |
| *Confirm it's you* for the console (passkey, code, backup code): page card on arrival, dialog over the page mid-task; "Set up two-step to use the Vento Real Estate console." | – | pattern |
| Console **Dashboard** (slice 1b, console home): four numbers (Organizations, Active this week, Trials ending soon, Over a limit), *Needs attention* queue, *Customer activity · last 7 days*, *Plans and releases*, organization search | – (role-home anatomy) | pattern, needs-design |
| Organizations list (console home until 1b; then `/console/organizations`): four filtering stat cards, chips, search, table (cards on phones), no Projects column until the projects module | [AdminOrgs](claude-design/AdminOrgs.dc.html), [AdminOrgsMobile](claude-design/AdminOrgsMobile.dc.html) | built |
| Organization detail: Plan, Trial, Add-ons, Overrides (with ended), Features ("why"), Activity; slice 1b adds the *Account activity* card | [AdminOrgDetail](claude-design/AdminOrgDetail.dc.html) (header and card layout) | built |
| Organization change sheets: change plan, start and end trial, add AI, change AI budget, remove AI, release group, add and clear override (fields → preview → reason) | – | pattern |
| AI usage and cost by organization and feature | [AdminOrgDetail](claude-design/AdminOrgDetail.dc.html) (per organization only) | todo |
| Releases list and feature detail: stage control, **Turn off for everyone** always at the foot, holders by group, overrides, recent changes; slice 1b: *Needs and plans* with plan links, "Not in" and the "publish a new version" line | – | pattern, needs-design |
| Plans list, plan detail (versions side by side), **Publish new version** stepped sheet (also a new plan) | – | pattern, needs-design |
| Super-admins: list, add (sheet), remove (confirm with reason), "fewer than 4" line. Slice 1b: **Invite super-admin** sheet (email, name, reason) replaces add; *Invitations* section (expiry, Expired, Resend, Withdraw confirm); row ⋯ **Reset two-step** (confirm) and **Remove** | – | pattern |
| Staff sign-up (slice 1b, public, outside `/console`): join (name, password), set up two-step and backup codes, passkey offer, expired / withdrawn / used / signed-in-as-someone-else / customer-account states | – (pattern from [SignUp](claude-design/SignUp.dc.html) and two-step set-up) | pattern, needs-design |
| My account in the console (slice 1b, `/console/account`): profile, sign-in (password, two-step "Required for Vento Real Estate staff", backup codes), passkeys, where you're signed in | – (pattern from [SecuritySettings](claude-design/SecuritySettings.dc.html)) | pattern |
| Activity (platform audit trail): person, feature, kind and date filters (organization from a detail page's **See all**); **Command line** rose, **Console** and **Scheduled** tags | – (pattern from [AuditLog](claude-design/AuditLog.dc.html)) | pattern |
| User menu, More sheet and ⌘K: **Vento console** / "Open Vento console" (active super-admins only). Removed in slice 1b (staff accounts have no workspace) | – | built (removed) |
| Emails: break-glass change ("Moved Sales to off from the command line", to every other super-admin), "You're now a Vento super-admin", "You're no longer a Vento super-admin", and the notice to the other super-admins. Slice 1b: staff invitation ("Ada Okafor invited you to the Vento Real Estate console"), notices on invite, join, two-step reset and removal, "You're no longer a Vento Real Estate super-admin" (staff account closed) | – | pattern |
| Flag and plan commands (`pnpm flags …`, `pnpm plans …`, `pnpm superadmin …`; text output). Break-glass only since the console: change commands refuse without `--break-glass`. Slice 1b: `superadmin invite` (bootstrap prints a one-time link; break-glass emails it) replaces `grant` (which refuses); `superadmin reset-two-step` (break-glass, keeps the password); `superadmin list` also lists open invitations | – | built |
| Customer *Invite people* and *Accept invitation*: a staff email is refused ("… is a Vento Real Estate staff account and can't join an organization") (slice 1b) | – | pattern |
| "Vento Real Estate" naming on every screen, tab title, email, PDF, error and help article; never "Vento" alone (slice 1b, decision 0022; copy tests in `apps/web/src/test/brand-copy.test.ts` and `apps/api/src/test/brand-copy.test.ts`) | – | built |
| System health and failed jobs | [AdminJobs](claude-design/AdminJobs.dc.html) (failed jobs only) | todo |
