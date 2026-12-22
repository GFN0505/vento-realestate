/*
 * The Sales home chunk: Home loads it lazily (shell/home-doors.tsx), so none of this counts
 * towards Home's first load. Every module's chunk exports the same two names.
 */
export { SalesHomeSection as HomeSection } from './sales-home-section'
export { SalesTile as HomeTile } from './sales-tile'
