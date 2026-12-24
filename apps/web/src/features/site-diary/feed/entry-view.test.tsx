import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { entryFixture } from './entry.fixture'
import { EntryActions, EntryView } from './entry-view'

const diary = vi.hoisted(() => ({
  hidePhoto: vi.fn(),
  restorePhoto: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
  photoLink: vi.fn(),
}))
const issues = vi.hoisted(() => ({ resolve: vi.fn(), reopen: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { diary, issues } },
}))

beforeEach(() => {
  vi.clearAllMocks()
})

const me = testMe('project_manager')

function renderView(entry = entryFixture()) {
  return renderWithMe(
    <EntryView entry={entry} showProject={false} canResolve onLinkExpired={vi.fn()} />,
    me,
  )
}

/** The success toast's Undo, as the person would press it. */
const undoOf = (call: number) => {
  const options = toasts.success.mock.calls[call]?.[1] as
    | { action: { onClick: () => void } }
    | undefined
  if (!options) throw new Error('No toast with Undo')
  return options.action
}

describe('a diary entry in its sheet', () => {
  it('never links a hidden photo and says why it is hidden', () => {
    renderView()

    const photos = screen.getByRole('list', { name: '2 photos' })
    expect(within(photos).getAllByRole('img')).toHaveLength(1)
    expect(within(photos).getByText('Photo hidden · A worker’s face is visible')).toBeVisible()
    expect(within(photos).getByText('Hidden by Kunle Ojo, 30 Nov 2026')).toBeVisible()
    const thumb = within(photos).getByRole('img')
    expect(thumb).toHaveAttribute('loading', 'lazy')
    expect(thumb).toHaveAttribute('width', '200')
    expect(thumb).toHaveAttribute('height', '150')
  })

  it('shows both times, the location and the delay', () => {
    renderView()

    expect(screen.getByText('30 Nov 2026, 07:42')).toBeVisible()
    expect(screen.getByText('30 Nov 2026, 18:02')).toBeVisible()
    expect(screen.getByText('6.4698° N, 3.5852° E · within 12 m')).toBeVisible()
    expect(screen.getByText('Materials · full day')).toBeVisible()
    expect(screen.getByText('Reached Vento Real Estate')).toBeVisible()
  })

  it('hides a photo only with a reason, with Undo', async () => {
    diary.hidePhoto.mockResolvedValue(entryFixture())
    renderView()

    await userEvent.click(screen.getByRole('button', { name: 'Hide photo 1' }))
    await userEvent.click(screen.getByRole('button', { name: 'Hide photo' }))
    expect(
      screen.getByText('Say why you’re hiding it, e.g. a worker’s face is visible'),
    ).toBeVisible()
    expect(diary.hidePhoto).not.toHaveBeenCalled()

    await userEvent.type(screen.getByLabelText('Reason'), '  Child on site  ')
    await userEvent.click(screen.getByRole('button', { name: 'Hide photo' }))

    expect(diary.hidePhoto).toHaveBeenCalledWith({
      photoId: entryFixture().photos[0]?.id,
      reason: 'Child on site',
    })
    expect(toasts.success).toHaveBeenCalledWith('Photo hidden', expect.anything())
    undoOf(0).onClick()
    expect(diary.restorePhoto).toHaveBeenCalledWith({ photoId: entryFixture().photos[0]?.id })
  })

  it('resolves the issue with Undo, which reopens it', async () => {
    const row = { id: entryFixture().issue?.id, entryId: entryFixture().id }
    issues.resolve.mockResolvedValue(row)
    issues.reopen.mockResolvedValue(row)
    renderView()

    await userEvent.click(screen.getByRole('button', { name: 'Resolve' }))

    expect(issues.resolve).toHaveBeenCalledWith({ id: row.id })
    expect(toasts.success).toHaveBeenCalledWith('Issue resolved', expect.anything())
    undoOf(0).onClick()
    expect(issues.reopen).toHaveBeenCalledWith({ id: row.id })
  })

  it('offers no Hide on a day-old entry the viewer may no longer change', () => {
    renderView(
      entryFixture({
        editableUntil: '2026-11-01T00:00:00Z',
        can: { edit: false, archive: false, restore: false, hidePhotos: false },
      }),
    )

    expect(screen.queryByRole('button', { name: /Hide photo/ })).toBeNull()
  })

  it('leaves out a delay, a location and the arrival time when they say nothing', () => {
    renderView(
      entryFixture({
        delay: null,
        location: null,
        queued: false,
        receivedAt: '2026-11-30T06:42:00Z',
      }),
    )

    expect(screen.queryByText('Delay')).toBeNull()
    expect(screen.queryByText('Location')).toBeNull()
    expect(screen.queryByText('Reached Vento Real Estate')).toBeNull()
    expect(screen.getByText('Saved on the phone')).toBeVisible()
  })

  it('captions a photo with its date, and its place only when it has one', () => {
    renderView()

    const photos = screen.getByRole('list', { name: '2 photos' })
    expect(within(photos).getByText('30 Nov 2026')).toBeVisible()
    expect(within(photos).queryByText('No location')).toBeNull()
  })

  it('gives Hide a thumb-sized target on phones', () => {
    renderView()

    expect(screen.getByRole('button', { name: 'Hide photo 1' })).toHaveClass(
      'max-md:min-h-11',
      'max-md:min-w-11',
    )
  })

  it('archives at once with Undo, and closes', async () => {
    diary.archive.mockResolvedValue(entryFixture({ archivedAt: '2026-11-30T18:10:00Z' }))
    const onArchived = vi.fn()
    renderWithMe(
      <EntryActions entry={entryFixture()} onEdit={vi.fn()} onArchived={onArchived} />,
      me,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Archive entry' }))

    expect(diary.archive).toHaveBeenCalledWith({ id: entryFixture().id })
    expect(toasts.success).toHaveBeenCalledWith('Site diary entry archived', expect.anything())
    expect(onArchived).toHaveBeenCalled()
    undoOf(0).onClick()
    expect(diary.restore).toHaveBeenCalledWith({ id: entryFixture().id })
  })
})
