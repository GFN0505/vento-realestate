# AI add-on

Every journey here has a manual twin elsewhere. With AI off, the screens look the same minus the AI controls.

## J-AI-04 · Turn on AI and set a budget
**Who / how often:** Owner, once, then occasionally.
**Starts from:** *Settings → AI*. It appears only when the organization has the AI add-on and at least one AI feature is released to it ([feature-flags](../specs/feature-flags.md)).

**Steps**
1. Each AI feature available to the organization, with what it does, an example and an estimated monthly cost for this organization's volume. Toggle the ones wanted. Features not yet released to the organization aren't listed.
2. Set the monthly budget, up to the add-on's `ai_budget` limit; alerts at 50/80/100% go to the owner. Raising the limit itself means talking to Vento Real Estate until the billing screen ships.
3. Usage meter shows spend by feature this month.

**Watch for:** budget reached → features pause with "AI budget reached for November. You can keep working as normal, or raise the budget." Manual paths keep working.
**Test:** `e2e/ai/settings-budget.spec.ts` **Status:** draft

## J-AI-01 · Read a scanned C of O with AI
**Who / how often:** Land & legal, per document.
**Starts from:** Uploading a title document on *Parcel detail* (manual twin: J-LND-02).

**Steps**
1. Upload → "Read with AI" (or automatic if enabled).
2. *Document reading review:* extracted fields (number, holder, date, area, issuing authority) beside the document, each with confidence; mismatches with the parcel record highlighted.
3. Accept, edit or reject each field. "Save".

**Behind the scenes:** an AI suggestion record per field; only accepted values change data; usage metered.
**Test:** `e2e/ai/document-reading.spec.ts` (with a recorded model response) **Status:** draft

## J-AI-02 · Match a bank statement with AI
**Who / how often:** Finance officer, with each import (manual twin: J-FIN-03).

**Steps**
1. After import, unmatched lines show AI suggestions (buyer and instalment) with confidence and the reason ("Name 'A OKONKWO' and amount match Instalment 6 of A-14").
2. Confirm individually or "Confirm all high-confidence".

**Test:** `e2e/ai/payment-matching.spec.ts` **Status:** draft

## J-AI-03 · Ask about your business (Ask)
**Who / how often:** Members whose role has **AI → Ask** (Owner, Admin, Project manager and Finance by default), several times a week, often on a phone.
**Starts from:** ⌘K, the top bar's **Ask**, **Ask** in the phone menu, or the *Ask* card on Home. Needs the `ai.ask` feature on for the organization (the Vento Real Estate team switches it on) and AI view on the role. Without either, Ask isn't shown anywhere.

**Steps**
1. Type a question in ⌘K ("How much is overdue in Parkview?") and press **Tab** (or choose the last row, **Ask “…”**). Or click **Ask** in the top bar, or open **More → Ask** on a phone. Or, on Home, type it in the *Ask* card under the greeting and press Return, or tap one of its three suggestions: the panel opens with it asked. With no question typed yet, the empty panel says what Ask does and offers up to 5 example questions that fit the person's role and modules; tapping one asks it.
2. The Ask panel opens (a side panel of about 480 px, full screen on phones) with the question and "Working it out…", then the answer: the figure first, a line saying what it's based on ("Based on 14 sales you have access to."), suggestions only when the person asked for advice or a figure shows a clear problem, and up to 3 links to the pages where the person acts. The answer carries the AI marker.
3. Click a link, for example **Overdue buyers · Parkview**. The page opens already filtered, the panel closes, and the conversation is kept for the next time Ask opens.
4. Ask a follow-up in the same panel, up to 10 questions in a conversation. Enter sends, Shift+Enter starts a new line, 500 characters at most (a counter shows from 400). The 11th gets "Start a new conversation to keep asking." **New conversation** starts afresh.
5. A how-to question ("How do I reschedule a payment plan?") is answered from the help articles, in a few steps with a link to the page. Only articles for modules that are on, and pages the person can open, are used. With no article: "Vento Real Estate's help doesn't cover that yet, so I won't guess the steps."
6. *(Ask brick 2)* Ask about one sale or unit: "Why was SUB-0044 rescheduled?", "Who changed the price of unit B-12?", "What happened on SUB-0098 this month?", "How much does SUB-0044 still owe?". The answer gives the date, what changed (before → after), the reason (a cleaned reason: names, emails, links and handles read "someone", phone and long numbers "a number", cut to 80 characters), and who asked and who approved, named as on the record's Activity (an applied reschedule is the approver's, as the Activity shows it). Then a link such as **SUB-0044 · Activity**, which opens the sale scrolled to its Activity section with the heading focused; **Unit B-12 · Parkview Residences** does the same on the unit page, or opens its top (List price, Price history) for a price answer when the unit has no Activity events. A link to the page already open, or its Activity, doesn't add a history entry, so one **Back** leaves the record. Sales and units are named by reference. "This sale" or "this unit" uses the page the person is on. *(PR 2)* Parcels and projects the same way: "When did P-0007 get its C of O?", "Who marked roofing done on Parkview Residences?", "What happened on P-0012 this month?". A parcel is always named by reference, never its name, even when the person typed the name to find it (a parcel's name can carry a landowner's); a project by its full name. The link **P-0007 · Activity** or **Parkview Residences · Activity** opens the page with its Activity in view: from 1024 px the side column's heading scrolls below the top bar and takes focus; below it the Activity tab is opened, scrolled into view and focused. A parcel needs Land view, a project Projects view; a project's Sales events need Sales view, as on its Activity.
7. *(Ask brick 2)* Opened on a sale, unit, parcel or project page, the empty panel's first example names that record ("What happened on SUB-0044?", "Who changed B-12's price?", "What happened on P-0012 this month?", "What happened on Parkview Residences this week?"); a page the person can't open gets brick 1's examples.

