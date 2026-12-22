import { describe, expect, it, vi } from 'vitest'
import { announceSave } from './save-entry'

const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
vi.mock('@/lib/notify', () => ({ notify: (show: (t: typeof toast) => void) => show(toast) }))

describe('the save toasts', () => {
  it('show bottom-centre, above the Save bar and tabs, never over the top bar', () => {
    announceSave({ clientId: 'c', accepted: true, photosKept: true }, () => {})
    announceSave({ clientId: 'c', accepted: false, photosKept: true }, () => {})
    expect(toast.success).toHaveBeenCalledWith('Entry saved', { position: 'bottom-center' })
    expect(toast).toHaveBeenCalledWith(
      'Saved on phone · will sync when online',
      expect.objectContaining({ position: 'bottom-center' }),
    )
  })
})
