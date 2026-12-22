import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { HALIMA, newDelivery } from '../outbox/outbox.test-helpers'
import type { DiaryEntry, GoodsEntry } from '../outbox/types'
import { QueueRow } from './queue-row'

const base: DiaryEntry = {
  kind: 'diary',
  userId: 'u',
  organizationId: 'o',
  clientId: 'c',
  savedAt: '2026-11-30T07:14:00Z',
  payload: {
    projectId: 'p',
    areaId: null,
    entryOn: '2026-11-30',
    workDone: 'Concrete pour',
    phraseKeys: [],
    workers: 42,
    delay: null,
    location: null,
    issue: null,
  },
  label: { projectName: 'Victoria Gardens Phase 2', areaName: 'Block C' },
  photoCount: 0,
  bytes: 0,
  status: 'refused',
  attempts: 1,
  nextAttemptAt: null,
  refusal: {
    reason: 'project_archived',
    message: 'Victoria Gardens Phase 2 was archived. Copy your text before removing this entry.',
    at: '2026-11-30T08:00:00Z',
  },
  waited: true,
}

const handlers = () => ({
  onTryAgain: vi.fn(),
  onCopy: vi.fn(),
  onRemove: vi.fn(),
  onWithoutPhoto: vi.fn(),
  onSignIn: vi.fn(),
  onEdit: vi.fn(),
})

describe('QueueRow', () => {
  it('keeps a refused entry with its reason, Copy text and Remove', async () => {
    const h = handlers()
    render(<QueueRow entry={base} {...h} />)
    expect(screen.getByText(/was archived\. Copy your text/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Copy text' }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(h.onCopy).toHaveBeenCalled()
    expect(h.onRemove).toHaveBeenCalled()
  })

  it('offers Send without this photo when only a photo was refused', async () => {
    const h = handlers()
    const refusal = { reason: 'photo', message: "One photo couldn't be sent.", at: base.savedAt }
    const entry = { ...base, refusal }
    render(<QueueRow entry={entry} {...h} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send without this photo' }))
    expect(h.onWithoutPhoto).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Copy text' })).not.toBeInTheDocument()
  })

  it('shows the work done, so two entries for one area can be told apart', () => {
    render(<QueueRow entry={base} {...handlers()} />)
    expect(screen.getByText('Concrete pour')).toBeInTheDocument()
  })

  it('offers Sign in for an entry the expired session paused', () => {
    render(<QueueRow entry={{ ...base, status: 'paused', refusal: null }} {...handlers()} />)
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('puts a refused delivery right in the receive form, or removes it from this phone', async () => {
    const h = handlers()
    const delivery: GoodsEntry = {
      ...newDelivery(HALIMA),
      kind: 'goods',
      photoCount: 1,
      bytes: 412_000,
      status: 'refused',
      attempts: 1,
      nextAttemptAt: null,
      refusal: {
        reason: 'over_receipt',
        message:
          'Only 0 bags are left on PO-0007 for Cement 42.5R. Raise another PO for the extra.',
        at: '2026-11-30T08:00:00Z',
      },
    }
    render(<QueueRow entry={delivery} {...h} />)
    expect(screen.getByText('Delivery · PO-0007')).toBeInTheDocument()
    expect(screen.getByText(/Only 0 bags are left on PO-0007/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy text' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Edit and send again' }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove from this phone' }))
    expect(h.onEdit).toHaveBeenCalled()
    expect(h.onRemove).toHaveBeenCalled()
  })
})
