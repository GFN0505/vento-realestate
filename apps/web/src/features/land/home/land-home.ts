/*
 * The Land & title home chunk: Home loads it lazily (shell/home-doors.tsx), so none of this
 * counts towards Home's first load. Every module's chunk exports the same two names.
 */
export { LandHomeSection as HomeSection } from './land-home-section'
export { LandTile as HomeTile } from './land-tile'
