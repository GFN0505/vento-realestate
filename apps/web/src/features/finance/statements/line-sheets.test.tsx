import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { LineSheets, type LineSheetsSearch } from './line-sheets'
import { lineRow } from './statements.fixture'

vi.mock('./line-sheet', () => ({
  LineSheet: (p: { line?: { id: string }; open: boolean }) => (
    <p data-testid="line-sheet">{p.open ? (p.line?.id ?? 'none') : 'closed'}</p>
  ),
}))
vi.mock('./clearing-journal', () => ({
  ClearingJournal: (p: { journal?: string; clears?: { input: { id: string } } }) => (
    <p data-testid="clearing">{p.journal ? (p.clears?.input.id ?? 'no target') : 'closed'}</p>
  ),
  preloadClearingJournal: () => {},
}))

holdNetwork()

const a = lineRow({ id: '0190a000-0000-7000-8000-00000000000a', direction: 'debit' })
const address = { sale: vi.fn(), notBuyer: vi.fn(), journal: vi.fn(), close: vi.fn() }

function sheets(line: typeof a | undefined, search: LineSheetsSearch) {
  return (
    <LineSheets
      line={line}
      ready
      account="Wema Bank ··6789"
      companyId="0190a000-0000-7000-8000-0000000000c1"
      canMatch
      canItem
      search={search}
      address={address}
    />
  )
}

type Step = { line: typeof a | undefined; search: LineSheetsSearch }

/** The page moving from one address to the next, inside the same providers. */
function Steps({ steps }: { steps: Step[] }) {
  const [i, setI] = useState(0)
  const step = steps[i] ?? steps[0]
  return (
    <>
      <button type="button" onClick={() => setI(i + 1)}>
        Next
      </button>
      {step && sheets(step.line, step.search)}
    </>
  )
}

describe('LineSheets', () => {
  it('never acts on the last line read for a different line in the address', async () => {
    const other = '0190a000-0000-7000-8000-00000000000b'
    renderWithMe(
      <Steps
        steps={[
          { line: a, search: { line: a.id } },
          { line: undefined, search: { line: other, journal: 'new' } },
          { line: undefined, search: { line: other, sheet: 'not-buyer-money' } },
        ]}
      />,
      testMe('finance'),
    )
    expect(screen.getByTestId('line-sheet')).toHaveTextContent(a.id)
    // Back or ⌘K to a line the page hasn't read: its journal has no target, not line A's.
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByTestId('clearing')).toHaveTextContent('no target')
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the line while its own sheets are open', () => {
    renderWithMe(sheets(a, { line: a.id, journal: 'new' }), testMe('finance'))
    expect(screen.getByTestId('clearing')).toHaveTextContent(a.id)
  })
})
