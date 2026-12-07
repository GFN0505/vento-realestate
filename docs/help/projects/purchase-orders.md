# Raise and issue a purchase order

A purchase order (PO) is what you send a vendor: what to deliver, where, by when and at what price. It belongs to the project's company. Once it's issued, its amount counts as committed cost in *Budget vs actual*, and its prices join your material rates.

**Raise a purchase order**
1. Click **Raise PO** on a material request, or ⋯ **Raise PO** on the project, or **New purchase order** on the **Purchases** tab or on a vendor's page. You can also press ⌘K and type "New purchase order".
2. **Vendor**: the vendors who have priced these items come first, best recent price first, with their last price, how they've done ("On time 92% · 4 POs") and their registration. Click one, or search for another. A vendor whose registration has expired can't be chosen until a renewed certificate is added.
3. **Lines**: each line shows its phase, quantity, unit and rate. The rate starts from this vendor's last price, else your rates library, else the BoQ, and says which ("BUA Distributors Ltd · 25 Nov 2026"). Change it if the vendor quoted something else. A rate above the BoQ shows in amber ("₦1,200 above BoQ"). Use **Add from the BoQ** or **Add line not in the BoQ** for more lines, up to 100.
4. **Delivery and terms**: check **Deliver by**, where to deliver, the site contact (the last one used on the project) and the **Payment terms** (the vendor's usual ones).
5. **Total** shows the subtotal, VAT for a VAT-registered vendor and the total, and who approves at that total ("Needs approval by Finance, then Owner.").
6. Click **Save draft** to finish later, or **Send for approval** (or **Issue PO** when no approval is needed). If a send fails, sending again carries on with the same draft. When approval is needed, say why in the sheet that opens and click **Send for approval** again.

VAT is worked out from the rate in force on the PO's date. If someone else saves the draft while you're editing it, saving says so: click **Load their changes**, then make yours again.

**Approval**
Your organization's approval rules decide who approves a purchase order, by its total with VAT. Whoever drafted or changed a PO can't approve it, even if their role could. While it waits, the PO shows "Waiting for approval by Finance" and nothing is ordered. If it's rejected, the PO shows "Rejected" with who rejected it and their comment: click **Edit**, change what's needed, then send it again. To withdraw a PO you sent, click **Cancel request**: it goes back to a draft. Approvers decide from **Approvals** ("Approve ₦21,070,000 PO").

**Send it to the vendor**
Once approved, open the PO and click **Download PDF**. On a phone, **Share** sends the PDF straight to WhatsApp or email. The PDF carries your company's letterhead, the lines, VAT, the total and who approved it.

**Close or cancel a purchase order**
- **Close PO** (⋯ on the PO) when the vendor won't deliver the rest: say why ("10 torn bags not replaced"). What wasn't delivered stops counting as committed cost.
- **Cancel PO** when nothing has arrived: say why ("Vendor out of stock"). The whole order stops counting, the prices it added to your material rates are withdrawn, and its request's items go back to waiting for a PO. A draft waiting for approval is cancelled with its request.

**Find a purchase order**
- **Purchase orders** (under Projects in the sidebar; on a phone, tap **More**) lists every PO on the projects you can see, newest first: its number, project, vendor, what it orders, total, deliver-by date, how much has arrived and where it stands. The line under the title says how many are late ("7 purchase orders · 3 late"). A deliver-by date shows in amber on the day it's due and in red once it's late while the PO is still open, with how late under it ("10 days late"); once everything has arrived, or the PO is closed or cancelled, it no longer shows.
- Use the chips (**All**, **Waiting**, **Open**, **Received**, **Closed**) or search by PO number ("PO-0007" or just "7") or the vendor's name. Pick a project, or a company, at the top of the page to see only theirs. If nothing matches, click **Clear filters**. The address keeps your filters, so you can share the link.
- Click a row (or tap a card on a phone) to open the PO; **Purchase orders** at the top of the PO takes you back to the list as you left it. **New purchase order** is at the top of the list for people who draft POs; with no project picked, the form asks which project (unless you work on only one).
- The project's **Purchases** tab lists that project's POs with the same chips, and a vendor's page lists their latest ten. Or press ⌘K and type a PO number or the vendor's name, or "Go to Purchase orders".

**Good to know**
- Purchase orders need a connection: drafting, sending, closing and cancelling are off offline, and what you've typed stays.
- Drafting POs is for people who can add to Projects; sending, closing and cancelling for people who can edit Projects. Someone limited to one project sees only that project's POs.
- An approved PO doesn't change. To order more, raise another PO.
- When a delivery arrives, click **Receive goods** on the PO (see *Receive goods on site*). Its **Deliveries** list what has arrived.
- Purchase orders are part of purchasing, available in early access.

Related: *Request materials from site*, *Approve or reject a request*, *Track budget vs actual*, *Keep your vendors and contractors*
