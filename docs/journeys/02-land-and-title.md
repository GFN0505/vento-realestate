# Land and title

Spec: [land-and-title](../specs/land-and-title.md). Slice 1 (parcels, title stages, document vault, Land & legal home), slice 2 (encumbrances) and slice 3 (boundaries and the map) are built behind the `land` feature at early access.

## J-LND-01 · Register a parcel and start title perfection
**Who / how often:** Land & legal officer (Ngozi Adeyemi), a few times a year per acquisition.
**Starts from:** *Parcels list* → **Add parcel**, ⌘K **New parcel**, or the *Titles in progress* tile's "Add your first parcel" on Home before there are any parcels.

**Steps**
1. Land & title → **Add parcel** (1). *Add / edit parcel* opens as a side sheet (full screen on phones), held in the address (`?sheet=add`), so Back closes it.
2. Type the **Parcel name** ("Plot 22, Folu Ayo"). Pick **State** and **LGA** (the LGA list follows the state; changing the state clears an LGA that isn't in it), **Area or town**, and **Size** with its unit (hectares, m² or plots; plots can say their own size, "12 plots of 648 m²"). Under Size, the optional **Boundary**: open it, or just paste the beacon table copied from Excel anywhere in the sheet and it opens with the beacons filled in. **Coordinate system** starts on the state's default ("Minna / UTM zone 31N · As on most Lagos survey plans") and follows a change of state until picked by hand. **Paste from Excel** (or type in the grid: Enter moves down, a table pasted into any cell fills the grid) gives the **Beacons** with each side's length; type **Area on survey plan**. The area is worked out on the device: "4.18 ha worked out from 5 beacons · 4.20 ha on the survey plan · 0.5% difference · Matches the survey plan" (more than 1% out is an amber warning, never a block; without a survey plan area it compares with Size). The server checks where the beacons land and whether they overlap another parcel (amber, with **Open it**). **Status** starts on *Under acquisition*. **Company** starts on the company in the switcher, else the only one, else the last one used on this device; the state is remembered the same way. *More options:* **Acquisition date**, **Acquisition cost** (₦), **Bought from**, notes.
3. Drop the papers into *Documents* (or **Choose files**, or **Take photo** on a phone). Each file starts uploading at once and gets a type guessed from its name ("survey", "gazette", "c of o", "consent", "deed", "receipt", "agreement"); a stage's document can take its number and issue date. *Title stages* shows the state's usual stages (Survey plan → Excision gazette → C of O; in the FCT Survey plan → R of O → C of O), each marked *Granted* once its document is among the files. **Edit stages** sets them to how the land was titled; a dropped document whose stage isn't in the list adds that stage, granted.
4. **Save parcel** (2). It waits for uploads still going ("Waiting for 1 upload…"). *Parcel detail* opens with the title stage tracker; uploaded documents sit in the vault under their names. Toast "Plot 22, Folu Ayo added".

**Behind the scenes:** the next reference (`P-0022`), never reused; size stored in m²; the state's default stages, or the ones picked; every stage whose document was uploaded is saved `granted` in the same transaction (dated with the document's issue date, otherwise "Granted · date not recorded"), and an *Acquired* parcel with every stage evidenced opens as `titled`. Family receipts, purchase agreements and *other* documents grant nothing. Audit: `land.parcel.created`, `land.document.uploaded` per file, `land.title_stage.updated` with `fromAdd`, and `land.boundary.set` with `fromAdd` when beacons were typed (saved in the same transaction; a bad boundary saves nothing). The acquisition cost is stored in NGN, not posted to the ledger (Finance offers that later).
**Done when:** the parcel is in the list with its title stage and status, and its documents are in the vault.
**Watch for:**
- A name already used by an active parcel: "There's already a parcel called Plot 22, Folu Ayo." with **Open it**; saving is still allowed.
- An LGA outside the state: "Pick an LGA in Lagos."
- A member limited to some companies only sees and picks those companies; another company's parcel answers "not found".
- Sales, PM and Viewer see the parcel without acquisition date, cost or seller.
- A file over 25 MB or not a PDF, JPG, PNG or HEIC is refused with its reason; a dropped connection pauses the upload ("Upload paused. It will continue when you're back online.") and it resumes while the page is open; **Try again** on a failed file keeps the form.
- Offline: **Save parcel** is off with "You're offline. Your changes are kept; save when you're back online."
- A parcel of an archived company is read-only with "{Company} is archived. Restore the company to change this parcel."
- Fields are checked when you leave them only once something was typed, and all of them on Save; the cursor goes to the first problem.
- A boundary that crosses itself, a beacon at the same point as the one before, or a label used twice is named on its row ("The boundary crosses itself between SC/LA 4411–4412 and SC/LA 4413–4414. Check the order of the beacons."); the parcel isn't saved until it's fixed or the beacons are cleared.
- The boundary overlaps another parcel: amber "Overlaps Victoria Gardens tract by about 0.12 ha. Check both survey plans.", saving still allowed; the toast repeats it.

