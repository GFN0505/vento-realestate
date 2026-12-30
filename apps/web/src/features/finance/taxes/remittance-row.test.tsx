import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CreditNoteRow, RemittanceRow as Remittance } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RemittanceRow } from './remittance-row'
import {
  creditNoteFixture,
  monthFixture,
  NOTE_1,
  NOTE_2,
  notes,
  REMITTANCE,
  REQUEST,
  remittanceFixture,
  remittedPeriod,
} from './taxes.fixture'
import { resetEmailWatch, useEmailCreditNotes, useEmailDone } from './use-credit-notes'

const api = vi.hoisted(() => ({
  email: vi.fn(),
  download: vi.fn(),
  notes: vi.fn(),
  cancel: vi.fn(),
}))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return {
    ...real,
    client: {
      ...real.client,
      finance: { taxes: { emailCreditNotes: api.email, creditNoteDownload: api.download } },
      approvals: { ...real.client.approvals, cancel: api.cancel },
    },
  }
})
vi.mock('./taxes-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./taxes-queries')>()),
  creditNotesQuery: (id: string, page: number) => ({
    queryKey: ['t-notes', id, page],
    queryFn: () => api.notes(id, page),
    retry: false,
  }),
}))
const link = vi.hoisted(() => ({ follow: vi.fn() }))
vi.mock('@/lib/pdf-share', () => ({ followLink: link.follow }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    to,
    children,
    'aria-label': label,
  }: {
    to: string
    children: ReactNode
    'aria-label'?: string
  }) => (
    <a href={to} aria-label={label}>
      {children}
    </a>
  ),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  resetEmailWatch()
})

const page = (items: CreditNoteRow[]) => ({ items, page: 1, pageSize: 20, total: items.length })

/** In a card with its heading, as the page has it; `swap` brings the next read. */
const card = { swap: (_: Remittance) => {} }
function InCard({ first }: { first: Remittance }) {
  const [r, setR] = useState(first)
  card.swap = (next) => act(() => setR(next))
  return (
    <section>
      <h3 tabIndex={-1}>WHT to NRS</h3>
      <ul>
        <RemittanceRow
          remittance={r}
          entityId="e"
          canEmail
          canReverse
          canSeeBooks
          notesOpen={false}
          onToggleNotes={vi.fn()}
          onReverse={vi.fn()}
        />
      </ul>
    </section>
  )
}

function renderInCard(r: Remittance) {
  renderWithMe(<InCard first={r} />, testMe('finance'), undefined, (qc: QueryClient) =>
    qc.setQueryData(orpc.approvals.get.queryOptions({ input: { id: REQUEST } }).queryKey, {
      isOwn: true,
      canDecide: false,
      canCancel: true,
      waitingFor: 'Finance or Owner',
    } as never),
  )
}

function renderRow(r: Remittance, opts: { notesOpen?: boolean; canEmail?: boolean } = {}) {
  const onToggleNotes = vi.fn()
  const onReverse = vi.fn()
  renderWithMe(
    <ul>
      <RemittanceRow
        remittance={r}
        entityId="e"
        canEmail={opts.canEmail ?? true}
        canReverse
        canSeeBooks
        notesOpen={opts.notesOpen ?? false}
        onToggleNotes={onToggleNotes}
        onReverse={onReverse}
      />
    </ul>,
    testMe('finance'),
    undefined,
    (qc: QueryClient) =>
      qc.setQueryData(orpc.approvals.get.queryOptions({ input: { id: REQUEST } }).queryKey, {
        isOwn: true,
        canDecide: false,
        canCancel: true,
        waitingFor: 'Finance or Owner',
      } as never),
  )
  return { onToggleNotes, onReverse }
}

