// Fails when the signed-in Home's first load is heavier than the budget (gzipped JS + CSS), or
// when code that belongs to a later screen reaches it. `pnpm bundle:check` builds with hidden
// sourcemaps into node_modules/.bundle-check first; pass another build folder as the argument.
//
// First load for Home = the entry plus the route chunks Home needs (`_app`, `_shell`, the index
// page) and everything those import statically. Lazy pieces (the ⌘K palette, menus, the More
// sheet, dialogs, other pages) download later and are not counted, nor is src/styles/full.css,
// which comes with them. Fonts are not counted.
// Sizes use 1 KB = 1000 bytes, the same as Vite's build output.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chunkClosure } from './chunk-closure.mjs'
import { checkHomeStyles } from './home-styles-check.mjs'

const out = (text) => process.stdout.write(`${text}\n`)
const BUDGET_KB = Number(process.env.BUNDLE_BUDGET_KB) || 200
const dist = process.argv[2]
  ? join(process.cwd(), process.argv[2])
  : join(import.meta.dirname, '..', 'dist')
const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8'))

const HOME_ROUTES = [
  'src/routes/_app.tsx?tsr-split=component',
  'src/routes/_app/_shell.tsx?tsr-split=component',
  'src/routes/_app/_shell/index.tsx?tsr-split=component',
]
const roots = ['index.html', ...HOME_ROUTES]
for (const root of roots) {
  if (!manifest[root]) {
    process.stderr.write(
      `bundle-check: "${root}" is not in the manifest. Did a route move? Update HOME_ROUTES.\n`,
    )
    process.exit(2)
  }
}

/** Every chunk reachable through static imports, with its CSS. Dynamic imports are skipped. */
const files = chunkClosure(manifest, roots)

const rows = [...files.keys()].map((file) => {
  const bytes = gzipSync(readFileSync(join(dist, file))).length
  return { file, bytes }
})
rows.sort((a, b) => b.bytes - a.bytes)
const total = rows.reduce((sum, row) => sum + row.bytes, 0)
const kb = (bytes) => (bytes / 1000).toFixed(1)

out('Signed-in Home first load, gzipped:')
for (const row of rows) out(`  ${kb(row.bytes).padStart(7)} KB  ${row.file}`)
out(
  `  ${'-'.repeat(7)}\n  ${kb(total).padStart(7)} KB  total (${rows.length} files), budget ${BUDGET_KB} KB`,
)

if (total > BUDGET_KB * 1000) {
  process.stderr.write(`\nbundle-check: ${kb(total)} KB is over the ${BUDGET_KB} KB budget.\n`)
  process.exit(1)
}

