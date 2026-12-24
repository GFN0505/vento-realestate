import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { DeclineDialog } from './decline-dialog'
import { waitingApplication } from './review.fixture'

const api = vi.hoisted(() => ({ decline: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { applications: api } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

function open() {
  const onClose = vi.fn()
  renderWithMe(<DeclineDialog open a={waitingApplication()} onClose={onClose} />, testMe('sales'))
  return { onClose }
}

const decline = () =>
  userEvent.click(
    screen.getByRole('button', { name: /^(Decline application|Decline and erase details)$/ }),
  )

/** Opens the dialog again after Cancel, as the page does. */
function Reopen() {
  const [on, setOn] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setOn(true)}>
        Reopen
      </button>
      <DeclineDialog open={on} a={waitingApplication()} onClose={() => setOn(false)} />
    </>
  )
}

describe('DeclineDialog', () => {
  it('asks why first, and declines with the reason and an optional note', async () => {
    api.decline.mockResolvedValue(waitingApplication({ status: 'declined' }))
    const { onClose } = open()
    expect(screen.getByRole('alertdialog', { name: 'Why are you declining?' })).toBeVisible()
    expect(
      screen.getByText("Adaeze Okonkwo isn't told. You can send them a new form later."),
    ).toBeVisible()
    await decline()
    expect(screen.getByText('Choose why you’re declining')).toBeVisible()
    expect(api.decline).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('radio', { name: 'Not a fit' }))
    await userEvent.type(screen.getByLabelText('Note (optional)'), 'Wants a plot, not a flat')
    await decline()
    expect(api.decline).toHaveBeenCalledWith({
      id: waitingApplication().id,
      expectedVersion: 2,
      reason: 'not_a_fit',
      note: 'Wants a plot, not a flat',
    })
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('needs a note for Other, and focuses it', async () => {
    open()
    await userEvent.click(screen.getByRole('radio', { name: 'Other' }))
    await decline()
    expect(screen.getByText('Say why you’re declining')).toBeVisible()
    expect(screen.getByLabelText('Note')).toHaveFocus()
    expect(api.decline).not.toHaveBeenCalled()
  })

  it('says Asked us to stop erases their details now, and takes no note', async () => {
    api.decline.mockResolvedValue(waitingApplication({ status: 'declined' }))
    open()
    await userEvent.click(screen.getByRole('radio', { name: 'Asked us to stop' }))
    expect(screen.getByText(/Their details, ID number and files are erased now/)).toBeVisible()
    expect(screen.queryByLabelText(/Note/)).toBeNull()
    // A new form isn't offered to someone who asked us to stop.
    expect(screen.getByText("Adaeze Okonkwo isn't told.")).toBeVisible()
    expect(screen.getByRole('button', { name: 'Decline and erase details' })).toBeVisible()
    await decline()
    expect(api.decline).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'asked_to_stop', note: undefined }),
    )
  })

  it("keeps the dialog and the choice open with the server's refusal", async () => {
    api.decline.mockRejectedValue(
      new ORPCError('FORBIDDEN', {
        message:
          'This applicant declared public office, so only someone who can edit Compliance can erase their details now. Decline with another reason, or ask them.',
        data: { reason: 'compliance_needed' },
      }),
    )
    const { onClose } = open()
    await userEvent.click(screen.getByRole('radio', { name: 'Asked us to stop' }))
    await decline()
    expect(await screen.findByRole('alert')).toHaveTextContent('declared public office')
    expect(screen.getByRole('radio', { name: 'Asked us to stop' })).toBeChecked()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('starts afresh after Cancel, never with Asked us to stop still chosen', async () => {
    renderWithMe(<Reopen />, testMe('sales'))
    await userEvent.click(screen.getByRole('radio', { name: 'Asked us to stop' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(screen.getByRole('radio', { name: 'Asked us to stop' })).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Decline application' })).toBeVisible()
  })
})
