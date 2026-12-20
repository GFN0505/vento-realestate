/*
 * The Finance home chunk (Sales slice 7, question 12): Home loads it lazily (shell/home-doors.tsx),
 * so none of this counts towards Home's first load. Every module's chunk exports the same two names.
 */
export { FinanceHomeSection as HomeSection } from './finance-home-section'
export { FinanceTile as HomeTile } from './finance-tile'
