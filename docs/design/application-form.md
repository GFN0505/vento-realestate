# Design: buyer application form (public page, thank-you, used-link page, blank PDF)

- **Status:** drafted by the ui-designer, 14 Dec 2026, for Sales slice 4 PR 2. No Claude Design board exists; this document is the design of record. Log departures in `CHANGES.md` (list in section 9).
- **Reads:** `docs/specs/sales-and-crm.md` (Buyer application form; Application form options; UI copy), `docs/plans/sales-and-crm-slice-4.md` (sections 5, 8, 9; owner answers of 14 Dec 2026), decisions 0044, 0045, 0046 and 0047, `docs/design/price-sheet.md` (this page reuses its band, palette, contrast rule and CSS variables), `DESIGN-NOTES.md`, and the `design-system` and `ux-writing` skills.
- **Owner answers this design applies:** the ID scan is a **photo only** (JPEG); a company's **CAC certificate may be a photo or a PDF**; a fixed **privacy notice sits above Submit**; the default declaration is marked "Default wording" in settings (never shown to the prospect as "placeholder").
- **Feel:** the price sheet's calm, branded page, turned into a form: one confident band, white paper, one column, big plain fields, one question group at a time. It should feel like filling in a good bank-app onboarding on a phone, not a government form. The developer's brand only (0045): nothing on any output names or shows Vento Real Estate.
- **Specimen:** Victoria Gardens Dev. Ltd (RC 1234567, fictional "Vento Homes" in the specimen copy), project Victoria Gardens Phase 2, prospect Adaeze Okonkwo (link sent 14 Dec, expires 28 Dec), reference APP-0031.

---

## 1. Rules that hold for every output

- **Light only.** The public page, thank-you, used-link page and PDF never follow dark mode: `<meta name="color-scheme" content="only light">` plus `color-scheme: light` (0044, 0045; keeps Android forced dark off the brand). The only dark-mode surface is the staff app around the **Preview** iframe in Settings, which uses app tokens; the iframe content stays light.
- **Brand and contrast:** exactly as `price-sheet.md` section 1. Both renderers receive the resolved brand (`band`, `bandText`, `accent`, `tint1` to `tint3`) from `contrast.ts`; templates never do colour maths. Default brand and "very light primary" (`.edge`: 1 px `rule` outline, buttons switch to `ink` fill with white text) behave as on the price sheet.
- **Where brand colour appears:** the band; the filled **Next**, **Submit application** and thank-you contact bar (`band` fill, `bandText`); the progress bar fill and the 4 px band stripe (`accent`, 3:1, decorative, never the only signal because the words "Step 2 of 7" sit beside it); `tint1` panels. **Brand colour is never text and never a control border.** Text is `ink` (`#15172B`) or `mu` (`#4A4F6E`, 8:1 on white, at least 6:1 on any tint).
- **New fixed values** (added to the page's `:root` beside the price sheet's): `--edge: #6B7194` (field, radio and checkbox borders, 4.7:1 on white, passes the 3:1 rule for UI parts) and `--err: #BE123C` (error text and border, 5.9:1 or better on white and on `tint1`; the same rose as "Sold out"). Error is never colour alone: icon, the words, and `aria-invalid`.
- **No Vento Real Estate mark** anywhere, including the 404, 429 and 500 pages and the PDF metadata (`creator` and `producer` are the company name). Test: rendered output contains no "Vento Real Estate".
- **No cookies, no storage, no analytics, `noindex`**, headers per the plan section 5. The script writes nothing to `localStorage`, `sessionStorage`, IndexedDB or the Cache API. The URL changes only by a `#step-n` hash.
- **Fonts:** system stack `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`; `tabular-nums` on the reference and dates. No web fonts.
- **Budget:** HTML at most 30 KB gzip, `apply.js` at most 12 KB gzip, the logo is the only image. Nothing is lazy-loaded; there is nothing below the band that needs it.

---

## 2. Public form (`GET /apply/<token>`)

### Document
- `<html lang="en-NG">`; `<title>` "Victoria Gardens Dev. Ltd · Application to buy"; viewport; `theme-color` = `band`; no Open Graph tags (the link is private and previews would only repeat the title).
- Landmarks: `<header>` (band), `<main>` with the one `<form>`, `<footer>` (company name and RC). One `<h1>`: "Application to buy". Each step is a `<fieldset>` whose `<legend>` is the step's `h2` ("About you"); radio groups inside are nested fieldsets with their own legend.
- Every control has a visible `<label>` (never a placeholder as label). Hints are `<p id>` linked with `aria-describedby`. Errors are linked too.

