import { Link } from '@tanstack/react-router'
import type { ApplicationMatch } from '@vento/shared'
import { LoaderCircleIcon, TriangleAlertIcon, UserPlusIcon } from 'lucide-react'
import type { RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { matchLine, newBuyerAllowed, noNewBuyerLine, REVIEW_COPY } from './review-words'

type Props = {
  matches: readonly ApplicationMatch[]
  /** What they typed, to say when an ID match carries another name. */
  applicantName: string | null
  /** **Use {name}**: accept for that contact; null without Accept. */
  onUse: ((match: ApplicationMatch) => void) | null
  /** The match being accepted for right now. */
  using: string | null
  /** **Accept anyway** asked: the reason box shows. */
  overriding: boolean
  onOverride: (on: boolean) => void
  reason: string
  onReason: (reason: string) => void
  reasonError: string | undefined
  reasonRef: RefObject<HTMLTextAreaElement | null>
}

/**
 * The duplicate check (board AddLead's panel, for applications): whose phone, email, RC number or
 * ID this is, with **Use {name}** (accept for them, filling only blanks) and **Open {name}**. An
 * ID or RC number belongs to one contact only, so then there's no Accept anyway: use them, or
 * decline. A match the viewer can't open is never named.
 */
/** An ID match under another name: worth a second look before Use. */
function differs(m: ApplicationMatch, name: string | null): boolean {
  if (!m.matchedOn.includes('id') || !m.canOpen || !m.name || !name) return false
  return m.name.trim().toLowerCase() !== name.trim().toLowerCase()
}

export function ReviewMatches(p: Props) {
  if (p.matches.length === 0) return null
  const anyway = newBuyerAllowed(p.matches)
  return (
    <section
      aria-labelledby="review-matches"
      className="flex flex-col gap-3 rounded-[10px] border border-status-amber-border bg-status-amber-bg/50 p-3.5"
    >
      <h2 id="review-matches" className="sr-only">
        Possible duplicate
      </h2>
      <ul className="flex flex-col gap-3">
        {p.matches.map((m, i) => (
          <li key={m.id ?? `hidden-${i}`} className="flex flex-col gap-2">
            <p className="flex gap-2 font-semibold text-[13px] text-foreground leading-snug">
              <TriangleAlertIcon
                aria-hidden
                className="mt-px size-4 shrink-0 text-status-amber-fg"
              />
              <span>
                {matchLine(m)}
                {differs(m, p.applicantName) && ' The names differ.'}
              </span>
            </p>
            {m.canOpen && m.id && m.name && (
              <div className="flex flex-wrap items-center gap-2 pl-6">
                {p.onUse && (
                  <Button
                    type="button"
                    size="sm"
                    // Only an ID match leaves Use as the way forward; otherwise both are equal.
                    variant={m.matchedOn.includes('id') ? 'default' : 'outline'}
                    disabled={p.using !== null}
                    aria-busy={p.using === m.id || undefined}
                    onClick={() => p.onUse?.(m)}
                    className="max-md:h-11"
                  >
                    {p.using === m.id ? (
                      <LoaderCircleIcon aria-hidden className="animate-spin" />
                    ) : (
                      <UserPlusIcon aria-hidden />
                    )}
                    Use {m.name}
                  </Button>
                )}
                <Button asChild size="sm" variant="outline" className="max-md:h-11">
                  <Link
                    to="/contacts/{-$contactId}"
                    params={{ contactId: m.id }}
                    search={{ from: 'buyers' }}
                    preload="intent"
                  >
                    Open {m.name}
                  </Link>
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        {noNewBuyerLine(p.matches) ??
          (p.matches.length === 1 ? REVIEW_COPY.singleMatch : REVIEW_COPY.pickOne)}
      </p>
      {anyway && p.overriding && (
        <Field data-invalid={!!p.reasonError}>
          <FieldLabel htmlFor="review-why">{REVIEW_COPY.why}</FieldLabel>
          <Textarea
            id="review-why"
            ref={p.reasonRef}
            rows={2}
            maxLength={300}
            value={p.reason}
            aria-invalid={!!p.reasonError}
            aria-describedby="review-why-hint"
            onChange={(e) => p.onReason(e.target.value)}
          />
          <FieldDescription id="review-why-hint">{REVIEW_COPY.whyHint}</FieldDescription>
          <FieldError>{p.reasonError}</FieldError>
          <Button
            type="button"
            variant="link"
            onClick={() => p.onOverride(false)}
            className="min-h-11 self-start px-0 text-[13px]"
          >
            {REVIEW_COPY.dontAccept}
          </Button>
        </Field>
      )}
    </section>
  )
}