describe('a remittance', () => {
  it('reads as one line with its entry and who recorded it, the notes not emailed yet', () => {
    renderRow(remittanceFixture())
    expect(screen.getByText('₦892,000.00 · paid 15 Jan 2027')).toBeVisible()
    expect(screen.getByText(/^Wema ··6789 · ref NRS-WHT-2027-01-0048817 ·/)).toHaveTextContent(
      'Wema ··6789 · ref NRS-WHT-2027-01-0048817 · JE-0240 · by Aisha Bello',
    )
    expect(screen.getByRole('link', { name: 'JE-0240' })).toBeVisible()
    expect(screen.getByText('WHT-CN-0001 to WHT-CN-0002')).toBeVisible()
    expect(screen.getByText('· Not emailed yet')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Email credit notes' })).toBeEnabled()
  })

  it('emails them once and says what the server queued', async () => {
    api.email.mockResolvedValue({
      queued: 2,
      noEmail: 0,
      alreadySent: 0,
      notice: 'Emailing 2 credit notes',
    })
    renderRow(remittanceFixture())
    await userEvent.click(screen.getByRole('button', { name: 'Email credit notes' }))
    await waitFor(() => expect(api.email).toHaveBeenCalledWith({ remittanceId: REMITTANCE }))
    expect(toast.success).toHaveBeenCalledWith('Emailing 2 credit notes')
  })

  it('warns when nothing could be sent', async () => {
    api.email.mockResolvedValue({
      queued: 0,
      noEmail: 2,
      alreadySent: 0,
      notice: '1 vendor has no email address',
    })
    renderRow(remittanceFixture())
    await userEvent.click(screen.getByRole('button', { name: 'Email credit notes' }))
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('1 vendor has no email address'))
  })

  it('while sending, says so and offers nothing to press twice', () => {
    renderRow(remittanceFixture({ creditNotes: notes({ queued: 2 }) }))
    expect(screen.getByText('· Sending 2…')).toBeVisible()
    expect(screen.queryByRole('button', { name: /Email/ })).toBeNull()
  })

  it('with a vendor without an address, offers Email the rest', () => {
    renderRow(
      remittanceFixture({ creditNotes: notes({ emailed: 1, noEmail: 1, noEmailVendors: 1 }) }),
    )
    expect(screen.getByText('· 1 emailed · 1 vendor has no email address')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Email the rest' })).toBeVisible()
  })

  it('says how its last reversal ask ended, and offers ⋯ again', () => {
    renderRow(
      remittanceFixture({
        reversalEnded: { how: 'rejected', by: 'Olumide Bankole', comment: 'The receipt is right' },
      }),
    )
    expect(
      screen.getByText('Reversal rejected by Olumide Bankole · “The receipt is right”'),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: /More actions/ })).toBeVisible()
  })

  it('after a failure, offers Email again', () => {
    renderRow(remittanceFixture({ creditNotes: notes({ emailed: 1, failed: 1 }) }))
    expect(screen.getByText('· 1 emailed · 1 failed')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Email again' })).toBeVisible()
  })

  it('once all are emailed, says so with no button', () => {
    renderRow(remittanceFixture({ creditNotes: notes({ emailed: 2 }) }))
    expect(screen.getByText('· All 2 emailed')).toBeVisible()
    expect(screen.queryByRole('button', { name: /Email/ })).toBeNull()
  })

  it('opens ⋯ Reverse remittance', async () => {
    const { onReverse } = renderRow(remittanceFixture())
    await userEvent.click(screen.getByRole('button', { name: /More actions for the remittance/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reverse remittance' }))
    expect(onReverse).toHaveBeenCalled()
  })

  it('after Cancel request, the card’s heading holds focus until ⋯ is back', async () => {
    api.cancel.mockResolvedValue({ ok: true })
    const waiting = remittanceFixture({
      reversal: {
        state: 'waiting',
        reason: 'Wrong reference',
        by: 'Aisha Bello',
        on: '2027-01-18',
        entry: null,
        requestId: REQUEST,
      },
    })
    renderInCard(waiting)
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'WHT to NRS' })).toHaveFocus())
    card.swap(remittanceFixture())
    await waitFor(() => expect(screen.getByRole('button', { name: /More actions/ })).toHaveFocus())
  })

  it('with a reversal waiting: who it waits for, why, Cancel request, and no ⋯', async () => {
    renderRow(
      remittanceFixture({
        reversal: {
          state: 'waiting',
          reason: 'Wrong reference',
          by: 'Aisha Bello',
          on: '2027-01-18',
          entry: null,
          requestId: REQUEST,
        },
      }),
    )
    expect(
      await screen.findByText('Reversal waiting for approval by Finance or Owner'),
    ).toBeVisible()
    expect(screen.getByText('Asked by Aisha Bello · “Wrong reference”')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull()
  })

  it('reversed: who reversed it and why, and its notes cancelled in one muted line', () => {
    renderRow(
      remittanceFixture({
        creditNotes: notes({ emailed: 2 }),
        reversal: {
          state: 'reversed',
          reason: 'Wrong reference',
          by: 'Olumide Bankole',
          on: '2027-01-20',
          entry: { id: '0193a000-0000-7000-8000-00000000e002', number: 'JE-0251' },
          requestId: null,
        },
      }),
    )
    expect(screen.getByText('Reversed 20 Jan 2027 by Olumide Bankole')).toBeVisible()
    expect(
      screen.getByText(
        'WHT-CN-0001 to WHT-CN-0002 cancelled. 2 had been emailed, so their vendors are told.',
      ),
    ).toBeVisible()
    // Nothing struck through.
    expect(document.querySelector('.line-through')).toBeNull()
    expect(screen.queryByRole('button', { name: /Email/ })).toBeNull()
  })
})

