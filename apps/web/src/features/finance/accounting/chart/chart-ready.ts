/**
 * Whether this tab saw the read that copied the chart template (`setUpNow`), for "Your chart is
 * ready". Kept outside the cache, so a later read (which answers false) can't hide the note.
 * Either read can be the one: the chart's list, or Books settings' list behind Journals' and the
 * reports' company cards (whichever Accounting opens on).
 */
let readyNoted = false
export const chartReadyNoted = () => readyNoted
export const noteChartReady = (setUpNow: boolean) => {
  if (setUpNow) readyNoted = true
}
export const forgetChartReady = () => {
  readyNoted = false
}
