import { readItem, writeItem } from '@vento/ui/lib/storage'
import { useMemo, useState } from 'react'
import { type GoodsValues, goodsProblems, type LineValues, type SetupPo } from './goods-values'

// The receive form's state (slice 4): values, what's wrong with them, and which problems show.
// A field's problem shows once it's left (blur) or after a refused save, never while typing
// the first time; after that it follows every change (the excellence checklist).

/** "Signed for by", remembered per person on this phone (sign-out clears `vento:diary:`). */
const signerKey = (userId: string) => `vento:diary:goods-signer:${userId}`
export const lastSigner = (userId: string) => readItem(signerKey(userId))
export const rememberSigner = (userId: string, name: string) => writeItem(signerKey(userId), name)

export function useGoodsValues(
  po: SetupPo,
  initial: GoodsValues,
  queued: ReadonlyMap<string, number>,
  photoCount: number,
  /** Edit and send again: the refusal is already said above the form, so over-left is short. */
  short = false,
) {
  const [values, setValues] = useState(initial)
  const [start, setStart] = useState(initial)
  const [left, setLeft] = useState<ReadonlySet<string>>(() => new Set())
  const [submitted, setSubmitted] = useState(false)
  const problems = useMemo(
    () => goodsProblems(values, po, queued, photoCount, short),
    [values, po, queued, photoCount, short],
  )
  return {
    values,
    problems,
    /** The problem to show for a field, if it's been left or a save was refused. */
    shown: (path: string) => (submitted || left.has(path) ? problems[path] : undefined),
    dirty: JSON.stringify(values) !== JSON.stringify(start),
    blur: (path: string) => setLeft((s) => (s.has(path) ? s : new Set(s).add(path))),
    setLine: (index: number, patch: Partial<LineValues>) =>
      setValues((v) => ({
        ...v,
        lines: v.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)),
      })),
    set: (patch: Partial<Omit<GoodsValues, 'lines'>>) => setValues((v) => ({ ...v, ...patch })),
    /** A save was tried: every problem shows from now on. */
    submit: () => setSubmitted(true),
    /** After a save (fresh values) or Undo (the saved ones back). */
    reset: (next: GoodsValues, asStart = true) => {
      setValues(next)
      if (asStart) setStart(next)
      setLeft(new Set())
      setSubmitted(false)
    },
  }
}

export type GoodsState = ReturnType<typeof useGoodsValues>
