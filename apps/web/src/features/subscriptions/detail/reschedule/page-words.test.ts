import { RESCHEDULE_WORDS } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { waitingLine } from '@/features/approvals/send/waiting-for-approval'
import { PART } from '@/features/payments/schedule-table'
import { RESCHEDULE_PAGE_WORDS } from './page-words'

describe('the page’s reschedule words', () => {
  it('say what the shared words say', () => {
    expect(RESCHEDULE_PAGE_WORDS.menuItem).toBe(RESCHEDULE_WORDS.menuItem)
    expect(RESCHEDULE_PAGE_WORDS.asked('Grace Umeh', '2026-12-20')).toBe(
      RESCHEDULE_WORDS.banner.asked('Grace Umeh', '2026-12-20'),
    )
    expect(waitingLine('Finance', RESCHEDULE_PAGE_WORDS.what)).toBe(
      RESCHEDULE_WORDS.banner.title('Finance'),
    )
  })

  it('mark a split row’s paid part as the card words do', () => {
    expect(PART).toBe(RESCHEDULE_WORDS.card.part)
  })
})
