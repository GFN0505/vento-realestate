import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vitest'
import { UploadError } from '@/lib/upload/upload-error'
import { classifySendError } from './classify'
import { classifyUploadError, PHOTO_REFUSED } from './upload-outcome'

const P = 'Victoria Gardens Phase 2'
const err = (code: string, reason?: string, message = 'Server words.', status?: number) =>
  new ORPCError(code, {
    defined: true,
    message,
    ...(status && { status }),
    ...(reason && { data: { reason, fileIds: ['01938000-0000-7000-8000-000000000009'] } }),
  })

describe('classifySendError', () => {
  it.each([
    ['a network failure', new TypeError('Failed to fetch')],
    ['a timeout', new DOMException('timed out', 'TimeoutError')],
    ['a server error', new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 })],
    ['a rate limit', new ORPCError('TOO_MANY_REQUESTS', { status: 429 })],
  ])('tries again after %s', (_, error) => {
    expect(classifySendError(error, P)).toEqual({ kind: 'retry' })
  })

  it('waits for sign-in on an expired session', () => {
    expect(classifySendError(new ORPCError('UNAUTHORIZED', { status: 401 }), P)).toEqual({
      kind: 'pause',
    })
  })

  it('uploads swept photos again', () => {
    expect(classifySendError(err('BAD_REQUEST', 'file_unavailable'), P)).toEqual({
      kind: 'reupload',
      fileIds: ['01938000-0000-7000-8000-000000000009'],
    })
  })

  it.each([
    [
      'project_archived',
      'CONFLICT',
      `${P} was archived. Copy your text before removing this entry.`,
    ],
    [
      'entity_archived',
      'CONFLICT',
      `The company that owns ${P} was archived. Copy your text before removing this entry.`,
    ],
    [
      'other_person',
      'CONFLICT',
      'This entry was saved by someone else on this phone. Copy your text before removing this entry.',
    ],
    [
      'permission',
      'FORBIDDEN',
      'You can no longer add diary entries. Copy your text before removing this entry.',
    ],
    ['waited_too_long', 'BAD_REQUEST', 'Server words.'],
    ['entry_date', 'BAD_REQUEST', 'Server words.'],
  ])('keeps %s with words to act on', (reason, code, message) => {
    expect(classifySendError(err(code, reason), P)).toEqual({ kind: 'refused', reason, message })
  })

  it('says access was removed when the project is out of reach', () => {
    expect(classifySendError(new ORPCError('NOT_FOUND', { status: 404 }), P)).toMatchObject({
      kind: 'refused',
      message: `You no longer have access to ${P}. Copy your text before removing this entry.`,
    })
  })
})

describe('classifyUploadError', () => {
  it('refuses just the photo when it carries metadata or is the wrong kind', () => {
    for (const reason of ['file_metadata', 'file_type', 'file_too_large']) {
      const error = new UploadError('x', 'failed', true, { cause: err('BAD_REQUEST', reason) })
      expect(classifyUploadError(error)).toEqual({ kind: 'photo_rejected', message: PHOTO_REFUSED })
    }
  })

  it('pauses when the session ended mid-upload', () => {
    expect(classifyUploadError(new UploadError('Sign in', 'refused', true))).toEqual({
      kind: 'pause',
    })
  })

  it('aborts stale uploads when too many are in progress', () => {
    const error = new ORPCError('TOO_MANY_REQUESTS', { status: 429 })
    expect(classifyUploadError(new UploadError('x', 'refused', true, { cause: error }))).toEqual({
      kind: 'too_many',
    })
  })

  it('tries again after a dropped connection', () => {
    expect(classifyUploadError(new UploadError('x', 'failed', true))).toEqual({ kind: 'retry' })
  })
})
