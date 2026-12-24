import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { StatementMenu } from './statement-menu'

const api = vi.hoisted(() => ({ pdf: vi.fn(), email: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, finance: { statements: api } } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.email.mockReset()
  toast.success.mockReset()
})

const sale: {
  subscriptionId: string
  number: string
  buyerName: string
  emailMasked: string | null
} = {
  subscriptionId: '01900000-0000-7000-8000-000000000001',
  number: 'SUB-0098',
  buyerName: 'Tunde Bakare',
  emailMasked: 't•••@example.com',
}

function show(over: Partial<typeof sale> = {}, canEmail = true) {
  renderWithMe(<StatementMenu sale={{ ...sale, ...over }} canEmail={canEmail} />, testMe('sales'))
}

describe('Statement menu', () => {
  it('offers Download PDF and Email to buyer, and emails after a confirm naming the address', async () => {
    const user = userEvent.setup()
    api.email.mockResolvedValue({ emailed: 'sent' })
    show()
    await user.click(screen.getByRole('button', { name: 'Statement' }))
    expect(screen.getByRole('menuitem', { name: 'Download PDF' })).toBeVisible()
    await user.click(screen.getByRole('menuitem', { name: 'Email to buyer' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Email statement to t•••@example.com?' })
    expect(dialog).toHaveTextContent(
      'Tunde Bakare gets today’s statement of account for SUB-0098. Up to 3 statement emails a day.',
    )
    await user.click(screen.getByRole('button', { name: 'Email statement' }))
    expect(api.email).toHaveBeenCalledWith({ subscriptionId: sale.subscriptionId })
    expect(toast.success).toHaveBeenCalledWith(
      'Statement emailed to Tunde Bakare',
      expect.anything(),
    )
  })

  it('turns Email to buyer off with no email on file, and leaves it out without the right', async () => {
    const user = userEvent.setup()
    show({ emailMasked: null })
    await user.click(screen.getByRole('button', { name: 'Statement' }))
    expect(
      screen.getByRole('menuitem', { name: 'Email to buyer · No email on file' }),
    ).toHaveAttribute('aria-disabled', 'true')
  })

  it('has no Email to buyer for someone who can’t send letters', async () => {
    const user = userEvent.setup()
    show({}, false)
    await user.click(screen.getByRole('button', { name: 'Statement' }))
    expect(screen.queryByRole('menuitem', { name: /Email to buyer/ })).toBeNull()
  })
})
