import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type PaymentSettings, REMINDER_SETTINGS_WORDS as WORDS } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Switch } from '@vento/ui/ui/switch'
import { BellRingIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { client, orpc } from '@/lib/orpc'

const settingsQuery = () =>
  orpc.finance.settings.get.queryOptions({ input: {}, staleTime: 60_000, retry: 1 })

/** "Turned on by Aisha Bello on 15 Dec 2026"; null until anyone has changed it. */
export function changedLine(s: PaymentSettings): string | null {
  if (!s.changedByName || !s.changedAt) return null
  return `Turned ${s.remindersOn ? 'on' : 'off'} by ${s.changedByName} on ${formatDate(s.changedAt)}`
}

/**
 * **Automatic reminders** on Settings → Payment plans (payments spec slice 4, Sales slice 7 plan
 * §6): one switch for the organization, off until Finance turns it on. Turning it on asks first
 * (buyers will see these balances); turning it off doesn't. Read-only without Finance edit with
 * every company (the server checks again). Shown only with Finance view and `finance`.
 */
export function RemindersSwitch() {
  const id = useId()
  const queryClient = useQueryClient()
  const query = useQuery(settingsQuery())
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState(false)
  const s = query.data

  async function save(on: boolean) {
    if (pending) return
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
    setPending(true)
    try {
      const out = await client.finance.settings.setReminders({ on })
      queryClient.setQueryData(settingsQuery().queryKey, out)
      setAsking(false)
      toast.success(out.remindersOn ? WORDS.turnedOn : WORDS.turnedOff)
    } catch (error) {
      toastApiErrorAt(error, undefined)
    } finally {
      setPending(false)
    }
  }

  return (
    <section
      aria-labelledby={`${id}-label`}
      className="flex flex-col gap-3 rounded-[10px] border bg-card px-4 pt-4 pb-3 sm:p-5"
    >
      {!s ? (
        query.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p id={`${id}-label`} role="alert" className="text-[13px] text-muted-foreground">
              Automatic reminders couldn’t load. Check your connection and try again.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        ) : (
          <div aria-hidden className="flex items-start gap-4">
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-full max-w-md" />
            </div>
            <Skeleton className="h-6 w-10 rounded-full" />
            <span id={`${id}-label`} className="sr-only">
              {WORDS.title}
            </span>
          </div>
        )
      ) : (
        <>
          {/*
           * The whole row toggles the switch (a label around it): at least 44 px to tap on a
           * phone. Clicking the switch itself doesn't toggle twice: it is the label's own control.
           */}
          <label
            htmlFor={`${id}-switch`}
            className={cn(
              'flex min-h-11 items-start gap-4',
              s.canChange && !pending && 'cursor-pointer',
            )}
          >
            <span
              aria-hidden
              className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-selected text-selected-foreground max-sm:hidden"
            >
              <BellRingIcon className="size-[18px]" strokeWidth={1.8} />
            </span>
            <span className="min-w-0 flex-1">
              <span id={`${id}-label`} className="block font-semibold text-sm">
                {WORDS.title}
              </span>
              <span
                id={`${id}-hint`}
                className="mt-1 block text-[13px] text-muted-foreground leading-relaxed"
              >
                {WORDS.description}
              </span>
            </span>
            <span className="mt-0.5 flex shrink-0 items-center gap-2">
              {/* The state in a word too; the switch announces it, so this is for the eye. */}
              <span aria-hidden className="font-medium text-[13px] tabular-nums">
                {s.remindersOn ? 'On' : 'Off'}
              </span>
              <Switch
                id={`${id}-switch`}
                checked={s.remindersOn}
                disabled={!s.canChange || pending}
                aria-labelledby={`${id}-label`}
                aria-describedby={`${id}-hint`}
                onCheckedChange={(next) => {
                  if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
                  if (next) setAsking(true)
                  else void save(false)
                }}
              />
            </span>
          </label>
          <div className="flex flex-col gap-1 text-[13px] sm:pl-[3.25rem]">
            {changedLine(s) && <p className="text-muted-foreground">{changedLine(s)}</p>}
            {s.buyersWithoutEmail > 0 && <p>{WORDS.noEmail(s.buyersWithoutEmail)}</p>}
          </div>
          {!s.canChange && (
            <ReadOnlyNote>
              Only Finance with access to every company can turn reminders on or off.
            </ReadOnlyNote>
          )}
        </>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={(open) => !open && setAsking(false)}
        title={WORDS.confirmTitle}
        confirmLabel={WORDS.confirmButton}
        pending={pending}
        onConfirm={() => void save(true)}
      >
        {`${WORDS.confirmBody}${
          s && s.buyersWithoutEmail > 0 ? ` ${WORDS.noEmail(s.buyersWithoutEmail)}` : ''
        }`}
      </ConfirmDialog>
    </section>
  )
}
