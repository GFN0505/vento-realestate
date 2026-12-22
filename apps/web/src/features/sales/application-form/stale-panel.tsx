import type { ApplicationForm } from '@vento/shared'
import { RotateCcwIcon } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { type FormValues, formDifferences, valuesFrom } from './application-form-values'
import { FORM_COPY } from './application-form-words'

type Props = {
  latest: ApplicationForm
  mine: FormValues
  pending: boolean
  onTheirs: () => void
  onMine: () => void
}

/**
 * Someone saved this company's form while it was open here. Nothing is overwritten unseen: it
 * says what's different in theirs, then **Use theirs** (drops this draft) or **Keep mine** (saves
 * this draft over theirs).
 */
export function StalePanel({ latest, mine, pending, onTheirs, onMine }: Props) {
  const diff = formDifferences(mine, valuesFrom(latest))
  const same = diff.questions.length === 0 && diff.intro === null && diff.declaration === null
  return (
    <Alert variant="info" aria-live="polite">
      <RotateCcwIcon aria-hidden />
      <AlertDescription className="gap-2.5 text-foreground">
        <p className="font-semibold">{FORM_COPY.staleTitle(latest.updatedByName)}</p>
        {same ? (
          <p>{FORM_COPY.staleSame}</p>
        ) : (
          <>
            <p>{FORM_COPY.staleLead}</p>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {diff.questions.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {diff.intro !== null && (
                <li>
                  <Theirs label={FORM_COPY.intro} text={diff.intro || FORM_COPY.none} />
                </li>
              )}
              {diff.declaration !== null && (
                <li>
                  <Theirs label={FORM_COPY.declaration} text={diff.declaration} />
                </li>
              )}
            </ul>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={onTheirs}
            className="max-md:h-11"
          >
            {FORM_COPY.useTheirs}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={pending}
            onClick={onMine}
            className="max-md:h-11"
          >
            {FORM_COPY.keepMine}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}

function Theirs({ label, text }: { label: string; text: string }) {
  return (
    <details>
      <summary className="cursor-pointer">{FORM_COPY.theirWords(label)}</summary>
      <p className="mt-1 whitespace-pre-line border-l-2 pl-3 text-muted-foreground">{text}</p>
    </details>
  )
}
