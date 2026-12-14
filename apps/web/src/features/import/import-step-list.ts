/*
 * The five steps every import walks (board ImportWizard). A leaf with no imports: each kind's
 * address parser reads it, and those parsers are in the entry bundle (bundle-check allows this
 * one file).
 */
export const IMPORT_STEPS = ['upload', 'map', 'preview', 'import', 'summary'] as const