// Code that must never reach Home's first load (plan 3c §7, 3d §8.3, console §9.1, land slices 2
// and 3 §7):
// the shared role rules, the roles screens, the Company sheet, My security, the WebAuthn code (it loads only when
// someone starts a passkey action), anything of the Vento console (customers never download it),
// the parcel page and Home's encumbrance parts (they ride Home's lazy land chunk), and Leaflet,
// the maps and the boundary editor (they load only on land screens, decision 0029). A static
// import from the shell or Home would pull them in. Read from
// each first-load chunk's sourcemap, so a rename or minification can't hide it.
const FORBIDDEN = [
  'access/role-rules.ts',
  'features/roles/',
  'features/companies/sheet/',
  // My security (its cards and dialogs live in @vento/ui; the page and the shell's sheet here).
  'features/security/',
  'packages/ui/src/account/security/',
  'packages/ui/src/account/passkey-client.ts',
  // Session expired's dialog loads only when a session ends; test helpers never ship.
  'packages/ui/src/account/session-expired-dialog',
  'packages/ui/src/test/',
  'security/test-data',
  '@simplewebauthn/browser',
  '@better-auth/passkey',
  'features/console/',
  'packages/shared/src/console/',
  '@simplewebauthn/server',
  'features/land/detail/',
  'features/land/home/',
  'leaflet',
  'features/land/map/',
  'features/land/boundary/',
  // Projects (slice 1 plan §7): the pages, sheets, filter and home parts are all lazy, and so is
  // owners' *Needs attention*.
  'features/projects/',
  'features/shell/attention/',
  // Site diary (slice 2 plan §8): the form, outbox, photo pipeline and IndexedDB all load
  // lazily, and the service worker is its own build.
  'features/site-diary/',
  'node_modules/idb/',
  'src/sw/',
  // BoQ, material rates and budget (slice 3 plan §8): the tabs, the rates page, the import page
  // and its spreadsheet reader all load lazily, the reader only after a file is chosen.
  'features/projects/costs/',
  'features/material-rates/',
  'features/import/',
  'read-excel-file',
  'fflate',
  'saxen',
  // Vendors and procurement (slice 4 plan §8): the pages, sheets, pickers and ⌘K groups all load
  // lazily; the PDF renderer is the API's alone (decision 0037) and must never reach the web.
  'features/vendors/',
  'features/procurement/',
  'features/goods/',
  '@react-pdf',
  // Sales (slice 1 plan §7): the pages, sheets, Units tab, home parts and ⌘K group are all lazy.
  'features/sales/',
  // Sales slice 2 plan §8: the Contacts pages, their address parsers (read in the pages' own
  // chunks, the routes take the address as typed) and the countries table.
  'features/contacts/',
  'packages/shared/src/geo/',
  // Sales slice 3 plan §8: Branding, Payment plans, the price sheet and (later PRs) subscriptions,
  // receipts and their maths all load lazily; the contrast maths runs only in the branding chunk.
  'features/branding/',
  'features/payments/',
  'features/subscriptions/',
  'features/finance/',
  'packages/shared/src/payments/',
  'packages/shared/src/brand/contrast',
  // Sales slice 4: the application schemas and the form's question lists load with its pages.
  'packages/shared/src/sales/applications-schema',
  'packages/shared/src/sales/application-form-schema',
  'lib/pdf-share.ts',
  'lib/upload/prepare-logo.ts',
  // Sales slice 8 plan §6: the reschedule sheet and banner ride the subscription page's chunk
  // (`features/subscriptions/`, above); the approval detail's schedules (PR 6) are lazy inside
  // the approvals route's chunk.
  'features/approvals/reschedule-',
  // Ask brick 1 plan §11: only the doors (`ask-entry.ts`, `ask-button.tsx`) are in Home's first
  // load; the panel, its reads and its copy arrive on first open.
  'features/ask/',
  'packages/shared/src/ask/schema',
  // Finance slice 11 plan §7: Settings → Integrations, its sheets, the panel and the Paystack
  // words all load lazily (the route takes its address as typed).
  'features/integrations/',
  'packages/shared/src/paystack/',
]
// Exact files (matched on the end of the source path, so a sibling like parcel-search-x.ts
// can't slip through): the parcel route's address parser is part of the route tree, which is in
// the entry by design (Land's parcel page, Projects' list and project page, the Site diary page,
// Material rates).
const ALLOWED = [
  'features/land/detail/parcel-search.ts',
  'features/projects/projects-search.ts',
  'features/projects/detail/project-search.ts',
  'features/site-diary/feed/diary-search.ts',
  'features/material-rates/rates-search.ts',
  'features/vendors/vendors-search.ts',
  'features/procurement/po-search.ts',
  'features/sales/prices/price-lists-search.ts',
  'features/procurement/pos-list-search.ts',
  'features/branding/branding-search.ts',
  'features/payments/plans/plans-search.ts',
  // Finance slice 2: Accounting's section registry, read by its routes' guards, the Finance tab
  // and ⌘K (labels and access checks only).
  'features/finance/accounting/accounting-nav.ts',
  // Finance slice 14: who sees bank statements, read by the import, statement and Unmatched
  // routes' guards and ⌘K (access checks only).
  'features/finance/statements/statement-access.ts',
  'features/ask/ask-entry.ts',
  'features/ask/ask-button.tsx',
  // Ask on Home: the box and its button only; its examples (a read) come in their own chunk.
  'features/ask/home-ask.tsx',
]
const leaks = []
for (const row of rows) {
  if (!row.file.endsWith('.js')) continue
  let map
  try {
    map = JSON.parse(readFileSync(join(dist, `${row.file}.map`), 'utf8'))
  } catch {
    // The bundler's runtime and Vite's preload helper have no sources of ours, and no map.
    if (row.file.includes('rolldown-runtime') || row.file.includes('preload-helper')) continue
    process.stderr.write(
      `bundle-check: no sourcemap for ${row.file}. Build with --sourcemap (pnpm bundle:check does).\n`,
    )
    process.exit(2)
  }
  for (const source of map.sources ?? []) {
    const hit = FORBIDDEN.find((part) => source.includes(part))
    if (hit && !ALLOWED.some((file) => source.endsWith(file)))
      leaks.push(`${row.file}: ${source.slice(source.indexOf(hit))}`)
  }
}
if (leaks.length > 0) {
  process.stderr.write(
    `\nbundle-check: later-screen code reached Home's first load:\n  ${leaks.join('\n  ')}\n`,
  )
  process.exit(1)
}

// Home's first load must have no import cycle: a chunk that imports one that imports it back
// can't start until both have loaded, and drags the other's code onto pages that don't need it.
function findCycle(roots) {
  const state = new Map() // key -> 1 while on the path, 2 once done
  const path = []
  const visit = (key) => {
    if (state.get(key) === 2) return null
    if (state.get(key) === 1) return [...path.slice(path.indexOf(key)), key]
    state.set(key, 1)
    path.push(key)
    for (const next of manifest[key]?.imports ?? []) {
      const found = visit(next)
      if (found) return found
    }
    path.pop()
    state.set(key, 2)
    return null
  }
  for (const root of roots) {
    const found = visit(root)
    if (found) return found
  }
  return null
}
const cycle = findCycle(roots)
if (cycle) {
  process.stderr.write(
    `\nbundle-check: Home's first load has an import cycle:\n  ${cycle.map((key) => manifest[key]?.file ?? key).join('\n  -> ')}\n`,
  )
  process.exit(1)
}

