/*
 * The Projects home chunk: Home loads it lazily (shell/home-doors.tsx), so none of this counts
 * towards Home's first load. Every module's chunk exports the same two names.
 */

export { PmSection as HomeSection } from './pm-section'
export { ProjectsTile as HomeTile } from './projects-tile'
