import { screen } from '@testing-library/react'
import type { StatementPreview } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ImportBar } from './import-bar'
import { guardsLeaving } from './preview-extras'
import { statementPreviewQuery } from './statement-queries'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, params }: { children: React.ReactNode; params: { statementId: string } }) => (
    <a href={`/finance/bank-accounts/statements/${params.statementId}`}>{children}</a>
  ),
}))

holdNetwork()

const JOB = '01900000-0000-7000-8000-000000000001'
const STATEMENT = '01900000-0000-7000-8000-000000000100'

const preview = (o: Partial<StatementPreview>): StatementPreview => ({
  lines: 0,
  alreadyImported: 0,
  alreadyIn: null,
  leftOut: 0,
  needsFix: [],
  blocking: 0,
  periodFrom: '2026-12-31',
  periodTo: '2027-01-01',
  closingBalance: '500000.00',
  openingBalance: '0.00',
  continuity: null,
  credits: { count: 0, total: '0.00' },
  debits: { count: 0, total: '0.00' },
  received: 8,
  rowCount: 8,
  account: { id: STATEMENT, label: 'Wema Bank ··6789', currency: 'NGN', companyName: 'Victoria' },
  ...o,
})

function renderBar(p: StatementPreview) {
  renderWithMe(
    <ImportBar
      step="preview"
      draft={null}
      asLast
      sending={null}
      facts={null}
      committing={false}
      jobId={JOB}
      onBack={() => {}}
      onNext={() => {}}
      onImport={() => {}}
    />,
    testMe('finance'),
    undefined,
    (qc) => qc.setQueryData(statementPreviewQuery(JOB).queryKey, p),
  )
}

describe('Import statement step bar', () => {
  it('offers Open statement in place of Import when every line is in already', () => {
    renderBar(preview({ alreadyImported: 8, alreadyIn: STATEMENT }))
    expect(screen.getByRole('link', { name: 'Open statement' })).toHaveAttribute(
      'href',
      `/finance/bank-accounts/statements/${STATEMENT}`,
    )
    expect(screen.queryByRole('button', { name: /^Import / })).not.toBeInTheDocument()
  })

  it('keeps Import when the file has new lines', () => {
    renderBar(preview({ lines: 1, alreadyImported: 8 }))
    expect(screen.getByRole('button', { name: 'Import 1 line' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Open statement' })).not.toBeInTheDocument()
  })
})

describe('Leave this import?', () => {
  it('guards a started import, but not one that is all in already or committing', () => {
    expect(guardsLeaving({ committing: false, allIn: false, started: true })).toBe(true)
    expect(guardsLeaving({ committing: false, allIn: true, started: true })).toBe(false)
    expect(guardsLeaving({ committing: true, allIn: false, started: true })).toBe(false)
    expect(guardsLeaving({ committing: false, allIn: false, started: false })).toBe(false)
  })
})
