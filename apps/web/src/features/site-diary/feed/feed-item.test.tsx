import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { entryFixture } from './entry.fixture'
import { FeedItem } from './feed-item'

const row = () => {
  const {
    photos: _,
    can: __,
    ...rest
  } = entryFixture({
    entryOn: '2026-11-29',
    savedOnDeviceAt: '2026-11-30T06:42:00Z',
    photoCount: 4,
  })
  return rest
}

function renderItem(onOpen = vi.fn()) {
  render(
    <FeedItem row={row()} showProject onOpen={onOpen} onIntent={vi.fn()} onLinkExpired={vi.fn()} />,
  )
  return onOpen
}

describe('a diary entry in the feed', () => {
  it('says who, when, where, the workers, the delay and how it arrived', () => {
    renderItem()

    expect(screen.getByRole('button', { name: '07:42 · Halima Yusuf · Block C' })).toBeVisible()
    expect(screen.getByText('Victoria Gardens Phase 2')).toBeVisible()
    expect(screen.getByText('42 workers')).toBeVisible()
    expect(screen.getByText('Delay: materials · full day')).toBeVisible()
    expect(screen.getByText('Saved offline · synced 18:02')).toBeVisible()
    expect(screen.getByText('Logged on 30 Nov for 29 Nov')).toBeVisible()
    expect(screen.getByText('Safety issue')).toBeVisible()
  })

  it('shows its thumbnails lazily at a fixed size, with how many more', () => {
    renderItem()

    const thumb = screen.getByRole('img')
    expect(thumb).toHaveAttribute('loading', 'lazy')
    expect(thumb).toHaveAttribute('width', '160')
    expect(thumb).toHaveAttribute('alt', 'Site photo 1 of 4, Block C, 29 Nov 2026')
    expect(screen.getByText('+3')).toBeVisible()
  })

  it('opens the entry from anywhere on the card', async () => {
    const onOpen = renderItem()

    await userEvent.click(screen.getByRole('button', { name: /Halima Yusuf/ }))

    expect(onOpen).toHaveBeenCalledWith(row().id)
  })
})
