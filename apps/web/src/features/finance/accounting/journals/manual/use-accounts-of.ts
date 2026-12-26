import type { DraftLine, JournalDraft } from '@vento/shared'
import { useMemo } from 'react'
import type { LineAccount } from '../../lines/line-accounts'

/** A saved line's account as the draft describes it, for one the picker no longer lists. */
function fromLine(l: DraftLine): LineAccount {
  return {
    id: l.accountId,
    code: l.code,
    name: l.accountName,
    // Only the picker groups by class, and it never lists this one.
    class: 'asset',
    currency: l.currency === 'NGN' ? null : l.currency,
    needsProject: l.requires.includes('project'),
    intercompany: l.requires.includes('counterparty_entity'),
    control: l.control,
  }
}

/**
 * Each line's account: the picker's, else the saved line's own (archived or switched off since,
 * or a control account offered only to someone with Accounting approve), so its currency, rate
 * and required details still show and its problem sits under it.
 */
export function useAccountsOf(
  accounts: readonly LineAccount[] | undefined,
  draft: JournalDraft | null,
) {
  return useMemo(() => {
    const byId = new Map<string, LineAccount>()
    for (const l of draft?.lines ?? []) byId.set(l.accountId, fromLine(l))
    for (const a of accounts ?? []) byId.set(a.id, a)
    const accountOf = (id: string) => byId.get(id)
    const labelOf = (id: string) => {
      const a = byId.get(id)
      return a ? `${a.code} ${a.name}` : undefined
    }
    return { accountOf, labelOf }
  }, [accounts, draft])
}
