import { FILE_PURPOSES } from '@vento/shared'
import { stripJpegMetadata } from '@/modules/files/jpeg-clean'
import { stripPngMetadata } from '@/modules/files/png-clean'
import { SNIFF_BYTES, sniffKind } from '@/storage/sniff'

// The buyer's bank receipt on "I've sent it" (plan §4 "The file", `finance.transfer_proof`):
// checked by its bytes, never its name or the browser's type; at most 5 MB; a JPEG loses every
// metadata segment and a PNG every chunk that doesn't draw it (photo location data above all). A
// PDF is kept as sent: it is only ever downloaded (never opened in the app), and stays held in
// `review/`, where it can be deleted, until a virus scan exists (the flag stays off till then).

export type ProofKind = 'jpeg' | 'png' | 'pdf'

export type PreparedProof =
  | { ok: true; kind: ProofKind; bytes: Uint8Array }
  | { ok: false; problem: 'kind' | 'size' | 'unreadable' }

export const PROOF_MAX_BYTES = FILE_PURPOSES.transfer_proof.maxBytes

/** What the stored copy is called: never the buyer's own file name. */
export const PROOF_NAME = 'Bank receipt'

export function prepareProof(bytes: Uint8Array): PreparedProof {
  if (bytes.byteLength > PROOF_MAX_BYTES) return { ok: false, problem: 'size' }
  const kind = sniffKind(bytes.subarray(0, SNIFF_BYTES))
  if (kind === 'pdf') return { ok: true, kind, bytes }
  if (kind !== 'jpeg' && kind !== 'png') return { ok: false, problem: 'kind' }
  const clean = kind === 'jpeg' ? stripJpegMetadata(bytes) : stripPngMetadata(bytes)
  return clean ? { ok: true, kind, bytes: clean } : { ok: false, problem: 'unreadable' }
}
