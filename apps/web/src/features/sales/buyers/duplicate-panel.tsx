import { Link } from '@tanstack/react-router'
import type { ContactMatch } from '@vento/shared'
import { LoaderCircleIcon, TriangleAlertIcon, UserPlusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import {
  canCreateAnyway,
  DUPLICATE_HINT,
  matchAction,
  matchLine,
  noCreateAnywayLine,
} from './duplicate-words'

type Props = {
  id: string
  matches: readonly ContactMatch[]
  /** **Use {name}**: the buyer role on that contact; null while the sheet can't (an edit). */
  onUse: ((match: ContactMatch) => void) | null
  /**
   * Inside a flow (Reserve, New subscription): an existing buyer is picked with **Use {name}**
   * rather than opened, so the flow isn't left.
   */
  onPick?: (match: ContactMatch) => void
  /** The match being added as a buyer right now. */
  using: string | null
  /** **Create anyway** asked: the reason box shows. */
  overriding: boolean
  onOverride: (on: boolean) => void
  reason: string
  onReason: (reason: string) => void
  reasonError: string | undefined
  /** Leaving for an existing buyer's page: the sheet lets go without asking. */
  onLeave: () => void
}

/**
 * The duplicate warning (board AddLead's panel): whose phone, email or RC number this is, with
 * **Use {name}** (adds the buyer role, filling only blanks) or **Open {name}** for someone who is
 * a buyer already, and **Create anyway**, which asks why (audited). Announced as it appears.
 */
export function DuplicatePanel(p: Props) {
  if (p.matches.length === 0) return null
  const anyway = canCreateAnyway(p.matches)
  const noAnyway = noCreateAnywayLine(p.matches)
  return (
    <section
      aria-labelledby={`${p.id}-dup`}
      className="flex flex-col gap-3 rounded-[10px] border border-status-amber-border bg-status-amber-bg/50 p-3.5"
    >
      <h3 id={`${p.id}-dup`} className="sr-only">
        Possible duplicate
      </h3>
      <ul className="flex flex-col gap-3">
        {p.matches.map((m, i) => {
          const action = matchAction(m)
          return (
            <li key={m.id ?? `hidden-${i}`} className="flex flex-col gap-2">
              <p className="flex gap-2 font-semibold text-[13px] text-foreground leading-snug">
                <TriangleAlertIcon
                  aria-hidden
                  className="mt-px size-4 shrink-0 text-status-amber-fg"
                />
                {matchLine(m)}
              </p>
              {action === 'open' && m.id && p.onPick && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => p.onPick?.(m)}
                  className="self-start max-md:h-11"
                >
                  <UserPlusIcon aria-hidden />
                  Use {m.name}
                </Button>
              )}
              {action === 'open' && m.id && !p.onPick && (
                <Button asChild size="sm" className="self-start max-md:h-11">
                  <Link
                    to="/contacts/{-$contactId}"
                    params={{ contactId: m.id }}
                    search={{ from: 'buyers' }}
                    onClick={p.onLeave}
                  >
                    Open {m.name}
                  </Link>
                </Button>
              )}
              {action === 'use' && p.onUse && (
                <Button
                  type="button"
                  size="sm"
                  disabled={p.using !== null}
                  onClick={() => p.onUse?.(m)}
                  className="self-start max-md:h-11"
                >
                  {p.using === m.id ? (
                    <LoaderCircleIcon aria-hidden className="animate-spin" />
                  ) : (
                    <UserPlusIcon aria-hidden />
                  )}
                  Use {m.name}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      <p className="text-muted-foreground text-xs">{noAnyway ?? DUPLICATE_HINT}</p>
      {anyway && !p.overriding && (
        <Button
          type="button"
          variant="link"
          onClick={() => p.onOverride(true)}
          className="min-h-11 self-start px-0 text-[13px]"
        >
          Create anyway
        </Button>
      )}
      {anyway && p.overriding && (
        <Field data-invalid={!!p.reasonError}>
          <FieldLabel htmlFor={`${p.id}-reason`}>Why?</FieldLabel>
          <Textarea
            id={`${p.id}-reason`}
            rows={2}
            maxLength={300}
            value={p.reason}
            aria-invalid={!!p.reasonError}
            aria-describedby={`${p.id}-reason-hint`}
            onChange={(e) => p.onReason(e.target.value)}
          />
          <FieldDescription id={`${p.id}-reason-hint`}>
            A different person or company? Say how. It's kept in the audit trail.
          </FieldDescription>
          <FieldError>{p.reasonError}</FieldError>
          <Button
            type="button"
            variant="link"
            onClick={() => p.onOverride(false)}
            className="min-h-11 self-start px-0 text-[13px]"
          >
            Don't create anyway
          </Button>
        </Field>
      )}
    </section>
  )
}