// Home paints with src/styles.css alone; everything else also needs src/styles/full.css
// (vite.full-css.ts). The two must look like one stylesheet, and the preload lists must say so.
const { problems: styleProblems, fullCssFile } = checkHomeStyles({
  dist,
  manifest,
  firstLoadFiles: [...files.keys()],
})
if (styleProblems.length > 0) {
  process.stderr.write(
    `\nbundle-check: the two stylesheets don't hold up (a class: add its file to @source in src/styles.css):\n  ${styleProblems.slice(0, 20).join('\n  ')}\n`,
  )
  process.exit(1)
}
const fullCssKb = kb(gzipSync(readFileSync(join(dist, fullCssFile))).length)
out(
  `\nEvery other screen adds ${fullCssFile}, gzipped: ${fullCssKb} KB (Home prefetches it; other addresses start it at once)`,
)

// The Vento console and the sign-in pages are different first loads. They must not carry the
// customer shell or Home: only files they share (the offline banner, the sidebar row style).
const OTHER_FIRST_LOADS = [
  {
    name: 'Console',
    roots: [
      'index.html',
      'src/routes/console.tsx?tsr-split=component',
      'src/routes/console/index.tsx?tsr-split=component---errorComponent---loader',
    ],
    // The customer More sheet and sidebar: the console reads the rows' looks from @vento/ui
    // (sidebar-row, sheet-row), which keeps the customer shell out of its first load. (The nav
    // table, features/shell/nav.ts, is in the entry every page loads, so it can't be listed.)
    forbid: ['components/shell/more-sheet.tsx', 'components/shell/sidebar-nav.tsx'],
  },
  {
    name: 'Sign-in',
    roots: [
      'index.html',
      'src/routes/_auth.tsx?tsr-split=component',
      'src/routes/_auth/sign-in.tsx?tsr-split=component',
    ],
  },
]
const CUSTOMER_ONLY = ['components/shell/app-shell', 'features/shell/home-page']
const stray = []
for (const first of OTHER_FIRST_LOADS) {
  const missing = first.roots.find((root) => !manifest[root])
  if (missing) {
    process.stderr.write(
      `bundle-check: "${missing}" is not in the manifest. Update OTHER_FIRST_LOADS.\n`,
    )
    process.exit(2)
  }
  // Their pages are lazy downloads, so they need the whole app's stylesheet too.
  const otherFiles = [...chunkClosure(manifest, first.roots).keys(), fullCssFile]
  const otherBytes = otherFiles.reduce(
    (sum, file) => sum + gzipSync(readFileSync(join(dist, file))).length,
    0,
  )
  out(`\n${first.name} first load, gzipped: ${kb(otherBytes)} KB (${otherFiles.length} files)`)
  for (const file of otherFiles) {
    if (!file.endsWith('.js')) continue
    let map
    try {
      map = JSON.parse(readFileSync(join(dist, `${file}.map`), 'utf8'))
    } catch {
      continue
    }
    for (const source of map.sources ?? []) {
      const forbidden = [...CUSTOMER_ONLY, ...(first.forbid ?? [])]
      if (forbidden.some((part) => source.includes(part)))
        stray.push(`${first.name}: ${file}: ${source.slice(source.indexOf('src/'))}`)
    }
  }
}
if (stray.length > 0) {
  process.stderr.write(
    `\nbundle-check: customer shell code reached another first load:\n  ${stray.join('\n  ')}\n`,
  )
  process.exit(1)
}

