import { screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { projectFixture } from '../../detail/project.fixture'
import { boqSummary, costId } from '../boq.fixture'
import { boqListQuery } from '../costs-queries'
import { ImportStep } from './import-step'

const imports = vi.hoisted(() => ({ check: vi.fn(), commit: vi.fn() }))
const approvals = vi.hoisted(() => ({ preview: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { boqImport: imports }, approvals },
}))

beforeEach(() => vi.clearAllMocks())

holdNetwork()
// Typing without per-key timers: slow CI runners otherwise spend seconds per field.
let user: UserEvent
beforeEach(() => {
  user = userEvent.setup({ delay: null })
})

const JOB = costId(800)
const counts = {
  ready: 3,
  needsFix: 0,
  skipped: 0,
  headings: 0,
  subtotals: 0,
  newMaterials: 0,
  total: '120000000.00',
  fileTotal: '120000000.00',
  perPhase: [{ phase: 'superstructure', items: 3, total: '120000000.00' }],
}
const kept = projectFixture({
  costs: {
    budget: '3100000000.00',
    originalTotal: '3050000000.00',
    baselinedAt: '2026-10-01T09:00:00.000Z',
    weightedBy: 'budget',
    unweightedPhases: [],
    committed: '0.00',
    actual: '0.00',
  },
})

function renderStep() {
  const onImported = vi.fn()
  renderWithMe(
    <ImportStep
      project={kept}
      jobId={JOB}
      onCommitting={() => {}}
      onImported={onImported}
      onBack={() => {}}
    />,
    testMe('project_manager'),
    undefined,
    (qc) =>
      qc.setQueryData(boqListQuery({ projectId: kept.id, page: 1 }).queryKey, {
        items: [],
        page: 1,
        pageSize: 50,
        total: 612,
        summary: boqSummary(),
      }),
  )
  return { onImported }
}

describe('Import step on a project whose original budget is kept', () => {
  it('says the import needs approval, and sends it with Why?', async () => {
    imports.check.mockResolvedValue(counts)
    approvals.preview.mockResolvedValue({
      needed: true,
      chain: 'Needs approval by Owner or Admin.',
      policy: '',
      blocked: null,
      proceedsWithoutApprover: false,
      pendingRequestId: null,
    })
    imports.commit.mockResolvedValue({
      job: { itemCount: 3 },
      summary: boqSummary(),
      waiting: {
        requestId: costId(900),
        waitingOn: 'Olumide Bankole',
        notice: 'Sent to Olumide Bankole for approval',
      },
    })
    const { onImported } = renderStep()

    expect(
      await screen.findByText(
        "This project's original budget is kept, so this import needs approval first.",
        { exact: false },
      ),
    ).toBeVisible()
    // Nothing is imported yet: the step says what's sent, and promises no Undo window.
    expect(screen.getByRole('heading', { name: 'Send 3 items for approval' })).toBeVisible()
    expect(
      screen.getByText(/^They're added to the BoQ once the request is approved\./),
    ).toBeVisible()
    expect(screen.queryByText(/undo this whole import/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Send for approval' }))
    const send = await screen.findByRole('dialog', { name: 'Send for approval' })
    expect(within(send).getByText(`Import 3 items into ${kept.name}`)).toBeVisible()
    expect(imports.commit).not.toHaveBeenCalled()

    await user.type(within(send).getByLabelText('Why?'), 'Bill 4 was missing')
    await user.click(within(send).getByRole('button', { name: 'Send for approval' }))

    expect(imports.commit).toHaveBeenCalledWith({ jobId: JOB, reason: 'Bill 4 was missing' })
    expect(toasts.success).toHaveBeenCalledWith('Sent to Olumide Bankole for approval')
    await waitFor(() => expect(onImported).toHaveBeenCalled())
  })

  it('imports at once when no rule applies', async () => {
    imports.check.mockResolvedValue(counts)
    approvals.preview.mockResolvedValue({ needed: false })
    imports.commit.mockResolvedValue({
      job: { itemCount: 3 },
      summary: boqSummary(),
      waiting: null,
    })
    renderStep()

    const button = await screen.findByRole('button', { name: 'Import 3 items' })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)

    expect(imports.commit).toHaveBeenCalledWith({ jobId: JOB })
    expect(toasts.success).toHaveBeenCalledWith('BoQ imported · 3 items', expect.anything())
  })
})
