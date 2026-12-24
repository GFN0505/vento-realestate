import {
  APPLICATION_DECLARATION_MAX,
  APPLICATION_INTRO_MAX,
  APPLICATION_QUESTION_LABELS,
  APPLICATION_QUESTIONS,
  type ApplicationQuestions,
  DEFAULT_APPLICATION_DECLARATION,
  isDefaultDeclaration,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Switch } from '@vento/ui/ui/switch'
import { Textarea } from '@vento/ui/ui/textarea'
import type { ReactNode } from 'react'
import { BrandingSection } from '@/features/branding/section'
import { FORM_COPY, QUESTION_HINTS } from './application-form-words'

/** Five switches, each off until turned on; what each asks is under its name. */
export function QuestionsCard({
  questions,
  readOnly,
  onChange,
}: {
  questions: ApplicationQuestions
  readOnly: boolean
  onChange: (questions: ApplicationQuestions) => void
}) {
  return (
    <BrandingSection
      title={FORM_COPY.questions}
      description={FORM_COPY.questionsHint}
      bodyClassName="gap-0 py-1"
    >
      <ul className="divide-y">
        {APPLICATION_QUESTIONS.map((q) => (
          <li key={q}>
            <label
              htmlFor={`question-${q}`}
              className={cn(
                'flex min-h-14 items-center justify-between gap-4 py-2.5',
                !readOnly && 'cursor-pointer',
              )}
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-sm">{APPLICATION_QUESTION_LABELS[q]}</span>
                <span id={`question-${q}-hint`} className="text-muted-foreground text-xs">
                  {QUESTION_HINTS[q]}
                </span>
              </span>
              <Switch
                id={`question-${q}`}
                checked={questions[q]}
                disabled={readOnly}
                aria-describedby={`question-${q}-hint`}
                onCheckedChange={(on) => onChange({ ...questions, [q]: on })}
              />
            </label>
          </li>
        ))}
      </ul>
    </BrandingSection>
  )
}

type TextProps = {
  id: string
  value: string
  error?: string
  readOnly: boolean
  onChange: (value: string) => void
  onBlur: () => void
}

/** "412 / 600": how much room is left, inside the hint line so nothing moves as it counts. */
function Counted({
  id,
  hint,
  count,
  max,
  error,
  readOnly,
}: {
  id: string
  hint: ReactNode
  count: number
  max: number
  error?: string
  readOnly: boolean
}) {
  // Reading only: no room to count and nothing to fix.
  if (readOnly) return null
  return (
    <>
      <FieldDescription id={`${id}-hint`} className="flex justify-between gap-3">
        <span>{hint}</span>
        <span
          className={cn('shrink-0 tabular-nums', count > max && 'font-semibold text-destructive')}
        >
          {count.toLocaleString('en-NG')} / {max.toLocaleString('en-NG')}
        </span>
      </FieldDescription>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </>
  )
}

const aria = (id: string, readOnly: boolean, error?: string) => ({
  'aria-invalid': error ? true : undefined,
  'aria-describedby': readOnly ? undefined : error ? `${id}-error ${id}-hint` : `${id}-hint`,
})

/** What a reader sees instead of a box to type in. */
function ReadText({ id, text }: { id: string; text: string }) {
  return (
    <p id={id} className={cn('whitespace-pre-line text-sm', !text && 'text-muted-foreground')}>
      {text || FORM_COPY.none}
    </p>
  )
}

export function IntroCard({ id, value, error, readOnly, onChange, onBlur }: TextProps) {
  if (readOnly) {
    return (
      <BrandingSection title={FORM_COPY.intro}>
        <ReadText id={id} text={value.trim()} />
      </BrandingSection>
    )
  }
  return (
    <BrandingSection title={FORM_COPY.intro}>
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={id} className="sr-only">
          {FORM_COPY.intro}
        </FieldLabel>
        <Textarea
          id={id}
          name="intro"
          rows={4}
          value={value}
          readOnly={readOnly}
          placeholder="A few words to welcome them and say what happens next"
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          {...aria(id, false, error)}
        />
        <Counted
          id={id}
          hint={FORM_COPY.introHint}
          count={value.length}
          max={APPLICATION_INTRO_MAX}
          error={error}
          readOnly={false}
        />
      </Field>
    </BrandingSection>
  )
}

/** The company's declaration; marked while it's still the neutral default (owner, question 4). */
export function DeclarationCard({ id, value, error, readOnly, onChange, onBlur }: TextProps) {
  const isDefault = isDefaultDeclaration(value)
  return (
    <section className="min-w-0 overflow-hidden rounded-[10px] border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3.5 sm:px-5">
        <h2 className="font-heading font-semibold text-[15px]">{FORM_COPY.declaration}</h2>
        {isDefault && <StatusBadge tone="amber">{FORM_COPY.defaultWording}</StatusBadge>}
        {!isDefault && !readOnly && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(DEFAULT_APPLICATION_DECLARATION)}
            className="ml-auto text-muted-foreground max-md:h-11"
          >
            {FORM_COPY.useDefault}
          </Button>
        )}
      </header>
      <div className="px-4 py-4 sm:px-5">
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor={id} className="sr-only">
            {FORM_COPY.declaration}
          </FieldLabel>
          <Textarea
            id={id}
            name="declaration"
            rows={8}
            value={value}
            readOnly={readOnly}
            placeholder={FORM_COPY.declarationPlaceholder}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
            {...aria(id, readOnly, error)}
          />
          <Counted
            id={id}
            hint={isDefault ? FORM_COPY.defaultHint : FORM_COPY.declarationHint}
            count={value.length}
            max={APPLICATION_DECLARATION_MAX}
            error={error}
            readOnly={readOnly}
          />
        </Field>
      </div>
    </section>
  )
}
