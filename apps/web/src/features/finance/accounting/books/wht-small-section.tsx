import { Switch } from '@vento/ui/ui/switch'
import { Section } from './books-section'
import { BOOKS_COPY } from './books-words'
import type { BooksForm } from './use-books-form'

/** Small company for WHT (decision 0083): with bills only, as one switch. */
export function WhtSmallSection({
  id,
  form,
  canEdit,
}: {
  id: string
  form: BooksForm
  canEdit: boolean
}) {
  return (
    <Section title={BOOKS_COPY.whtSmallLabel} htmlFor={id} description={BOOKS_COPY.whtSmallHint}>
      {/* The label beside it toggles it too; the row keeps a 44 px target on phones. */}
      <div className="flex min-h-11 items-center md:min-h-8">
        <Switch
          id={id}
          name="whtSmallCompany"
          checked={form.values.whtSmall}
          onCheckedChange={(whtSmall) => form.set({ whtSmall })}
          disabled={!canEdit}
        />
      </div>
    </Section>
  )
}
