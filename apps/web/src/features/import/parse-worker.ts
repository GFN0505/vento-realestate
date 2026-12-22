import { TooLarge } from './limits'
import { type ParsedSheet, parseFile } from './parse-file'

/*
 * Reads a chosen spreadsheet off the main thread (decision 0033), so a 5,000-row file never
 * freezes the page on a mid-range phone. Loaded only after a file is picked.
 */

export type WorkerRequest = { kind: 'xlsx' | 'csv'; buffer: ArrayBuffer }
export type WorkerSheet = ParsedSheet
/** `message`: a refusal the page shows as it is (too many rows, too big). */
export type WorkerAnswer = { ok: true; sheets: WorkerSheet[] } | { ok: false; message?: string }

const scope = self as unknown as {
  postMessage: (message: WorkerAnswer) => void
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<WorkerRequest>) => void,
  ) => void
}

scope.addEventListener('message', async (event) => {
  const { kind, buffer } = event.data
  try {
    scope.postMessage({ ok: true, sheets: await parseFile(kind, buffer) })
  } catch (error) {
    scope.postMessage(
      error instanceof TooLarge ? { ok: false, message: error.message } : { ok: false },
    )
  }
})
