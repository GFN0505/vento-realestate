import { isHexColour } from '@vento/shared'
import { Input } from '@/components/ui/input'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { BRANDING_COPY } from './branding-words'

type Props = {
  id: string
  label: string
  hint: string
  value: string
  /** What the picker shows while the field is empty (the accent falls back to the primary). */
  fallback: string
  error: string | null
  disabled?: boolean
  onChange: (value: string) => void
  onBlur: () => void
}

/**
 * A brand colour: the system colour picker (a tap on a phone) beside the hex, typed or pasted.
 * The picker is the swatch: the colour is data the person chose, drawn only inside this control,
 * the preview and the documents (DESIGN-NOTES, brand colours).
 */
export function ColourField({
  id,
  label,
  hint,
  value,
  fallback,
  error,
  disabled,
  onChange,
  onBlur,
}: Props) {
  const typed = value.trim()
  const swatch = isHexColour(typed) ? typed.toLowerCase() : fallback.toLowerCase()
  return (
    <LabeledField id={id} label={label} hint={hint} error={error}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={BRANDING_COPY.pick(label)}
          value={swatch}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          onBlur={onBlur}
          className="size-12 shrink-0 cursor-pointer rounded-md border border-input bg-card p-1 outline-none transition-[border-color,box-shadow] hover:border-input-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60 md:size-10 [&::-moz-color-swatch]:rounded-sm [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-0"
        />
        <Input
          id={id}
          name={id}
          value={value}
          placeholder="#14532D"
          autoComplete="off"
          // Typed as typed: an invalid value isn't upper-cased into something else.
          autoCapitalize="none"
          spellCheck={false}
          maxLength={7}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          className="max-w-36 font-mono uppercase tabular-nums"
          {...describedBy(id, error, true)}
        />
      </div>
    </LabeledField>
  )
}

/** "We'll use a slightly deeper shade…" with the chosen colour and the one that prints. */
export function DeepenedNote({ chosen, used }: { chosen: string; used: string }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-muted/40 px-3.5 py-3 text-[13px]"
    >
      <p className="min-w-0 flex-1 basis-56 leading-relaxed">{BRANDING_COPY.deepened}</p>
      <div className="flex items-center gap-3">
        <Swatch colour={chosen} label={BRANDING_COPY.chosen} />
        <span aria-hidden className="text-muted-foreground">
          →
        </span>
        <Swatch colour={used} label={BRANDING_COPY.used} />
      </div>
    </div>
  )
}

function Swatch({ colour, label }: { colour: string; label: string }) {
  return (
    <span className="flex items-center gap-2">
      <span
        aria-hidden
        className="size-6 rounded-md border border-border"
        style={{ backgroundColor: colour }}
      />
      <span className="flex flex-col leading-tight">
        <span className="text-muted-foreground text-xs">{label}</span>
        <span className="font-mono text-xs tabular-nums">{colour}</span>
      </span>
    </span>
  )
}
