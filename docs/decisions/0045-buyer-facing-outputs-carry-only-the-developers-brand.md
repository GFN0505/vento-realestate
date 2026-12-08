# 0045 · Buyer-facing outputs carry only the developer's brand

- **Date:** 2026-12-08
- **Status:** accepted (owner, 8 Dec 2026: "Yes, no Vento mark", while reviewing the price sheet design). Amends 0022 for outputs that leave the customer's organization.

## Context
Decision 0022 says every user-visible word names "Vento Real Estate", including PDFs and email footers, and the Sales and payments specs gave buyer emails the footer "Sent by Vento Homes Ltd through Vento Real Estate". The owner pointed out that what a developer issues to its own buyers is the developer's document: a buyer reading a price sheet, letter of offer, receipt or application form should see the developer's brand, not its software vendor's. The existing purchase order PDF to vendors already carries no Vento mark.

## Decision
- **Anything a customer issues to people outside its organization carries only that customer's brand** (logo, colours, name and contact details from branding, with the company override): the availability and price sheet (PDF and public page), letters of offer and allocation, receipts, statements, reminders, the buyer application form and its pages, purchase orders, and emails to buyers, applicants and vendors. No "Vento Real Estate" name, logo, "powered by" line or link appears in them.
- **Emails to buyers, applicants and vendors** use a branded layout: the developer's logo and colour in the header, its name and contact details in the footer. The sender display name is the developer ("Vento Homes"); the sending address stays on Vento Real Estate's domain until custom sending domains exist, since that is delivery plumbing, not branding. Reply-To is the developer's contact email when set.
- **Public pages** (`/p/<token>`, the application form) have the developer's name in the title and no Vento Real Estate mark. The host name is unavoidable until custom domains exist; it is not branding.
- **0022 still governs everything staff and customers' own users see:** the app, staff emails (invitations, approvals, security), the console, audit actors and help.
- The `findBareVento` copy test keeps running; a new test asserts that buyer-facing templates contain neither "Vento Real Estate" nor the lockup.

## Consequences
- Developers can hand documents to buyers as their own, which is what they expect from a white-label back office.
- Buyer-facing templates need branding; the default (no logo, neutral colours, the organization's name) still carries no Vento mark.
- Specs that named a "through Vento Real Estate" footer change (Sales letter of offer email, payments receipt email).
- A future free plan could add a discreet "powered by" line; that would need the owner and a new record.

## Alternatives considered
- A small "Powered by Vento Real Estate" footer: free marketing, but the owner judged it wrong for documents a buyer keeps and shows others.
- Keeping 0022 as is: consistent, but treats the developer's buyers as Vento Real Estate's audience.