// Lazy chunks with budgets of their own (gzipped JS): the chunks' own code, as Vite reports a
// route's size. Libraries they share with other screens (zod, Radix) are not counted.
// Slice 4 plan §8: `/vendors` ≤ 35 KB and `/vendors/$id` ≤ 30 KB (one route and one pages chunk
// serve both, so the tighter applies), the vendor and registration sheets ≤ 15 KB each.
const CHUNK_BUDGETS = [
  {
    name: 'Vendors list and vendor page',
    roots: [
      'src/routes/_app/_shell/vendors.{-$vendorId}.tsx?tsr-split=component---loader',
      'src/features/vendors/vendors-pages-impl.tsx',
    ],
    kb: 30,
  },
  { name: 'Vendor sheet', roots: ['src/features/vendors/vendor-sheet.tsx'], kb: 15 },
  { name: 'Registration sheet', roots: ['src/features/vendors/registration-sheet.tsx'], kb: 15 },
  // Finance slice 8: Edit tax details, in its own chunk off the vendor page.
  { name: 'Vendor tax sheet', roots: ['src/features/vendors/vendor-tax-sheet.tsx'], kb: 12 },
  // Slice 4 PR 5: `/purchase-orders/new` ≤ 45 KB and `/purchase-orders/$id` ≤ 35 KB (one route
  // and one pages chunk serve both, so the tighter applies); the Purchases tab ≤ 25 KB with its
  // request sheets (≤ 18 KB on their own), which ride in its chunk.
  {
    name: 'New purchase order and PO page',
    roots: [
      'src/routes/_app/_shell/purchase-orders.$poId.tsx?tsr-split=component---loader',
      'src/features/procurement/po-pages-impl.tsx',
    ],
    kb: 35,
  },
  // Owner, 7 Dec 2026: the organization-wide Purchase orders list ≤ 20 KB (route chunk with its
  // loader, and the page behind the door), the tab's rows grown into a table.
  {
    name: 'Purchase orders list',
    roots: [
      'src/routes/_app/_shell/purchase-orders.index.tsx?tsr-split=component---loader',
      'src/features/procurement/pos-list-page.tsx',
    ],
    kb: 20,
  },
  {
    name: 'Purchases tab and request sheets',
    roots: ['src/features/procurement/purchases-tab.tsx'],
    kb: 25,
  },
  // Slice 4 PR 7: Receive goods ≤ 38 KB (the route's split chunk: its loader and the form),
  // precached for the offline start.
  {
    name: 'Receive goods',
    roots: ['src/routes/_app/_shell/goods.new.tsx?tsr-split=component---loader'],
    kb: 38,
    lean: true,
  },
  // Sales slice 1 plan §7: the Units route (door, loader and page) ≤ 45 KB, the unit page ≤ 30 KB,
  // Price lists ≤ 40 KB, Add units ≤ 20 KB, the price-list sheet ≤ 20 KB, Edit unit ≤ 10 KB and
  // the Sales home chunk ≤ 10 KB.
  {
    name: 'Sales units',
    roots: [
      'src/routes/_app/_shell/sales/units.tsx?tsr-split=component---loader',
      'src/features/sales/units/units-page.tsx',
    ],
    kb: 45,
  },
  {
    name: 'Unit page',
    roots: [
      'src/routes/_app/_shell/sales/units_.$unitId.tsx?tsr-split=component---loader',
      'src/features/sales/unit/unit-page.tsx',
    ],
    kb: 30,
  },
  {
    name: 'Price lists',
    roots: [
      'src/routes/_app/_shell/sales/price-lists.tsx?tsr-split=component---loader',
      'src/features/sales/prices/price-lists-page.tsx',
    ],
    kb: 40,
  },
  { name: 'Add units', roots: ['src/features/sales/bulk/add-units-sheet.tsx'], kb: 20 },
  { name: 'Price-list sheet', roots: ['src/features/sales/prices/price-list-sheet.tsx'], kb: 20 },
  { name: 'Edit unit', roots: ['src/features/sales/unit/edit-unit-sheet.tsx'], kb: 10 },
  { name: 'Sales home', roots: ['src/features/sales/home/sales-home.ts'], kb: 10 },
  // Sales slice 2 plan §8: Contacts (directory and profile, one route; Verify and Flag ride in
  // it) ≤ 30 KB, the Buyers list ≤ 25 KB, the buyer sheet ≤ 18 KB with the countries table, and
  // the KYC sheet ≤ 20 KB with the upload and the photo re-encoder.
  {
    name: 'Contacts and contact profile',
    roots: [
      'src/routes/_app/_shell/contacts.{-$contactId}.tsx?tsr-split=component---loader',
      'src/features/contacts/contacts-pages-impl.tsx',
    ],
    kb: 30,
  },
  {
    name: 'Buyers list',
    roots: [
      'src/routes/_app/_shell/sales/buyers.tsx?tsr-split=component---loader',
      'src/features/sales/buyers/buyers-page.tsx',
    ],
    kb: 25,
  },
  { name: 'Buyer sheet', roots: ['src/features/sales/buyers/buyer-sheet.tsx'], kb: 18 },
  { name: 'KYC sheet', roots: ['src/features/sales/kyc/kyc-sheet.tsx'], kb: 20 },
  // Sales slice 3 plan §8: Branding ≤ 18 KB (route chunk with its loader and the page), Payment
  // plans ≤ 18 KB, and the price sheet sheet ≤ 10 KB.
  {
    name: 'Branding',
    roots: ['src/routes/_app/_shell/settings/branding.tsx?tsr-split=component---loader'],
    kb: 18,
  },
  {
    name: 'Payment plans',
    roots: ['src/routes/_app/_shell/settings/payment-plans.tsx?tsr-split=component---loader'],
    kb: 18,
  },
  {
    name: 'Price sheet sheet',
    roots: ['src/features/sales/price-sheet/price-sheet-sheet.tsx'],
    kb: 10,
  },
  // Plan §8: the list ≤ 25 KB and the detail ≤ 30 KB share one chunk (one route), so 30 KB
  // together; the New subscription sheet ≤ 35 KB.
  {
    name: 'Subscriptions list and detail',
    roots: [
      'src/routes/_app/_shell/sales/subscriptions.{-$subscriptionId}.tsx?tsr-split=component---loader',
      'src/features/subscriptions/subscriptions-pages.tsx',
    ],
    kb: 30,
  },
  {
    name: 'New subscription sheet',
    roots: ['src/features/subscriptions/new/new-subscription-sheet.tsx'],
    kb: 35,
  },
  // Payments slice 2 plan §8: Receipts (list and receipt, one route) ≤ 25 KB, the Record receipt
  // sheet ≤ 25 KB, and Bank accounts ≤ 18 KB (route chunk with its loader and the sheet).
  {
    name: 'Receipts list and receipt',
    roots: [
      'src/routes/_app/_shell/finance/receipts.{-$receiptId}.tsx?tsr-split=component---loader',
      'src/features/finance/receipts/receipts-pages.tsx',
    ],
    kb: 25,
  },
  {
    name: 'Record receipt sheet',
    roots: ['src/features/finance/record/record-receipt-sheet.tsx'],
    kb: 25,
  },
  // Finance slice 8 plan §7: Bills ≤ 25 KB, New bill ≤ 35 KB, the bill page ≤ 25 KB. One route and
  // one pages chunk serve the list and the bill (Home's route tree stays one entry); New bill's
  // form is its own chunk since slice 9 (the bill page needed the room).
  {
    name: 'Bills and bill page',
    roots: [
      'src/routes/_app/_shell/finance/bills.{-$billId}.tsx?tsr-split=component---loader',
      'src/features/finance/bills/bills-pages.tsx',
    ],
    kb: 25,
  },
  { name: 'New bill', roots: ['src/features/finance/bills/bill-form-page.tsx'], kb: 35 },
  { name: 'Void bill sheet', roots: ['src/features/finance/bills/void-bill-sheet.tsx'], kb: 10 },
  // Finance slice 9 plan §7: the Record payment sheet ≤ 15 KB, lazy; Reverse payment as Void bill.
  {
    name: 'Record payment sheet',
    roots: ['src/features/finance/bills/pay-bill-sheet.tsx'],
    kb: 15,
  },
  {
    name: 'Reverse payment sheet',
    roots: ['src/features/finance/bills/reverse-payment-sheet.tsx'],
    kb: 10,
  },
  // Finance slice 10 plan §7: Taxes ≤ 30 KB (the route's door and loader, and the page), Record
  // remittance ≤ 15 KB and Reverse remittance ≤ 10 KB, each lazy in its own chunk.
  {
    name: 'Taxes',
    roots: [
      'src/routes/_app/_shell/finance/taxes.tsx?tsr-split=component---loader',
      'src/features/finance/taxes/taxes-page.tsx',
    ],
    kb: 30,
  },
  {
    name: 'Record remittance sheet',
    roots: ['src/features/finance/taxes/remit-sheet.tsx'],
    kb: 15,
  },
  {
    name: 'Reverse remittance sheet',
    roots: ['src/features/finance/taxes/reverse-remittance-sheet.tsx'],
    kb: 10,
  },
  // Finance slice 11 plan §7: Integrations ≤ 30 KB (the route's door and loader, and the page),
  // the connect sheet and the buyers' accounts panel ≤ 15 KB each and Change settlement account
  // ≤ 10 KB, each lazy in its own chunk.
  {
    name: 'Integrations',
    roots: [
      'src/routes/_app/_shell/settings/integrations.tsx?tsr-split=component---loader',
      'src/features/integrations/paystack/integrations-page.tsx',
    ],
    kb: 30,
  },
  {
    name: 'Connect Paystack sheet',
    roots: ['src/features/integrations/paystack/connect-sheet.tsx'],
    kb: 15,
  },
  {
    name: "Buyers' accounts panel",
    roots: ['src/features/integrations/paystack/accounts-panel.tsx'],
    kb: 15,
  },
  {
    name: 'Change settlement account sheet',
    roots: ['src/features/integrations/paystack/settlement-sheet.tsx'],
    kb: 10,
  },
  // Finance slice 13 plan §7: the Paystack settlements panel ≤ 10 KB, lazy in its own chunk.
  {
    name: 'Paystack settlements panel',
    roots: ['src/features/integrations/paystack/settlements-panel.tsx'],
    kb: 10,
  },
  {
    name: 'Bank accounts',
    roots: ['src/routes/_app/_shell/finance/bank-accounts.tsx?tsr-split=component---loader'],
    kb: 18,
  },
  // Sales slice 4 plan §8 (PR 4): the Applications list ≤ 18 KB (route chunk and page), the Send
  // sheet ≤ 10 KB, and Application form settings ≤ 12 KB.
  {
    name: 'Applications list',
    roots: [
      'src/routes/_app/_shell/sales/applications.{-$applicationId}.tsx?tsr-split=component---loader',
      'src/features/sales/applications/applications-pages.tsx',
    ],
    kb: 18,
  },
  {
    name: 'Send application sheet',
    roots: ['src/features/sales/applications/send-sheet.tsx'],
    kb: 10,
  },
  {
    name: 'Application form settings',
    roots: ['src/routes/_app/_shell/settings/application-form.tsx?tsr-split=component---loader'],
    kb: 12,
  },
  // PR 5: the review in its own chunk ≤ 22 KB, and the buyer page's "From their application"
  // card ≤ 4 KB.
  {
    name: 'Application review',
    roots: ['src/features/sales/applications/review/review-page.tsx'],
    kb: 22,
  },
  {
    name: 'From their application card',
    roots: ['src/features/contacts/application-card.tsx'],
    kb: 4,
  },
  // Sales slice 5 plan §6 (PR 4): Import sales register (the route's door and the page) ≤ 80 KB,
  // the spreadsheet reader loading only after a file is chosen; its import history sheet ≤ 15 KB.
  {
    name: 'Import sales register',
    roots: [
      'src/routes/_app/_shell/sales_.import.tsx?tsr-split=component',
      'src/features/sales/register-import/register-import-page.tsx',
    ],
    kb: 80,
  },
  {
    name: 'Sales register import history',
    roots: ['src/features/sales/register-import/register-history-sheet.tsx'],
    kb: 15,
  },
  // Sales slice 7 plan §6 (PR 6): Overdue buyers (the route's door and loader, and the page) ≤ 25
  // KB, the Log call and Send reminder sheets ≤ 12 KB each, in their own chunks.
  {
    name: 'Overdue buyers',
    roots: [
      'src/routes/_app/_shell/sales/overdue.tsx?tsr-split=component---loader',
      'src/features/sales/overdue/overdue-page.tsx',
    ],
    kb: 25,
  },
  { name: 'Log call sheet', roots: ['src/features/sales/overdue/log-call-sheet.tsx'], kb: 12 },
  {
    name: 'Send reminder sheet',
    roots: ['src/features/sales/overdue/send-reminder-sheet.tsx'],
    kb: 12,
  },
  // Finance slice 1 plan §6 (PR 2): the overview ≤ 20 KB and Buyers who owe ≤ 30 KB (each the
  // route's door and loader, and the page behind it); Send reminder rides its own chunk.
  {
    name: 'Finance overview',
    roots: [
      'src/routes/_app/_shell/finance/index.tsx?tsr-split=component---loader',
      'src/features/finance/overview/overview-page.tsx',
    ],
    kb: 20,
  },
  {
    name: 'Buyers who owe',
    roots: [
      'src/routes/_app/_shell/finance/buyers-who-owe.tsx?tsr-split=component---loader',
      'src/features/finance/owed/owed-page.tsx',
    ],
    kb: 30,
  },
  // Sales slice 7 plan §6 (PR 7): Record refund payment (Record receipt's layout) in its own chunk,
  // and Finance's part of Home behind its door.
  {
    name: 'Record refund payment sheet',
    roots: ['src/features/finance/refunds/record-refund-sheet.tsx'],
    kb: 25,
  },
  { name: 'Finance home', roots: ['src/features/finance/home/finance-home.ts'], kb: 12 },
  // Finance slice 2 plan §7 (PR 5): the Chart of accounts ≤ 30 KB (the route's door and loader,
  // and the page behind it with its sheet), the Accounting layout ≤ 8 KB.
  {
    name: 'Chart of accounts',
    roots: [
      'src/routes/_app/_shell/finance/accounting/chart.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/chart/chart-page.tsx',
    ],
    kb: 30,
  },
  // Finance slice 3 plan §8 (PR 4): Books settings ≤ 20 KB, the opening balances editor ≤ 40 KB
  // (with its line sheet), and Import trial balance in its own chunk, loaded when opened.
  {
    name: 'Books settings',
    roots: [
      'src/routes/_app/_shell/finance/accounting/books/index.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/books/books-page.tsx',
    ],
    kb: 20,
  },
  {
    name: 'Opening balances',
    roots: [
      'src/routes/_app/_shell/finance/accounting/books/opening.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/books/opening/opening-page.tsx',
    ],
    kb: 40,
  },
  {
    name: 'Import trial balance',
    roots: ['src/features/finance/accounting/books/opening/import/tb-import-sheet.tsx'],
    kb: 25,
  },
  // Finance slice 4 plan §7 (PR 3): Journals ≤ 30 KB (the route's door and loader, and the list
  // behind it) and an entry ≤ 20 KB, each its own chunk, both fetched as the door runs.
  {
    name: 'Journals',
    roots: [
      'src/routes/_app/_shell/finance/accounting/journals.{-$entryId}.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/journals/journals-list-route.tsx',
    ],
    kb: 30,
  },
  {
    name: 'Journal entry',
    roots: ['src/features/finance/accounting/journals/entry/entry-route.tsx'],
    kb: 20,
  },
  // Finance slice 5 plan §7 (PR 3): the Manual journal sheet in its own chunk ≤ 30 KB, fetched
  // the first time New journal or a draft is pointed at (Journals' own budget above covers the
  // chips, the drafts tables and the door).
  {
    name: 'Manual journal sheet',
    roots: ['src/features/finance/accounting/journals/manual/journal-sheet.tsx'],
    kb: 30,
  },
  // Finance slice 4 plan §7 (PR 4): the account ledger and the trial balance ≤ 25 KB each (the
  // route's door and loader, and the page behind it).
  {
    name: 'Account ledger',
    roots: [
      'src/routes/_app/_shell/finance/accounting/ledger.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/ledger/ledger-main.tsx',
    ],
    kb: 25,
  },
  {
    name: 'Trial balance',
    roots: [
      'src/routes/_app/_shell/finance/accounting/trial-balance.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/trial-balance/tb-main.tsx',
    ],
    kb: 25,
  },
  // Finance slice 5 PR 4: Reverse journal, lazy from the entry's ⋯.
  {
    name: 'Reverse journal sheet',
    roots: ['src/features/finance/accounting/journals/entry/reverse-sheet.tsx'],
    kb: 15,
  },
  // Finance slice 5 PR 4: Between companies (plan §7, ≤ 15 KB).
  {
    name: 'Between companies',
    roots: [
      'src/routes/_app/_shell/finance/accounting/between-companies.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/between/between-page.tsx',
    ],
    kb: 15,
  },
  // Finance slice 6 PR 3: Month locking (plan §7, route ≤ 25 KB; sheets lazy).
  {
    name: 'Month locking',
    roots: [
      'src/routes/_app/_shell/finance/accounting/month-locking.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/close/close-main.tsx',
    ],
    kb: 25,
  },
  {
    name: 'Lock and Reopen sheets',
    roots: ['src/features/finance/accounting/close/close-sheets.tsx'],
    kb: 15,
  },
  // Finance slice 6 PR 4: Lock many, lazy from All companies' header.
  {
    name: 'Lock many sheet',
    roots: ['src/features/finance/accounting/close/lock-many-sheet.tsx'],
    kb: 10,
  },
  // Finance slice 7 PR 3: FX rates (plan §10, route ≤ 25 KB; Add, Correct and Withdraw lazy).
  {
    name: 'FX rates',
    roots: [
      'src/routes/_app/_shell/finance/accounting/fx-rates.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/fx/fx-page.tsx',
    ],
    kb: 25,
  },
  {
    name: 'FX rate sheets',
    roots: ['src/features/finance/accounting/fx/fx-sheets.tsx'],
    kb: 15,
  },
  // Finance slice 7 PR 4: Revaluation (plan §7, route ≤ 25 KB; Post, Add rate and a run's inputs
  // lazy, in their own chunk).
  {
    name: 'Revaluation',
    roots: [
      'src/routes/_app/_shell/finance/accounting/revaluation.tsx?tsr-split=component---loader',
      'src/features/finance/accounting/revaluation/revaluation-main.tsx',
    ],
    kb: 25,
  },
  {
    name: 'Revaluation sheets',
    roots: ['src/features/finance/accounting/revaluation/revaluation-sheets.tsx'],
    kb: 15,
  },
  {
    name: 'Accounting layout',
    roots: ['src/routes/_app/_shell/finance/accounting.tsx?tsr-split=component'],
    kb: 8,
  },
  // Sales slice 7 PR 8: Cancel subscription / Mark as defaulted, lazy from the sale's ⋯.
  {
    name: 'Cancel or default sheet',
    roots: ['src/features/subscriptions/detail/end-sheet.tsx'],
    kb: 15,
  },
  // Sales slice 8 plan §6 (PR 5): Reschedule plan, lazy from the sale's ⋯.
  {
    name: 'Reschedule sheet',
    roots: ['src/features/subscriptions/detail/reschedule/reschedule-sheet.tsx'],
    kb: 20,
  },
  // Sales slice 8 plan §6 (PR 6): a reschedule request's *Now* and *New*, lazy in the approval
  // detail.
  {
    name: 'Approval schedules',
    roots: ['src/features/approvals/reschedule-compare.tsx'],
    kb: 8,
  },
  // Ask brick 1 plan §6: the panel (thread, answers, composer), lazy on first open.
  { name: 'Ask panel', roots: ['src/features/ask/ask-panel.tsx'], kb: 12 },
  // Finance slice 12 plan §7: Unmatched money in ≤ 30 KB (the route's door and loader, and the
  // page), and Check for a missed transfer ≤ 8 KB, lazy off the sale page.
  {
    name: 'Unmatched money in',
    roots: [
      'src/routes/_app/_shell/finance/unmatched.tsx?tsr-split=component---loader',
      'src/features/finance/unmatched/unmatched-page.tsx',
    ],
    kb: 30,
  },
  // Finance slice 13 plan §7: the match panel (with Record receipt's picker and preview) lazy in
  // its own chunk, so the queue's own stays ≤ 30 KB.
  {
    name: 'Unmatched money in match panel',
    roots: ['src/features/finance/unmatched/match-panel.tsx'],
    kb: 15,
  },
  // Finance slice 14 plan §7: the matching page ≤ 35 KB (door, loader and page); the line's
  // match panel lazy in its own chunk; Import statement beside it.
  {
    name: 'Bank statement matching',
    roots: [
      'src/routes/_app/_shell/finance/bank-accounts_.statements.$statementId.tsx?tsr-split=component---loader',
      'src/features/finance/statements/statement-page.tsx',
    ],
    kb: 35,
  },
  {
    name: 'Bank statement line match panel',
    roots: ['src/features/finance/statements/line-match.tsx'],
    kb: 15,
  },
  {
    name: 'Import statement',
    roots: [
      'src/routes/_app/_shell/finance/bank-accounts_.import.tsx?tsr-split=component---loader',
      'src/features/finance/statements/statement-import-page.tsx',
    ],
    kb: 35,
  },
  {
    name: 'Check for a missed transfer sheet',
    roots: ['src/features/finance/subscription/requery-sheet.tsx'],
    kb: 8,
  },
  // Three ways to get paid B4: Transfers to check (the list, the notice sheet and Not in the
  // bank; Record receipt is its own chunk) ≤ 30 KB, and Paid twice? on Receipts ≤ 8 KB.
  {
    name: 'Transfers to check',
    roots: [
      'src/routes/_app/_shell/finance/transfers-to-check.tsx?tsr-split=component---loader',
      'src/features/finance/transfers/transfers-page.tsx',
    ],
    kb: 30,
  },
  {
    name: 'Paid twice? sheet',
    roots: ['src/features/finance/paid-twice/paid-twice-sheet.tsx'],
    kb: 8,
  },
]

