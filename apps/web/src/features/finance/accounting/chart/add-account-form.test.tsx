import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { AccountSheet } from './account-sheet'
import { account, MARKETING } from './chart.fixture'
import { chartCodesQuery } from './chart-queries'

const api = vi.hoisted(() => ({ create: vi.fn(), rename: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, accounting: { chart: api } } }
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
beforeEach(() => {
  api.create.mockReset()
  api.rename.mockReset()
  toast.success.mockReset()
})

function open(target: Parameters<typeof AccountSheet>[0]['target'] = 'add', onClose = vi.fn()) {
  renderWithMe(
    <AccountSheet target={target} onClose={onClose} />,
    testMe('finance'),
    undefined,
    (q) =>
      q.setQueryData(chartCodesQuery().queryKey, [{ code: MARKETING.code, name: MARKETING.name }]),
  )
  return { onClose }
}

describe('Add account', () => {
  it('takes the class and type from the code and offers the next free code', async () => {
    open()
    const code = await screen.findByLabelText('Code')
    await userEvent.type(code, '4')
    expect(screen.getByLabelText('Class')).toHaveValue('income')
    expect(screen.getByLabelText('Type')).toHaveValue('other_income')
    await userEvent.clear(code)
    await userEvent.type(code, '61')
    await userEvent.click(screen.getByRole('button', { name: 'Use 6110' }))
    expect(code).toHaveValue('6110')
    expect(screen.getByLabelText('Name')).toHaveFocus()
  })

  it('says what each field needs on submit and focuses the first', async () => {
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Add account' }))
    expect(await screen.findByText('Enter a 4-digit code, like 6150')).toBeVisible()
    expect(screen.getByText('Enter the account name')).toBeVisible()
    expect(screen.getByLabelText('Code')).toHaveFocus()
    expect(api.create).not.toHaveBeenCalled()
  })

  it('refuses a code the chart already has under Code, keeping what was typed', async () => {
    open()
    await userEvent.type(await screen.findByLabelText('Code'), '6100')
    await userEvent.type(screen.getByLabelText('Name'), 'Adverts{Enter}')
    expect(await screen.findByText('Code 6100 is already used by Marketing.')).toBeVisible()
    expect(screen.getByLabelText('Code')).toHaveFocus()
    expect(screen.getByLabelText('Name')).toHaveValue('Adverts')
  })

  it('puts the server’s range refusal under Code', async () => {
    api.create.mockRejectedValueOnce(
      new ORPCError('CONFLICT', {
        message: 'Codes starting 6 are costs. Pick Costs or another code.',
        data: { reason: 'code_range' },
      }),
    )
    open()
    await userEvent.type(await screen.findByLabelText('Code'), '6150')
    await userEvent.selectOptions(screen.getByLabelText('Class'), 'income')
    await userEvent.type(screen.getByLabelText('Name'), 'Site insurance{Enter}')
    expect(
      await screen.findByText('Codes starting 6 are costs. Pick Costs or another code.'),
    ).toBeVisible()
    expect(screen.getByLabelText('Code')).toHaveFocus()
  })

  it('adds the account, says so and closes', async () => {
    api.create.mockResolvedValueOnce(account(9, { code: '6150', name: 'Site insurance' }))
    const { onClose } = open()
    await userEvent.type(await screen.findByLabelText('Code'), '6150')
    await userEvent.type(screen.getByLabelText('Name'), 'Site insurance{Enter}')
    expect(api.create).toHaveBeenCalledWith({
      code: '6150',
      name: 'Site insurance',
      class: 'expense',
      subtype: 'operating_expense',
    })
    expect(toast.success).toHaveBeenCalledWith('6150 Site insurance added')
    expect(onClose).toHaveBeenCalled()
  })
})

describe('Rename', () => {
  it('saves only a changed name, with the version it was read at', async () => {
    api.rename.mockResolvedValueOnce({ ...MARKETING, name: 'Marketing and adverts', version: 2 })
    open(MARKETING)
    const save = await screen.findByRole('button', { name: 'Save name' })
    expect(save).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Name'), ' and adverts{Enter}')
    expect(api.rename).toHaveBeenCalledWith({
      id: MARKETING.id,
      name: 'Marketing and adverts',
      version: 1,
    })
    expect(toast.success).toHaveBeenCalledWith(
      '6100 Marketing and adverts saved',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
    )
  })
})
