import { Link } from '@tanstack/react-router'
import { APPLICATION_WORDS, type ApplicationForm } from '@vento/shared'

/**
 * While the project's company still uses the neutral declaration (owner, question 4): a warning
 * that never blocks the send, and **Set it up** for people who may change the form.
 */
export function DefaultWordingNote({ form }: { form: ApplicationForm }) {
  if (!form.isDefaultDeclaration) return null
  return (
    <div
      role="note"
      className="flex flex-col items-start gap-1.5 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3 text-[13px] text-status-amber-fg"
    >
      <p>{APPLICATION_WORDS.defaultDeclarationWarning}</p>
      {form.can.edit && (
        <Link
          to="/settings/application-form"
          search={{ company: form.entityId }}
          className="inline-flex min-h-11 items-center rounded-sm font-semibold underline underline-offset-4 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-0"
        >
          Set it up
        </Link>
      )}
    </div>
  )
}
