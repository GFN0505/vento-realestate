import { ORPCError } from '@orpc/client'

/*
 * Staged rows go to the server in batches (decision 0033: up to 500 a call, about 150 KB, under
 * the 1 MiB body limit). addRows is idempotent per row number, so a batch that failed on a weak
 * connection or hit the per-person rate limit is simply sent again, after a growing pause.
 */

export const BATCH_ROWS = 500

/** Sending stopped because the person left. */
export class SendCancelled extends Error {}
const RETRIES = 4

/** A dropped connection, a server busy moment, or "too many requests": worth another try. */
export function isRetryable(error: unknown): boolean {
  if (error instanceof ORPCError) return error.code === 'TOO_MANY_REQUESTS' || error.status >= 500
  return error instanceof TypeError
}

type Options<T> = {
  rows: readonly T[]
  /** Checked between batches: a page left, or Leave pressed, stops sending (C1). */
  signal?: AbortSignal
  send: (batch: T[]) => Promise<unknown>
  /** Rows sent so far, after each batch. */
  onProgress?: (sent: number) => void
  /** Tests pass a no-op; the page waits for real. */
  wait?: (ms: number) => Promise<void>
  batchSize?: number
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * How long to wait before trying again: what the server's rate limit says (`retryAfterSeconds`),
 * else a pause that doubles each time.
 */
export function retryDelay(error: unknown, attempt: number): number {
  const data = error instanceof ORPCError ? (error.data as { retryAfterSeconds?: unknown }) : null
  const after = data?.retryAfterSeconds
  return typeof after === 'number' && after > 0 ? Math.min(after, 60) * 1000 : 1000 * 2 ** attempt
}

export async function sendRows<T>({
  rows,
  signal,
  send,
  onProgress,
  wait = pause,
  batchSize = BATCH_ROWS,
}: Options<T>): Promise<void> {
  for (let start = 0; start < rows.length; start += batchSize) {
    if (signal?.aborted) throw new SendCancelled()
    const batch = rows.slice(start, start + batchSize)
    for (let attempt = 0; ; attempt += 1) {
      try {
        await send(batch)
        break
      } catch (error) {
        if (attempt >= RETRIES || !isRetryable(error)) throw error
        await wait(retryDelay(error, attempt))
      }
    }
    onProgress?.(Math.min(rows.length, start + batch.length))
  }
}