// Chunks marked `lean` open on site phones with weak signal: nothing they need beyond Home's
// first load may carry zod or decimal.js (they check with the shared words and integers).
const HEAVY = [
  'node_modules/zod/',
  'node_modules/decimal.js/',
  'packages/shared/src/common/decimal.ts',
]
const over = []
out('\nLazy chunks, gzipped:')
for (const budget of CHUNK_BUDGETS) {
  const missing = budget.roots.find((root) => !manifest[root])
  if (missing) {
    process.stderr.write(
      `bundle-check: "${missing}" is not in the manifest. Update CHUNK_BUDGETS.\n`,
    )
    process.exit(2)
  }
  const own = new Set(budget.roots.map((root) => manifest[root].file))
  const bytes = [...own].reduce(
    (sum, file) => sum + gzipSync(readFileSync(join(dist, file))).length,
    0,
  )
  out(`  ${kb(bytes).padStart(7)} KB  ${budget.name} (budget ${budget.kb} KB)`)
  if (bytes > budget.kb * 1000) over.push(`${budget.name}: ${kb(bytes)} KB, budget ${budget.kb} KB`)
  if (!budget.lean) continue
  // Everything the chunk loads through static imports that Home's first load doesn't already.
  for (const file of chunkClosure(manifest, budget.roots).keys()) {
    if (files.has(file) || !file.endsWith('.js')) continue
    const map = JSON.parse(readFileSync(join(dist, `${file}.map`), 'utf8'))
    const hit = (map.sources ?? []).find((source) => HEAVY.some((part) => source.includes(part)))
    if (hit) over.push(`${budget.name} loads ${hit.slice(hit.indexOf('node_modules'))} (${file})`)
  }
}
if (over.length > 0) {
  process.stderr.write(`\nbundle-check: lazy chunks over budget:\n  ${over.join('\n  ')}\n`)
  process.exit(1)
}