**Things Ask says plainly**
- Asked to change something (approve, send, record, delete): it can only read, and it links the page where the person does it (Approvals for anything waiting for approval).
- Asked to predict: the relevant figures (what is due this week) and "I don't predict."
- A module that is off: "HR & payroll isn't switched on for {organization}. The Vento Real Estate team can switch it on."
- A figure Vento Real Estate doesn't show yet (cash, what the organization owes, taxes due): it says so.
- The organization's daily limit used up (40 by default): "Your organization has used today's 40 questions. Ask again tomorrow." No model is called.
- Claude down, slow (over 25 seconds) or rate-limited: "Ask isn't answering right now. Try again shortly." with **Try again**. That question doesn't count, and the rest of the app works.
- Offline: "You're offline. Ask needs a connection." What was typed is kept.
- *(Brick 2)* A record the person can't open, or that doesn't exist: "I can't find SUB-0051 among the sales you can open. Check the number and ask again." (the same words for both, no link); a unit: "I can't find unit A-02 among the units you can open. Check the number and ask again."; a parcel: "I can't find P-0007 among the parcels you can open. Check the number and ask again." ("that parcel … Check the name" when asked by name); a project: "I can't find that project among the projects you can open. Check the name and ask again." Archived parcels and projects are found exactly when their page opens them.
- *(Brick 2)* A unit number in two of the person's projects: "There's a B-12 in Parkview and in Lekki Pearl. Which one?" A parcel name shared by several parcels: "More than one parcel has that name: P-0003 and P-0007. Which one?" A project name matching several: Ask asks which, naming them. The person types the answer (no buttons yet).
- *(Brick 2)* Nothing in the period: "Nothing was recorded on SUB-0098 this month." More than 20 events: "That's the latest 20. See the rest in Activity on SUB-0012.", with the basis "Based on the latest 20 of 54 events on SUB-0012." (the same for units, parcels and projects).
- *(Brick 2)* A buyer's details: "Ask doesn't show buyers' names or contact details. Open SUB-0044 to see them."
- *(Brick 2)* A reason cleaned to nothing, or one that reads like instructions: "No reason is shown here. Open the sale to read it." (or "Open P-0007 to read it.")
- *(Brick 2)* A cancelled request: fixed words, never its note ("Cancelled by the person who asked"; "Cancelled automatically" when its maker left).

**Behind the scenes:** read-only. Each lookup is the same read the matching page uses, run as the signed-in person (organization from the sign-in, companies and projects as limited on the pages, each module's own feature and permission), inside a read-only database transaction. A member limited to Parkview sees Parkview's figures only, and the basis line says so. No buyer names, phone numbers, emails, ID numbers, addresses, notes or individual salaries reach the model. Links come from a fixed list; the server builds each URL and drops any the person can't open. Each question is stored with its outcome (answered, refused or failed), model, tokens and timing; answered and refused questions count toward the daily limit, failed ones don't. The question text and stored answer are erased after 90 days (the person's older questions then read "This question was erased after 90 days."), and the Vento Real Estate team never sees the text. The daily limit is `ask_questions_per_day` (40 a Lagos day unless the plan or an override sets another number). (Brick 2) One more tool, `record_lookup` (9 of 16), whose parts read each record's own page and Activity as the person: sale, sale history, unit and unit history (PR 1); parcel history and project history (PR 2, through the tabs' own `parcelActivityRows` and `projectActivityRows`). Events pass an allowlist of actions and fields; free-text reasons pass `cleanReason` with the record's contacts' names (the buyer and a company buyer's KYC director; a parcel's seller, claimants, lawyers and title issuers; a project's vendors, site contacts, delivery signers and every person who is a vendor in the organization) and whole place phrases (the parcel's name and each part of it; a project's linked parcels' names); a project's milestone names and phase labels pass the title rule. Reasons are cut to 80 characters and are withheld when they read like instructions; at most 20 events a lookup. Opened-signed-contract events reach the sale's Activity, and Ask, only with Compliance view. Staff are named as the Activity names them, so staff names now reach the AI processor (decision 0071); buyers, vendors and other outside people never. Known limit (owner accepted): an untitled first name of someone who isn't a contact on the record can survive cleaning.
**Target:** an answer in under 8 seconds for 9 in 10 questions; from ⌘K, one action to a question asked (Tab). **Test:** `apps/web/e2e/ai/ask-vento.spec.ts` (⌘K → Tab → answer → link opens the filtered page, follow-up, New conversation; phone More item; the Parkview-limited member; "Approve…" can't change and links Approvals; no help article; model failure keeps the app working; Sales has no Ask; 1280 and 375 px, light and dark), `apps/web/e2e/ai/ask-vento-click.spec.ts` (every door, example, key and state), `apps/web/e2e/ai/ask-records.spec.ts` (brick 2 PR 1: why-rescheduled → **SUB-0044 · Activity** opens the sale at its Activity and a follow-up stays on it; on a sale's page the first example names it and "this sale" means it; on a unit's page the first example names the unit and its answer opens the unit; the Parkview-limited member gets the not-found sentence; a sale opened at its Activity at 375 px in light and dark, no sideways scroll, axe clean; brick 2 PR 2: on a parcel's page the first example names it by reference and its link opens Activity; a project's history links to its Activity, where the page lands; the Parkview-limited member gets the not-found sentence for a parcel in Lekki Pearl); the model is a scripted mock, so e2e never calls Claude. Ask runs at effort high (owner, 25 Dec 2026), so answers take about a second longer. **Status:** built (Ask brick 1; brick 2 PR 1: steps 6–7 for sales and units; brick 2 PR 2: steps 6–7 for parcels and projects)
