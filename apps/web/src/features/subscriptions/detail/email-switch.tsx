import { useId } from 'react'
import { Switch } from '@/components/ui/switch'

type Props = {
  /** "Email the letter", "Email the new letter". */
  label: string
  /** The buyer's email as the API masks it ("a•••@example.com"); null with none on file. */
  emailMasked: string | null
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
}

/** No email on file: the switch is off, can't be turned on, and says what to do instead. */
export const NO_EMAIL_LINE = 'No email on file. Share it after.'

/**
 * The allocation confirms' email switch: it names the address the letter goes to (masked), so
 * the person can see it's the right one; with no email on file it's off and says so.
 */
export function EmailSwitch({ label, emailMasked, checked, onCheckedChange, disabled }: Props) {
  const id = useId()
  const none = emailMasked === null
  return (
    <div className="flex flex-col gap-0.5">
      <label
        htmlFor={id}
        className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[13px] has-[:disabled]:cursor-default"
      >
        <span className="min-w-0 break-words">
          {none ? label : `${label} to `}
          {!none && <span className="font-medium">{emailMasked}</span>}
        </span>
        <Switch
          id={id}
          checked={!none && checked}
          onCheckedChange={onCheckedChange}
          disabled={none || disabled}
          aria-describedby={none ? `${id}-none` : undefined}
        />
      </label>
      {none && (
        <p id={`${id}-none`} className="-mt-1.5 text-[13px] text-muted-foreground">
          {NO_EMAIL_LINE}
        </p>
      )}
    </div>
  )
}
