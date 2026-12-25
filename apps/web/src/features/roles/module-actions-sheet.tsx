import {
  actionsOfModule,
  MODULE_LABELS,
  type PermissionAction,
  type PermissionModule,
  type PermissionSet,
} from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHandle, SheetTitle } from '@vento/ui/ui/sheet'
import { Switch } from '@vento/ui/ui/switch'
import { useState } from 'react'
import {
  ACTION_HINTS,
  ACTION_LABELS,
  actionLabel,
  MODULE_LINES,
  moduleTitle,
  SETTINGS_ACTIONS_LINE,
} from './module-lines'
import { CEILING_REASON } from './permission-cell'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  module: PermissionModule
  permissions: PermissionSet
  /** The saved role, to mark switches that changed. */
  saved: PermissionSet
  ceiling: PermissionSet | null
  onToggle: (module: PermissionModule, action: PermissionAction, on: boolean) => void
}

/** A bottom sheet of the module's labelled switches (six; AI has one, Ask), then Done. Changes apply as you go. */
export function ModuleActionsSheet({
  open,
  onOpenChange,
  module,
  permissions,
  saved,
  ceiling,
  onToggle,
}: Props) {
  const label = MODULE_LABELS[module]
  // Turning View off clears the row (shared rule); say which switches went with it.
  const [cleared, setCleared] = useState<{ module: PermissionModule; actions: string } | null>(null)
  const toggle = (action: PermissionAction, on: boolean) => {
    const others = (permissions[module] ?? []).filter((a) => a !== 'view')
    setCleared(
      action === 'view' && !on && others.length > 0
        ? { module, actions: others.map((a) => ACTION_LABELS[a]).join(', ') }
        : null,
    )
    onToggle(module, action, on)
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" showCloseButton={false} className="gap-0">
        <SheetHandle />
        <div className="flex flex-col gap-0.5 px-5 pt-2 pb-3">
          <SheetTitle>{moduleTitle(module)}</SheetTitle>
          <SheetDescription>
            {module === 'settings' ? SETTINGS_ACTIONS_LINE : MODULE_LINES[module]}
          </SheetDescription>
        </div>
        <ul className="divide-y overflow-y-auto border-y">
          {actionsOfModule(module).map((action) => {
            const on = permissions[module]?.includes(action) ?? false
            const locked = ceiling !== null && !(ceiling[module]?.includes(action) ?? false)
            const id = `module-action-${action}`
            const hint = locked ? CEILING_REASON : (ACTION_HINTS[action] ?? null)
            return (
              <li key={action}>
                <label
                  htmlFor={id}
                  className="flex min-h-14 cursor-pointer items-center justify-between gap-4 px-5 py-2.5 has-disabled:cursor-not-allowed"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-2 font-medium text-[15px]">
                      {actionLabel(module, action)}
                      {on !== (saved[module]?.includes(action) ?? false) && (
                        <span className="size-1.5 rounded-full bg-brand">
                          <span className="sr-only">, changed</span>
                        </span>
                      )}
                    </span>
                    {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
                  </span>
                  <Switch
                    id={id}
                    aria-label={`${label}: ${actionLabel(module, action)}`}
                    checked={on}
                    disabled={locked}
                    onCheckedChange={(next) => toggle(action, next)}
                  />
                </label>
              </li>
            )
          })}
        </ul>
        <p
          aria-live="polite"
          className="min-h-0 px-5 pt-2 text-muted-foreground text-xs empty:hidden"
        >
          {cleared?.module === module ? `Turning off View also turned off ${cleared.actions}.` : ''}
        </p>
        <div className="px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          <Button className="h-11 w-full" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
