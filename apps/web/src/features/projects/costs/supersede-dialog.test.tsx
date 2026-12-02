import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BaselineHistory } from './baseline-history'
import { budgetView, costId } from './boq.fixture'
import { SupersedeDialog } from './supersede-dialog'

const api = vi.hoisted(() => ({ supersede: vi.fn(), get: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { budget: api } },
}))

beforeEach(() => vi.resetAllMocks())

const PROJECT = costId(1)

function renderDialog() {
  const onClose = vi.fn()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <SupersedeDialog projectId={PROJECT} view={budgetView()} open onClose={onClose} />
    </QueryClientProvider>,
  )
  return { onClose, dialog: screen.getByRole('alertdialog') }
}

describe('Supersede original budget', () => {
  it('asks why in at least 10 characters before anything is sent', async () => {
    const { dialog } = renderDialog()

    expect(dialog).toHaveAccessibleName('Make ₦3,100,000,000 the original budget?')
    expect(dialog).toHaveTextContent('The current original budget stays in the history.')
    await userEvent.type(within(dialog).getByLabelText('Why is it changing?'), 'Bank deal')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Supersede original budget' }))

    expect(
      within(dialog).getByText(
        "Say why in at least 10 characters, e.g. the QS's revised BoQ was signed",
      ),
    ).toBeVisible()
    expect(within(dialog).getByLabelText('Why is it changing?')).toHaveFocus()
    expect(api.supersede).not.toHaveBeenCalled()
  })

  it('shows the new figure when the BoQ moved meanwhile, keeps the reason, and sends it next', async () => {
    api.supersede.mockRejectedValueOnce(
      new ORPCError('CONFLICT', { message: 'Stale', data: { reason: 'stale' } }),
    )
    api.get.mockResolvedValue(
      budgetView({ totals: { ...budgetView().totals, budget: '3150000000.00' } }),
    )
    api.supersede.mockResolvedValueOnce(budgetView())
    const { dialog, onClose } = renderDialog()

    const why = within(dialog).getByLabelText('Why is it changing?')
    await userEvent.type(why, 'The QS re-measured the frame')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Supersede original budget' }))

    expect(
      await within(dialog).findByText(
        /The BoQ changed while this was open\. It's now ₦3,150,000,000\./,
      ),
    ).toHaveAttribute('role', 'alert')
    expect(dialog).toHaveAccessibleName('Make ₦3,150,000,000 the original budget?')
    expect(why).toHaveValue('The QS re-measured the frame')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Supersede original budget' }))
    expect(api.supersede).toHaveBeenLastCalledWith(
      expect.objectContaining({
        projectId: PROJECT,
        expectedTotal: '3150000000.00',
        expectedPhases: [{ phaseId: costId(103), budget: '930000000.00' }],
        reason: 'The QS re-measured the frame',
      }),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toasts.success).toHaveBeenCalledWith('Original budget superseded')
  })

  it('shows a phase that moved at the same total, and sends the new split', async () => {
    api.supersede.mockRejectedValueOnce(
      new ORPCError('CONFLICT', { message: 'Stale', data: { reason: 'stale' } }),
    )
    const moved = budgetView().phases.map((p) => ({ ...p, budget: '900000000.00' }))
    api.get.mockResolvedValue(budgetView({ phases: moved }))
    api.supersede.mockResolvedValueOnce(budgetView())
    const { dialog } = renderDialog()

    // Every phase that differs from its original says what it was.
    expect(dialog).toHaveTextContent('Superstructure₦930,000,000was ₦880,000,000')
    await userEvent.type(within(dialog).getByLabelText('Why is it changing?'), 'Frame re-measured')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Supersede original budget' }))

    expect(
      await within(dialog).findByText(/split between phases changed while this was open/),
    ).toHaveAttribute('role', 'alert')
    expect(dialog).toHaveTextContent('Superstructurechanged just now₦900,000,000was ₦880,000,000')
    expect(dialog).toHaveAccessibleName('Make ₦3,100,000,000 the original budget?')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Supersede original budget' }))
    expect(api.supersede).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedPhases: [{ phaseId: costId(103), budget: '900000000.00' }],
      }),
    )
  })

  it('closes saying so when every phase already equals its original', async () => {
    api.supersede.mockRejectedValueOnce(
      new ORPCError('CONFLICT', {
        message:
          "Every phase of Victoria Gardens Phase 2 already matches its original budget. There's nothing to supersede.",
        data: { reason: 'nothing_to_supersede' },
      }),
    )
    const { dialog, onClose } = renderDialog()

    await userEvent.type(within(dialog).getByLabelText('Why is it changing?'), 'Bank signed it')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Supersede original budget' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toasts.info).toHaveBeenCalledWith(
      expect.stringMatching(
        /already matches its original budget\. There's nothing to supersede\.$/,
      ),
    )
  })
})

describe('Original budget history', () => {
  it('lists every version newest first, with who, when and why', () => {
    render(
      <BaselineHistory
        view={budgetView({
          canSupersede: false,
          baselines: [
            {
              version: 2,
              trigger: 'superseded',
              total: '3100000000.00',
              reason: 'QS re-measured the frame',
              by: { name: 'Olumide Bankole' },
              at: '2026-12-03T09:00:00.000Z',
            },
            ...budgetView().baselines,
          ],
        })}
        onSupersede={() => {}}
      />,
    )

    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('v2 · ₦3,100,000,000Current')
    expect(items[0]).toHaveTextContent(
      'Superseded 3 Dec 2026 by Olumide Bankole · “QS re-measured the frame”',
    )
    expect(items[1]).toHaveTextContent('Kept at construction start 1 Oct 2026 by Olumide Bankole')
    expect(screen.queryByRole('button', { name: 'More original budget actions' })).toBeNull()
  })

  it('stays away with one version for people who can’t supersede it', () => {
    const { container } = render(
      <BaselineHistory view={budgetView({ canSupersede: false })} onSupersede={() => {}} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
