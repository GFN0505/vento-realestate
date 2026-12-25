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
**Starts from:** ⌘K, the top bar's **Ask**, or **Ask** in the phone menu. Needs the `ai.ask` feature on for the organization (the Vento Real Estate team switches it on) and AI view on the role. Without either, Ask isn't shown anywhere.

**Steps**
1. Type a question in ⌘K ("How much is overdue in Parkview?") and press **Tab** (or choose the last row, **Ask “…”**). Or click **Ask** in the top bar, or open **More → Ask** on a phone. With no question typed yet, the empty panel says what Ask does and offers up to 5 example questions that fit the person's role and modules; tapping one asks it.
2. The Ask panel opens (a side panel of about 480 px, full screen on phones) with the question and "Working it out…", then the answer: the figure first, a line saying what it's based on ("Based on 14 sales you have access to."), suggestions only when the person asked for advice or a figure shows a clear problem, and up to 3 links to the pages where the person acts. The answer carries the AI marker.
3. Click a link, for example **Overdue buyers · Parkview**. The page opens already filtered, the panel closes, and the conversation is kept for the next time Ask opens.
4. Ask a follow-up in the same panel, up to 10 questions in a conversation. Enter sends, Shift+Enter starts a new line, 500 characters at most (a counter shows from 400). The 11th gets "Start a new conversation to keep asking." **New conversation** starts afresh.
5. A how-to question ("How do I reschedule a payment plan?") is answered from the help articles, in a few steps with a link to the page. Only articles for modules that are on, and pages the person can open, are used. With no article: "Vento Real Estate's help doesn't cover that yet, so I won't guess the steps."

**Things Ask says plainly**
- Asked to change something (approve, send, record, delete): it can only read, and it links the page where the person does it (Approvals for anything waiting for approval).
- Asked to predict: the relevant figures (what is due this week) and "I don't predict."
- A module that is off: "HR & payroll isn't switched on for {organization}. The Vento Real Estate team can switch it on."
- A figure Vento Real Estate doesn't show yet (cash, what the organization owes, taxes due): it says so.
- The organization's daily limit used up (40 by default): "Your organization has used today's 40 questions. Ask again tomorrow." No model is called.
- Claude down, slow (over 25 seconds) or rate-limited: "Ask isn't answering right now. Try again shortly." with **Try again**. That question doesn't count, and the rest of the app works.
- Offline: "You're offline. Ask needs a connection." What was typed is kept.

**Behind the scenes:** read-only. Each lookup is the same read the matching page uses, run as the signed-in person (organization from the sign-in, companies and projects as limited on the pages, each module's own feature and permission), inside a read-only database transaction. A member limited to Parkview sees Parkview's figures only, and the basis line says so. No buyer names, phone numbers, emails, ID numbers, addresses, notes or individual salaries reach the model. Links come from a fixed list; the server builds each URL and drops any the person can't open. Each question is stored with its outcome (answered, refused or failed), model, tokens and timing; answered and refused questions count toward the daily limit, failed ones don't. The question text and stored answer are erased after 90 days (the person's older questions then read "This question was erased after 90 days."), and the Vento Real Estate team never sees the text. The daily limit is `ask_questions_per_day` (40 a Lagos day unless the plan or an override sets another number).
**Target:** an answer in under 8 seconds for 9 in 10 questions; from ⌘K, one action to a question asked (Tab). **Test:** `apps/web/e2e/ai/ask-vento.spec.ts` (⌘K → Tab → answer → link opens the filtered page, follow-up, New conversation; phone More item; the Parkview-limited member; "Approve…" can't change and links Approvals; no help article; model failure keeps the app working; Sales has no Ask; 1280 and 375 px, light and dark), `apps/web/e2e/ai/ask-vento-click.spec.ts` (every door, example, key and state); the model is a scripted mock, so e2e never calls Claude. **Status:** built (Ask brick 1)
