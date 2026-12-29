import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReceiptDraft } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ACCOUNT, poundDraft, SUB, TODAY } from './fx.fixture'
import { FxFields } from './fx-fields'
import { startValues } from './record-values'
import { useOfferedFx } from './use-offered-fx'

holdNetwork()

/** Received on and the FX block, as Record receipt wires them. */
function Harness({ d }: { d: ReceiptDraft }) {
  const [values, setValues] = useState(() => startValues(d, TODAY, ACCOUNT))
  const offered = useOfferedFx(d, TODAY, values, setValues)
  return (
    <>
      <label>
        Received on
        <input
          type="date"
          value={values.receivedOn}
          onChange={(e) => setValues((v) => ({ ...v, receivedOn: e.target.value }))}
        />
      </label>
      {values.fx && (
        <FxFields
          d={d}
          today={TODAY}
          fx={values.fx}
          problems={{}}
          onChange={(fx) => setValues((v) => ({ ...v, fx }))}
          offered={offered}
        />
      )}
    </>
  )
}

const SUNDAY_CBN = {
  id: '0190c0de-0000-7000-8000-0000000000f2',
  rate: '1960.500000',
  source: 'cbn_official' as const,
  date: '2026-12-18',
  label: 'CBN · Fri 18 Dec 2026',
}

function show(d = poundDraft()) {
  renderWithMe(<Harness d={d} />, testMe('finance'), undefined, (qc) => {
    const key = orpc.finance.receipts.rate.queryOptions({
      input: { subscriptionId: SUB, on: '2026-12-20' },
    })
    qc.setQueryData(key.queryKey, { cbn: SUNDAY_CBN })
  })
}

const setDay = async (day: string) => {
  const box = screen.getByLabelText('Received on')
  await userEvent.clear(box)
  await userEvent.type(box, day)
}

describe('Record receipt’s rate', () => {
  it('offers the CBN rate for the day in one line, with the weekday when it was borrowed', () => {
    show()
    expect(screen.getByText('₦1,975/£')).toBeVisible()
    expect(screen.getByText('CBN · Thu 24 Dec 2026')).toBeVisible()
    expect(screen.queryByText(/Last rate used/)).toBeNull()
    expect(screen.queryByText('Edited')).toBeNull()
  })

  it('follows Received on, and says the rate was updated', async () => {
    show()
    await setDay('2026-12-20')
    expect(await screen.findByText('CBN · Fri 18 Dec 2026')).toBeVisible()
    expect(screen.getByText('₦1,960.5/£')).toBeVisible()
    expect(screen.getByText('Rate updated to CBN · Fri 18 Dec 2026')).toBeInTheDocument()
  })

  it('says Edited and how far from CBN only after the rate is changed, and keeps it on a new day', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Edit the exchange rate' }))
    expect(screen.queryByText('Edited')).toBeNull()
    const rate = screen.getByLabelText(/^FX rate/)
    await userEvent.clear(rate)
    await userEvent.type(rate, '2016.50')
    expect(screen.getByText('Edited')).toBeVisible()
    expect(screen.getByText('differs from CBN by 2.1%')).toBeVisible()
    await setDay('2026-12-20')
    await waitFor(() => expect(screen.getByText('differs from CBN by 2.9%')).toBeVisible())
    expect(rate).toHaveValue('2016.50')
    await userEvent.click(screen.getByRole('button', { name: 'Use CBN rate' }))
    expect(rate).toHaveValue('1960.5')
    expect(screen.queryByText('Edited')).toBeNull()
  })

  it('falls back to the last rate used when there is no CBN rate', () => {
    show(poundDraft({ cbnRate: null }))
    expect(screen.getByText('₦1,960/£')).toBeVisible()
    expect(screen.getByText('Last rate used, 7 Dec')).toBeVisible()
  })
})