// The public application form's script (Sales slice 4 plan §8, decision 0046): one classic file
// the API's page loads before the form, on a prospect's phone over whatever signal they have.
// ≤ 12 KB gzipped, and none of React, zod or decimal.js (it checks with the shared pure rules).
const APPLY_BUDGET_KB = 12
const applyPath = join(dist, 'apply.js')
let applyBytes
try {
  applyBytes = gzipSync(readFileSync(applyPath)).length
} catch {
  process.stderr.write('bundle-check: no apply.js in the build. Run vite.apply.config.ts too.\n')
  process.exit(2)
}
out(
  `\nPublic application form script, gzipped:\n  ${kb(applyBytes).padStart(7)} KB  apply.js (budget ${APPLY_BUDGET_KB} KB)`,
)
const applySources = JSON.parse(readFileSync(`${applyPath}.map`, 'utf8')).sources ?? []
const applyHeavy = applySources.filter((source) =>
  [...HEAVY, 'node_modules/react', 'node_modules/@orpc/'].some((part) => source.includes(part)),
)
if (applyBytes > APPLY_BUDGET_KB * 1000 || applyHeavy.length > 0) {
  process.stderr.write(
    `\nbundle-check: apply.js is ${kb(applyBytes)} KB (budget ${APPLY_BUDGET_KB} KB)${applyHeavy.length ? ` and loads ${applyHeavy.join(', ')}` : ''}.\n`,
  )
  process.exit(1)
}