**Target:** 2 clicks plus typing; under 3 minutes with the boundary and two documents (five beacons pasted in one action, under 30 seconds). **Test:** `apps/web/e2e/land/add-parcel.spec.ts` **Status:** built

## J-LND-02 · Move a title stage forward with evidence
**Who / how often:** Land & legal, whenever the registry moves (weekly), often on a phone at the Lands Bureau.
**Starts from:** *Parcel detail* → a stage on the tracker or the header's **Update {current stage}** (e.g. **Update C of O**; on phones a sticky button); a queue item's **Update stage** on the Land & legal home; or ⌘K the parcel's name.

**Steps**
1. Click the stage, or **Update C of O** (1). *Title stage update* opens as a side sheet (full screen on phones), held in the address (`?sheet=stage&stage=c_of_o`), so Back closes it. **Stage** at the top can switch to another stage until something is typed. The likely next status is selected (not started or in progress → *Submitted*; submitted or queried → *Granted*), **Date** is today, **Issued by** is the authority last used for that stage in the state.
2. Pick a status: *In progress*, *Submitted*, *Queried*, *Granted* or *Rejected*. Add the **Reference** (file number), **What happened** (needed for *Queried*, *Rejected*, and when a granted stage changes), and for *Submitted* or *Queried* an optional **Follow up by** date ("It shows in your Home queue on that day.").
3. *Documents:* for *Granted*, drop the stage's document, or use the one already in the vault ("Uses C of O v1 from the vault."). For other statuses a file starts as a named document: *Application acknowledgement*, *Query letter* or *Rejection letter*.
4. **Save update** (2) (**Resubmit** when a rejected stage goes back to *Submitted*). The tracker moves; toast "C of O granted · Undo". If every stage is now granted on an *Acquired* parcel, the badge reads *Titled*.

