import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import type { AskPage, AskTurn } from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { orpc } from '@/lib/orpc'
import { askErrorText } from './ask-copy'

/** One row of the thread: sent and waiting, answered (a server turn), or not sent. */
export type ThreadTurn =
  | { key: string; status: 'pending'; question: string }
  | { key: string; status: 'done'; turn: AskTurn }
  | { key: string; status: 'error'; question: string; error: string }

type Thread = {
  /** null: the next question starts a new conversation. */
  conversationId: string | null
  full: boolean
  turns: ThreadTurn[]
  /** Taken from the server's latest conversation (once), or started fresh. */
  seeded: boolean
}

const FRESH: Thread = { conversationId: null, full: false, turns: [], seeded: true }

/**
 * The member's latest conversation and the examples; history is the server's (spec 10). The
 * page's key and record go along (brick 2), so a sale's or a unit's panel offers an example
 * that names it. Only those two: the shell's company and project don't change the examples, so
 * switching them doesn't refetch. The last page's examples stay while the next page's load.
 */
export function conversationQuery(page: AskPage) {
  const pointer: AskPage = { key: page.key }
  if (page.recordId) pointer.recordId = page.recordId
  return orpc.ask.conversation.queryOptions({
    input: { page: pointer },
    staleTime: 60_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

let keys = 0
const nextKey = () => `t${++keys}`

/**
 * The panel's conversation: the latest one from the server, then questions asked here. Kept at
 * the panel's root (which stays mounted once opened), so closing never loses the thread.
 */
export function useAsk(page: AskPage) {
  const conversation = useQuery(conversationQuery(page))
  const [thread, setThread] = useState<Thread>({ ...FRESH, seeded: false })
  const ask = useMutation(orpc.ask.ask.mutationOptions())
  const pageRef = useRef(page)
  pageRef.current = page
  // ⌘K's question waits for the latest conversation (so it continues it) and for any answer
  // still coming; the thread shows it straight away.
  const [queued, setQueued] = useState<string | null>(null)

  // Seed once from the server's latest conversation; a full one isn't continued.
  const latest = conversation.data?.conversation
  if (!thread.seeded && conversation.isSuccess) {
    setThread(
      latest && !latest.full
        ? {
            conversationId: latest.id,
            full: false,
            seeded: true,
            turns: latest.turns.map((turn) => ({ key: nextKey(), status: 'done', turn })),
          }
        : FRESH,
    )
  }

  /** Sends a question; false when it can't go yet (blank, or an answer is still coming). */
  function send(question: string, into: Thread = thread): boolean {
    const text = question.trim()
    if (!text || ask.isPending) return false
    // Asked before the latest conversation loaded: wait for it, or seeding would wipe this turn.
    if (!into.seeded) {
      setQueued(text)
      return true
    }
    const key = nextKey()
    const conversationId = into.conversationId
    setThread({ ...into, turns: [...into.turns, { key, status: 'pending', question: text }] })
    const replace = (turn: ThreadTurn) =>
      setThread((t) => ({ ...t, turns: t.turns.map((row) => (row.key === key ? turn : row)) }))
    ask.mutate(
      {
        question: text,
        page: pageRef.current,
        ...(conversationId ? { conversationId } : {}),
      },
      {
        onSuccess: (out) => {
          replace({ key, status: 'done', turn: out.turn })
          setThread((t) => ({
            ...t,
            conversationId: out.conversationId ?? t.conversationId,
            full: out.full,
          }))
        },
        onError: (error) =>
          replace({ key, status: 'error', question: text, error: askErrorText(error) }),
      },
    )
    return true
  }

  /** Sends again: the row that failed (or got the try-again reply) makes way for the new one. */
  function retry(key: string, question: string) {
    send(question, { ...thread, turns: thread.turns.filter((t) => t.key !== key) })
  }

  /** A clean panel; the next question starts a new conversation. Optionally asks at once. */
  function startNew(question?: string) {
    ask.reset()
    if (question) send(question, FRESH)
    else setThread(FRESH)
  }

  useEffect(() => {
    if (!queued || ask.isPending) return
    if (thread.seeded) send(queued, thread.full ? FRESH : thread)
    else if (conversation.isError) send(queued, FRESH)
    else return
    setQueued(null)
  })

  return {
    thread,
    queued,
    queue: setQueued,
    examples: conversation.data?.examples ?? [],
    /** The last page's examples, shown (no jump) but not tappable until this page's arrive. */
    examplesStale: conversation.isPlaceholderData,
    loading: !thread.seeded && conversation.isPending,
    loadError: !thread.seeded && conversation.isError,
    reload: () => void conversation.refetch(),
    pending: ask.isPending,
    send,
    retry,
    startNew,
  }
}
