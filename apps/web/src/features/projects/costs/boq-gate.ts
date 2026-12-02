import type { QueryClient } from '@tanstack/react-query'
import type { BoqPreviewSubject, PreviewApprovalOutput } from '@vento/shared'
import { client, orpc } from '@/lib/orpc'

/*
 * Before a BoQ change that moves money on a project whose original budget is kept (decision
 * 0038): would it wait for approval, and by whom? `approvals.preview` answers with the rule's
 * chain; the server checks again on save, so a failed preview never blocks anything.
 */

/** Run it now, or open *Send for approval* with who decides and anything that stops it. */
export type Gate = { ask: false } | { ask: true; chain: string | null; blocked: string | null }

export const RUN: Gate = { ask: false }

export function boqChangePreview(subject: BoqPreviewSubject, amount: string) {
  const input = { actionKey: 'projects.boq.change' as const, subject, ngnAmount: amount }
  return {
    queryKey: orpc.approvals.preview.queryKey({ input }),
    queryFn: () => client.approvals.preview(input),
    staleTime: 30_000,
    retry: false,
  }
}

/**
 * What a preview means for the change. The only owner of an organization proceeds without an
 * approver (`proceedsWithoutApprover`): the save is the confirmation, and the audit log notes it.
 */
export function gateOf(preview: PreviewApprovalOutput): Gate {
  if (!preview.needed || preview.proceedsWithoutApprover) return RUN
  return { ask: true, chain: preview.chain || null, blocked: preview.blocked }
}

/** The gate for one change, asked when it's made. */
export async function gateFor(
  queryClient: QueryClient,
  subject: BoqPreviewSubject,
  amount: string,
): Promise<Gate> {
  try {
    return gateOf(await queryClient.fetchQuery(boqChangePreview(subject, amount)))
  } catch {
    // The save itself says what's wrong, or asks Why? (`reason_required`).
    return RUN
  }
}
