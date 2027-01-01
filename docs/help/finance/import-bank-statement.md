# Import a bank statement

Import your bank's statement into one of your bank accounts, so Vento Real Estate can match each line to the money already in your books and show whether the account agrees with the bank. Bank statements are in early access.

**Get the file from your bank**
Download the statement from your internet banking as **CSV** or **Excel (.xlsx)**, for the days you want. Most Nigerian banks offer one of these on the statement or transaction history page.
- If your bank only gives **.xls** (an older Excel file), open it in Excel or Google Sheets and save it as **.xlsx** or **CSV**.
- A **PDF** statement can't be read. Download the CSV or Excel version instead.
- Up to 10 MB and 5,000 lines a file. For a busy collection account, export a fortnight at a time.

The file stays on your device: only the columns you match are sent, and Vento Real Estate keeps the lines, never the file.

**Import it**
1. Go to **Finance → Bank accounts**, open ⋯ on the account and click **Import statement**. Or search for **Import statement** and pick the account.
2. Choose the file. Title rows above the headings (the bank's name, the account, the period) are skipped: **Headings are on row 6 · Change** says where the table starts.
3. The first time, **Map columns** matches your bank's headings: the date, the narration, the reference, **Debit** and **Credit** (or one amount column with minus signs or DR and CR), and the balance. Check each one and click **Check lines**.
4. Next time, the account remembers them: "Columns as last time · Change", and Map columns is skipped: click **Check lines** to see the preview. Click **Change** if your bank changed its export.

**Check the preview**
- "42 lines · 12 lines already imported · 1 row without an amount left out". Lines you've imported before, from an earlier or overlapping statement, are skipped, so nothing is doubled. Rows with no money in or out, such as the closing row, are left out.
- The credits and debits with their totals. If money in shows as money out, the Debit and Credit columns are swapped: go **Back** and change them.
- The first five lines as they'll be imported.
- **Statement to**: the last line's day. Click **Change** when the statement runs later than its last line.
- **Closing balance**: from the balance column, or type it as printed at the end of the statement when there is no balance column.
- An amber line when the statement doesn't start where the last one ended, with both figures. Check you haven't skipped days.
- A line that can't be read (a date or amount the bank printed oddly) stops the import until you click **Skip row**, or fix the file and choose it again. A bank's figures are never edited here.
- A file that's all in already says "All 42 lines are already imported." Click **Open statement** to go to it.

Click **Import 42 lines**. The statement opens, ready to match ([Match a bank statement](match-bank-statement.md)).

**Dates**
Dates are read day first, as Nigerian banks print them: 02/01/2027 is 2 January 2027. If your bank's export puts the month first, the dates in the preview will look wrong: tell us before you import.

**Undo an import**
Imported the wrong file? On the statement, open ⋯ and click **Undo import**. You can undo within 7 days while nothing on it has been matched or has a clearing journal (a draft, one waiting for approval, or posted). Every line from the file is removed and nothing in the books changes. **Finance → Bank accounts** → ⋯ → **Statements** lists each account's statements, with **Undo import** there too.

**Who can import**
Anyone who can create in Finance for the company. Anyone who can view Finance can see the statements.

**Checked against your bank's export**
The column names Vento Real Estate looks for are the usual ones in Nigerian bank exports. Before bank statements leave early access, your accountant imports one real month from each of your banks and we record here what each export looks like.

**Related**
- [Match a bank statement](match-bank-statement.md)
- [Add the accounts buyers pay into](add-bank-accounts.md)
- [Match money Vento Real Estate couldn't place](unmatched-money-in.md)
