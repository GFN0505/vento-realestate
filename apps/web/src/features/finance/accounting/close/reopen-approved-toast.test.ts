import { describe, expect, it } from 'vitest'
import { approvedToast } from '@/features/approvals/use-decide'

describe('approving a reopen', () => {
  it('says which months reopened, in the server’s words', () => {
    const notice = 'October and November 2026 reopened for Victoria Gardens Dev. Ltd'
    const words = {
      title: 'Reopen October–November 2026 · Victoria Gardens Dev. Ltd',
      actionKey: 'finance.period.reopen',
    }
    expect(approvedToast(words, { notice, ran: true })).toEqual({
      title: notice,
      description: undefined,
    })
  })
})
