import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  PAYSTACK_DVA_UNAVAILABLE_MESSAGE,
  PAYSTACK_KEY_REJECTED_MESSAGE,
  PAYSTACK_OVER_LIMIT_MESSAGE,
  PAYSTACK_PROCESSOR_NOTE,
  type PaystackCompanyCard,
  type PreviewApprovalOutput,
  SECRET_KEY_MESSAGE,
} from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ConnectSheet } from './connect-sheet'
import {
  cardFixture,
  connectionFixture,
  PENDING,
  preparedFixture,
  VG,
  WEMA,
} from './paystack.fixture'

const api = vi.hoisted(() => ({ prepare: vi.fn(), request: vi.fn(), discard: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, paystack: api } }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  api.discard.mockResolvedValue(undefined)
})

// Assembled at run time so secret scanners don't read a fake key as a real one.
const KEY = ['sk', 'live', 'PLANTEDsecret0000000000000000a91c'].join('_')
const rule: PreviewApprovalOutput = {
  needed: true,
  chain: 'Needs approval by Owner.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
}

function open(card: PaystackCompanyCard = cardFixture(), preview: PreviewApprovalOutput = rule) {
  const onClose = vi.fn()
  let cache: QueryClient | undefined
  renderWithMe(
    <ConnectSheet open card={card} onClose={onClose} />,
    testMe('finance'),
    undefined,
    (qc) => {
      cache = qc
      qc.setQueryData(
        orpc.approvals.preview.queryOptions({
          input: {
            actionKey: 'finance.paystack.connect',
            subject: { type: 'paystack_company', id: VG },
            entityId: VG,
          },
        }).queryKey,
        preview,
      )
    },
  )
  return { onClose, cache: () => cache }
}

const keyField = () => screen.getByLabelText('Secret key')
const test = () => userEvent.click(screen.getByRole('button', { name: 'Test connection' }))

