import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LetterTerms } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { LetterTermsSheet } from './letter-terms-sheet'

const api = vi.hoisted(() => ({ save: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, sales: { letterTerms: api } } }
})
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => api.save.mockReset())

const project = { id: '01900000-0000-7000-8000-000000000001', name: 'Lekki Pearl' }
const terms: LetterTerms = {
  projectId: project.id,
  body: '1. This offer is open until the date above.',
  isPlaceholder: false,
  version: 2,
  updatedByName: 'Olumide Bankole',
  refund: {
    onCancel: { percent: '10.00', clause: '9.1' },
    onDefault: { percent: '0.00', clause: null },
  },
  can: { edit: true },
}

function open(t: LetterTerms, payments = true) {
  const features = payments ? [{ key: 'finance' as const, earlyAccess: false }] : []
  renderWithMe(
    <LetterTermsSheet open project={project} onClose={vi.fn()} />,
    testMe('owner', { features }),
    undefined,
    (qc) =>
      qc.setQueryData(orpc.sales.letterTerms.get.queryKey({ input: { projectId: project.id } }), t),
  )
}

describe('Letter terms: refund terms', () => {
  it('shows each kind’s share and clause as typed, and saves them with the terms', async () => {
    const user = userEvent.setup()
    api.save.mockResolvedValue({ ...terms, version: 3 })
    open(terms)
    expect(screen.getByLabelText('On cancellation, keep')).toHaveValue('10')
    expect(screen.getAllByLabelText('Clause (optional)')[0]).toHaveValue('9.1')
    expect(screen.getByLabelText('On default, keep')).toHaveValue('0')
    expect(
      screen.getByText(
        'What the buyer’s contract lets you keep when a sale ends. Your lawyers set these.',
      ),
    ).toBeVisible()
    await user.clear(screen.getByLabelText('On default, keep'))
    await user.type(screen.getByLabelText('On default, keep'), '15')
    await user.type(screen.getAllByLabelText('Clause (optional)')[1] as HTMLElement, '9.2')
    await user.click(screen.getByRole('button', { name: 'Save terms' }))
    expect(api.save).toHaveBeenCalledWith({
      projectId: project.id,
      expectedVersion: 2,
      body: terms.body,
      refund: {
        onCancel: { percent: '10.00', clause: '9.1' },
        onDefault: { percent: '15.00', clause: '9.2' },
      },
    })
  })

  it('refuses a share above 100% on its own field, and sends nothing', async () => {
    const user = userEvent.setup()
    open(terms)
    await user.clear(screen.getByLabelText('On cancellation, keep'))
    await user.type(screen.getByLabelText('On cancellation, keep'), '100.01')
    await user.click(screen.getByRole('button', { name: 'Save terms' }))
    expect(screen.getByText('Enter a percent from 0 to 100')).toBeVisible()
    expect(screen.getByLabelText('On cancellation, keep')).toHaveFocus()
    expect(api.save).not.toHaveBeenCalled()
  })

  it('says what is wrong when a share is left blank, and sends nothing', async () => {
    const user = userEvent.setup()
    open(terms)
    await user.clear(screen.getByLabelText('On default, keep'))
    await user.click(screen.getByRole('button', { name: 'Save terms' }))
    expect(await screen.findByText(/Enter a percent/)).toBeVisible()
    expect(api.save).not.toHaveBeenCalled()
  })

  it('leaves refund terms out without payments (the server keeps them)', async () => {
    const user = userEvent.setup()
    api.save.mockResolvedValue(terms)
    open(terms, false)
    expect(screen.queryByText('Refund terms')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save terms' }))
    expect(api.save.mock.calls[0]?.[0]).not.toHaveProperty('refund')
  })

  it('reads the refund terms to those who can’t edit them', () => {
    open({ ...terms, can: { edit: false } })
    expect(screen.getByText('On cancellation: Keep 10% · clause 9.1')).toBeVisible()
    expect(screen.getByText('On default: Refund everything received')).toBeVisible()
    expect(screen.queryByLabelText('On cancellation, keep')).toBeNull()
  })
})
