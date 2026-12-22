import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PhotoPrepareFailed,
  PhotoProblem,
  type PreparedPhoto,
  preparePhoto,
} from '../photos/prepare'
import { usePhotos } from './use-photos'

vi.mock('../photos/prepare', async (original) => ({
  ...(await original<typeof import('../photos/prepare')>()),
  preparePhoto: vi.fn(),
}))

const prepared: PreparedPhoto = {
  full: new Blob(['f']),
  thumb: new Blob(['t']),
  width: 1600,
  height: 1200,
  takenAt: '2026-11-30T07:00:00.000Z',
  timeSource: 'device',
  location: null,
  locationSource: 'none',
}

const photo = new File(['x'], 'site.jpg', { type: 'image/jpeg' })

beforeEach(() => {
  vi.mocked(preparePhoto).mockReset()
  URL.createObjectURL = vi.fn(() => 'blob:thumb')
  URL.revokeObjectURL = vi.fn()
})

describe('usePhotos', () => {
  it('keeps a photo whose preparing stopped, with Try again, and blocks the save until then', async () => {
    vi.mocked(preparePhoto)
      .mockRejectedValueOnce(new PhotoPrepareFailed())
      .mockResolvedValueOnce(prepared)
    const { result } = renderHook(() => usePhotos(() => null))

    act(() => result.current.add([photo]))
    await waitFor(() => expect(result.current.photos[0]?.status).toBe('failed'))
    expect(result.current.failed).toBe(true)
    // The tile says it; no message is left under the grid.
    expect(result.current.problem).toBeNull()

    const key = result.current.photos[0]?.key ?? ''
    act(() => result.current.retry(key))
    await waitFor(() => expect(result.current.photos[0]?.status).toBe('ready'))
    expect(result.current.failed).toBe(false)
    expect(result.current.problem).toBeNull()
    expect(preparePhoto).toHaveBeenCalledTimes(2)
  })

  it("keeps a photo the phone couldn't read as a failed tile, with its hint only while it's there", async () => {
    vi.mocked(preparePhoto).mockRejectedValueOnce(new PhotoProblem("couldn't be read"))
    const { result } = renderHook(() => usePhotos(() => null))

    act(() => result.current.add([photo]))
    await waitFor(() => expect(result.current.photos[0]?.failure).toBe('unreadable'))
    expect(result.current.problem).toMatch(/Take it again with the camera, or pick a JPG/)

    act(() => result.current.remove(result.current.photos[0]?.key ?? ''))
    expect(result.current.problem).toBeNull()
    expect(result.current.failed).toBe(false)
  })
})
