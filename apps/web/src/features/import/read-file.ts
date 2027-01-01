import { MAX_IMPORT_FILE_BYTES } from '@vento/shared'
import { READ_TIMEOUT_MS } from './limits'
import type { WorkerAnswer, WorkerRequest, WorkerSheet } from './parse-worker'

/*
 * A picked file, read in the browser (decision 0033): checked for type and size, fingerprinted
 * (SHA-256, kept with the import instead of the file) and parsed in a worker. The server never
 * receives the file, only the mapped cells.
 */

export type ReadSheet = WorkerSheet

export type ReadFile = {
  fileName: string
  fileBytes: number
  fileSha256: string
  sheets: ReadSheet[]
}

/** Why a file can't be read, in words for the page. */
export class ReadProblem extends Error {}

export const FILE_ACCEPT =
  '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv'

function kindOf(name: string): WorkerRequest['kind'] {
  const lower = name.toLowerCase()
  if (lower.endsWith('.xlsx')) return 'xlsx'
  if (lower.endsWith('.csv')) return 'csv'
  if (lower.endsWith('.xls')) {
    throw new ReadProblem(
      'This is an older .xls file. Open it in Excel and save it as .xlsx first.',
    )
  }
  // Bank statements often come as PDF (Finance slice 14 §5): only the export's data can be read.
  if (lower.endsWith('.pdf')) {
    throw new ReadProblem(
      'This is a PDF, which can’t be read. Download it as Excel or CSV instead (bank statements usually offer both), then choose an .xlsx or .csv file.',
    )
  }
  // Names the file, so a person who picked the wrong one sees which (UI review polish).
  throw new ReadProblem(`${name} isn't an Excel or CSV file. Choose an .xlsx or .csv file.`)
}

async function sha256(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const UNREADABLE = "This file couldn't be read. Check it opens in Excel, then try again."

/** Reading was cancelled (a new pick, or the page left): not an error to show. */
export class ReadCancelled extends Error {}

/**
 * Parses in a worker. The worker goes when the read is cancelled (security S5) or takes longer
 * than READ_TIMEOUT_MS (S1's watchdog), so a crafted file can't keep a phone busy.
 */
function parse(request: WorkerRequest, signal?: AbortSignal): Promise<ReadSheet[]> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ReadCancelled())
    const worker = new Worker(new URL('./parse-worker.ts', import.meta.url), { type: 'module' })
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      worker.terminate()
    }
    const cancel = () => {
      finish()
      reject(new ReadCancelled())
    }
    const timer = setTimeout(() => {
      finish()
      reject(
        new ReadProblem(
          'Reading this file took too long. Save just the bill sheet as its own file, then try again.',
        ),
      )
    }, READ_TIMEOUT_MS)
    signal?.addEventListener('abort', cancel)
    worker.addEventListener('message', (event: MessageEvent<WorkerAnswer>) => {
      finish()
      if (event.data.ok) resolve(event.data.sheets)
      else reject(new ReadProblem(event.data.message ?? UNREADABLE))
    })
    worker.addEventListener('error', () => {
      finish()
      reject(new ReadProblem(UNREADABLE))
    })
    worker.postMessage(request, [request.buffer])
  })
}

export async function readFile(file: File, signal?: AbortSignal): Promise<ReadFile> {
  const kind = kindOf(file.name)
  if (file.size === 0) throw new ReadProblem('This file is empty.')
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new ReadProblem(
      'This file is over 10 MB. Split it, or remove pictures and other sheets, then try again.',
    )
  }
  const buffer = await file.arrayBuffer()
  if (signal?.aborted) throw new ReadCancelled()
  const fileSha256 = await sha256(buffer)
  const sheets = (await parse({ kind, buffer }, signal)).filter((s) => s.rows.length > 0)
  if (sheets.length === 0) throw new ReadProblem('This file has no rows to import.')
  return { fileName: file.name, fileBytes: file.size, fileSha256, sheets }
}
