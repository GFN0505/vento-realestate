import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type RateRef, type ReceiptDraft, rateDifferencePercent } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { useState } from 'react'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { ACCOUNT, CBN_THU, poundDraft, TODAY } from './fx.fixture'
import { FxFields } from './fx-fields'
import { parseRecord, startValues } from './record-values'
import { useOfferedFx } from './use-offered-fx'

/*
 * The rate lookup itself (`finance.receipts.rate`), answered at the network. The oRPC link binds
 * `fetch` when it is built, so the stand-in goes in before the client is imported.
 */
const network = vi.hoisted(() => {
  const real = globalThis.fetch
  const n = { real, handle: (_r: Request): Promise<Response> => new Promise(() => {}) }
  globalThis.fetch = (input, init) => n.handle(new Request(input, init))
  return n
})
afterAll(() => {
  globalThis.fetch = network.real
})

const answers = new Map<string, RateRef | null | 'fail'>()
const asked: string[] = []

beforeEach(() => {
  answers.clear()
  asked.length = 0
  network.handle = async (request) => {
    if (!request.url.includes('receipts/rate')) return new Promise<Response>(() => {})
    const url = new URL(request.url)
    const body = request.method === 'GET' ? url.searchParams.get('data') : await request.text()
    const day = /"on":"(\d{4}-\d{2}-\d{2})"/.exec(body ?? '')?.[1] ?? ''
    asked.push(day)
    const answer = answers.get(day) ?? null
    const json =
      answer === 'fail'
        ? { code: 'INTERNAL_SERVER_ERROR', status: 500, message: 'Server error' }
        : { cbn: answer }
    return new Response(JSON.stringify({ json }), {
      status: answer === 'fail' ? 500 : 200,
      headers: { 'content-type': 'application/json' },
    })
  }
})

function Sheet({ d }: { d: ReceiptDraft }) {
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

/** The sheet can be closed and opened again over the same query cache, as in the app. */
function Openable({ d }: { d: ReceiptDraft }) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)}>
        Toggle sheet
      </button>
      {open && <Sheet d={d} />}
    </>
  )
}

const show = (d = poundDraft()) => renderWithMe(<Openable d={d} />, testMe('finance'))
const setDay = async (day: string) => {
  const box = screen.getByLabelText('Received on')
  await userEvent.clear(box)
  await userEvent.type(box, day)
}
const DEC_13: RateRef = {
  ...CBN_THU,
  rate: '1950.000000',
  date: '2026-12-11',
  label: 'CBN · Fri 11 Dec 2026',
}

describe('Record receipt’s rate when Received on moves', () => {
  it('shows a Sunday with the Friday rate it borrows, weekday and all', async () => {
    answers.set('2026-12-13', DEC_13)
    show()
    await setDay('2026-12-13')
    expect(await screen.findByText('CBN · Fri 11 Dec 2026')).toBeVisible()
    expect(screen.getByText('₦1,950/£')).toBeVisible()
  })

  it('falls back to the last rate used for a day with no CBN rate, and says so', async () => {
    show()
    await setDay('2026-12-10')
    expect(await screen.findByText('Last rate used, 7 Dec')).toBeVisible()
    expect(screen.getByText('₦1,960/£')).toBeVisible()
    expect(
      screen.getByText('No CBN rate for that day. The last rate used is filled in.'),
    ).toBeInTheDocument()
  })

  it('doesn’t keep offering a later day’s CBN rate when the lookup fails', async () => {
    answers.set('2026-12-10', 'fail')
    show()
    await setDay('2026-12-10')
    await waitFor(() => expect(asked).toContain('2026-12-10'))
    await new Promise((r) => setTimeout(r, 1500))
    // Thu 24 Dec is after the day the money came in.
    expect(screen.queryByText('CBN · Thu 24 Dec 2026')).toBeNull()
  }, 10_000)

  it('asks again when the sheet is reopened, so a withdrawn rate isn’t offered', async () => {
    answers.set('2026-12-13', DEC_13)
    show()
    await setDay('2026-12-13')
    await screen.findByText('CBN · Fri 11 Dec 2026')
    await userEvent.click(screen.getByRole('button', { name: 'Toggle sheet' }))
    // Meanwhile the rate is withdrawn.
    answers.set('2026-12-13', null)
    await userEvent.click(screen.getByRole('button', { name: 'Toggle sheet' }))
    await setDay('2026-12-13')
    expect(await screen.findByText('Last rate used, 7 Dec')).toBeVisible()
    expect(screen.queryByText('CBN · Fri 11 Dec 2026')).toBeNull()
  })

  it('never replaces a typed rate, even when the new day has no CBN rate', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Edit the exchange rate' }))
    const rate = screen.getByLabelText(/^FX rate/)
    await userEvent.clear(rate)
    await userEvent.type(rate, '2001.000001')
    await setDay('2026-12-10')
    await waitFor(() => expect(asked).toContain('2026-12-10'))
    await waitFor(() => expect(screen.queryByText(/^differs from CBN/)).toBeNull())
    expect(rate).toHaveValue('2001.000001')
    expect(screen.queryByRole('button', { name: 'Use CBN rate' })).toBeNull()
  })
})

describe('The difference from CBN, and what is sent', () => {
  it.each([
    ['1975.01', '0.0'],
    ['1975.99', '0.1'],
    ['1976', '0.1'],
    ['19750', '900.0'],
    ['0.000001', '100.0'],
  ])('%s against 1,975 reads %s%%', (typed, percent) => {
    expect(rateDifferencePercent(typed, '1975.000000')).toBe(percent)
  })

  it.each(['1397.253400', '999999999999.999999', '1975.1'])(
    'sends the typed rate %s as a decimal string, never a number, and never refuses it',
    (typed) => {
      const d = poundDraft()
      const start = startValues(d, TODAY, ACCOUNT)
      const parsed = parseRecord(
        d,
        {
          ...start,
          amount: '100.00',
          fx: { ...(start.fx as NonNullable<typeof start.fx>), rate: typed },
        },
        { requestKey: '0190c0de-0000-7000-8000-0000000000aa', duplicateOf: null, today: TODAY },
      )
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
      const sent = parsed.input.fx?.rate
      expect(typeof sent).toBe('string')
      expect(sent).toBe(typed.includes('.') ? typed.padEnd(typed.indexOf('.') + 7, '0') : typed)
    },
  )
})
