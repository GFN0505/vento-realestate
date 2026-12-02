# Change the BoQ after the original budget is kept

Once a project's original budget is kept, it's the figure the bank and your board were shown. From then on, a BoQ change that moves money waits for a second person to approve it, so the budget never changes quietly. Changes to wording save at once.

**Which changes wait**
- Adding or removing an item, or changing an item's **Quantity**, **Unit**, **Rate** or **Phase**. A new unit counts: 100 bags and 100 tonnes are different amounts of work.
- Importing a BoQ from Excel, and undoing an import.
- Changes to the description, specification, area, material, item ref or bill section save straight away. If you change one of these together with a quantity, unit, rate or phase, the whole change waits, and the approver sees every field you changed.
- By default an owner or admin approves, whatever the amount. An owner can raise the amount or change who approves in **Settings → Approval rules** ("Change the BoQ after the original budget is kept"). You can't approve your own change.

**Send a change for approval**
1. Open the project's **BoQ** tab and make the change as usual: **Add item**, open an item and change it, or **Remove item**.
2. Click **Save item** (or **Remove item**). *Send for approval* opens with what will change, for example "Rate ₦8,600 → ₦9,800" and "Budget ₦3,100,000,000 → ₦3,122,080,000", and who approves it.
3. Under **Why?**, tell the approver why, then click **Send for approval**. You'll see "Sent to Olumide Bankole for approval".

Nothing changes until it's approved. You can have up to 50 changes waiting on one project at a time. Meanwhile:
- An item you changed or removed shows "Change waiting for approval by …" (or "Removal waiting…"), and it can't be changed again until the request is decided.
- An item you added shows in "1 change waiting for approval" with its phase and amount.
- **See the request** opens it in **Approvals**. If you asked for it, **Cancel request** takes it back; nothing needs putting back.

**Import a BoQ, or undo one**
- On the import's last step, the page says "This project's original budget is kept, so this import needs approval first." Click **Send for approval**, say why, and send. The summary shows *Waiting for approval*; the items are added when it's approved. If it's rejected, runs out after 7 days, or you cancel the request, the import is yours to change and send again.
- The approver sees how many items the import adds to each phase and for how much, and its five largest lines, and can click **See the rows** to read every row of the file (nothing can be changed there) before deciding. If the rows change before then, the request is out of date and you send it again.
- **Undo import** in **Import history** asks why in the same way. The items stay in the BoQ until it's approved. Undo is only possible for 7 days after the import, so the approver sees "Undo available until …"; approved after that, it can't run.

**Supersede the original budget (owners)**
If the original budget was wrong, or the bank signed a revised BoQ, an owner can make the BoQ as it is now the new original budget.
1. Open the **Budget vs actual** tab. Under **Original budget**, click **⋯** then **Supersede original budget**.
2. Check the figure in the title, for example "Make ₦3,100,000,000 the original budget?", and say why in at least 10 characters.
3. Click **Supersede original budget**.

If the BoQ changed while you were deciding (even money moved between phases at the same total), the dialog shows the new figures and keeps what you typed, so you confirm exactly what you see. The old original budget stays in the history with who kept it, when and why, and "Revised from" now reads from the new one. Nobody approves this, so every other owner gets an email saying who superseded it, the figures and the reason. When every phase already matches its original budget there's nothing to supersede, so the action isn't offered.

**Good to know**
- If you're the only owner and there's no admin, your own changes save at once; the audit log notes that nobody else could approve them.
- Saving and sending are off while you're offline.
- If you make a lot of BoQ changes in one minute, the next one says how long to wait, for example "Try again in 40 seconds". What you typed stays.
- If a change to an item is already waiting for someone else's request, the item says who decides it; you can change it once that's decided.
- Every change made to the BoQ is in the project's **Activity**. Requests and decisions are in **Approvals** and the audit log.
- An approval rule with a minimum amount ("over ₦5,000,000") applies to each change on its own. Several smaller adds or edits that together pass the amount each save at once, so if that matters to you, keep the rule at any amount, or check the project's **Activity** and the audit log.

Related: *Edit a project's BoQ*, *Import a BoQ from Excel*, *Approve or reject a request*, *Set approval rules*
