import { describe, expect, it } from 'vitest'
import { jobFixture } from './register.fixture'
import { historyMeta, historyStatus } from './register-history-sheet'

describe('import history rows', () => {
  it('says who imported what, with paid to date for those who see money', () => {
    expect(historyMeta(jobFixture())).toMatch(
      /^Olumide Bankole · .+ · 11 units · 8 sales · ₦320,000,000\.00$/,
    )
  })

  it('leaves paid to date out when the server held it back', () => {
    const job = jobFixture()
    const hidden = jobFixture({ summary: job.summary && { ...job.summary, paid: [] } })
    expect(historyMeta(hidden)).toMatch(/· 8 sales$/)
  })

  it('names each status in words', () => {
    expect(historyStatus(jobFixture()).label).toBe('Imported')
    expect(
      historyStatus(jobFixture({ status: 'undone', undoneAt: '2026-12-15T10:00:00.000Z' })).label,
    ).toBe('Undone 15 Dec 2026')
    expect(historyStatus(jobFixture({ status: 'staged' })).label).toBe('Not finished')
    expect(historyStatus(jobFixture({ status: 'discarded' })).label).toBe('Cancelled')
  })
})