describe('Show credit notes', () => {
  const list = [
    creditNoteFixture({ email: 'sent', emailedAt: '2027-01-15T10:00:00Z' }),
    creditNoteFixture({
      id: NOTE_2,
      number: 'WHT-CN-0002',
      vendor: 'Ade Okafor',
      email: 'no_email',
    }),
  ]

  it('lists each note with where its email stands', async () => {
    api.notes.mockResolvedValue(page(list))
    renderRow(remittanceFixture(), { notesOpen: true })
    const notesList = await screen.findByRole('list', { name: 'Credit notes' })
    const [first, second] = within(notesList).getAllByRole('listitem')
    expect(first).toHaveTextContent('WHT-CN-0001')
    expect(first).toHaveTextContent('Emailed 15 Jan 2027')
    expect(second).toHaveTextContent('No email address')
    // Where to add the vendor's address, from the note.
    expect(
      within(second as HTMLElement).getByRole('link', { name: 'Add email for Ade Okafor' }),
    ).toHaveAttribute('href', '/vendors/{-$vendorId}')
    expect(screen.getByRole('button', { name: 'Hide credit notes' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('shows sending, couldn’t send and cancelled', async () => {
    api.notes.mockResolvedValue(
      page([
        creditNoteFixture({ email: 'queued' }),
        creditNoteFixture({ id: NOTE_2, number: 'WHT-CN-0002', email: 'failed' }),
        creditNoteFixture({ id: 'c3', number: 'WHT-CN-0003', cancelled: true }),
      ]),
    )
    renderRow(remittanceFixture(), { notesOpen: true })
    expect(await screen.findByText('Sending…')).toBeVisible()
    expect(screen.getByText('Couldn’t send')).toBeVisible()
    expect(screen.getByText('Cancelled')).toBeVisible()
    // A queued note can't be emailed again; a cancelled one has no Email.
    expect(screen.getByRole('button', { name: 'Email WHT-CN-0001' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Email WHT-CN-0003' })).toBeNull()
  })

  it('downloads a note through its link', async () => {
    api.notes.mockResolvedValue(page(list))
    api.download.mockResolvedValue({ url: 'https://files.example/cn.pdf' })
    renderRow(remittanceFixture(), { notesOpen: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Download WHT-CN-0001' }))
    await waitFor(() => expect(link.follow).toHaveBeenCalledWith('https://files.example/cn.pdf'))
    expect(api.download).toHaveBeenCalledWith({ id: NOTE_1 })
  })

  it('a PDF that failed says so', async () => {
    api.notes.mockResolvedValue(page(list))
    api.download.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message: 'The credit note couldn’t be made. Try again.',
        data: { reason: 'pdf_failed' },
      }),
    )
    renderRow(remittanceFixture(), { notesOpen: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Download WHT-CN-0001' }))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('The credit note couldn’t be made. Try again.'),
    )
  })

  it('emails one note, and says the 3-a-day refusal in the server’s words', async () => {
    api.notes.mockResolvedValue(page(list))
    api.email.mockRejectedValue(
      new ORPCError('TOO_MANY_REQUESTS', {
        message: 'WHT-CN-0001 was emailed 3 times today. Try again tomorrow.',
        data: { reason: 'too_many_emails' },
      }),
    )
    renderRow(remittanceFixture(), { notesOpen: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Email WHT-CN-0001' }))
    await waitFor(() =>
      expect(api.email).toHaveBeenCalledWith({ remittanceId: REMITTANCE, ids: [NOTE_1] }),
    )
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'WHT-CN-0001 was emailed 3 times today. Try again tomorrow.',
      ),
    )
  })

  it('a failed read offers Try again', async () => {
    api.notes.mockRejectedValue(new Error('offline'))
    renderRow(remittanceFixture(), { notesOpen: true })
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible()
  })
})

describe('when the emails have gone', () => {
  const monthWith = (patch: Parameters<typeof notes>[0]) => {
    const month = monthFixture()
    const [company] = month.companies
    if (!company) throw new Error('the fixture has a company')
    const r = remittanceFixture({ creditNotes: notes(patch) })
    return {
      ...month,
      companies: [{ ...company, periods: [remittedPeriod({ remittances: [r] })] }],
    }
  }

  it('says how many were emailed and how many couldn’t be, once nothing is queued', async () => {
    api.email.mockResolvedValue({ queued: 2, noEmail: 0, alreadySent: 0, notice: 'Emailing 2' })
    const qc = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useEmailCreditNotes(), { wrapper })
    await result.current.mutateAsync({ remittanceId: REMITTANCE })
    const done = renderHook(({ month, readAt }) => useEmailDone(month, readAt), {
      initialProps: { month: monthWith({ queued: 2 }), readAt: Date.now() + 1 },
    })
    expect(toast.success).toHaveBeenCalledTimes(1) // only "Emailing 2"
    done.rerender({ month: monthWith({ emailed: 1, failed: 1 }), readAt: Date.now() + 2 })
    expect(toast.success).toHaveBeenCalledWith('1 credit note emailed')
    expect(toast.error).toHaveBeenCalledWith('1 credit note couldn’t be emailed. Try Email again.')
  })

  it('ignores a read from before the email went', async () => {
    api.email.mockResolvedValue({ queued: 2, noEmail: 0, alreadySent: 0, notice: 'Emailing 2' })
    const qc = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useEmailCreditNotes(), { wrapper })
    await result.current.mutateAsync({ remittanceId: REMITTANCE })
    renderHook(() => useEmailDone(monthWith({}), 0))
    expect(toast.success).toHaveBeenCalledTimes(1)
  })
})
