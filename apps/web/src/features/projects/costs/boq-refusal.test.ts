import { ORPCError } from '@orpc/client'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { errorReason } from '@vento/ui/lib/error-data'
import { describe, expect, it } from 'vitest'
import { boqRefusal, ownWaitingRequest, waitWords } from './boq-refusal'

const REQUEST = '0193a000-0000-7000-8000-000000000900'
const WAITING_ITEM =
  'A change to this item is waiting for approval. Cancel the request first, or wait for the decision.'

const waiting = (requestId?: string) =>
  new ORPCError('CONFLICT', {
    message: WAITING_ITEM,
    data: { reason: 'waiting_for_approval', ...(requestId && { requestId }) },
  })

describe('a refused BoQ change, in words', () => {
  it('says how long to wait after too many changes in a minute', () => {
    const limited = new ORPCError('TOO_MANY_REQUESTS', {
      message: 'Too many changes at once. Wait a minute and try again.',
      data: { retryAfterSeconds: 40 },
    })
    expect(apiErrorMessage(boqRefusal(limited, 'item'))).toBe(
      'Too many BoQ changes in a minute. Try again in 40 seconds.',
    )
    expect(waitWords(1)).toBe('1 second')
    expect(waitWords(60)).toBe('a minute')
    expect(waitWords(90)).toBe('2 minutes')
  })

  it('keeps the maker’s own waiting request, with the id to cancel it', () => {
    const own = boqRefusal(waiting(REQUEST), 'item')
    expect(apiErrorMessage(own)).toBe(WAITING_ITEM)
    expect(ownWaitingRequest(own)).toBe(REQUEST)
  })

  it('never tells someone to cancel a request that isn’t theirs', () => {
    const item = boqRefusal(waiting(), 'item')
    expect(apiErrorMessage(item)).toBe(
      "Someone else's change to this item is waiting for approval. You can change it once it's decided.",
    )
    expect(errorReason(item)).toBe('waiting_for_approval')
    expect(ownWaitingRequest(item)).toBeNull()
    expect(apiErrorMessage(boqRefusal(waiting(), 'undo'))).toMatch(
      /^Someone has already asked to undo this import\./,
    )
  })

  it('leaves the server’s words for fifty changes already waiting', () => {
    const full = new ORPCError('CONFLICT', {
      message:
        'You have 50 changes to this BoQ waiting for approval. Wait for decisions, or cancel some, before sending more.',
      data: { reason: 'too_many_waiting' },
    })
    expect(boqRefusal(full, 'item')).toBe(full)
  })
})
