import { dueDateText } from '@vento/shared'

/*
 * The two reschedule sentences the subscription page itself shows (⋯ and the waiting banner),
 * spelt out so the page's chunk doesn't load the shared `RESCHEDULE_WORDS` and the reschedule
 * schemas behind it; those come with the sheet. `page-words.test.ts` keeps them in step.
 */
export const RESCHEDULE_PAGE_WORDS = {
  menuItem: 'Reschedule plan',
  /** The banner's "New schedule waiting for approval by Finance", with `waitingLine`. */
  what: 'New schedule',
  /** "Asked by Grace Umeh on 20 Dec 2026. The current schedule stays until it's approved." */
  asked: (name: string, on: string) =>
    `Asked by ${name} on ${dueDateText(on)}. The current schedule stays until it's approved.`,
} as const
