# Import existing sales

If you sold units before you started using Vento Real Estate, import them from your sales register: the spreadsheet with one row per unit, and the buyer, price, plan and what they've paid for units already sold. Each project's register is imported once, usually at go-live. Only owners and admins can import or undo an import.

**Before you start**
- Have one sheet per project, with one row per unit. Units still for sale need only their number and type. For a unit already sold, fill in the buyer's name and phone, the contract price, the date of sale, the deposit and the number of months.
- Don't put ID numbers, BVNs or NINs in the file. Vento Real Estate has no column for them, and only the columns you match are sent. Each buyer's KYC starts as *Not collected*, and you collect it in Vento Real Estate afterwards.
- Every sale must be dated before today. Record a sale made today with **Reserve** or **Start subscription**.
- If you allocated units before Vento Real Estate, add an *Allocated on* column with the date of each allocation. Leave it empty for sales not allocated yet. The date must be on or after the sale and before today; allocate a unit today or later in Vento Real Estate, which issues the allocation letter.
- To bring in what each buyer has paid, add a *Paid to date* column and a *Paid as at* date. This needs Finance switched on for your organization and the right to record receipts. Otherwise those columns can't be matched, and the page says why.

**Import the register**
1. Open the project's **Units** tab (or **Sales → Units** with the project picked at the top), click ⋯ and choose **Import sales register**. On a project with no units yet, click **Import from Excel**. You can also press ⌘K and type "Import sales register".
2. Choose your .xlsx or .csv file (up to 2,000 rows), or click **Download template** just under it for a sheet in the right shape. The file is read on your computer or phone and isn't kept. If it says the file has no rows under its headings, click **Change** to pick the heading row, or choose another file. Click **Next**.
3. Check the columns. Vento Real Estate matches them from your headings, grouped Unit, Buyer, Sale and Paid to date. Columns it couldn't match read *Not imported*. Change any it got wrong, or pick **Don't import** for a column you don't need. Click **Check rows**.
4. Fix what needs fixing. The line at the top says how many rows are ready, how many need fixing, and how many buyers are new or already in Vento Real Estate. Under it, a line gives an example of how short amounts were read ("85m as ₦85,000,000.00"). Click **Show only rows that need fixing** to see just those rows.
   - **Fix many rows at once** (on a phone, tap the card "3 things to fix for many rows at once" to open them): a type the project doesn't have ("Terrace 4-bed isn't a type in Parkview Residences · 40 rows"): pick what it is and click **Create type**, or choose an existing type. For a block it doesn't have, pick one of its blocks or leave it blank. For rows with no paid-as-at date, click **Use 30 Nov 2026** (the end of last month) or pick another date.
   - **A buyer you already have:** a row whose phone or email matches someone reads "Matches Chidi Eze · same phone", and the sale goes to that person. If it's someone else, click ⋯ and **Not the same person**, and a new buyer is made. **Use the match** changes it back.
   - **One row:** fix its time zone, block or paid-as-at date under it, or click **Skip row** to leave it out (**Include row** brings it back).
   - A buyer whose KYC has been flagged can't be imported. Skip the row and ask compliance to review them first.
5. Click **Continue to import**. You'll see how many units, sales and buyers will be added, and the paid to date per currency. Click **Import 226 rows**. You need a connection for this step, and every row must be fixed or skipped first (the page says how many still need fixing). If the connection drops while it imports, Vento Real Estate checks whether the import went through and shows the summary if it did.
6. The summary shows what was added, with **View units** and **View sales**. "159 buyers need KYC" with **Open Buyers** lists them, so you can start collecting it.

Nothing is saved until you click **Import**. If you leave before then, or pick another project or company at the top, Vento Real Estate asks first. **Stay** keeps your place. **Leave and discard** throws away the checked rows and your fixes, so you'd choose the file again to start over. An import you didn't finish because the page closed or reloaded waits in **Import history** (⋯ on the Units pages) with **Continue**, which keeps your fixes, and **Cancel import**.

**What an imported sale looks like**
- The sale reads **Imported** with its date and "Sold 2 Apr 2025 · imported", and its price says "Imported · no price list": its list price is its contract price in naira. On the Units grid its unit reads Sold, with no price.
- Its payment plan says "Imported. Instalments follow Vento Real Estate's schedule from the sale date." Instalments that fell due before today show as overdue for anything the paid to date doesn't cover, so an older sale can look overdue straight away. The Import step and the summary say so too.
- What the buyer had paid shows as one line, "Paid before Vento Real Estate · as at 30 Nov 2026", set against their earliest instalments. It has no receipt number or PDF, and no receipt is emailed. Record new money with **Record receipt** as usual.
- A sale with an *Allocated on* date comes in allocated, recorded from your sales register, and its unit reads Allocated. There's no allocation letter to download or reissue, and it doesn't appear as ready for allocation. If its paid to date is as at an earlier day than the allocation, the preview reminds you to record the payments made since.
- Imported balances weren't screened for AML, because they arrived before Vento Real Estate. Cash you record from now on is.
- Buyers aren't messaged when you import, and automatic reminders stay off until someone in finance turns them on.
- Vento Real Estate works out each payment schedule itself. Every instalment is rounded up and the last one is shorter, so one instalment can differ from your sheet by up to ₦1. The totals match.
- While a large import is being saved, other changes on the project may pause for a moment.

**Undo an import**
For 7 days, an owner or admin can undo an import from the summary (**Undo import**, under the date it lasts until) or from **Import history**. Click **Undo**, check what it removes, then click **Undo import**. Undo removes the units, sales, new buyers and paid to date the import added. Allocations it recorded are removed. Units that were already in Vento Real Estate go back to available (or not released, if they were), and buyers who were already in Vento Real Estate stay. Unit types it created stay too.

Undo is refused once something has happened since the import, such as a receipt recorded, KYC saved, a letter sent or a signed contract uploaded, a sale's payment page opened, a card payment started on it or its buyer saying they've sent money, an allocated unit handed over, a request waiting for approval, or a sale or unit changed. The message names the sale or unit ("SUB-0142 has changed since the import, so this import can no longer be undone."). A payment link that nobody opened is removed with its sale. After 7 days, Undo isn't offered.

Anyone with access to Sales can read **Import history** while Excel import is switched on for your organization. Paid-to-date totals show only to people who can see Finance.

**Related**
- [Add a buyer](add-a-buyer.md)
- [Add units](add-units.md)
- [Create a subscription](create-a-subscription.md)
