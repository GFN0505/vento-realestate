/*
 * The Sales home chunk: Home loads it lazily (shell/home-doors.tsx), so none of this counts
 * towards Home's first load. Every module's chunk exports the same two names.
 */
export { AvailabilityPanel as HomeSection } from './availability-panel'
export { UnitsAvailableTile as HomeTile } from './units-available-tile'