### Script order (no flash, no shift)
The band and intro are plain HTML. `<script src="/apply.js">` (not deferred) sits right after the intro panel, before the form. It is small, so the band paints first, and when the script runs it collapses the form to step 1 before the form is parsed, so nothing jumps. If the script fails to download, the full long form stays on the page and works: that is the slow-network fallback. The honeypot and every field exist in the HTML either way.

### Band (same family as the price sheet's, shorter)
- 375 px: padding 24 / 20 / 28, 4 px `accent` stripe along the bottom edge. Row: **logo plate** (white, radius 10, padding 8 × 12, min height 48; logo contained in 150 × 48, with width and height attributes) then the company name (16 / 600) and tagline (14) beside it. **No logo:** the company name is the wordmark (22 / 600) over the tagline. A long company name wraps (`overflow-wrap: anywhere`).
- 24 px below: **h1 "Application to buy"** 30 / 1.15 / 600 (36 from 640 px), then the project name on one line (16, `bandText`), for example "Victoria Gardens Phase 2". No time, no link expiry date, no prospect name.
- 640 px and up: padding 32; content column 560 px, centred; the band's content aligns to the same column.

### Intro panel (below the band, above step 1; not part of a step)
`tint1` panel, `tint3` border, radius 14, padding 16 (20 from 640). Content, in order:
1. The company's **intro** (up to 600 characters, 16 / 1.5, line breaks kept). Absent when the company wrote none: the panel then holds only line 2.
2. **"Have your ID ready. This takes about 5 minutes."** (16 / 600).
With JavaScript this panel shows only on step 1.

