import { render, screen } from '@testing-library/react'
import type { CameBackKind, DraftRow } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DraftsCards } from './drafts-cards'
import { DraftsTable } from './drafts-table'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))

const row = (cameBack: DraftRow['cameBack']): DraftRow => ({
  id: '01900000-0000-7000-8000-0000000000d1',
  entryOn: '2026-12-12',
  description: 'Prepaid site insurance',
  lineCount: 2,
  totalNgn: '1250000.00',
  status: 'draft',
  createdBy: 'Aisha Bello',
  sentAt: null,
  cameBack,
})
const ended = (kind: CameBackKind, note: string | null = null) => ({
  kind,
  by: kind === 'rejected' || kind === 'cancelled' ? 'Tunde Ola' : null,
  note,
  at: '2026-12-20T09:00:00.000Z',
})

const KINDS = [
  ['rejected', 'Wrong account', 'Sent back', 'Sent back by Tunde Ola: Wrong account'],
  ['expired', null, 'Expired', 'Expired before anyone approved it'],
  ['stale', 'The books are locked.', 'Out of date', 'Out of date: The books are locked.'],
  ['cancelled', null, 'Cancelled', 'Request cancelled by Tunde Ola'],
] as const

describe.each([
  ['the table', DraftsTable],
  ['the phone cards', DraftsCards],
])('a draft that came back, on %s', (_, Drafts) => {
  it.each(KINDS)('badges %s and says why', (kind, note, badge, why) => {
    render(<Drafts rows={[row(ended(kind, note))]} sent={false} onOpen={() => {}} />)
    expect(screen.getByText(badge, { exact: true })).toBeVisible()
    expect(screen.getByText(why)).toHaveAttribute('title', why)
  })

  it('has no badge on a draft that was never sent back', () => {
    render(<Drafts rows={[row(null)]} sent={false} onOpen={() => {}} />)
    expect(screen.queryByText(/Sent back|Expired|Out of date|Cancelled/)).toBeNull()
  })
})