**Behind the scenes:** one transaction updates the stage, files attachments (a stage's document becomes its next version; the reference and date become the version's number and issue date), and sets the parcel `titled` or back to `acquired`. Audit `land.title_stage.updated` (and `land.document.uploaded`), shown in the parcel's *Activity*. A follow-up date puts a "Follow up C of O" item in the queue on that day; a stage in progress or submitted for 90 days with no follow-up date shows as stalled. Undo is open to the author for 2 minutes, until someone else changes the stage. (The MD's digest mention waits for the digest, R2.)
**Done when:** the tracker shows the new status and date, the evidence is in the vault, and any queue item for that stage has left Home.
**Watch for:**
- *Granted* with no document of the stage's type: "Attach the C of O to mark it granted."
- *Queried* or *Rejected* without *What happened*: "Say what the registry asked for." / "Say why it was rejected."; a date after today: "Enter a date on or before today."
- Someone else updated the stage first: "Ngozi Adeyemi updated this stage a moment ago. Check the latest, then save again." What was typed stays.
- Closing the sheet with changes asks first.
- Roles with view only (Sales, PM, Finance, Viewer) see the tracker; stages don't open.
- **Edit stages** (⋯ menu or the tracker): add any catalog stage; a stage that has started or holds a document stays; at least one stays.
- Documents: a type already in the vault becomes its next version ("Upload as v2", "v2 · 2 earlier"); **Remove** a version needs a reason, leaves with Undo and stays in the activity; the only file behind a granted stage can't be removed ("This is the evidence for the granted C of O. Upload the right file first."). Preview holds its place in the address (Back closes it); phones open the browser's viewer; HEIC photos download.
- From Home on a phone: sticky **Upload document** → parcel (last used) and type (picked, else guessed from the file name, else the current stage's document) → **Take photo** → **Upload**: 3 taps. Toast with **Open parcel**. An upload never grants a stage by itself.

**Target:** 2 clicks plus the upload. **Test:** `apps/web/e2e/land/title-stage.spec.ts`, `apps/web/e2e/land/documents.spec.ts`, `apps/web/e2e/home/land-home.spec.ts` **Status:** built

## J-LND-03 · Record and clear an encumbrance
**Who / how often:** Land & legal (Ngozi Adeyemi) records and asks to clear, rarely but urgently, often on a phone; an approver in Land & legal, Finance (Aisha Bello) or Admin, then the owner (Olumide Bankole), approve clearing a few times a year.
**Starts from:** *Parcel detail* → ⋯ **Add encumbrance**, the Encumbrances tab's **Add encumbrance**, or ⌘K **Add encumbrance** on a parcel's page. Clearing starts from the banner's or the claim card's **Clear**. A hearing coming up brings the parcel back to the Land & legal Home.

**Record (3 clicks plus typing)**
1. ⋯ → **Add encumbrance** (1, 2). *Add encumbrance* opens as a side sheet (full screen on phones), held in the address (`?sheet=encumbrance`), so Back closes it.
2. Pick **Type** (court order, caveat, family dispute, lien, mortgage; no default, the button reads **Record** until one is picked). Type **Claimant or holder**; **Date served or lodged** starts on today; **Reference** (suit or caveat number); drop the **Evidence** (one file, required, uploads at once); **Lawyer** starts on the last one this person used on this device; **Next date** (*Hearing* for a court order); *More options* › **Notes**. **Block sales on this parcel's units** is locked on with "A court order always blocks sales." for every type but a mortgage, where it's a switch, off.
3. **Record and block sales** (3) (**Record mortgage** for a mortgage that doesn't block). Toast "Caveat recorded. Sales on this parcel are blocked." (or "Mortgage recorded"). A rose banner appears between the header and the tracker ("Caveat CV/LAG/2026/0042 · New sales on this parcel's units are blocked until it's cleared."), the header shows *Encumbered*, the list shows the claim in its *Encumbrance* column, under the *Encumbered* and *Blocking sales* chips, and in "… · 2 blocked by encumbrances". A non-blocking mortgage is amber everywhere: "Mortgaged to Sterling Bank · sales aren't blocked", header *Mortgaged*.

**Edit**
- The claim's card on the Encumbrances tab → **Edit**: the same sheet without Type, Block sales or Evidence (a better scan goes into Documents as a new version). **Save changes** → "Caveat updated"; a new hearing date shows on the banner at once.

**Clear (3 clicks plus the evidence)**
1. The banner's **Clear** (1) (or the card's; a non-blocking mortgage is cleared from its card only). *Clear encumbrance* shows what's cleared ("Caveat CV/FCT/2026/0233 · since 4 Nov 2026"), **Cleared on** (today), **Evidence of clearance** (required), **Note** with a **Recorded in error** chip that fills it, and who approves, read from the rule: "Needs approval by Land & legal, Finance or Admin, then Owner. Sales unblock once it's approved."
2. **Send for approval** (2) opens the shared *Send for approval* sheet with **Why?** prefilled from the note → **Send for approval** (3). Toast "Sent to Aisha Bello for approval". The banner loses **Clear** and shows "Clearing waiting for approval by … · sales stay blocked until it's approved" with **Cancel request** (the maker) and **See the request** (the maker and approvers). On the Encumbrances tab the card shows it instead, without **Edit** or **Clear**.
3. Aisha approves step 1 from *Approvals* (**Clear caveat and unblock sales**, 2 clicks): nothing changes on the parcel. Olumide approves step 2: the claim is *Cleared*, the banner and badge go, and the card moves under *Cleared* with "Cleared 14 Jan 2027 · approved by Aisha Bello, Olumide Bankole".

**Home**
- Land & legal: *Encumbrances blocking sales* (parcels blocked, "Oldest since 4 Nov 2026" or "Nothing blocks sales"; "Blocking sales" on phones) opens the *Blocking sales* list; the *Encumbrances* panel lists up to 5 active claims, blocking ones first ("Caveat · Idu family land", "Blocks sales · Okafor family", "Next date 11 Dec"); a next date within 30 days is a queue item ("Next date 11 Dec", rose *Blocker* when it blocks sales, "In 12 days") with **Open parcel**, and once passed it reads "Hearing was on 14 Jan · set the next date" until updated.
- Owners and admins: *Needs attention* has one item per blocked parcel, "Caveat blocks sales on Idu family land", "Since 4 Nov", **Review** to the Encumbrances tab. It leaves when the parcel is unblocked.

**Behind the scenes:** recording saves the claim `active` and files its evidence in the vault as an *Encumbrance evidence* document named "Caveat · CV/LAG/2026/0042", in one transaction with the parcel locked; from then on the sales-block rule answers *blocked* (decision 0027), and Projects and Sales call it before every new reservation or subscription when they ship (existing subscriptions keep collecting). Audit `land.encumbrance.recorded` / `updated` / `cleared`. After commit, owners whose companies include the parcel's are emailed "Caveat recorded on Plot 22, Folu Ayo · blocks new sales" (or "· Sales aren't blocked."), never the claimant, lawyer or notes. Asking to clear files the clearance evidence ("Clearance · Caveat · …") and creates the approval request *Clear an encumbrance* in the same transaction; with no matching rule it's refused (decision 0026), so one person can never unblock sales. The last approval clears it as the maker, in that transaction; the parcel's Activity shows "Asked for approval", "Approved step 1" and who approved. Activity and the audit trail record only that a claimant, lawyer or note was recorded or changed.
**Done when:** a recorded claim blocks sales and shows wherever the parcel appears; a cleared one is frozen under *Cleared* with its approvers, and the parcel is unblocked unless another blocking claim remains.
**Watch for:**
- No evidence: "Attach the court order, caveat or other evidence." / "Attach the evidence of clearance, e.g. the withdrawal or discharge."; the sheet stays open with what was typed. Missing type or claimant are marked on their fields ("Enter who holds the claim, e.g. Ogunleye family"); a next date over ten years ahead: "Enter a date within the next 10 years"; a cleared-on date before the date served: "Enter a date on or after 4 Nov 2026, when it was served."
- Several active claims: the banner names the most serious (court order, caveat, family dispute, lien, mortgage) with "and 2 more" to the tab; the parcel stays blocked until every blocking one is cleared.
- While clearing waits, the claim can't be edited or cleared again; **Cancel request** brings **Clear** back. A rejected or expired request changes nothing and it still blocks.
- The maker can't approve their own request ("This is your own request."), and nobody approves two steps.
- No clearing rule (an owner deleted it): the sheet says "Clearing an encumbrance needs an approval rule for {company}. Ask an owner to add one in Approval rules." and **Send for approval** is off. Nobody who can take a step (e.g. only Ngozi and one owner): the request is refused with who's missing.
- Archive is off in the ⋯ menu with "Clear the caveat first" ("Clear the mortgage first") while any claim is active; titling carries on.
- Sales, PM and Viewer see the banner, the type, reference, dates and the block, with "Claimant, lawyer and files are shown to Land & legal and approvers.", and no **Add**, **Edit** or **Clear**. A member limited to one company never sees another company's claims.
- Offline: **Record** and **Save changes** are off with the slice-1 line, and **Send for approval** with "You're offline. What you typed is kept; send when you're back online."; what was typed stays.
- An archived parcel or company is read-only: no Add or Clear.

**Target:** record in 3 clicks plus typing, under a minute with the evidence; clear in 3 clicks plus the evidence; each approval 2 clicks. **Test:** `apps/web/e2e/land/encumbrance.spec.ts`, `apps/web/e2e/home/land-home.spec.ts`, `apps/web/e2e/land/encumbrance-offline.spec.ts` (not covered by e2e yet: the *Blocking sales* chip) **Status:** built (slice 2)

## J-LND-04 · Add or correct a boundary and see parcels on the map
**Who / how often:** Land & legal officer (Ngozi Adeyemi) when a survey plan arrives or is corrected; the owner (Olumide Bankole) and Sales look at the map any time.
**Starts from:** a parcel's **Boundary** tab (**Add boundary** / **Edit boundary**), the parcel's ⋯ menu, or the parcels list's **List | Map** toggle.

**Steps (Ngozi)**
1. Open the parcel → **Boundary** tab (1). Without a boundary: "No boundary yet. Type or paste the beacons from the survey plan to see this parcel on the map." → **Add boundary** (2). With one: the map fitted to it, "Minna / UTM zone 31N · shown on the map to within about 15 m; the beacons are the legal boundary", the area check, any overlaps, the beacons as typed with each side, and "Set by Ngozi Adeyemi · 12 Dec 2026" → **Edit boundary** (2).
2. *Edit boundary* opens as a wide side sheet (`?sheet=boundary`; full screen on phones): the map preview beside the fields from 1024 px, under the beacons on phones. **Coordinate system**, the **Beacons** grid, **Paste from Excel** ("Replace the 5 beacons you have?" when the grid isn't empty), **Area on survey plan**, the area check and the server's warnings, as in J-LND-01.
3. Beacons in the wrong columns: "These beacons aren't in Lagos. Check the coordinate system, or whether easting and northing are swapped." with **Swap easting and northing** (one click puts them right). Outside Nigeria altogether the warning is rose and Save is refused with the same offer.
4. **Save boundary** (3). Toast "Boundary saved" (with "It overlaps Admiralty Way plot by about 0.45 ha. Check both survey plans." when it does). The header shows "Boundary 4.18 ha".
5. A wrong boundary: **Remove boundary** in the sheet → "Remove this boundary?" "Parkview Block B's 4 beacons come off the map. The survey plan stays in the vault, and the beacons stay in the activity." → **Remove boundary**. Toast "Boundary removed".

**Steps (Olumide, the map)**
1. Land & title (1) → **Map** (2) (`?view=map`; on phones, **Map** beside **Add parcel**). Every parcel with a boundary that the search, chips and company match, coloured *Titled* (emerald), *In progress* (blue), *Blocking sales* (rose, dashed) or *Not started* (slate), with a legend (**Key** on phones); zoomed out, parcels are dots. The first view fits the biggest group, with a chip for the rest ("Idu family land is in Abuja Municipal · Show"). "4 of 6 parcels have a boundary. Add the beacons on a parcel's Boundary tab to see the others."
2. Click a parcel, or pick it in **Parcel** (keyboard and screen readers): *Selected parcel* shows its name and status in words, area and LGA, size, title stage and encumbrance, and **Open parcel** (`?sel=` keeps the choice for Back and a shared link). On phones it's a short card (the picker and **Open**, one line of facts) over the map, or under it on a short screen.

**Behind the scenes:** the beacons are stored as typed with the exact version of the coordinate system; the area is worked out on the survey grid (shoelace, decimal), the map ring on the server (proj4), and overlaps with the organization's other non-archived parcels each time they're asked for, never stored. Parcels in companies the viewer can't see are never named: "May overlap a parcel in a company you can't see. Ask an owner to check it." The live check is debounced and limited to 60 a minute ("You've checked a lot of boundaries this minute. Try again shortly.", shown quietly; nothing typed is lost). The map asks for 200 parcels at a time in the visible area when there are more ("Showing 200 of 812 parcels here. Zoom in or filter to see the rest."). Audit: `land.boundary.set` with the full before and after, `land.boundary.removed`. Tiles come from server configuration; tile requests carry no parcel data and only the site's origin as referrer.
**Done when:** the boundary is on the parcel's map and the list's map, with its area checked against the survey plan.
**Watch for:**
- Someone else saved or removed the boundary first: "Ngozi Adeyemi changed this boundary a moment ago. Check the latest, then save again."; the beacons typed stay, and the next save is checked against the latest.
- Offline: the grid, paste, ring checks and area all work on the device; the preview says "Map preview needs a connection. The area is worked out on your device."; **Save boundary** is off.
- No street map: "No street map here. The boundary is drawn from the beacons." when none is set up; "Street map didn't load. The boundary is drawn from the beacons." when tiles fail. The boundary still draws on a plain grid.
- Opening Edit boundary always fetches the boundary again and saves against that version, so a stale page can never overwrite someone's change.
- Sales, PM, Finance and Viewer see the tab and the map without **Add boundary** or **Edit boundary** ("No boundary recorded yet.").
- An archived parcel or company is read-only.

**Target:** correct a boundary in 3 clicks plus the paste; "which parcels are near the Lekki–Epe Expressway?" in 2 clicks. **Test:** `apps/web/e2e/land/boundary.spec.ts`, `apps/web/e2e/land/accessibility.spec.ts` (e2e points tiles at a stubbed test host, so the street map, its attribution and failing tiles are covered; not covered: the 200-parcel cap) **Status:** built
