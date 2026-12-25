/*
 * A unit page's address: `/sales/units/<id>`, with `?activity=1` from an Ask answer's link (Ask
 * brick 2 plan §7) to land on the Activity section. The route takes the address as typed, so
 * nothing here reaches Home's first load; `wantsActivity` (use-activity-landing.ts) reads it in
 * the page's own chunk. The company and project are the shell's `?entity` and `?project`.
 */

export type UnitSearch = {
  /** Scroll to Activity once it loads; the page then drops it from the address. */
  activity?: 1
}
