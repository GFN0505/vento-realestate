import type { PermissionModule } from '../access/permissions'
import type { FeatureKey } from '../features/catalog'

// The only pages an Ask answer may link to (decision 0069). The model names a key; the server
// builds the URL from here and drops any link the person can't open. Search names match each
// route's own search (the shell's `?entity` and `?project`, then the page's chips); a test in
// the web checks every path against the route tree.

export type AskLinkTarget = {
  /** The link's default text; an answer may narrow it ("Overdue buyers · Parkview"). */
  label: string
  /** A route path; `$name` segments are filled from the link's params. */
  path: string
  /** Search names the server may set, nothing else. */
  search: readonly string[]
  /** The page's feature; null for core pages (Approvals). */
  feature: FeatureKey | null
  /** View in this module opens the page; null when any member can. */
  permission: PermissionModule | null
}

export const ASK_LINK_KEYS = [
  'finance_overview',
  'buyers_who_owe',
  'receipts',
  'overdue_buyers',
  'units',
  'subscriptions',
  'subscription',
  'unit',
  'applications',
  'projects',
  'project',
  'purchase_orders',
  'land',
  'parcel',
  'approvals',
] as const
export type AskLinkKey = (typeof ASK_LINK_KEYS)[number]

export const ASK_LINKS: Record<AskLinkKey, AskLinkTarget> = {
  finance_overview: {
    label: 'Finance overview',
    path: '/finance',
    search: ['entity'],
    feature: 'finance',
    permission: 'finance',
  },
  buyers_who_owe: {
    label: 'Buyers who owe',
    path: '/finance/buyers-who-owe',
    search: ['entity', 'project', 'show'],
    feature: 'finance',
    permission: 'finance',
  },
  receipts: {
    label: 'Receipts',
    path: '/finance/receipts',
    search: [],
    feature: 'finance',
    permission: 'finance',
  },
  overdue_buyers: {
    label: 'Overdue buyers',
    path: '/sales/overdue',
    search: ['entity', 'project', 'bucket', 'segment'],
    feature: 'sales',
    permission: 'sales',
  },
  units: {
    label: 'Units',
    path: '/sales/units',
    search: ['entity', 'project', 'status'],
    feature: 'sales',
    permission: 'sales',
  },
  subscriptions: {
    label: 'Subscriptions',
    path: '/sales/subscriptions',
    // The page's chip is `status` in the address (the API calls it `chip`).
    search: ['entity', 'project', 'status'],
    feature: 'sales',
    permission: 'sales',
  },
  // Ask brick 2: one sale or unit. `activity=1` scrolls the page to its Activity section (the
  // sale and unit pages show Activity as a section, not a tab; plan §"Settled at plan time" 1).
  subscription: {
    label: 'Subscription',
    path: '/sales/subscriptions/$subscriptionId',
    search: ['activity'],
    feature: 'sales',
    permission: 'sales',
  },
  unit: {
    label: 'Unit',
    path: '/sales/units/$unitId',
    search: ['activity'],
    feature: 'sales',
    permission: 'sales',
  },
  applications: {
    label: 'Applications',
    path: '/sales/applications',
    search: [],
    feature: 'sales.applications',
    permission: 'sales',
  },
  projects: {
    label: 'Projects',
    path: '/projects',
    search: [],
    feature: 'projects',
    permission: 'projects',
  },
  project: {
    label: 'Project',
    path: '/projects/$projectId',
    search: ['tab', 'activity'],
    feature: 'projects',
    permission: 'projects',
  },
  purchase_orders: {
    label: 'Purchase orders',
    path: '/purchase-orders',
    search: ['entity', 'project', 'status'],
    feature: 'projects.procurement',
    permission: 'projects',
  },
  land: {
    label: 'Land & title',
    path: '/land',
    search: ['entity'],
    feature: 'land',
    permission: 'land',
  },
  // Ask brick 2: one parcel, at its Activity tab (`tab=activity`). An answer labels it by the
  // parcel's reference ("P-0007 · Activity"), never its name, which can carry a landowner's.
  parcel: {
    label: 'Parcel',
    path: '/land/$parcelId',
    search: ['tab', 'activity'],
    feature: 'land',
    permission: 'land',
  },
  approvals: {
    label: 'Approvals',
    path: '/approvals',
    search: ['tab'],
    feature: null,
    permission: null,
  },
}

/** The `$name` segments a link's path needs. */
export function askLinkParams(key: AskLinkKey): string[] {
  return [...ASK_LINKS[key].path.matchAll(/\$([A-Za-z]+)/g)].map((m) => m[1] ?? '')
}

/**
 * The URL for a link: path params filled (null when one is missing), then only the entry's
 * allowed search names, in the entry's order, empty values left out. Permission checks are the
 * caller's (the server's link builder).
 */
export function askHref(
  key: AskLinkKey,
  params: Readonly<Record<string, string>> = {},
  search: Readonly<Record<string, string>> = {},
): string | null {
  const target = ASK_LINKS[key]
  let missing = false
  const path = target.path.replace(/\$([A-Za-z]+)/g, (_, name: string) => {
    const value = params[name]
    if (!value) missing = true
    return encodeURIComponent(value ?? '')
  })
  if (missing) return null
  const query = new URLSearchParams()
  for (const name of target.search) {
    const value = search[name]
    if (value) query.set(name, value)
  }
  const text = query.toString()
  return text ? `${path}?${text}` : path
}
