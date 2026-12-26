import { screen, within } from '@testing-library/react'
import type { JournalDraft } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { draftQuery } from '../journals-queries'
import { DRAFT_ID, draft, VICTORIA } from './journal.fixture'
import { JournalSheet } from './journal-sheet'

vi.mock('@tanstack/react-router', () => ({
  useBlocker: () => ({ status: 'idle' }),
  useNavigate: () => vi.fn(),
  Link: () => null,
}))

holdNetwork()

const me = testMe('finance', { features: [{ key: 'finance.ledger', earlyAccess: true }] })

function open(d: JournalDraft, canCreate = true) {
  renderWithMe(
    <JournalSheet
      journal={DRAFT_ID}
      entityId={VICTORIA}
      books={undefined}
      canCreate={canCreate}
      canApprove={false}
      onClose={vi.fn()}
      onCreated={vi.fn()}
    />,
    me,
    undefined,
    (qc) => qc.setQueryData(draftQuery(DRAFT_ID).queryKey, d),
  )
  return screen.getByRole('dialog')
}

function expectReadOnly(sheet: HTMLElement) {
  for (const name of ['Save draft', 'Send for approval', 'Add line', 'More actions']) {
    expect(within(sheet).queryByRole('button', { name })).toBeNull()
  }
  expect(within(sheet).queryByRole('textbox')).toBeNull()
  expect(within(sheet).getByRole('list', { name: 'Lines' })).toHaveTextContent('1240 Prepayments')
}

describe('a journal that can’t change here', () => {
  it('shows a waiting journal with who sent it and nothing to edit', () => {
    const sheet = open(
      draft({ status: 'sent', sentBy: 'Aisha Bello', sentAt: '2026-12-12T09:00:00.000Z' }),
    )
    expect(within(sheet).getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()
    expect(sheet).toHaveTextContent('Sent by Aisha Bello on')
    expectReadOnly(sheet)
  })

  it('shows a discarded draft as read-only', () => {
    const sheet = open(draft({ status: 'discarded' }))
    expect(within(sheet).getByRole('heading', { name: 'Discarded draft' })).toBeVisible()
    expectReadOnly(sheet)
  })

  it('shows a member without Accounting create the draft and why they can’t change it', () => {
    const sheet = open(draft(), false)
    expect(sheet).toHaveTextContent('Changing it needs Accounting create.')
    expectReadOnly(sheet)
  })
})
