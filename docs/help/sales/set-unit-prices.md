# Set unit prices with a price list

A price list sets each unit type's price from a date, and any unit's own price (a corner plot, say). Finance approves it first. Once approved, a list never changes: the next prices are a new list, so every quote and every signed price can be traced to an approved one.

**Make the first price list**
1. Open **Sales → Price lists** and pick the project at the top, then click **New price list**. You can also press ⌘K and type "New price list".
2. Give it a **Name** ("Phase 2 prices") and the date it starts, **Effective from**: today or later.
3. Enter a price for each unit type. A type left without a price says so ("4-bed terrace has no price. Its units can't be sold under this list."); you can still send the list.
4. For a unit with its own price, click **Add unit price**, choose the unit and enter its price. It replaces its type's price for that unit only.
5. Under **Charges**, click **Add charge** for each fee the buyer pays on top, like a legal fee of 5% with the deposit, or a fixed amount with the last instalment. Up to 10.
6. Click **Send for approval**, say why, and click **Send for approval** again. You'll see "Sent to … for approval". To keep working on it first, click **Save draft**.

While it waits, the list reads "Waiting for approval by Finance" and can't be changed; click **Cancel request** to take it back. If it's rejected, it comes back as a draft with the comment ("Rejected by Aisha Bello: …"): change it and send it again. A project has one draft at a time; **Delete draft** removes it.

**When prices change**
A list becomes current on its date, and stays current until the next approved list's date. If it's approved after its date, it starts on the day it's approved. Two approved lists can't start on the same day ("Phase 2 prices already start on 1 Nov 2026. Pick another date.").

**Schedule the next phase**
1. On **Price lists**, click **Schedule next phase**.
2. Enter **Raise by** (8 for 8%) and choose **Round to** ₦100,000 or ₦1,000,000. Every price, and every unit's own price, is raised from the current list: ₦85,000,000 + 8%, rounded to ₦1,000,000, is ₦92,000,000. Each type shows its change ("Now ₦85,000,000 · +8.2%"). Change any price by hand if you need to.
3. Set the date and name, then **Send for approval** as above.

**Read the price lists**
The page lays each unit type against the latest past list, the current one, any scheduled ones and the draft, with the change on the last column and each list's charges below. On a phone each list is a card. Click a list's name to open it. Approved prices don't change; a signed price never changes either.

**Approve a price list (Finance)**
Open **Approvals**, then the request ("Phase 3 prices · Victoria Gardens Phase 2"). It shows each type's price before and after with the change, the unit prices, the charges and how many available units it reprices. Click **Approve Phase 3 prices**, or reject it with a comment. Whoever drafted or changed the list can't approve it.

**Sales settings**
Owners and admins with access to every company set these in **Settings → Sales**:
- **Discount limit**: discounts up to it need no approval.
- **FX rate tolerance**: a foreign sale whose rate is further than this from the last one used for that currency needs approval.
- **Reservation hold**, **Holds per agent** and **Offer stands for**: how long a reservation keeps a unit, how many units one person can hold at once, and how long an offer stands before an unpaid one lapses.
- **Default finish**: the finish a new unit type starts with (Carcass, Semi finished or Finished), printed under the price on the price sheet. A type can still say its own.

**Related**
- [Add units](add-units.md)
- [Approve or reject a request](../getting-started/approve-or-reject-a-request.md)
- [Set approval rules](../getting-started/set-approval-rules.md)
