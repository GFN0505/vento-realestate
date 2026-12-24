import { ORPCError } from '@orpc/client'
import { errorReason, isNetworkFailure } from '@vento/ui/lib/error-data'
import { UploadError } from '@/lib/upload/upload-error'

// A photo upload that failed, in the outbox's terms. A photo the server won't keep (metadata,
// wrong type, too big) is refused on its own, so the person can send the entry without it.

export type UploadOutcome =
  | { kind: 'ok' }
  | { kind: 'retry' }
  | { kind: 'pause' }
  | { kind: 'too_many' }
  | { kind: 'photo_rejected'; message: string }
  | { kind: 'refused'; reason: string; message: string }

export const PHOTO_REFUSED =
  "One photo couldn't be sent. Send the entry without it, or remove the entry."

const PHOTO_REASONS = new Set(['file_metadata', 'file_type', 'file_too_large'])

export function classifyUploadError(error: unknown): UploadOutcome {
  const cause = error instanceof UploadError ? error.cause : error
  const reason = errorReason(cause)
  if (reason && PHOTO_REASONS.has(reason)) return { kind: 'photo_rejected', message: PHOTO_REFUSED }
  if (error instanceof UploadError && error.kind === 'rejected') {
    return { kind: 'photo_rejected', message: PHOTO_REFUSED }
  }
  if (cause instanceof ORPCError) {
    if (cause.code === 'UNAUTHORIZED') return { kind: 'pause' }
    if (cause.code === 'TOO_MANY_REQUESTS') return { kind: 'too_many' }
    if (cause.code === 'FORBIDDEN' || cause.code === 'NOT_FOUND') {
      return {
        kind: 'refused',
        reason: reason ?? cause.code.toLowerCase(),
        message: 'You can no longer add site photos. Copy your text before removing this entry.',
      }
    }
    return { kind: 'retry' }
  }
  if (error instanceof UploadError && error.kind === 'refused') return { kind: 'pause' }
  if (isNetworkFailure(cause)) return { kind: 'retry' }
  return { kind: 'retry' }
}
