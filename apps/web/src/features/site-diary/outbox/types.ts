import type {
  CreateDiaryEntryInput,
  DiarySetup,
  GoodsSetup,
  Me,
  ReceiveGoodsInput,
} from '@vento/shared'
import type { PreparedPhoto } from '../photos/prepare'

/** Whose outbox: every read and write is keyed by both (decision 0031). */
export type Owner = { userId: string; organizationId: string }

/** What the entry form hands over: the create request without what the outbox adds itself. */
export type EntryPayload = Omit<
  CreateDiaryEntryInput,
  'clientId' | 'expectedUserId' | 'queued' | 'savedOnDeviceAt' | 'photos'
>

/** What the receive form hands over: the receive request without what the outbox adds. */
export type GoodsPayload = Omit<
  ReceiveGoodsInput,
  'clientId' | 'expectedUserId' | 'queued' | 'savedOnDeviceAt' | 'photos'
>

/** What the outbox holds: a diary entry, or a delivery (goods received, slice 4). */
export type EntryKind = 'diary' | 'goods'

/**
 * `waiting`: to send (now or after `nextAttemptAt`); `sending`: a runner has it; `paused`: the
 * session ended, it waits for the same person to sign in; `refused`: the server said no, kept
 * with the reason until the person removes it, sends it without a refused photo, or 7 days pass.
 * Any entry older than the server's 30-day limit is deleted (decision 0031).
 */
export type EntryStatus = 'waiting' | 'sending' | 'paused' | 'refused'

export type Refusal = {
  message: string
  /** `photo`: a photo was refused ("Send without this photo"); else the server's reason. */
  reason: string
  /** When it was refused (ISO): the entry is deleted 7 days later (decision 0031). */
  at: string
}

type EntryBase = Owner & {
  clientId: string
  /** The phone's clock at save (ISO): the entry's `savedOnDeviceAt` and the queue's order. */
  savedAt: string
  photoCount: number
  bytes: number
  status: EntryStatus
  attempts: number
  /** Epoch ms; null = send at the next run. */
  nextAttemptAt: number | null
  refusal: Refusal | null
  /** It waited because the phone was offline or a send failed: the server's `queued`. */
  waited: boolean
}

/** For the queue row: "Diary · Block C · 2 photos · 3.1 MB · saved 08:14". */
export type DiaryLabel = { projectName: string; areaName: string | null }

/**
 * For the queue row ("Delivery · PO-0007 · 1 photo · 0.4 MB"), the refusal's words and Edit
 * and send again: the PO, what arrived in one line, and the organization's name.
 */
export type GoodsLabel = {
  projectName: string
  poId: string
  poReference: string
  vendorName: string
  /** "1,200 bags Cement 42.5R" (+ "and 1 more"). */
  summary: string
  organizationName: string
}

export type DiaryEntry = EntryBase & { kind: 'diary'; payload: EntryPayload; label: DiaryLabel }
export type GoodsEntry = EntryBase & { kind: 'goods'; payload: GoodsPayload; label: GoodsLabel }

export type OutboxEntry = DiaryEntry | GoodsEntry

export type PhotoStatus = 'pending' | 'uploaded' | 'rejected'

export type OutboxPhoto = Omit<PreparedPhoto, 'width' | 'height'> & {
  clientId: string
  position: number
  fileId: string | null
  thumbFileId: string | null
  status: PhotoStatus
  /** Uploads started for this photo that never finished: aborted on `too_many_uploads`. */
  abandoned: string[]
}

export type SetupRecord = Owner & { savedAt: string; setup: DiarySetup }

/** The receive form's offline cache (open POs and what's left), per person (slice 4). */
export type GoodsSetupRecord = Owner & { savedAt: string; setup: GoodsSetup }

/**
 * The last signed-in person, for the offline start (decision 0031): `me`, scrubbed, with the
 * session's expiry (ISO); no offline start after it.
 */
export type SessionRecord = { key: 'last'; savedAt: string; expiresAt: string; me: Me }
