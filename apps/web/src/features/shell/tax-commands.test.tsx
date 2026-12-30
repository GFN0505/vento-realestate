import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Command, CommandList } from '@vento/ui/ui/command'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TaxCommands } from './tax-commands'

const router = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ useRouter: () => router }))

beforeEach(() => vi.clearAllMocks())

function show(canCreate: boolean) {
  const close = vi.fn()
  render(
    <Command>
      <CommandList>
        <TaxCommands close={close} canCreate={canCreate} />
      </CommandList>
    </Command>,
  )
  return close
}

type Nav = { to: string; search: (prev: Record<string, unknown>) => Record<string, unknown> }
const navigated = () => router.navigate.mock.calls.at(-1)?.[0] as Nav

describe('Taxes in ⌘K', () => {
  it('Record WHT remittance opens Taxes with the sheet, in the company picked', async () => {
    const close = show(true)
    await userEvent.click(screen.getByRole('option', { name: 'Record WHT remittance' }))
    expect(close).toHaveBeenCalled()
    expect(navigated().to).toBe('/finance/taxes')
    expect(navigated().search({ entity: 'v', month: '2026-10' })).toEqual({
      entity: 'v',
      sheet: 'remit',
    })
  })

  it('Go to Taxes opens the page', async () => {
    show(false)
    expect(screen.queryByRole('option', { name: 'Record WHT remittance' })).toBeNull()
    await userEvent.click(screen.getByRole('option', { name: 'Go to Taxes' }))
    expect(navigated().search({ entity: 'v' })).toEqual({ entity: 'v', sheet: undefined })
  })
})
