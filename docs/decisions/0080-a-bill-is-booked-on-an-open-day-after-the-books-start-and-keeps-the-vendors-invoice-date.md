# 0080 · A bill is booked on an open day after the books start, and keeps the vendor's invoice date

- **Date:** 2026-12-28
- **Status:** accepted 28 Dec 2026 (Finance slice 8 plan, owner questions 1, 2 and 3). Builds on 0057, 0063, 0075 and slice 3's Q5; refines the spec's single *bill date*. Clarified 29 Dec 2026: what old-books lines may clear is the company's 2110 balance, not a vendor's (testing found the openings put no contact on 2110).

## Context
The spec gives a bill one date, refused in a locked month or on or before the books' start. Paper invoices arrive late: an October invoice that reaches Grace in November after October is locked could only be refused or force a reopen. A bill dated on or before the start would count as *covered by the opening balances*, but trade payables (2100) can't be typed into the openings (slice 3 Q5), so its debt would be nowhere in the books. Slice 3 put suppliers' invoices unpaid at the start on 2110 *Accrued expenses* and left it to this slice to say how they become bills. The opening balances and manual journals carry no contact on 2110, so it is one balance per company.

## Decision
- **Two dates.** *Invoice date*: the vendor's date as printed, kept for the record and the due date (default + 30 days). *Bill date*: the day the bill is booked and posted. It must be on or after the invoice date, after the books' start, in an open month and not in the future. It defaults to the invoice date, or to the first open day when the invoice date is closed, with a line saying so. VAT reads the rule on the bill date (0062).
- **Bills need started books.** New bill is refused for a company whose opening balances aren't approved yet. A bill is therefore never covered by the openings, and the catch-up never lists bills.
- **Invoices from the old books** are a bill line kind that debits 2110 through a new posting role, `accrued_expenses`, with the vendor, no VAT and the memo "Unpaid at the start". It moves the debt from accrued expenses to trade payables, so it is paid like any bill, with WHT. 0108 maps the role to each existing chart's 2110; chart template version 3 carries it.
- **What old-books lines may clear** is the company's 2110 balance over every contact, less what draft and waiting old-books lines hold (drafts hold, as they hold goods). A line above that remainder is refused in words; approval checks again, because a journal can move 2110 after sending. Approved lines have already debited 2110, so they are inside the balance.

## Consequences
- A late invoice never needs a month reopened; the locked month's figures don't move.
- Reports by bill date show when a cost entered the books; the invoice date stays visible on the bill, the list and the export.
- Pilots must start a company's books before recording its bills (J-FIN-10 comes first anyway).
- Bills can't clear more than the company's 2110 holds, but nothing ties an old invoice to a vendor's share of it, and nothing checks that 2110 reaches nil; the help article tells the accountant to keep 2110 to suppliers' unpaid invoices at the start.

## Alternatives considered
- One date, refused in a locked month (the spec as written): blocks late invoices or forces a reopen for each.
- Book late invoices in the locked month through an approved exception: moves a month the accountant signed off.
- Let bills exist before the books start and add 2100 to the worked-out opening lines: a fifth worked-out line, a freeze rule for bills and a catch-up kind, for invoices that should be in the old books' figures anyway.
- Pay old invoices with manual journals: no WHT, no credit note, no control.
