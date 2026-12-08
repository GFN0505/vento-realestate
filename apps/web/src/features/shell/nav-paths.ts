/*
 * Every module's address, without icons or copy, so the route guard can recognise app
 * addresses without pulling the navigation registry into the first load. nav.ts must use these.
 */
export const NAV_PATHS = [
  '/',
  '/approvals',
  '/land',
  '/projects',
  '/diary',
  '/material-rates',
  '/vendors',
  '/purchase-orders',
  '/estates',
  '/sales',
  '/contacts',
  '/finance',
  '/hr',
  '/compliance',
  '/documents',
  '/reports',
  '/settings',
  '/help',
] as const
export type NavPath = (typeof NAV_PATHS)[number]

/**
 * App addresses with no navigation entry of their own (Receive goods, opened from a PO, ⌘K and
 * the phone's More). A signed-out visit to one goes to sign-in, never the standalone 404.
 */
export const PAGE_PATHS = ['/goods/new'] as const

/**
 * An app address as a plain string for `Link` and `navigate`. Vendors' and Contacts' routes take
 * an optional id, so the router's types spell them `/vendors/{-$vendorId}` and
 * `/contacts/{-$contactId}` and don't know the bare address; every other address passes through.
 */
export const navHref = (to: NavPath | `/${string}`): string => to
