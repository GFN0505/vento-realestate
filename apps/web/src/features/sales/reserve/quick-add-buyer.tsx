import type { ContactMatch } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { toast } from 'sonner'
import { DuplicatePanel } from '../buyers/duplicate-panel'
import { SALES_TOAST } from '../sales-toast'
import { QuickAddFields } from './quick-add-fields'
import type { QuickAdd } from './use-quick-add'

type Props = {
  id: string
  q: QuickAdd
  /** A match was used: the form goes on with that buyer. */
  onUsed: (contactId: string, name: string) => void
}

/** The quick-add fields with the duplicate panel under the phone, as on the Buyers page. */
export function QuickAddBuyer({ id, q, onUsed }: Props) {
  async function use(m: ContactMatch) {
    try {
      const contactId = await q.use(m)
      if (contactId && m.name) onUsed(contactId, m.name)
    } catch (error) {
      toast.error(apiErrorMessage(error), SALES_TOAST)
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <QuickAddFields
        id={id}
        fields={q.fields}
        set={q.set}
        problems={q.problems}
        onLeave={q.leave}
      />
      <DuplicatePanel
        id={id}
        matches={q.matches}
        onUse={(m) => void use(m)}
        onPick={(m) => void use(m)}
        using={q.using}
        overriding={q.overriding}
        onOverride={(on) => {
          q.setOverriding(on)
          if (on) requestAnimationFrame(() => document.getElementById(`${id}-reason`)?.focus())
        }}
        reason={q.reason}
        onReason={q.setReason}
        reasonError={q.problems.reason}
        onLeave={() => {}}
      />
      {q.problems.unresolved && q.matches.length > 0 && !q.overriding && (
        <p role="alert" className="text-[13px] text-destructive">
          {q.problems.unresolved}
        </p>
      )}
    </div>
  )
}