describe('Connect Paystack', () => {
  it('says what a secret key looks like before calling Paystack', async () => {
    open()
    await userEvent.type(keyField(), 'pk_live_abc')
    await test()
    expect(await screen.findByText(SECRET_KEY_MESSAGE)).toBeVisible()
    expect(keyField()).toHaveFocus()
    expect(api.prepare).not.toHaveBeenCalled()
  })

  it('shows a refused key under the field and keeps what was typed', async () => {
    api.prepare.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: PAYSTACK_KEY_REJECTED_MESSAGE,
        data: { reason: 'key_rejected' },
      }),
    )
    open()
    await userEvent.type(keyField(), KEY)
    await test()
    expect(await screen.findByText(PAYSTACK_KEY_REJECTED_MESSAGE)).toBeVisible()
    expect(keyField()).toHaveValue(KEY)
  })

  it('names the company a key is already connected for', async () => {
    const words =
      'This key is already connected for Vento Homes Ltd. Each company connects its own Paystack account.'
    api.prepare.mockRejectedValue(
      new ORPCError('CONFLICT', { message: words, data: { reason: 'key_in_use' } }),
    )
    open()
    await userEvent.type(keyField(), KEY)
    await test()
    expect(await screen.findByText(words)).toBeVisible()
  })

  it('tests the key with the settlement account, then forgets it and shows what it found', async () => {
    api.prepare.mockResolvedValue(preparedFixture({ overLimit: true }))
    const { cache } = open()
    await userEvent.type(keyField(), KEY)
    await test()
    expect(api.prepare).toHaveBeenCalledWith({
      entityId: VG,
      secretKey: KEY,
      settlementAccountId: WEMA,
    })
    const found = await screen.findByRole('status')
    expect(found).toHaveTextContent('Live key ••••a91c works.')
    expect(found).toHaveTextContent('212 buyers with open naira sales will get one.')
    expect(found).toHaveTextContent(PAYSTACK_OVER_LIMIT_MESSAGE)
    expect(screen.getByText('Needs approval by Owner.')).toBeVisible()
    expect(screen.queryByLabelText('Secret key')).toBeNull()
    expect(
      JSON.stringify(
        cache()
          ?.getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('PLANTED')
    expect(JSON.stringify(cache()?.getMutationCache().getAll())).not.toContain('PLANTED')
  })

  it('says when Paystack hasn’t turned on virtual accounts for the business', async () => {
    api.prepare.mockResolvedValue(
      preparedFixture({
        dva: { status: 'unavailable', bankName: null, message: 'Feature unavailable for merchant' },
      }),
    )
    open()
    await userEvent.type(keyField(), KEY)
    await test()
    const found = await screen.findByRole('status')
    // The product's words first, Paystack's own quieter after.
    expect(found).toHaveTextContent(PAYSTACK_DVA_UNAVAILABLE_MESSAGE)
    expect(found).toHaveTextContent('Paystack said: Feature unavailable for merchant')
  })

  it('warns that a different Paystack account replaces buyers’ accounts', async () => {
    api.prepare.mockResolvedValue(preparedFixture({ sameAccount: false }))
    open(cardFixture({ connection: connectionFixture() }))
    expect(screen.getByRole('dialog', { name: 'Change keys' })).toBeVisible()
    await userEvent.type(keyField(), KEY)
    await test()
    expect(await screen.findByRole('status')).toHaveTextContent(
      "A different Paystack account: 212 buyers' accounts will be replaced.",
    )
  })

  it('says buyers keep their accounts on the same Paystack account', async () => {
    api.prepare.mockResolvedValue(preparedFixture({ sameAccount: true }))
    open(cardFixture({ connection: connectionFixture() }))
    await userEvent.type(keyField(), KEY)
    await test()
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Same Paystack account: buyers keep their accounts.',
    )
  })

  it('says Paystack didn’t answer and offers Try again', async () => {
    api.prepare.mockRejectedValue(
      new ORPCError('SERVICE_UNAVAILABLE', {
        message: 'x',
        data: { reason: 'provider_unavailable' },
      }),
    )
    open()
    await userEvent.type(keyField(), KEY)
    await test()
    expect(await screen.findByText("Paystack didn't answer. Try again in a minute.")).toBeVisible()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  it('sends for approval with the reason asked in the shared sheet', async () => {
    api.prepare.mockResolvedValue(preparedFixture())
    api.request.mockResolvedValue({ status: 'waiting', requestId: PENDING })
    const { onClose } = open()
    await userEvent.type(keyField(), KEY)
    await test()
    await userEvent.click(await screen.findByRole('button', { name: 'Send for approval' }))
    const why = await screen.findByRole('dialog', { name: 'Send for approval' })
    await userEvent.type(within(why).getByRole('textbox'), 'Buyers asked to pay by transfer')
    await userEvent.click(within(why).getByRole('button', { name: /Send/ }))
    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith({
        pendingId: PENDING,
        reason: 'Buyers asked to pay by transfer',
      }),
    )
    expect(toast.success).toHaveBeenCalledWith('Sent for approval')
    expect(onClose).toHaveBeenCalled()
  })

  it('lets the only owner connect at once after confirming buyers were told', async () => {
    api.prepare.mockResolvedValue(preparedFixture())
    api.request.mockResolvedValue({
      status: 'connected',
      notice: 'Connected Paystack for Victoria Gardens Dev. Ltd',
    })
    open(cardFixture(), { ...rule, proceedsWithoutApprover: true })
    await userEvent.type(keyField(), KEY)
    await test()
    await userEvent.click(await screen.findByRole('button', { name: 'Connect Paystack' }))
    const confirm = screen.getByRole('alertdialog')
    expect(confirm).toHaveTextContent(
      'Our buyers have been told their name, email and phone go to Paystack',
    )
    // The same note the Owner reads when approving someone else's request.
    expect(confirm).toHaveTextContent(PAYSTACK_PROCESSOR_NOTE)
    await userEvent.click(within(confirm).getByRole('button', { name: 'Connect Paystack' }))
    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith({
        pendingId: PENDING,
        processorNoticeConfirmed: true,
      }),
    )
    expect(toast.success).toHaveBeenCalledWith('Connected Paystack for Victoria Gardens Dev. Ltd')
  })

  it('shows the engine’s refusal when no rule lets anyone approve it', async () => {
    api.prepare.mockResolvedValue(preparedFixture())
    const words =
      'Connecting Paystack for Victoria Gardens Dev. Ltd needs an approval rule. Ask an owner to add one.'
    api.request.mockRejectedValue(
      new ORPCError('BAD_REQUEST', { message: words, data: { reason: 'approval_no_rule' } }),
    )
    open(cardFixture(), { needed: false })
    await userEvent.type(keyField(), KEY)
    await test()
    await userEvent.click(await screen.findByRole('button', { name: 'Send for approval' }))
    expect(await screen.findByText(words)).toBeVisible()
  })

  it('asks before closing with a key typed, and discards a tested connection', async () => {
    api.prepare.mockResolvedValue(preparedFixture())
    const { onClose } = open()
    await userEvent.type(keyField(), KEY)
    await test()
    await screen.findByRole('status')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    const ask = screen.getByRole('alertdialog', { name: 'Discard your changes?' })
    await userEvent.click(within(ask).getByRole('button', { name: 'Discard changes' }))
    expect(api.discard).toHaveBeenCalledWith({ pendingId: PENDING })
    expect(onClose).toHaveBeenCalled()
  })

  it('asks for a naira bank account first, with Add bank account as the action', () => {
    open(cardFixture({ settlementOptions: [] }))
    expect(
      screen.getByText(
        "Add Victoria Gardens Dev. Ltd's naira bank account first. Paystack pays out into it.",
      ),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Add bank account' })).toHaveAttribute(
      'href',
      '/finance/bank-accounts',
    )
    expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull()
  })

  it('keeps the key out of any form and off password fields, so no browser saves it', async () => {
    open()
    const field = keyField()
    expect(field).toHaveAttribute('type', 'text')
    expect(field).toHaveAttribute('autocomplete', 'off')
    expect(field.closest('form')).toBeNull()
    expect(document.querySelector('input[type="password"]')).toBeNull()
    // jsdom drops -webkit-text-security; the click spec checks the mask in a browser.
    await userEvent.click(screen.getByRole('button', { name: 'Show key' }))
    expect(field).toHaveAttribute('type', 'text')
  })

  it('tests on Enter, then moves focus to Send for approval', async () => {
    api.prepare.mockResolvedValue(preparedFixture())
    open()
    await userEvent.type(keyField(), `${KEY}{Enter}`)
    expect(api.prepare).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send for approval' })).toHaveFocus(),
    )
  })

  it('wipes the tested key when Use a different key goes back to the field', async () => {
    api.prepare.mockResolvedValue(preparedFixture())
    open()
    await userEvent.type(keyField(), KEY)
    await test()
    await userEvent.click(await screen.findByRole('button', { name: 'Use a different key' }))
    expect(api.discard).toHaveBeenCalledWith({ pendingId: PENDING })
    expect(keyField()).toHaveValue('')
  })
})
