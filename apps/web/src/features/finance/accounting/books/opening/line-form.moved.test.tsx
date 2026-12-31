import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { account } from '../../chart/chart.fixture'
import { lineAccount, lineAccountsQuery } from '../../lines/line-accounts'
import { LineForm } from './line-form'
import { VICTORIA } from './opening.fixture'
import type { OpeningActions } from './use-opening-actions'

vi.mock('@tanstack/react-router', () => ({ useBlocker: () => ({ status: 'idle' }) }))

holdNetwork()

const STERLING = lineAccount(
  account(12, { code: '1150-01', name: 'Zenith Bank ··4410', class: 'asset', currency: 'GBP' }),
)
const me = testMe('finance', { features: [{ key: 'finance.ledger', earlyAccess: true }] })

describe('the opening line sheet after its fields moved to be shared', () => {
  it('keeps its own words, ids and rate bound at the books’ start', async () => {
    const user = userEvent.setup()
    const setLine = vi.fn().mockResolvedValue(undefined)
    renderWithMe(
      <LineForm
        entityId={VICTORIA}
        startOn="2026-11-30"
        line={null}
        actions={{ setLine } as unknown as OpeningActions}
        guard={{ current: null }}
        onClose={vi.fn()}
      />,
      me,
      undefined,
      (qc) => qc.setQueryData(lineAccountsQuery(VICTORIA, false, true).queryKey, [STERLING]),
    )
    expect(screen.getByText("Accounts Vento Real Estate posts itself aren't listed.")).toBeVisible()
    await user.click(screen.getByRole('combobox', { name: 'Account' }))
    await user.click(await screen.findByRole('option', { name: /^1150-01/ }))
    const rate = screen.getByRole('group', { name: 'Exchange rate at the start' })
    expect(within(rate).getByLabelText('Rate date')).toHaveAttribute('max', '2026-11-30')
    expect(screen.getByLabelText('Amount in GBP')).toHaveAttribute('id', 'opening-line-amount')
    await user.type(screen.getByLabelText('Amount in GBP'), '100')
    await user.type(within(rate).getByLabelText('1 GBP ='), '1960')
    await user.selectOptions(within(rate).getByLabelText('Source'), 'cbn_official')
    await user.click(screen.getByRole('button', { name: 'Add line' }))
    expect(setLine).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: '100.00',
        fx: expect.objectContaining({ date: '2026-11-30', source: 'cbn_official' }),
      }),
    )
  })
})