### Page rhythm (4 px grid)
Content column 560 max, side padding 20 (32 from 640), 24 px above the first step. Fields 24 px apart (label to control 8, hint under the label 4, control to its error 8). Step title 22 / 1.25 / 600, 24 px below it to the first field. Controls 48 px high, radius 10, 1 px `--edge` border, 16 px text (never smaller: iOS zooms smaller inputs), padding 0 14. Textarea min height 96. Radio and checkbox rows are 48 px high, full width, with a 24 px control (`accent-color: var(--ink)`, so a pale brand can't hide it) and a 1 px `--edge` row border, radius 10, 12 px apart.

### Focus
3 px solid `ink` outline, 2 px offset on every control, link and button (`bandText` on the band and on filled brand buttons, as the price sheet does). Inputs also keep their border. Never removed, never colour-only.

### The seven steps
Order is fixed. Step 5 is left out when the company turned none of its questions on; step numbers and "of N" then renumber ("Step 5 of 6"). The server renders the same numbers in the no-JavaScript headings ("5 · What you're interested in").

**1 · About you**
- "I'm applying as" radio rows: **An individual** (default) · **A company**. Choosing Company reveals the company block directly under it and relabels the fields (no layout above it moves).
- Individual: **Full name** (`name`, autocomplete `name`) · **Phone**: a country-code `<select>` (120 px wide, default +234, autocomplete `tel-country-code`) beside the number (`type="tel"`, `inputmode="tel"`, autocomplete `tel-national`) · **Email** (`type="email"`, `autocapitalize="none"`, `autocorrect="off"`, `spellcheck="false"`) · **Country of residence** (`<select>`, autocomplete `country-name`, default Nigeria) · **Home address** (textarea, autocomplete `street-address`, hint "Where you live now").
- Company: **Company name** (replaces Full name) · **RC number** (hint "On your CAC certificate") · **Director's full name** (hint "The director who will sign. Their ID goes in the next step.") · **CAC certificate** (file; photo or PDF, up to 10 MB) · then Phone and Email labelled "Contact phone" and "Contact email", Country of residence labelled "Country the company is based in", Home address labelled "Company address".
- JavaScript only: a typo hint under Email for common domains: "Did you mean name@gmail.com?" with a 44 px text button **Use gmail.com**. Entered values are trimmed; paste is always allowed.

**2 · Your ID** (company: "The director's ID")
- **ID type** radio rows: **NIN** · **International passport** · **Driver's licence**. Passport reveals **Issuing country**.
- **ID number** (label changes with the type: "NIN (11 digits)", "Passport number", "Driver's licence number"). `autocomplete="off"`; NIN uses `inputmode="numeric"`, the others `autocapitalize="characters"`. JavaScript strips spaces and dashes on blur. The value is never echoed in any message.
- **Expiry date** for passport and licence (`type="date"`, `min` today; in browsers that fall back to text it shows the hint "YYYY-MM-DD", which the server accepts).
- **Photo of your ID**: see "File fields". Hint: "A clear photo of the page with your photo and number. A passport's photo page, or the front of your licence or NIN slip."
- No-JavaScript re-render: this step opens with a notice (info panel, not an error): "Type your ID number again and add the photo again. We don't keep them until you submit."

**3 · Work and funds**
- **Occupation** (individuals only; autocomplete `organization-title`).
- **Where will the money for this purchase come from?** (`<select>`; the same options and order as the KYC sheet in `kyc.ts`; choosing "Other" reveals "Tell us a little more", required.) Shown and required only when `applicationSofRequired` says so for the form as opened (the prefilled interest, or no interest). With JavaScript, if the person later picks a unit on step 6 that makes it required, step 6 shows an inline panel "One more answer needed: where the money for this purchase comes from." with a **Go to step 3** button, and Submit takes them there too (section 2, Submit). When not required, the field is absent, with no "optional" version.
- If neither field applies (a company that needn't give source of funds), the step still shows Occupation's place with the company's "What does the company do?" (one line). A step is never empty.

**4 · Public office**
- Question (legend): **Do you, or does a close relative or business partner, hold a senior public role?**
- Hint: "For example a minister, governor, legislator, judge, senior civil servant, military officer or head of a state company. This is a standard legal check. Saying yes doesn't stop your application."
- Radio rows **No** (default none selected; required) · **Yes**. Yes reveals **Which role, and who holds it?** (textarea, required, 3 to 300 characters).

**5 · More about you** (only what the company turned on; every answer optional and labelled "(optional)")
- Next of kin: Full name · Relationship · Phone.
- Employer: Employer's name · Employer's address.
- Preferred contact method: radio rows **WhatsApp** · **Phone call** · **Email**.
- How did you hear about us?: `<select>` Instagram, Facebook, Referral, Realtor, Website, Webinar, Walk-in, Other.
- Joint applicant: Full name · Relationship · Phone · Email, with the line "We'll contact you about the joint applicant's own checks." A started group needs its name and phone (error "Add the joint applicant's name" / "Add their phone number").

**6 · What you're interested in** (optional; the legend carries "(optional)")
- **Unit or home type**: `<select>` with "I'm not sure yet" first, then optgroups "Home types" and "Units" (for example "3-bedroom terrace" and "A-14 · 3-bedroom terrace"), sellable only. **No prices** in the options.
- **Payment plan**: `<select>` with "I'm not sure yet" first, then the plan names the project offers (names only, as on the price sheet).
- When the link named a unit or plan, both are preselected under the line "Chosen for you by Victoria Gardens Dev. Ltd. You can change it."

**7 · Declaration**
- The company's declaration text in a `tint1` panel at its full length, 15 / 1.55, line breaks kept, no inner scroll box (nested scrolling fails on phones and without JavaScript).
- Checkbox row: **I confirm these details are true** (required).
- **Type your full name** (autocomplete `name`; hint "This is your signature. The date you submit is recorded with it.").
- **Privacy notice** (fixed copy, section 5), 14 / 1.5 `mu`, in a plain paragraph directly above the button, never collapsed.
- **Submit application**, full width on phones, content-width (min 200) from 640 px.

### File fields
Applies to the ID photo (JPEG) and the CAC certificate (photo or PDF).
- The real `<input type="file">` is always on the page and focusable. `accept="image/jpeg"` for the ID (iPhones then convert HEIC to JPEG on pick); `accept="image/jpeg,application/pdf"` for the CAC certificate. `capture` is left off so phones offer camera and library. The button part is styled 48 px high, radius 10, 1 px `--edge`, `ink` label **Take or choose a photo** (CAC: "Choose a photo or PDF").
- **States (JavaScript on):**
  - *Empty:* the button, and the hint "JPEG photo, up to 10 MB."
  - *Preparing:* label "Preparing photo…", spinner icon (off under reduced motion, text stays), button disabled, under 1 s on a phone.
  - *Ready:* a 56 × 56 thumbnail (`alt` "Your ID photo", drawn from the resized canvas, never the full file), the file name truncated in the middle, "1.2 MB", and two 44 px text buttons **Change photo** and **Remove**. Announced politely: "Photo added."
  - *Wrong type:* "That file isn't a JPEG photo. Take a new photo or choose a JPEG." (PDF chosen for the ID gets the same line.)
  - *Too big:* "That file is 14 MB. The limit is 10 MB. Use a smaller photo."
  - *Couldn't read:* "We couldn't read that photo. Take it again or choose another."
  - *PDF (CAC only):* shown as a file row with a document icon and the page-free name, no thumbnail.
- If the on-phone re-encode fails but the file is a JPEG, the original is kept and the server cleans its metadata, so the person is never blocked. The metadata strip needs no wording on the page.
- **Without JavaScript** the native input shows its own file name; the same server messages apply after submit.

### Progress and steps (JavaScript on)
- Under the band: **"Step 2 of 7"** (14 / 600 `mu`) and a 4 px bar (track `rule`, fill `accent`, radius full). The bar animates 200 ms and not at all under reduced motion. The step number text is the accessible value (`role="progressbar"` with `aria-valuenow`, `aria-valuemax`, `aria-valuetext` "Step 2 of 7: Your ID").
- Then the step title (the legend, 22 / 600). On every step change focus moves to the legend (`tabindex="-1"`), the page scrolls to the top (instant), and a visually hidden `aria-live="polite"` region says "Step 3 of 7: Work and funds".
- **Nav bar:** on phones a sticky bottom bar (white, 1 px `rule` top border, padding 12 20 plus safe-area inset): **Back** (outline, `ink` text, 30% width, absent on step 1) and **Next** (brand fill, flex 1), both 48 px. The page's bottom padding is 96 px, with `scroll-margin-bottom` on fields so the bar never covers a focused field or the keyboard's target. From 640 px the bar is not sticky: Back left, Next right, in the form's flow. **Next** on step 7 reads **Submit application**.
- **Browser Back** moves to the previous step (`pushState` with `#step-n`, no data in the URL); on step 1 it leaves the page. **Enter** in a text field moves to the next step (or submits on step 7) after validating. **Next** is never disabled: it validates, and on errors focuses the first error.
- Once any field has a value, `beforeunload` asks before leaving (the browser's own words), because nothing is saved.
- Step 5 and 3 content that doesn't apply is removed from the sequence, not disabled.

### Validation and errors
- On blur and on Next/Submit, not on every keystroke. The same pure functions run in the script and on the server, so the words match.
- An error sits under its field: 16 px icon (inline SVG, `aria-hidden`) and 14 / 600 `--err` text, field border and inset ring `--err` (colour only reinforces the icon and words), `aria-invalid="true"`, linked by `aria-describedby`. A radio or file group's error sits under the group. Nothing above a field moves; content below grows downward.
- **Without JavaScript** the server re-renders the whole page with a summary panel at the top (`role="alert"`, focused by an anchor, `--err` left border 4 px, 16 px padding): **"Check 3 answers"** over a list of links to each field ("Email: Enter an email address like name@example.com"). Everything is kept except the ID number and the files.
- **Copy** (what is needed, never blame, never an ID number):

| Field | Message |
|---|---|
| Name | Enter your full name |
| Company name / director / RC | Enter the company name · Enter the director's full name · Enter the RC number |
| Phone | Enter your phone number |
| Email | Enter an email address like name@example.com |
| Country | Choose your country |
| Address | Enter your home address |
| ID type | Choose the ID you're using |
| NIN | NIN has 11 digits. This one has 9. |
| Passport / licence number | Enter your passport number · Enter your driver's licence number |
| Issuing country | Choose the country that issued your passport |
| Expiry | Enter the expiry date · This passport has expired. Use one that is still valid. |
| ID photo | Add a photo of your ID |
| CAC certificate | Add your CAC certificate |
| Occupation | Enter your occupation |
| Source of funds | Choose where the money for this purchase comes from · Tell us a little more |
| Public office | Choose yes or no · Tell us which role, and who holds it |
| Tick box | Tick the box to confirm your details are true |
| Typed name | Type your full name to sign |

### Submit, progress and failure (JavaScript on)
- On a valid Submit the button turns to **Sending… 64%** (disabled, `aria-busy`, text updates through the XHR upload progress, announced every 25% only), the other controls stay readable, double submit is impossible. A 4 px `accent` bar fills along the top of the button area for a visual cue.
- The payload is mostly the re-encoded photo (long edge 2,400 px, quality .85, usually under 1 MB), so a typical send is a few seconds on 3G.
- After 20 s without progress: "Still sending. Large photos take longer on a slow connection. Keep this page open." under the button.
- **Network failure or timeout:** an inline alert above the button, `--err`: "We couldn't send your application. Your answers are still here. Check your connection and try again." The button reads **Try again**; nothing the person typed or chose is cleared, photos included.
- **Offline:** while `navigator.onLine` is false, a slim `tint1` bar fixed over the top of the page (so nothing shifts): "You're offline. Sending needs a connection." Submit still tries.
- **Server `invalid`:** the script shows the same errors on the right steps, jumps to the first one, keeps everything including the photos (the script holds them), and never needs the no-JavaScript wording.
- **`gone` after a failed attempt:** swap to the used-link wording plus "If you just sent your application, it may have gone through. Ask Victoria Gardens Dev. Ltd to confirm." (an ambiguous retry is the one case where the link can be used already by this very person).
- **429:** "Too many tries. Wait a minute and try again."
- **Success:** the script replaces the form with the thank-you fragment returned by the server (same template as section 3), removes the `beforeunload` guard, sets focus on its `h1`, and replaces the history entry so Back doesn't re-open a spent form.

### Honeypot
Field `website`, wrapped in an element positioned off-screen (`position:absolute; left:-9999px`, not `display:none`), `aria-hidden="true"`, `tabindex="-1"`, `autocomplete="off"`, visible label text "Leave this empty". It must not appear in the tab order or the accessibility tree.

### Layout summary
| | 375 px | 640 px and up |
|---|---|---|
| Container | 20 px side padding, full width | 32 px padding, 560 px column centred |
| Band | padding 24 / 20 / 28; h1 30 | padding 32; h1 36 |
| Step title | 22 / 600 | 22 / 600 |
| Nav | sticky bottom bar, 48 px buttons | inline, Back left, Next right, min 160 px wide |
| Phone | code select 120 px beside number | same |
| Submit | full width | min 200 px |

### No-JavaScript fallback (Opera Mini, slow networks, a failed script)
- One long page: the intro panel, then the seven fieldsets stacked with numbered headings ("1 · About you"), a 40 px gap between them, one **Submit application** at the end. No progress bar, no Back or Next, no sticky bar, no typo hint, no file thumbnails. Conditional parts (company block, passport country, "Yes" note, "Other" note, source of funds) are **always visible with a "Only if …" hint** ("Only if you chose Passport") and validated only when relevant. The unit and plan selects are on the page; source of funds is shown by the server as it was when the form opened.
- Prefill is not available (the script fetches it), so the fields start empty.
- Dates use the native control or the "YYYY-MM-DD" text hint. Photos are cleaned on the server.
- A failed POST re-renders the page with the summary panel and the two re-ask notices (section 2, step 2).
- A POST that is too big (413) re-renders the form with: "Your files are too big to send together. Use smaller photos and try again." A server fault (500) re-renders with: "We couldn't send your application. Check your answers and try again."

---

## 3. Thank-you page and fragment

The same markup is the POST response for no-JavaScript clients (200 HTML) and the fragment the script swaps in. Branded (the plan's table): the band (without the stripe row's h1; the band holds logo or wordmark and company name only, padding 24 / 20).
- Centred in a 560 px column, 48 px below the band: a 48 px circle in `tint2` with an `ink` check icon (`aria-hidden`).
- **h1: "Thank you, Adaeze."** (30 / 600; the first name only; 36 from 640) .
- Body (18 / 1.5): **"Victoria Gardens Dev. Ltd has your application and will be in touch."**
- Under it (14, `mu`): **"Your reference is APP-0031. Quote it if you contact us."** Tabular figures.
- If the brand has contact details: the contact bar from the price sheet (rounded 14, `band` fill, `bandText`, WhatsApp first, then phone, email; each line 44 px high; stacked on phones, one row from 640 px), headed "Questions?" (16 / 600, `ink`, above the bar).
- Nothing else: no button, no print link, no "submit another". Page title "Thank you · Victoria Gardens Dev. Ltd". No personal data beyond the first name and the reference; no ID number, ever. Focus lands on the h1 when swapped in.

---

## 4. Used, expired, withdrawn and other dead-link pages

Same layout as the price sheet's neutral page (centred, white, `noindex`, 18 px ink, 16 px padding, a 24 px link-off icon `aria-hidden`, status 404). No band, no logo, no Vento mark.

| Page | Words | When |
|---|---|---|
| **Named** | "This application link has already been used or has expired. Ask Victoria Gardens Dev. Ltd for a new one." | A known link that is used, expired, withdrawn, on an archived project, or whose feature is off. Under the sentence, one 44 px link in `ink`, underlined, when the brand has a route: **Message Victoria Gardens Dev. Ltd on WhatsApp** (else **Call …**, else **Email …**). No personal data. |
| **Neutral** | "This application link has already been used or has expired. Ask the developer for a new one." | Unknown or malformed token. No company name, no link. |
| **Rate limited** | "Too many requests. Try again in a minute." (429, `Retry-After: 60`) | No link. |
| **Server fault** | "Something went wrong on our side. Try again in a minute." with a **Try again** link back to the same address | 500 on GET. |

The prospect is never told why a link ended (used, expired, withdrawn, locked all read the same).

---

## 5. Exact copy (public pages)

| Where | Copy |
|---|---|
| Title / h1 | `{Company} · Application to buy` / "Application to buy" |
| Intro line 2 | Have your ID ready. This takes about 5 minutes. |
| Step names | About you · Your ID · Work and funds · Public office · More about you · What you're interested in · Declaration |
| Progress | Step 2 of 7 |
| Buttons | Next · Back · Submit application · Sending… 64% · Try again · Take or choose a photo · Change photo · Remove · Go to step 3 |
| Privacy notice (fixed) | `{Company} uses these details to check your identity and process your application. If it's declined, they're deleted after 90 days. Questions: {company email}.` With no company email: "Questions: ask {Company}." |
| Declaration checkbox, signature | I confirm these details are true · Type your full name |
| Joint applicant | We'll contact you about the joint applicant's own checks. |
| Thank-you | Thank you, Adaeze. / `{Company}` has your application and will be in touch. / Your reference is APP-0031. Quote it if you contact us. |
| Used link | This application link has already been used or has expired. Ask `{Company}` for a new one. |

Spec copy changed: the spec's "Photo or scan of your ID (JPEG or PDF)" becomes **"Photo of your ID"**, because the owner decided the ID is a photo only (question 2).

---

## 6. Blank printable form (PDF, `documents/pdf/application-form.tsx`)

For walk-ins and people who prefer paper. A4 portrait (595.28 × 841.89 pt), drawn on demand, no personal data, no link, no QR. Built from the project's company (**Print form** in the send sheet prints the project name) or from the company only (Settings **Preview PDF**, where the project line becomes a writing line).

### Page, fonts, brand
- **Margins 42.5 pt (15 mm)** left and right (content 510 pt wide), top 40 pt, bottom 60 pt (footer zone).
- **Inter Regular (400) and Inter SemiBold (600) only**, as the price sheet. ₦ is not needed. **Metadata:** `title` "Victoria Gardens Dev. Ltd · Application to buy", `author` and `creator` and `producer` the company name, `subject` "Buyer application form".
- **Toner-light:** this is filled in with a pen, so no full-bleed band. Brand shows in a letterhead and thin rules only; tints at most `tint1` (6%). On a laser printer nothing is lost.

### Type scale (every size sets `lineHeight`; the 12 pt and larger ones are the ones that must, per commit 8fe9013)
| Role | Size / weight | Line height |
|---|---|---|
| Form title "Application to buy" | 22 / 600, `letterSpacing -0.2` | 1.2 |
| Company name in the letterhead | 12 / 600 | 1.25 |
| Section heading | 13 / 600 | 1.25 |
| Intro, declaration, privacy notice | 10 / 400 | 1.45 |
| Field label | 9 / 600 | 1.3 |
| Hint, instruction | 8.5 / 400 `muted` | 1.35 |
| Tick-box option | 10 / 400 | 1.3 |
| Footer | 8 / 400 `muted` | 1.3 |
Nothing is smaller than 8 pt, and body text on paper is never below 10 pt.

### Structure, top to bottom
1. **Letterhead** (the branded `Letterhead`): logo plate left (contained in 150 × 44, never stretched; no logo: the company name as an 18 / 600 wordmark), company name (12 / 600) and, right-aligned in 9 / 400, address, phone and email (only those set). Below it a 3 pt `band` rule across the content width with a 1 pt `accent` rule under it (greyscale prints as two grey rules).
2. **Title** "Application to buy" (22 / 600), then **"Project"** : the project name when printed from a project, else a writing line.
3. **Intro** (the company's intro, 10 / 1.45) when set, then **"Please write clearly in capital letters, using black or blue ink. Attach a clear photocopy of your ID."** (10 / 400). One block, 12 pt below the title.
4. **Sections**, each with a 13 / 600 heading with the 24 × 3 pt `accent` bar above it (as the price sheet), 24 pt between sections, 12 pt from heading to first field. Headings use `minPresenceAhead` (120 pt) so they never sit alone at a page foot. Short sections (About you, Your ID, Public office) are `wrap={false}`. Order and names match the online form:
   - **About you:** "I am applying as" with tick boxes **An individual** and **A company**; Full name; Phone and Email (two columns); Country of residence and Home address (address is three writing lines). **If applying as a company:** Company name, RC number, Director's full name, and "Attach a copy of your CAC certificate" with a tick box **Attached**.
   - **Your ID** (the director's, for a company): tick boxes **NIN**, **International passport** (with "Issuing country" line), **Driver's licence**; **ID number** as boxes; **Expiry date** (passport and licence) as "DD / MM / YYYY" boxes; "Attach a photocopy of the page with your photo and number" with a tick box **Attached**.
   - **Work and funds:** Occupation; **Where will the money for this purchase come from?** tick boxes in the same order as the online list (Salary, Business income, Savings, Sale of property, Gift or inheritance, Loan, Other with a short line). Always printed: paper can't know the chosen unit.
   - **Public office:** the question and hint as online; tick boxes **No** and **Yes** with "Which role, and who holds it?" and two writing lines.
   - **More about you:** only the company's turned-on questions, each as labelled lines or tick boxes (preferred contact: WhatsApp, Phone call, Email; heard-from: the eight options as tick boxes in two columns). The section is absent when none are on. The joint-applicant block carries "We'll contact you about the joint applicant's own checks."
   - **What you're interested in (optional):** "Unit or home type" line, "Payment plan" line.
   - **Declaration:** the company's declaration at 10 / 1.45 in a `tint1` panel with a 0.75 pt `tint3` border and radius 10 (padding 12), then the **privacy notice** (same fixed words as online), then the signature block.
5. **Signature block:** `Signature` line (240 pt wide, 40 pt of writing space above it), `Full name in capitals` line, `Date` as "DD / MM / YYYY" boxes. The block is `wrap={false}` and is kept with the declaration's last paragraph (`minPresenceAhead` 160 pt on that paragraph), so a signature never sits on a page without the text it signs. A declaration longer than the page may break between paragraphs, never inside the signature block.
6. **Footer, every page**, fixed 22 pt from the bottom: 0.5 pt `rule` above; left "Victoria Gardens Dev. Ltd · RC 1234567" (one line, ellipsis; RC left out when empty); right "Page 1 of 3" (`render` with `pageNumber` and `totalPages`).

### Writing space and boxes (handwriting is the point)
- **Field** = label (9 / 600, `ink`) with 4 pt below it, then **24 pt of writing space**, then a 0.75 pt `muted` line. Field pitch about 40 pt (about 14 mm), so handwriting fits. Two short fields share a row (255 pt each, 16 pt gap). **Address and "Which role" fields have three and two lines** at a 24 pt pitch.
- **ID number boxes:** each box 22 × 26 pt, 0.75 pt `muted` border, no gaps (shared borders). **NIN: 11 boxes** (242 pt). **Passport and licence: 20 boxes** (440 pt, fits the 510 pt column) on the next row, under the label "Passport or driver's licence number" and the hint "One letter or number in each box." Expiry and date use 8 boxes shaped "DD / MM / YYYY" (18 × 22 pt, slashes between).
- **Tick boxes:** 12 × 12 pt squares, 0.75 pt `muted` border, 6 pt gap to the label, 20 pt row pitch. Never a coloured tick; nothing depends on colour.
- Lines and boxes are `muted` (`#5E6387`), not brand colour, so they print the same on every printer.

### Breaking and length
Expect three pages: About you and Your ID; Work, Public office, More, Interest; Declaration and signature. With extra optional questions it grows by about a third of a page each. Fixed groups use `wrap={false}`; no field label is separated from its line.

### What the PDF never shows
Personal data, a link, a QR code, prices, units, project internals beyond its name, staff names, ids, "Vento Real Estate".

---

## 7. Settings preview

**Preview** (Settings → Application form) renders this same page (steps collapsed to one long page, no script) with specimen values in a sandboxed `srcdoc` iframe, light, over the draft intro, questions and declaration. **Preview PDF** is section 6 with the draft. Surroundings are the app's own (`pattern`), in app tokens, light and dark. The declaration field shows a **"Default wording"** badge while the company uses the default (staff-facing only; the prospect never sees it).

---

## 8. Acceptance for the builder
1. 375 px, steps 1 to 7 with Company and Passport chosen: no horizontal scroll, every control at least 48 px, the sticky bar never covers a focused field, the thank-you shows at the top.
2. With JavaScript off, the same form submits from one page; a wrong NIN re-renders the page with the "Check 3 answers" summary, keeps every answer except the ID number and files, and shows the re-ask notice.
3. Brand checks as the price sheet (`#2E9E6B`, `#777777`, `#FFD400`, white): band, **Next** and **Submit** text always at least 4.5:1; a very light primary uses the `.edge` styling with `ink` buttons; focus ring visible on every one.
4. axe clean on all steps and all states (errors open, file ready, offline bar, sending), keyboard-only completion of the whole form, `aria-live` announces step changes and "Photo added."
5. Kill the network mid-submit: the error appears, every answer and photo is still there, **Try again** works. Slow 3G: band paints before the script; the form never shifts.
6. Used, expired, withdrawn and unknown links: identical wording, no personal data; named variant shows the WhatsApp link only when the brand has one.
7. PDF: three pages at A4, every text of 12 pt or more has its own `lineHeight`, NIN has 11 boxes, passport and licence 20, no heading alone at a page foot, the signature block is never separated from the declaration, no "Vento Real Estate", greyscale print loses nothing.
8. Search of the rendered HTML, fragments and PDF for "Vento Real Estate", an ID number, or the prospect's phone finds nothing. The page HTML never contains the prefilled name or phone (they come through `/prefill`).

## 9. Departures to log in `CHANGES.md`, and open points
- **ID photo only** (owner, 14 Dec 2026): "Photo of your ID" replaces the spec's "Photo or scan of your ID (JPEG or PDF)". CAC certificate keeps photo or PDF.
- **Privacy notice** above Submit: new fixed copy, not in the spec's UI copy.
- **Thank-you page adds a reference** ("Your reference is APP-0031"): not in the spec; it lets a prospect quote it by phone. The owner can drop it; it reveals nothing personal.
- **Used-link page links to the company's WhatsApp** (or phone, or email) when branding has one, so a dead link is not a dead end.
- **Optional questions are all optional** for the prospect (spec says only "asks it"); a started joint-applicant or next-of-kin group needs its name. Builder confirm with `applicationAnswers`.
- **Source of funds flips on step 6:** step 3 carries the field as the form opened; picking a unit that makes it required sends the person back with an inline prompt rather than reordering the fixed steps.
- **Script placed before the form, not deferred,** so there is no flash of the long form; a failed download leaves the working long form.
- **Printed form always asks source of funds** (paper cannot know the chosen unit).
- `SCREENS.md`: rows 154 (public application form) and 297 (blank application form PDF) get this design as their record; the thank-you and used-link pages are part of row 154.
- **Open:** whether the thank-you's returned fragment is HTML from the server (assumed, so there is one template) or fields the script formats; the plan's `{ status: 'submitted', thanks }` should be the HTML fragment.

The page matches the price sheet and public-page family (band, palette, contrast rule, system fonts, light only, no Vento mark), and the PDF matches the price sheet's PDF family (Inter, 15 mm margins, rules and footer).
