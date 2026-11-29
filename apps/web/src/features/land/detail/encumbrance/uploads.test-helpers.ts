import type { FileUploads } from '@/lib/upload/use-file-upload'

/** A fake one-file upload for the encumbrance sheets' tests: done or not, nothing in flight. */
export function fakeUploads(fileId: string | null): FileUploads {
  const done = fileId
    ? [
        {
          key: 'k',
          file: new File(['x'], 'order.pdf', { type: 'application/pdf' }),
          name: 'order.pdf',
          size: 1,
          status: 'done' as const,
          loaded: 1,
          error: null,
          canRetry: false,
          fileId,
          guess: null,
        },
      ]
    : []
  return {
    purpose: 'title_document',
    items: done,
    add: () => {},
    retry: () => {},
    remove: () => {},
    reset: () => {},
    pendingCount: 0,
    failedCount: 0,
    allSettled: true,
    done,
  }
}
