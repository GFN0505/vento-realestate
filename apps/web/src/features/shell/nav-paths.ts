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
  '/estates',
  '/sales',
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
 * An app address as a plain string for `Link` and `navigate`. Vendors' route takes an optional
 * id, so the router's types spell it `/vendors/{-$vendorId}` and don't know a bare `/vendors`;
 * every other address passes through unchanged.
 */
export const navHref = (to: NavPath | `/${string}`): string => to
