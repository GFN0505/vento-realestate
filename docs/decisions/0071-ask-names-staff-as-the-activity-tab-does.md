# 0071 · Ask names staff as the Activity tab does; never buyers, vendors or outsiders

- **Date:** 2026-12-25
- **Status:** accepted by the owner, 25 Dec 2026 (Ask brick 2 plan). Amends 0069's "Privacy by construction" rule.

## Context
Decision 0069 kept every person out of Ask's tool results, and the brick 1 prompt forbids naming anyone, staff included. Brick 2 answers questions about one sale, unit, parcel or project and its history ("Who changed B-12's price?", "Why was SUB-0044 rescheduled?"), which can't be answered without a name. The owner said yes on 25 Dec 2026: name staff exactly as the record's Activity tab names them, never their email, and never name buyers, vendors or anyone outside the organization. Anyone who can ask can already read those names on the Activity tab.

## Decision
- **Who-fields only.** A tool result may carry a person's name only in `by`, `asked_by`, `sent_by` and `approved_by`. The value is what the Activity tab shows: the audit trail's stored actor name for a member of this organization, an approver's stored name, or the fixed words "System", "Vento Real Estate", "Application form" and "An admin in another organization". Any other actor reads "Someone". Never an email, phone, device or IP address.
- **Never outsiders.** Buyers (and a company buyer's director), vendors, sellers, claimants, lawyers, site contacts and every other outside person are never named. Parcels are named by reference only, because a parcel's name can carry a landowner's.
- **Allowlists.** Which actions, metadata keys and before/after fields reach Ask is a fixed list per record kind in `packages/shared/src/ask/history-rules.ts`. An action not on it reaches the model as "Other change" with date and who only. Adding an entry is a reviewed change covered by the privacy scan, and a test fails if an allowed key can carry a name.
- **Free text** reaches the model only as a cleaned reason (`cleanReason`): emails, web addresses, `@handles`, the record's contacts' names (matched with or without accents and with either apostrophe) and names after a title are replaced with "someone"; phones in any separator shape and runs of 6 or more digits with "a number"; dates and amounts are kept. The result is cut to 80 characters, dropped when under 3 letters are left, and withheld when it reads like instructions. A cancelled approval request sends fixed words from its cancel code, never its note.
- **Who for a reschedule** follows the sale's Activity: an applied reschedule is named by its approver.
- **Same limits as the page.** History comes only from records the person can open, through the page's own scope, and never more than its Activity shows; at most the 20 newest events per answer.
- The system prompt says: name staff exactly as the who-fields give them; never name or describe anyone else.

## Consequences
- "Who did it?" questions get a real answer. The privacy scan now tells staff names (allowed in the who-fields) apart from outside names (never allowed anywhere).
- Staff names are sent to Anthropic as a processor. The DPIA's data categories gain "staff names (audit actors)" and "cleaned free-text reasons (may hold an untitled first name, below)". Question text is still erased after 90 days. The customer-facing words (help article, changelog) say colleagues' names are sent to the AI service that writes the answer.
- **Accepted limit (owner, question 3 of the brick 2 spec):** cleaning can't recognise every person. A bare first name with no title, of someone who isn't a contact on the record ("Emeka said wait"), can survive and reach the model. The DPIA records it as a residual risk, mitigated by the 80-character cut, the 90-day erasure and the help article's advice to write reasons as a colleague should read them. A contact's name also removes a staff member with the same name from a reason (over-cleaning, accepted).
- **Parcels and projects (brick 2 PR 2, 25 Dec 2026).** Cleaning now also removes a parcel's name and each comma-separated part of it as whole phrases (and, on a project, its linked parcels' names), a parcel's seller, claimants, lawyers and title issuers, and a project's vendors, site contacts and delivery signers, including every person who is a vendor in the organization, whether or not this project bought from them. Milestone names and phase labels pass the title, number and address rules. The remaining risk is unchanged: an untitled outsider who isn't a contact on the record.
- A record's new Activity actions don't reach Ask until listed, so later bricks must add their actions and safe keys to the allowlist.
- A per-person view of staff ("What did Grace change this week?") stays out. It is a different privacy question and needs its own decision.

## Alternatives considered
- No names ("a team member"): can't answer the question Ask brick 2 exists for.
- Role instead of name ("a Finance officer"): vague, and still identifies the person in small teams.
- Names with emails: more than the Activity tab shows.
- Names wherever they appear (free text, notes): uncontrolled; outside people's names would leak through reasons.
