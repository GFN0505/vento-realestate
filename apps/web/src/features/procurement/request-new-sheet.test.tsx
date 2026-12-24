import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { useRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { boqItem, boqSummary } from '@/features/projects/costs/boq.fixture'
import { projectFixture } from '@/features/projects/detail/project.fixture'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { pid, requestFixture } from './procurement.fixture'
import { RequestNewForm } from './request-new-sheet'

const t = vi.hoisted(() => ({ create: vi.fn(), online: true, toast: vi.fn() }))

vi.mock('sonner', () => ({ toast: { success: t.toast, error: vi.fn() } }))
vi.mock('@vento/ui/lib/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vento/ui/lib/connection')>()),
  useOnline: () => t.online,
  connection: {
    isOnline: () => t.online,
    reportNetworkFailure: () => {},
    subscribe: () => () => {},
  },
}))
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { projects: { requests: { create: t.create } } } }
})

holdNetwork()

const PROJECT = projectFixture()
const cement = boqItem({ id: pid(500), description: 'Cement 42.5R', unit: 'bag', rate: '8600.00' })

function Harness({ onOpen }: { onOpen: (id: string) => void }) {
  const guard: Guard = useRef(null)
  return <RequestNewForm project={PROJECT} guard={guard} onOpen={onOpen} onClose={vi.fn()} />
}

function renderForm(onOpen = vi.fn()) {
  return renderWithMe(<Harness onOpen={onOpen} />, testMe('project_manager'), undefined, (qc) => {
    const options = orpc.projects.boq.list.queryOptions({
      input: { projectId: PROJECT.id, search: undefined, page: 1, pageSize: 8 },
    })
    qc.setQueryData(options.queryKey, {
      items: [cement],
      page: 1,
      pageSize: 8,
      total: 1,
      summary: boqSummary(),
    } as never)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  t.online = true
})

describe('Request materials', () => {
  it('picks a BoQ item, estimates at its rate and sends the request', async () => {
    t.create.mockResolvedValue({ ...requestFixture(), goesTo: [{ name: 'Kunle Ojo' }] })
    const onOpen = vi.fn()
    renderForm(onOpen)

    await userEvent.click(await screen.findByRole('button', { name: /Cement 42.5R/ }))
    await userEvent.type(screen.getByLabelText('Quantity'), '2,000')
    expect(screen.getByText('Estimate at BoQ rates: ₦17,200,000')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }))

    await waitFor(() => expect(t.create).toHaveBeenCalled())
    expect(t.create.mock.calls[0]?.[0]).toMatchObject({
      projectId: PROJECT.id,
      lines: [{ boqItemId: pid(500), quantity: '2000.000' }],
    })
    expect(t.toast).toHaveBeenCalledWith('MR-0012 sent to Kunle Ojo', {
      description: 'Goes to Kunle Ojo to order.',
    })
    expect(onOpen).toHaveBeenCalledWith(pid(800))
  })

  it('asks for an item first, and says what a typed item still needs', async () => {
    renderForm()
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }))
    expect(await screen.findByText('Add at least one item')).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: 'Add item not in the BoQ' }))
    await userEvent.type(screen.getByLabelText('Item'), 'Binding wire')
    await userEvent.type(screen.getByLabelText('Quantity'), '20')
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }))
    expect(await screen.findByText('Enter a unit, e.g. bag or tonne')).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText('Unit')).toHaveFocus())
    expect(t.create).not.toHaveBeenCalled()
  })

  it('is off offline, saying requests need a connection', async () => {
    t.online = false
    renderForm()
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled()
    expect(
      screen.getByText(
        "You're offline. Requests need a connection; deliveries can be saved offline.",
      ),
    ).toBeVisible()
  })
})
