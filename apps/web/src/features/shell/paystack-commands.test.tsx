import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Command, CommandList } from '@vento/ui/ui/command'
import { describe, expect, it, vi } from 'vitest'
import { PaystackCommands } from './paystack-commands'

const router = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ useRouter: () => router }))

type Nav = { to: string; search: (prev: Record<string, unknown>) => Record<string, unknown> }

describe('Paystack in ⌘K', () => {
  it('Connect Paystack opens Integrations with the connect sheet, in the company picked', async () => {
    const close = vi.fn()
    render(
      <Command>
        <CommandList>
          <PaystackCommands close={close} />
        </CommandList>
      </Command>,
    )
    await userEvent.click(screen.getByRole('option', { name: 'Connect Paystack' }))
    expect(close).toHaveBeenCalled()
    const nav = router.navigate.mock.calls.at(-1)?.[0] as Nav
    expect(nav.to).toBe('/settings/integrations')
    expect(nav.search({ entity: 'v', panel: 'accounts' })).toEqual({
      entity: 'v',
      sheet: 'connect',
    })
  })
})
