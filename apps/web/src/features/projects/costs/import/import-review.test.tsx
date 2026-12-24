import { ORPCError } from '@orpc/client'
import { screen, within } from '@testing-library/react'
import type { BoqImportRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { projectFixture } from '../../detail/project.fixture'
import { costId } from '../boq.fixture'
import { importRowsQuery } from './import-queries'
import { ImportReview } from './import-review'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/approvals">{children}</a>,
}))

holdNetwork()

const project = projectFixture()
const REQUEST = costId(900)
const JOB = costId(800)

const row: BoqImportRow = {
  rowNumber: 2,
  kind: 'item',
  status: 'ready',
  values: {
    description: 'Lift shaft walls, Block C',
    specification: null,
    unit: 'm³',
    quantity: '40.000',
    rate: '250000.00',
    amount: '10000000.00',
    fileAmount: null,
    section: null,
    itemRef: null,
    materialName: null,
    areaName: null,
  },
  phase: 'superstructure',
  material: null,
  area: null,
  problems: [],
  version: 1,
}

// The rows come through `orpc` query options, not `client`: answer them here, so the refusal
// is the server's and never a network failure.
const rows = vi.hoisted(() => ({ rows: vi.fn() }))
vi.mock('./import-queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./import-queries')>()
  return {
    ...actual,
    importRowsQuery: (jobId: string, onlyErrors: boolean, page: number) => ({
      ...actual.importRowsQuery(jobId, onlyErrors, page),
      queryFn: () => rows.rows({ jobId, page }),
      retry: false,
    }),
  }
})

function renderReview(seed: boolean) {
  renderWithMe(
    <ImportReview project={project} requestId={REQUEST} jobId={JOB} page={1} onPage={() => {}} />,
    testMe('owner'),
    undefined,
    (qc) => {
      if (!seed) return
      qc.setQueryData(importRowsQuery(JOB, false, 1).queryKey, {
        items: [row],
        page: 1,
        pageSize: 50,
        total: 1,
      })
    },
  )
}

describe('a waiting import, read by its approver', () => {
  it('lists its rows with nothing to change', () => {
    renderReview(true)

    expect(screen.getByRole('heading', { name: 'Rows waiting for approval' })).toBeVisible()
    const table = screen.getByRole('table', { name: 'Rows in the file' })
    expect(within(table).getByText('Lift shaft walls, Block C')).toBeVisible()
    expect(within(table).queryAllByRole('textbox')).toHaveLength(0)
    expect(within(table).queryAllByRole('button')).toHaveLength(0)
  })

  it('says so once the import isn’t waiting any more', async () => {
    rows.rows.mockRejectedValue(
      new ORPCError('CONFLICT', { message: 'Not staged', data: { reason: 'job_not_staged' } }),
    )
    renderReview(false)
    expect(
      await screen.findByText(/^This import isn't waiting for approval any more/),
    ).toBeVisible()
  })
})
