import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PAYSTACK_PAUSED_WORDS } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { consoleClient } from '../api'
import { StopSheet, SwitchSheet } from './paystack-sheets'

vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  consoleClient: {
    console: {
      paystack: {
        setSwitch: { preview: vi.fn(), apply: vi.fn() },
        stopCompany: { preview: vi.fn(), apply: vi.fn() },
        startCompany: { preview: vi.fn(), apply: vi.fn() },
      },
    },
  },
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

const preview = vi.mocked(consoleClient.console.paystack.setSwitch.preview)
const stopPreview = vi.mocked(consoleClient.console.paystack.stopCompany.preview)
afterEach(() => vi.clearAllMocks())

describe('Turn off Paystack for everyone', () => {
  it('starts with the suggested words, previews with them, then asks for a reason', async () => {
    preview.mockResolvedValue({
      lines: [{ text: 'New card payments stop for every company now.', tone: 'danger' }],
      expected: { switchId: null },
    })
    renderWithMe(<SwitchSheet turnOn={false} onClose={vi.fn()} />, testMe('viewer'))
    expect(screen.getByLabelText('What companies see')).toHaveValue(
      PAYSTACK_PAUSED_WORDS.everyoneDefault,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(preview).toHaveBeenCalledWith({
      scope: 'all',
      isOn: false,
      customerMessage: PAYSTACK_PAUSED_WORDS.everyoneDefault,
    })
    expect(await screen.findByText(/stop for every company now/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Turn off for everyone' })).toBeDisabled()
  })

  it('says the words are needed and sends nothing without them', async () => {
    renderWithMe(<SwitchSheet turnOn={false} onClose={vi.fn()} />, testMe('viewer'))
    await userEvent.clear(screen.getByLabelText('What companies see'))
    await userEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(screen.getByText('Add the words the company will see.')).toBeInTheDocument()
    expect(preview).not.toHaveBeenCalled()
  })
})

describe('Pause Paystack for a company', () => {
  it('asks for the organization first and sends nothing until a company is picked', async () => {
    renderWithMe(<StopSheet onClose={vi.fn()} />, testMe('viewer'))
    await userEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Find and pick the organization.')
    expect(stopPreview).not.toHaveBeenCalled()
  })
})
