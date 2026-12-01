# Import a BoQ from Excel

Bring your QS's bill of quantities into a project in a few minutes. Each phase gets its budget from the items under it. Nothing is saved until you press **Import**, and you can undo an import for 7 days.

**Before you start**
- Use an .xlsx or .csv file of up to 10 MB and 5,000 rows. An older .xls file needs saving as .xlsx in Excel first.
- The file stays on your computer or phone: it's read there, and only the cells you map are sent.

**Import the BoQ**
1. Open the project, click the **BoQ** tab, then **Import BoQ**. You can also press ⌘K and type "Import BoQ".
2. Drop the file on the page or click **Choose file** (on a phone, tap **Choose file**). The file's name, rows and columns show in the box. If the file has several sheets, pick the one with the bill. The page finds the row with the headings (for example "Headings are on row 6"); click **Change** to pick another from the sheet's first rows.
3. Click **Next**. Each column in your file is matched to a field (Description, Unit, Quantity, Rate, Amount, Phase or bill section, Item ref, Material, Area). Change any that are wrong, or choose **Don't import**. You need Description, and either Unit, Quantity and Rate, or Amount.
4. Click **Check rows**. The preview shows how many rows are ready and how many need fixing. Bill headings and subtotal lines are recognised and left out.
5. Fix what's left. Tick **Show only rows that need fixing** to see just those:
   - **Pick a phase** for a row under a bill heading that wasn't recognised, then **Set … for every row in "Bill No. 4: Frame"**, or **Just this row**.
   - Type over an outlined cell, for example a rate typed as "9,8OO".
   - **Create material** or **Leave unlinked** for a material that isn't in your rates library yet (a material already in it shows "Linked to …"); pick one of the project's areas, or **Leave blank**, for an area the project doesn't have.
   - A rate in brackets, like "(500.00)", reads as negative: type it again without the brackets.
   - **Mark as item** for a line that was read as a heading or a subtotal, **Mark as subtotal** for one that wasn't, or **Skip row**.
6. Check the totals by phase, and the file's total beside the imported total. When they differ the line says why, for example "1 row still needs fixing"; rates with more than two decimals are rounded to the kobo.
7. Click **Continue to import**. If the BoQ already has items, the page says the new ones are added to them. Click **Import 612 items**. You'll see "BoQ imported · 612 items" with **Undo**, and a summary with each phase's budget.

**Undo an import**
- From the summary, click **Undo import**, or open the BoQ tab's **⋯** menu, **Import history**, and **Undo** beside the import.
- Undo removes every item the import added, including any changed since (the confirm says how many). Items added by hand are kept, and materials it created stay in your library.
- Undo is available for 7 days. After that, remove or change items one by one.

**Good to know**
- Leaving the page part-way asks first, and discards what you'd checked. A reload keeps your place once the rows are checked; before that, choose the file again.
- You can have up to 3 imports waiting at a time, across all your projects. **Import history** lists them, with **Continue** and **Cancel import** (it asks first: the rows you fixed are discarded).
- Importing needs Excel import in your plan. People who can add BoQ items can import; anyone who can see the project can read the import history.
- When you're offline, **Import** is off until you're back.

Related: *Edit a project's BoQ*, *Track budget vs actual*, *Keep your material rates current*
